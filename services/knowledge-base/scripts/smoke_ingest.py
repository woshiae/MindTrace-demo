"""Run a real Docling ingestion and local retrieval smoke test."""

from __future__ import annotations

import argparse
import asyncio
import json
from pathlib import Path

from mindtrace_kb.source_service import GroundedSourceService
from vendor.notebooklm_lite.backend.infrastructure.repositories.seekdb_repository import (
    SeekDBRepository,
)


async def run(pdf_path: Path, data_dir: Path, query: str) -> None:
    data_dir.mkdir(parents=True, exist_ok=True)
    repository = SeekDBRepository(
        data_dir / "mindtrace.db",
        native_chunk_index=None,
        allow_sqlite_vector_fallback=True,
    )
    service = GroundedSourceService(
        repository=repository,
        uploads_dir=data_dir / "uploads",
        artifacts_dir=data_dir / "artifacts",
        max_upload_bytes=50 * 1024 * 1024,
    )
    try:
        source = await service.ingest_pdf(pdf_path.name, pdf_path.read_bytes())
        hits = await service.search(query, [source.id], top_k=3)
        top_hit = hits[0]["chunk"] if hits else None
        print(
            json.dumps(
                {
                    "source_id": source.id,
                    "status": source.status.value,
                    "pages": source.metadata.get("page_count"),
                    "chunks": source.chunk_count,
                    "characters": source.char_count,
                    "query": query,
                    "hit_count": len(hits),
                    "top_hit": top_hit.content if top_hit else None,
                    "top_hit_metadata": top_hit.metadata if top_hit else None,
                    "retrieval_backend": hits[0].get("backend") if hits else None,
                },
                ensure_ascii=False,
                indent=2,
            )
        )
    finally:
        await repository.close()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("pdf", type=Path)
    parser.add_argument("--data-dir", type=Path, default=Path("data/smoke"))
    parser.add_argument("--query", default="knowledge graph")
    args = parser.parse_args()
    asyncio.run(run(args.pdf.resolve(), args.data_dir.resolve(), args.query))


if __name__ == "__main__":
    main()
