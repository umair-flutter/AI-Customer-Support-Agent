from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # Core
    environment: str = "development"
    database_url: str = "postgresql://postgres:postgres@localhost:5432/support"
    public_api_url: str = "http://localhost:8000"
    dashboard_url: str = "http://localhost:3000"
    cors_dashboard_origins: str = "http://localhost:3000"

    # Supabase auth
    supabase_url: str = ""
    supabase_jwt_secret: str = ""          # legacy HS256 secret (Project Settings → API → JWT secret)
    supabase_service_role_key: str = ""    # optional: used to send team invite emails
    platform_admin_emails: str = ""        # comma separated; may create unlimited workspaces
    allow_self_signup: bool = True         # any logged-in user may create their first workspace
    dev_auth_bypass_email: str = ""        # DEV ONLY: accept "Bearer dev" as this email

    # LLM
    llm_provider: str = "openai"           # openai | anthropic
    openai_api_key: str = ""
    openai_chat_model: str = "gpt-4.1-mini"
    # Optional: any OpenAI-compatible API, e.g. Google Gemini's free tier
    # https://generativelanguage.googleapis.com/v1beta/openai/  (empty = api.openai.com)
    openai_base_url: str = ""
    anthropic_api_key: str = ""
    anthropic_model: str = "claude-sonnet-5-5"
    embedding_model: str = "text-embedding-3-small"
    embedding_dims: int = 1536
    llm_max_output_tokens: int = 700
    llm_timeout_seconds: float = 45.0

    # RAG
    chunk_tokens: int = 800
    chunk_overlap: int = 100
    top_k: int = 5
    history_turns: int = 6

    # Limits / security
    rate_limit_per_minute: int = 20        # per session + IP
    max_message_chars: int = 2000
    max_upload_mb: int = 25
    crawl_max_pages: int = 50
    upload_dir: str = "./data/uploads"

    # Email (SMTP) for handoff alerts
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from: str = "Support Bot <bot@example.com>"
    smtp_starttls: bool = True

    # Agency / operations
    agency_name: str = "Support AI"        # shown in report + quota emails
    agency_contact_email: str = ""         # where clients reply about plans/billing; also cc'd on quota alerts
    sentry_dsn: str = ""                   # optional: error monitoring (https://sentry.io, free tier)
    run_migrations: bool = True            # apply supabase/migrations/*.sql on startup

    @property
    def platform_admins(self) -> set[str]:
        return {e.strip().lower() for e in self.platform_admin_emails.split(",") if e.strip()}

    @property
    def dashboard_origins(self) -> list[str]:
        return [o.strip() for o in self.cors_dashboard_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
