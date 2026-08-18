"""Uvicorn entry point: `python -m uvicorn main:app --reload --port 8000`."""

from pathlib import Path

from dotenv import load_dotenv


SERVICE_ROOT = Path(__file__).resolve().parent
load_dotenv(SERVICE_ROOT.parent.parent / ".env.local", override=False)
load_dotenv(SERVICE_ROOT / ".env", override=False)

from mindtrace_kb.api import create_app  # noqa: E402


app = create_app()
