"""DEV_MODE lets `Authorization: dev <user_id>` impersonate any user, so it must be
off unless explicitly enabled, and the frontend must not ship a hardcoded user id."""
import re
from pathlib import Path

from bot.config import Settings
from conftest import ADMIN_ID

WEBAPP_SRC = Path(__file__).resolve().parent.parent / "webapp" / "src"


def test_dev_mode_is_off_by_default():
    assert Settings.model_fields["dev_mode"].default is False


async def test_dev_header_is_rejected_when_dev_mode_is_off(api):
    response = await api.get("/api/auth/me", headers={"Authorization": f"dev {ADMIN_ID}"})
    assert response.status_code == 401


def test_frontend_has_no_hardcoded_telegram_ids():
    offenders = [
        f"{path.relative_to(WEBAPP_SRC)}: {match}"
        for path in WEBAPP_SRC.rglob("*.ts*")
        for match in re.findall(r"\b\d{7,}\b", path.read_text(encoding="utf-8"))
    ]
    assert offenders == []
