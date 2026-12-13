"""Provider for any server speaking the OpenAI chat-completions protocol.

Covers LM Studio, llama.cpp server, Ollama's /v1 endpoint, vLLM, and
external hosted APIs. Uses only the standard library (no SDK dependency).
"""

from __future__ import annotations

import json
import urllib.error
import urllib.request
from typing import Any, Iterator

from .base import AIProvider, ChatResult, ProviderError

CONNECT_TIMEOUT = 5      # seconds, for model listing / health checks
CHAT_TIMEOUT = 300       # local models on a laptop CPU can be slow


class OpenAICompatibleProvider(AIProvider):
    kind = "openai_compatible"

    def _open(self, method: str, path: str, body: dict | None, timeout: float, accept: str = "application/json"):
        url = self.config.base_url.rstrip("/") + path
        headers = {"Content-Type": "application/json", "Accept": accept}
        key = self.config.api_key()
        if key:
            headers["Authorization"] = f"Bearer {key}"
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            return urllib.request.urlopen(req, timeout=timeout)
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", "replace")[:300]
            raise ProviderError(f"{self.config.name}: HTTP {exc.code} {detail}") from exc
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            reason = getattr(exc, "reason", exc)
            raise ProviderError(f"{self.config.name} is unreachable at {url} ({reason})") from exc

    def _request(self, method: str, path: str, body: dict | None, timeout: float) -> Any:
        try:
            with self._open(method, path, body, timeout) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except (TimeoutError, OSError) as exc:  # read timed out after connecting
            raise ProviderError(f"{self.config.name}: no response from server ({exc})") from exc
        except json.JSONDecodeError as exc:
            raise ProviderError(f"{self.config.name}: response was not JSON") from exc

    def list_models(self) -> list[str]:
        payload = self._request("GET", "/models", None, CONNECT_TIMEOUT)
        return [m.get("id", "") for m in payload.get("data", []) if m.get("id")]

    def resolve_model(self, model: str) -> str:
        """Explicit model > provider default > first model the server offers."""
        if model:
            return model
        if self.config.default_model:
            return self.config.default_model
        models = self.list_models()
        if not models:
            raise ProviderError(f"{self.config.name} has no model loaded")
        return models[0]

    def chat(
        self, messages: list[dict[str, str]], model: str = "", temperature: float = 0.7
    ) -> ChatResult:
        chosen = self.resolve_model(model)
        payload = self._request(
            "POST",
            "/chat/completions",
            {"model": chosen, "messages": messages, "temperature": temperature, "stream": False},
            CHAT_TIMEOUT,
        )
        try:
            content = payload["choices"][0]["message"]["content"]
        except (KeyError, IndexError, TypeError) as exc:
            raise ProviderError(f"{self.config.name}: unexpected response shape") from exc
        return ChatResult(content=content or "", model=payload.get("model", chosen))

    def stream(
        self, messages: list[dict[str, str]], model: str = "", temperature: float = 0.7
    ) -> tuple[str, Iterator[str]]:
        """Stream a reply using the server-sent-events form of chat completions."""
        chosen = self.resolve_model(model)
        resp = self._open(
            "POST",
            "/chat/completions",
            {"model": chosen, "messages": messages, "temperature": temperature, "stream": True},
            CHAT_TIMEOUT,
            accept="text/event-stream",
        )
        return chosen, self._iter_sse(resp)

    def _iter_sse(self, resp) -> Iterator[str]:
        with resp:
            try:
                for raw in resp:
                    line = raw.decode("utf-8", "replace").strip()
                    if not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if data == "[DONE]":
                        return
                    try:
                        event = json.loads(data)
                    except json.JSONDecodeError:
                        continue
                    if event.get("error"):
                        raise ProviderError(f"{self.config.name}: {event['error']}")
                    for choice in event.get("choices") or []:
                        piece = (choice.get("delta") or {}).get("content")
                        if piece:
                            yield piece
            except (TimeoutError, OSError) as exc:
                raise ProviderError(f"{self.config.name}: connection lost while streaming ({exc})") from exc
