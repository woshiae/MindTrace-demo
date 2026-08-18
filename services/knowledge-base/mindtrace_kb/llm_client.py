"""Docling-Graph client for DashScope's OpenAI-compatible Qwen endpoint."""

from __future__ import annotations

from typing import Any, Literal, Mapping


class QwenJsonClient:
    """Thin adaptation of Docling-Graph's custom LiteLLM client example."""

    def __init__(
        self,
        model: str,
        base_url: str,
        api_key: str,
        timeout_seconds: int = 180,
        max_tokens: int = 6000,
    ) -> None:
        self.model = model
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.timeout_seconds = timeout_seconds
        self.max_tokens = max_tokens
        self.last_call_diagnostics: dict[str, Any] = {}

    def get_json_response(
        self,
        prompt: str | Mapping[str, str],
        schema_json: str,
        structured_output: bool = True,
        response_top_level: Literal["object", "array"] = "object",
        response_schema_name: str = "extraction_result",
    ) -> dict[str, Any] | list[Any]:
        import litellm
        from docling_graph.exceptions import ClientError
        from docling_graph.llm_clients.response_handler import ResponseHandler

        self.last_call_diagnostics = {
            "structured_attempted": structured_output,
            "structured_failed": structured_output,
            "fallback_used": not structured_output,
            "response_top_level": response_top_level,
            "response_schema_name": response_schema_name,
        }
        if structured_output:
            raise ClientError(
                "Qwen uses Docling-Graph's legacy prompt-schema mode.",
                details={"model": self.model, "response_schema_name": response_schema_name},
            )

        request: dict[str, Any] = {
            "model": self.model,
            "messages": self._messages(prompt),
            "api_base": self.base_url,
            "api_key": self.api_key,
            "temperature": 0.1,
            "max_tokens": self.max_tokens,
            "timeout": self.timeout_seconds,
            "response_format": {"type": "json_object"},
            "extra_body": {"enable_thinking": False},
        }
        try:
            response = litellm.completion(**request)
        except Exception as exc:
            self.last_call_diagnostics.update(
                {
                    "error_type": type(exc).__name__,
                    "error": str(exc),
                }
            )
            raise ClientError(
                f"Qwen LiteLLM call failed: {type(exc).__name__}",
                details={
                    "model": self.model,
                    "api_base": self.base_url,
                    "error": str(exc),
                },
                cause=exc,
            ) from exc

        choices = response.get("choices", [])
        if not choices:
            raise ClientError("Qwen response did not contain choices.")
        choice = choices[0]
        content = choice.get("message", {}).get("content") or ""
        self.last_call_diagnostics["raw_response"] = content
        parsed = ResponseHandler.parse_json_response(
            content,
            client_name=self.__class__.__name__,
            aggressive_clean=False,
            truncated=choice.get("finish_reason") == "length",
            max_tokens=self.max_tokens,
        )
        self.last_call_diagnostics["parsed_json"] = parsed
        return parsed

    @staticmethod
    def _messages(prompt: str | Mapping[str, str]) -> list[dict[str, str]]:
        knowledge_guardrail = (
            "MindTrace only extracts knowledge contained in the source. Never infer user mastery, "
            "ability, interests, achievements, or career fitness. Every concept and relationship "
            "must be grounded in the supplied document."
        )
        if isinstance(prompt, Mapping):
            system = prompt.get("system", "")
            user = prompt.get("user", "")
            return [
                {"role": "system", "content": f"{knowledge_guardrail}\n\n{system}".strip()},
                {"role": "user", "content": user},
            ]
        return [
            {"role": "system", "content": knowledge_guardrail},
            {"role": "user", "content": prompt},
        ]
