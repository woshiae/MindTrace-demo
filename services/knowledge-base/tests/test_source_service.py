from __future__ import annotations

from pathlib import Path

import pytest

from mindtrace_kb.source_service import GroundedSourceService
from vendor.notebooklm_lite.backend.infrastructure.repositories.seekdb_repository import (
    SeekDBRepository,
)


class FakeDocument:
    pages = {1: object(), 2: object()}

    def export_to_markdown(self) -> str:
        return "# Learned index\n\nA learned index predicts a key position and corrects the error."

    def model_dump_json(self, indent: int = 2) -> str:
        return '{"schema_name":"DoclingDocument","pages":{"1":{},"2":{}}}'


class FakeProcessor:
    def convert_to_docling_doc(self, _: str) -> FakeDocument:
        return FakeDocument()

    def extract_chunks_with_metadata(self, _: FakeDocument):
        return (
            [
                "Learned index predicts a key position.",
                "Error correction finds the real position.",
            ],
            [
                {
                    "page_numbers": [1],
                    "token_count": 8,
                    "doc_item_refs": ["#/texts/1"],
                    "item_geometry": [
                        {
                            "ref": "#/texts/1",
                            "page_no": 1,
                            "bbox": [10, 20, 200, 60],
                        }
                    ],
                    "headings": ["Learned index"],
                    "text_hash": "hash-1",
                    "char_length": 38,
                    "resplit_of": None,
                },
                {
                    "page_numbers": [2],
                    "token_count": 9,
                    "doc_item_refs": ["#/texts/2"],
                    "item_geometry": [],
                    "headings": ["Error correction"],
                    "text_hash": "hash-2",
                    "char_length": 46,
                    "resplit_of": None,
                },
            ],
        )

    def cleanup(self, collect: bool = False) -> None:
        return None


@pytest.mark.asyncio
async def test_ingestion_deduplicates_and_survives_restart(tmp_path: Path) -> None:
    db_path = tmp_path / "mindtrace.db"
    repository = SeekDBRepository(
        db_path, native_chunk_index=None, allow_sqlite_vector_fallback=True
    )
    service = GroundedSourceService(
        repository=repository,
        uploads_dir=tmp_path / "uploads",
        artifacts_dir=tmp_path / "artifacts",
        max_upload_bytes=1024 * 1024,
        processor_factory=FakeProcessor,
    )

    first = await service.ingest_pdf("paper.pdf", b"%PDF-fake-learning-index")
    second = await service.ingest_pdf("paper-copy.pdf", b"%PDF-fake-learning-index")

    assert first.id == second.id
    assert first.status.value == "ready"
    assert first.chunk_count == 2
    assert Path(first.file_path).is_file()
    assert Path(first.metadata["docling_json_path"]).is_file()

    chunks = await repository.get_chunks(first.id)
    assert chunks[0].metadata["page_start"] == 1
    assert chunks[0].metadata["item_geometry"][0]["bbox"] == [10, 20, 200, 60]

    results = await service.search("predicts key position", [first.id], top_k=2)
    assert results
    assert results[0]["chunk"].source_id == first.id

    await repository.close()
    reopened = SeekDBRepository(
        db_path, native_chunk_index=None, allow_sqlite_vector_fallback=True
    )
    restored = await reopened.get_source(first.id)
    restored_chunks = await reopened.get_chunks(first.id)
    assert restored is not None and restored.status.value == "ready"
    assert len(restored_chunks) == 2
    await reopened.close()
