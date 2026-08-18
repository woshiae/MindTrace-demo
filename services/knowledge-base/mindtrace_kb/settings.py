"""Environment-backed settings for the local knowledge-base sidecar."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path


SERVICE_ROOT = Path(__file__).resolve().parent.parent


def _bool_env(name: str, default: bool) -> bool:
    value = os.getenv(name)
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _path_env(name: str, default: str) -> Path:
    value = Path(os.getenv(name, default)).expanduser()
    return value.resolve() if value.is_absolute() else (SERVICE_ROOT / value).resolve()


@dataclass(frozen=True)
class Settings:
    data_dir: Path
    max_upload_bytes: int
    allow_sqlite_fallback: bool
    text_model: str
    text_base_url: str
    dashscope_api_key: str
    embedding_model: str
    embedding_base_url: str
    cors_origins: tuple[str, ...]

    @property
    def database_path(self) -> Path:
        return self.data_dir / "mindtrace.db"

    @property
    def uploads_dir(self) -> Path:
        return self.data_dir / "uploads"

    @property
    def artifacts_dir(self) -> Path:
        return self.data_dir / "artifacts"

    def ensure_directories(self) -> None:
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.uploads_dir.mkdir(parents=True, exist_ok=True)
        self.artifacts_dir.mkdir(parents=True, exist_ok=True)


def get_settings() -> Settings:
    max_upload_mb = max(1, int(os.getenv("MINDTRACE_KB_MAX_UPLOAD_MB", "50")))
    origins = tuple(
        item.strip()
        for item in os.getenv(
            "MINDTRACE_CORS_ORIGINS",
            "http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173,http://127.0.0.1:5173",
        ).split(",")
        if item.strip()
    )
    settings = Settings(
        data_dir=_path_env("MINDTRACE_KB_DATA_DIR", "./data"),
        max_upload_bytes=max_upload_mb * 1024 * 1024,
        allow_sqlite_fallback=_bool_env("MINDTRACE_KB_SQLITE_FALLBACK", True),
        text_model=os.getenv("MINDTRACE_TEXT_MODEL", "openai/qwen3.7-plus").strip(),
        text_base_url=os.getenv(
            "MINDTRACE_TEXT_BASE_URL",
            "https://dashscope.aliyuncs.com/compatible-mode/v1",
        ).strip(),
        dashscope_api_key=os.getenv("DASHSCOPE_API_KEY", "").strip(),
        embedding_model=os.getenv("MINDTRACE_EMBEDDING_MODEL", "").strip(),
        embedding_base_url=os.getenv(
            "MINDTRACE_EMBEDDING_BASE_URL",
            "https://dashscope.aliyuncs.com/compatible-mode/v1",
        ).strip(),
        cors_origins=origins,
    )
    settings.ensure_directories()
    return settings
