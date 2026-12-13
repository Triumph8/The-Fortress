"""Provider registry: maps a provider `kind` to its implementation.

To add a new backend (e.g. a native llama.cpp binding), subclass
`AIProvider` and call `register_kind`.
"""

from __future__ import annotations

from typing import Any

from .base import AIProvider, ChatResult, ProviderConfig, ProviderError
from .openai_compatible import OpenAICompatibleProvider

PROVIDER_KINDS: dict[str, dict[str, Any]] = {}


def register_kind(kind: str, cls: type[AIProvider], label: str, default_base_url: str,
                  local: bool, needs_key: bool = False) -> None:
    PROVIDER_KINDS[kind] = {
        "cls": cls,
        "label": label,
        "default_base_url": default_base_url,
        "local": local,
        "needs_key": needs_key,
    }


register_kind("lmstudio", OpenAICompatibleProvider, "LM Studio", "http://localhost:1234/v1", local=True)
register_kind("openai_compatible", OpenAICompatibleProvider, "Local OpenAI-compatible server",
              "http://localhost:8080/v1", local=True)
register_kind("external", OpenAICompatibleProvider, "External provider (optional)",
              "https://api.example.com/v1", local=False, needs_key=True)


def build_provider(row: dict[str, Any]) -> AIProvider:
    spec = PROVIDER_KINDS.get(row["kind"])
    if spec is None:
        raise ProviderError(f"Unknown provider kind: {row['kind']}")
    return spec["cls"](ProviderConfig.from_row(row))


def describe_kinds() -> list[dict[str, Any]]:
    return [{"kind": k, **{f: v for f, v in s.items() if f != "cls"}} for k, s in PROVIDER_KINDS.items()]


__all__ = [
    "AIProvider", "ChatResult", "ProviderConfig", "ProviderError",
    "PROVIDER_KINDS", "register_kind", "build_provider", "describe_kinds",
]
