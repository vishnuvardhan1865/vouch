"""
Vouch Configuration Module (backend/config.py)
-----------------------------------------------
Loads environment variables from .env with fallback defaults.
All verification thresholds and system constraints live here
so they can be tuned without modifying core application code.
"""

import os
from pathlib import Path
from dotenv import load_dotenv

# Base directory paths
BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(dotenv_path=BASE_DIR / ".env")

# Application Identity
APP_NAME: str = os.getenv("APP_NAME", "Vouch")
TAGLINE: str = "A second opinion on any AI's answer."
FOOTER_NOTICE: str = "Vouch gives warnings, not verdicts."
HOST: str = os.getenv("HOST", "127.0.0.1")
PORT: int = int(os.getenv("PORT", "8000"))
DEBUG: bool = os.getenv("DEBUG", "true").lower() in ("true", "1", "yes")

# Mock Mode: allows running the entire UI and pipeline without API keys
MOCK_MODE: bool = os.getenv("MOCK_MODE", "true").lower() in ("true", "1", "yes")

# LLM Settings (Google Gemini)
GEMINI_API_KEY: str = os.getenv("GEMINI_API_KEY", "")
GEMINI_MODEL: str = os.getenv("GEMINI_MODEL", "gemini-3.5-flash")

# Search Provider Settings
# Options: "duckduckgo" (free, no API key needed) or "tavily"
SEARCH_PROVIDER: str = os.getenv("SEARCH_PROVIDER", "duckduckgo").lower()
TAVILY_API_KEY: str = os.getenv("TAVILY_API_KEY", "")

# Database Path
DATABASE_PATH: str = str(BASE_DIR / os.getenv("DATABASE_PATH", "vouch.db"))
SCHEMA_PATH: str = str(Path(__file__).resolve().parent / "schema.sql")

# Verification Thresholds (Tune these based on evaluation benchmarks)
MAX_INPUT_CHARS: int = int(os.getenv("MAX_INPUT_CHARS", "6000"))

# Threshold for CORRECT: evidence must support the claim across at least N distinct domains
MIN_SUPPORTING_DOMAINS: int = int(os.getenv("MIN_SUPPORTING_DOMAINS", "2"))

# Threshold for WRONG: evidence must contradict the claim across at least N distinct domains
MIN_CONTRADICTING_DOMAINS: int = int(os.getenv("MIN_CONTRADICTING_DOMAINS", "2"))

# Self-consistency runs: number of times to ask model independently
CONSISTENCY_RUNS: int = int(os.getenv("CONSISTENCY_RUNS", "3"))

# Maximum duration (in seconds) to spend verifying an individual claim
CLAIM_TIMEOUT_SECONDS: float = float(os.getenv("CLAIM_TIMEOUT_SECONDS", "14.0"))

# Cache validity period (in days)
CACHE_TTL_DAYS: int = int(os.getenv("CACHE_TTL_DAYS", "7"))

# Additional configuration

# Maximum number of evidence snippets to fetch per claim (affects latency)
EVIDENCE_MAX_RESULTS: int = int(os.getenv("EVIDENCE_MAX_RESULTS", "5"))

# LLM provider selection: "gemini" (default) or "openai"
LLM_PROVIDER: str = os.getenv("LLM_PROVIDER", "gemini").lower()

# OpenAI settings (used when LLM_PROVIDER == "openai")
OPENAI_API_KEY: str = os.getenv("OPENAI_API_KEY", "")
OPENAI_MODEL: str = os.getenv("OPENAI_MODEL", "gpt-3.5-turbo")
OPENAI_BASE_URL: str = os.getenv("OPENAI_BASE_URL", "https://api.openai.com/v1")
