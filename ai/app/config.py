"""Runtime configuration for the RAG service."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from dotenv import load_dotenv
from pydantic import field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
SEED_DIR = DATA_DIR / "seed"
DOCUMENTS_DIR = DATA_DIR / "documents"
INDEX_DIR = DATA_DIR / "index"

load_dotenv(BASE_DIR / ".env")


class Settings(BaseSettings):
    """Environment-backed settings.

    Model credentials are intentionally optional. With them blank the service
    runs in retrieval-only mode: ingestion, indexing, search and citation all
    work; only the written answer is withheld.
    """

    model_config = SettingsConfigDict(
        env_file=str(BASE_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
        protected_namespaces=(),
    )

    # Model provider (OpenAI-compatible)
    model_api_base: str = ""
    model_api_key: str = ""
    model_name: str = ""
    embedding_model: str = ""
    embedding_dimensions: int | None = None

    # Alternate names for the same four settings, for providers whose own
    # tooling exports credentials under their own names (this project was set
    # up against an Azure AI Foundry resource, hence the Azure-flavoured
    # names). Whichever of a pair is non-empty wins; see `_apply_aliases`.
    ai_url: str = ""
    ai_key: str = ""
    llm_model: str = ""
    azure_chat_deployment: str = ""
    azure_api_version: str = ""
    llm_model_version: str = ""

    # Service
    ai_host: str = "127.0.0.1"
    ai_port: int = 8000
    ai_service_token: str = ""
    ai_service_api_key: str = ""
    log_level: str = "info"

    # Retrieval
    chunk_size: int = 750
    chunk_overlap: int = 140
    top_k: int = 6
    candidate_k: int = 24
    min_score: float = 0.02
    max_context_chars: int = 9000
    request_timeout: float = 90.0

    # Generation
    temperature: float = 0.1
    max_output_tokens: int = 1200
    seed_on_startup: bool = True

    @field_validator("embedding_dimensions", mode="before")
    @classmethod
    def _blank_is_unset(cls, value: object) -> object:
        # A commented-out or empty .env entry means "let the provider decide".
        if isinstance(value, str) and not value.strip():
            return None
        return value

    @model_validator(mode="after")
    def _apply_aliases(self) -> "Settings":
        """Fold the alternate credential names into the canonical fields.

        The canonical field wins if both are set; otherwise the first
        non-empty alias wins. This keeps every other module reading only
        `model_api_base` / `model_api_key` / `model_name` / `embedding_model`
        / `ai_service_token`, regardless of which naming scheme populated .env.
        """
        self.model_api_base = self.model_api_base.strip() or self.ai_url.strip()
        self.model_api_key = self.model_api_key.strip() or self.ai_key.strip()
        self.model_name = (
            self.model_name.strip()
            or self.azure_chat_deployment.strip()
            or self.llm_model.strip()
        )
        self.azure_api_version = self.azure_api_version.strip() or self.llm_model_version.strip()
        self.ai_service_token = self.ai_service_token.strip() or self.ai_service_api_key.strip()
        return self

    @property
    def api_base(self) -> str:
        return self.model_api_base.strip().rstrip("/")

    @property
    def is_azure(self) -> bool:
        """Whether the configured provider is an Azure OpenAI / AI Foundry endpoint.

        Azure's endpoints accept an `api-key` header instead of (or alongside)
        `Authorization: Bearer`, and some deployments still require an
        `api-version` query parameter even on the newer OpenAI-compatible
        `/openai/v1` surface — `provider.py` branches on this.
        """
        return ".azure.com" in self.api_base.lower()

    @property
    def chat_ready(self) -> bool:
        """True when a chat completion can actually be requested."""
        return bool(self.api_base and self.model_api_key.strip() and self.model_name.strip())

    @property
    def embeddings_ready(self) -> bool:
        """True when dense vectors can be produced for hybrid search."""
        return bool(self.api_base and self.model_api_key.strip() and self.embedding_model.strip())

    def missing_model_fields(self) -> list[str]:
        missing: list[str] = []
        if not self.api_base:
            missing.append("MODEL_API_BASE")
        if not self.model_api_key.strip():
            missing.append("MODEL_API_KEY")
        if not self.model_name.strip():
            missing.append("MODEL_NAME")
        return missing


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()


def ensure_dirs() -> None:
    for directory in (DATA_DIR, SEED_DIR, DOCUMENTS_DIR, INDEX_DIR):
        directory.mkdir(parents=True, exist_ok=True)
