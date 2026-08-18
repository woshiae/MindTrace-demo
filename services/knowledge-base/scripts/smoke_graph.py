"""Build one real Qwen-backed grounded graph from a persisted source."""

from __future__ import annotations

import argparse
import asyncio
import json
from dataclasses import replace
from pathlib import Path

from dotenv import load_dotenv

from mindtrace_kb.graph_repository import GraphRepository
from mindtrace_kb.graph_service import GraphBuildService
from mindtrace_kb.settings import get_settings
from vendor.notebooklm_lite.backend.infrastructure.repositories.seekdb_repository import (
    SeekDBRepository,
)


async def run(source_id: str, data_dir: Path) -> None:
    service_root = Path(__file__).resolve().parents[1]
    load_dotenv(service_root.parent.parent / ".env.local", override=False)
    load_dotenv(service_root / ".env", override=False)
    settings = replace(get_settings(), data_dir=data_dir.resolve())
    settings.ensure_directories()
    source_repository = SeekDBRepository(
        settings.database_path,
        allow_sqlite_vector_fallback=settings.allow_sqlite_fallback,
    )
    graph_repository = GraphRepository(settings.database_path)
    service = GraphBuildService(source_repository, graph_repository, settings)
    try:
        if not service.available:
            raise RuntimeError("DASHSCOPE_API_KEY is not configured")
        job = service.create_job([source_id])
        await service.run_job(job["job_id"], job["graph_id"], [source_id])
        job_result = graph_repository.get_job(job["job_id"])
        graph = graph_repository.get_graph(job["graph_id"])
        print(
            json.dumps(
                {
                    "job": job_result,
                    "graph_id": job["graph_id"],
                    "counts": graph.get("counts") if graph else None,
                    "sample_nodes": graph.get("nodes", [])[:3] if graph else [],
                    "sample_edges": graph.get("edges", [])[:3] if graph else [],
                },
                ensure_ascii=False,
                indent=2,
                default=str,
            )
        )
    finally:
        await source_repository.close()
        graph_repository.close()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("source_id")
    parser.add_argument("--data-dir", type=Path, default=Path("data"))
    args = parser.parse_args()
    asyncio.run(run(args.source_id, args.data_dir))


if __name__ == "__main__":
    main()
