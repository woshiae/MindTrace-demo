from __future__ import annotations

import litellm
import pytest

from docling_graph.exceptions import ClientError

from mindtrace_kb.llm_client import QwenJsonClient


def test_qwen_client_matches_docling_graph_protocol(monkeypatch: pytest.MonkeyPatch) -> None:
    captured: dict = {}

    def fake_completion(**request):
        captured.update(request)
        return {
            "choices": [
                {
                    "message": {"content": '{"concepts": []}'},
                    "finish_reason": "stop",
                }
            ]
        }

    monkeypatch.setattr(litellm, "completion", fake_completion)
    client = QwenJsonClient("openai/qwen-test", "https://example.test/v1", "secret")

    with pytest.raises(ClientError):
        client.get_json_response("prompt", "{}", structured_output=True)

    result = client.get_json_response(
        {"system": "schema is embedded", "user": "document"},
        "{}",
        structured_output=False,
        response_top_level="object",
        response_schema_name="direct_extraction",
    )

    assert result == {"concepts": []}
    assert captured["response_format"] == {"type": "json_object"}
    assert captured["extra_body"] == {"enable_thinking": False}
    assert client.last_call_diagnostics["response_schema_name"] == "direct_extraction"
