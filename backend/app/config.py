from decimal import Decimal
from functools import lru_cache
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_ENV = Path(__file__).resolve().parents[2] / ".env"

class Settings(BaseSettings):
    app_name: str = "Ariva AI"; app_env: str = "development"; app_port: int = 8000
    supabase_url: str | None = None; supabase_publishable_key: str | None = None; supabase_service_role_key: str | None = None
    supabase_storage_bucket: str = "medical-documents"; llm_provider: str = "ollama_cloud"; llm_api_key: str | None = None
    llm_base_url: str = "https://ollama.com"; llm_model: str = "glm-5.3-flash"; llm_timeout_seconds: float = 60; llm_max_retries: int = 2
    llm_max_tool_iterations: int = 8; llm_temperature: float = 0.2; default_currency: str = "INR"
    gemini_api_key: str | None = None; gemini_base_url: str = "https://generativelanguage.googleapis.com/v1beta"; gemini_model: str = "gemini-3.5-flash-lite"
    agency_coordination_fee: Decimal = Decimal("50000"); max_upload_size_mb: int = 20; demo_mode: bool = True
    model_config = SettingsConfigDict(env_file=ROOT_ENV, extra="ignore")

@lru_cache
def get_settings() -> Settings: return Settings()
