import hashlib
import hmac
import json
import time
from urllib.parse import parse_qsl

from fastapi import Depends, Header, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from bot.config import settings
from bot.db.models import User
from bot.db.queries import get_or_create_user
from api.deps import get_db_session


def _validate_init_data(init_data: str) -> dict:
    params = dict(parse_qsl(init_data, keep_blank_values=True))
    received_hash = params.pop("hash", None)
    if not received_hash:
        raise HTTPException(status_code=401, detail="Missing hash")

    auth_date = int(params.get("auth_date", 0))
    if time.time() - auth_date > 86400:
        raise HTTPException(status_code=401, detail="initData expired")

    data_check_string = "\n".join(f"{k}={v}" for k, v in sorted(params.items()))
    secret_key = hmac.new(b"WebAppData", settings.bot_token.encode(), hashlib.sha256).digest()
    computed_hash = hmac.new(secret_key, data_check_string.encode(), hashlib.sha256).hexdigest()

    if not hmac.compare_digest(computed_hash, received_hash):
        raise HTTPException(status_code=401, detail="Invalid signature")

    user_json = params.get("user")
    if not user_json:
        raise HTTPException(status_code=401, detail="Missing user data")

    return json.loads(user_json)


async def get_current_user(
    authorization: str = Header(...),
    db: AsyncSession = Depends(get_db_session),
) -> User:
    if settings.dev_mode and authorization.startswith("dev "):
        user_id = int(authorization[4:])
        return await get_or_create_user(db, user_id=user_id, username="dev", first_name="Dev")

    if not authorization.startswith("tma "):
        raise HTTPException(status_code=401, detail="Invalid authorization scheme")
    init_data = authorization[4:]
    user_data = _validate_init_data(init_data)
    user = await get_or_create_user(
        db,
        user_id=user_data["id"],
        username=user_data.get("username"),
        first_name=user_data.get("first_name", ""),
    )
    return user
