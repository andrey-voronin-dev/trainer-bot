import hashlib
import hmac
import itertools
import json
import os
import re
import tempfile
import time
from datetime import datetime
from urllib.parse import urlencode

# Must run before any `bot.*` import: bot.config reads settings at import time and
# bot.db.base creates the engine from them. Values are forced (not setdefault) so a
# developer's .env or shell can never point the tests at a real token or database.
_TMP_DIR = tempfile.mkdtemp(prefix="workout-bot-tests-")
os.environ.update(
    BOT_TOKEN="123456:TEST-TOKEN",
    DATABASE_URL=f"sqlite+aiosqlite:///{_TMP_DIR}/test.db",
    ADMIN_IDS="900",
    TRAINER_ID="901",
    DEV_MODE="false",
    WORKING_HOURS_START="0",
    WORKING_HOURS_END="24",
)

import pytest  # noqa: E402
from aiogram.client.session.base import BaseSession  # noqa: E402
from aiogram.methods import TelegramMethod  # noqa: E402
from aiogram.types import (  # noqa: E402
    CallbackQuery,
    Chat,
    Message,
    PhotoSize,
    Sticker,
    Update,
    User,
)

ADMIN_ID = 900
TRAINER_ID = 901

# A value that breaks Telegram's HTML parser unless escaped: unbalanced tags and a bare '&'.
EVIL = "<b>Вася</i> & Co"


@pytest.fixture
async def db():
    """Fresh schema for each test; engine connections are dropped afterwards so the
    next test (with its own event loop) opens new ones."""
    from bot.db.base import engine, init_db
    from bot.db.models import Base

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
    await init_db()
    yield
    await engine.dispose()


@pytest.fixture
def session_factory(db):
    from bot.db.base import async_session_factory

    return async_session_factory


# --- Telegram Bot harness ------------------------------------------------

class RecordingSession(BaseSession):
    """Bot API session that records outgoing requests instead of calling Telegram."""

    def __init__(self) -> None:
        super().__init__()
        self.requests: list[TelegramMethod] = []

    async def make_request(self, bot, method, timeout=None):
        self.requests.append(method)
        return True

    async def stream_content(self, url, headers=None, timeout=30, chunk_size=65536, raise_for_status=True):
        yield b""

    async def close(self) -> None:
        pass


_bot_and_dispatcher = None


class BotHarness:
    def __init__(self) -> None:
        from aiogram.fsm.storage.memory import MemoryStorage

        from bot.main import build_dispatcher_and_bot

        # Routers are module-level and can be attached to one dispatcher only,
        # so the dispatcher is built once and gets fresh FSM storage per test.
        global _bot_and_dispatcher
        if _bot_and_dispatcher is None:
            _bot_and_dispatcher = build_dispatcher_and_bot()
        self.bot, self.dp = _bot_and_dispatcher
        self.dp.fsm.storage = MemoryStorage()
        self.session = RecordingSession()
        self.bot.session = self.session
        self._ids = itertools.count(1)

    @staticmethod
    def user(user_id: int = 1, first_name: str = "Тест", username: str | None = None) -> User:
        return User(id=user_id, is_bot=False, first_name=first_name, username=username)

    def _message(self, user: User, **content) -> Message:
        return Message(
            message_id=next(self._ids),
            date=datetime.now(),
            chat=Chat(id=user.id, type="private"),
            from_user=user,
            **content,
        )

    async def _feed(self, update: Update) -> list[TelegramMethod]:
        before = len(self.session.requests)
        await self.dp.feed_update(self.bot, update)
        return self.session.requests[before:]

    async def send(self, user: User, text: str) -> list[TelegramMethod]:
        return await self._feed(Update(update_id=next(self._ids), message=self._message(user, text=text)))

    async def send_photo(self, user: User) -> list[TelegramMethod]:
        photo = [PhotoSize(file_id="p", file_unique_id="p", width=10, height=10)]
        return await self._feed(Update(update_id=next(self._ids), message=self._message(user, photo=photo)))

    async def send_sticker(self, user: User) -> list[TelegramMethod]:
        sticker = Sticker(
            file_id="s", file_unique_id="s", type="regular",
            width=10, height=10, is_animated=False, is_video=False,
        )
        return await self._feed(Update(update_id=next(self._ids), message=self._message(user, sticker=sticker)))

    async def click(self, user: User, data: str) -> list[TelegramMethod]:
        query = CallbackQuery(
            id=str(next(self._ids)),
            from_user=user,
            chat_instance="test",
            data=data,
            message=self._message(user, text="button host"),
        )
        return await self._feed(Update(update_id=next(self._ids), callback_query=query))

    async def state(self, user: User) -> str | None:
        from aiogram.fsm.storage.base import StorageKey

        key = StorageKey(bot_id=self.bot.id, chat_id=user.id, user_id=user.id)
        return await self.dp.storage.get_state(key)


@pytest.fixture
def harness(db) -> BotHarness:
    return BotHarness()


def texts(requests: list[TelegramMethod]) -> list[str]:
    """Text or caption of every outgoing message in the order they were sent."""
    out = []
    for r in requests:
        value = getattr(r, "text", None) or getattr(r, "caption", None)
        if isinstance(value, str):
            out.append(value)
    return out


# --- Telegram HTML validation ------------------------------------------

_ALLOWED_TAGS = {
    "b", "strong", "i", "em", "u", "ins", "s", "strike", "del",
    "a", "code", "pre", "span", "tg-spoiler", "tg-emoji", "blockquote",
}
_TOKEN_RE = re.compile(r"<(/?)([a-zA-Z][a-zA-Z0-9-]*)[^<>]*>|[<>]|&(?:lt|gt|amp|quot|#\d+|#x[0-9a-fA-F]+);|&")


def assert_telegram_html(text: str) -> None:
    """Rejects what Telegram's parse_mode=HTML rejects: unknown or unbalanced tags,
    a bare '<' / '>' and '&' that does not start a supported entity."""
    stack: list[str] = []
    for m in _TOKEN_RE.finditer(text):
        token = m.group(0)
        if token in ("<", ">", "&"):
            raise AssertionError(f"unescaped {token!r} in message: {text!r}")
        if token.startswith("&"):
            continue
        closing, tag = m.group(1), m.group(2).lower()
        if tag not in _ALLOWED_TAGS:
            raise AssertionError(f"unsupported tag <{tag}> in message: {text!r}")
        if not closing:
            stack.append(tag)
        elif not stack or stack.pop() != tag:
            raise AssertionError(f"unbalanced </{tag}> in message: {text!r}")
    if stack:
        raise AssertionError(f"unclosed <{stack[-1]}> in message: {text!r}")


# --- Mini App auth -------------------------------------------------------

def make_init_data(user: dict, bot_token: str = "123456:TEST-TOKEN") -> str:
    """Telegram WebApp initData signed the same way Telegram does it."""
    params = {"auth_date": str(int(time.time())), "user": json.dumps(user, ensure_ascii=False)}
    check_string = "\n".join(f"{k}={v}" for k, v in sorted(params.items()))
    secret = hmac.new(b"WebAppData", bot_token.encode(), hashlib.sha256).digest()
    params["hash"] = hmac.new(secret, check_string.encode(), hashlib.sha256).hexdigest()
    return urlencode(params)


def tma_auth(user_id: int, first_name: str = "Тест", username: str | None = None) -> dict[str, str]:
    user = {"id": user_id, "first_name": first_name}
    if username:
        user["username"] = username
    return {"Authorization": f"tma {make_init_data(user)}"}


class FakeBot:
    """Stand-in for aiogram.Bot where code only calls send_message."""

    def __init__(self) -> None:
        self.sent: list[tuple[int, str]] = []

    async def send_message(self, chat_id: int, text: str, **kwargs) -> None:
        self.sent.append((chat_id, text))


@pytest.fixture
async def api(db):
    """HTTP client for the FastAPI app; outgoing bot messages land in api.fake_bot.sent."""
    import httpx

    from api.main import app

    fake_bot = FakeBot()
    app.state.bot = fake_bot
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        client.fake_bot = fake_bot
        yield client
