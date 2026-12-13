"""The provider contract every AI backend implements.

The rest of the application only talks to `AIProvider`; it never knows
which server or model is behind it.
"""

from __future__ import annotations

import os
from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Any, Iterator


class ProviderError(Exception):
    """Raised when a provider is unreachable or returns an unusable response."""


@dataclass
class ProviderConfig:
    id: int | None
    name: str
    kind: str
    base_url: str
    api_key_env: str = ""
    default_model: str = ""

    @classmethod
    def from_row(cls, row: dict[str, Any]) -> "ProviderConfig":
        return cls(
            id=row.get("id"),
            name=row["name"],
            kind=row["kind"],
            base_url=row["base_url"],
            api_key_env=row.get("api_key_env") or "",
            default_model=row.get("default_model") or "",
        )

    def api_key(self) -> str | None:
        """Read the key from the environment at call time; never persisted."""
        return os.environ.get(self.api_key_env) if self.api_key_env else None


@dataclass
class ChatResult:
    content: str
    model: str


class AIProvider(ABC):
    kind: str = "abstract"

    def __init__(self, config: ProviderConfig):
        self.config = config

    @abstractmethod
    def list_models(self) -> list[str]:
        """Return the model ids the server currently offers."""

    @abstractmethod
    def chat(
        self, messages: list[dict[str, str]], model: str = "", temperature: float = 0.7
    ) -> ChatResult:
        """Send an OpenAI-style message list and return the assistant reply."""

    def stream(
        self, messages: list[dict[str, str]], model: str = "", temperature: float = 0.7
    ) -> tuple[str, Iterator[str]]:
        """Return (model_id, iterator of text pieces).

        Connection errors must be raised here, before the iterator is returned,
        so callers can report them cleanly. The default implementation falls
        back to `chat` and yields the whole reply as one piece.
        """
        result = self.chat(messages, model=model, temperature=temperature)
        return result.model, iter([result.content])

    def health(self) -> dict[str, Any]:
        try:
            models = self.list_models()
            return {"ok": True, "models": models}
        except ProviderError as exc:
            return {"ok": False, "error": str(exc), "models": []}
