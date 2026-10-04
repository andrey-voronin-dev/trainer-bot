from pydantic import model_validator
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    bot_token: str
    database_url: str = "sqlite+aiosqlite:///./workout_bot.db"
    admin_ids: str = ""
    dev_mode: bool = False
    trainer_id: int = 0
    working_hours_start: int = 8
    working_hours_end: int = 24  # last slot at 23:00; set to 21 for midnight Moscow (UTC+3)
    webapp_url: str = ""  # HTTPS address of the Mini App; the chat's "new workout" button opens it

    @property
    def admin_id_set(self) -> set[int]:
        return {int(x) for x in self.admin_ids.split(",") if x.strip()}

    @model_validator(mode="after")
    def _validate_working_hours(self):
        if not 0 <= self.working_hours_start <= 24:
            raise ValueError("working_hours_start must be in 0..24")
        if not 0 <= self.working_hours_end <= 24:
            raise ValueError("working_hours_end must be in 0..24")
        if self.working_hours_start >= self.working_hours_end:
            raise ValueError("working_hours_start must be < working_hours_end")
        return self

    class Config:
        env_file = ".env"


settings = Settings()
