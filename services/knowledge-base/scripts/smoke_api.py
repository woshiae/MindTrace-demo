"""Read persisted KB data through the public FastAPI surface."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from fastapi.testclient import TestClient

from mindtrace_kb.api import create_app
from mindtrace_kb.settings import Settings


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("source_id")
    parser.add_argument("--data-dir", type=Path, default=Path("data"))
    parser.add_argument("--query", default="需求分析")
    args = parser.parse_args()
    root = args.data_dir.resolve()
    settings = Settings(
        data_dir=root,
        max_upload_bytes=50 * 1024 * 1024,
        allow_sqlite_fallback=True,
        text_model="openai/qwen-plus",
        text_base_url="https://dashscope.aliyuncs.com/compatible-mode/v1",
        dashscope_api_key="",
        embedding_model="",
        embedding_base_url="",
        cors_origins=("http://localhost:3000",),
    )
    with TestClient(create_app(settings)) as client:
        source = client.get(f"/api/sources/{args.source_id}")
        search = client.post(
            "/api/search",
            json={"query": args.query, "source_ids": [args.source_id], "top_k": 3},
        )
        source.raise_for_status()
        search.raise_for_status()
        source_body = source.json()
        search_body = search.json()
        first = search_body["results"][0] if search_body["results"] else None
        chunk_status = None
        content_status = client.get(f"/api/sources/{args.source_id}/content").status_code
        if first is not None:
            chunk_id = first["chunk"]["id"]
            chunk_status = client.get(
                f"/api/sources/{args.source_id}/chunks/{chunk_id}"
            ).status_code
        print(
            json.dumps(
                {
                    "source_status": source.status_code,
                    "source_state": source_body["status"],
                    "content_status": content_status,
                    "search_status": search.status_code,
                    "hit_count": len(search_body["results"]),
                    "backend": first["backend"] if first else None,
                    "page_start": first["chunk"]["metadata"].get("page_start")
                    if first
                    else None,
                    "bbox_count": len(
                        first["chunk"]["metadata"].get("item_geometry", [])
                    )
                    if first
                    else 0,
                    "chunk_status": chunk_status,
                },
                ensure_ascii=False,
                indent=2,
            )
        )


if __name__ == "__main__":
    main()
