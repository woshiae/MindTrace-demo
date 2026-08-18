"""Grounded source ingestion built on NotebookLM-Lite and Docling-Graph."""

from __future__ import annotations

import asyncio
import hashlib
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable

from vendor.notebooklm_lite.backend.domain.source import (
    KnowledgeChunk,
    KnowledgeSource,
    SourceKind,
    SourceStatus,
    utc_now,
)


def _safe_filename(filename: str) -> str:
    name = Path(filename or "upload.pdf").name.strip() or "upload.pdf"
    name = re.sub(r"[<>:\"/\\|?*\x00-\x1f]", "_", name)
    return name[:180]


@dataclass(frozen=True)
class ParsedSource:
    markdown: str
    docling_json: str
    chunks: list[str]
    chunk_metadata: list[dict[str, Any]]
    page_count: int


class GroundedSourceService:
    """Persist one source plus Docling's page/bbox-aware chunks.

    NotebookLM-Lite supplies the source/chunk domain and repository. Docling-Graph
    supplies conversion and HybridChunker metadata. This class only joins the two.
    """

    def __init__(
        self,
        repository: Any,
        uploads_dir: Path,
        artifacts_dir: Path,
        max_upload_bytes: int,
        embedding_provider: Any | None = None,
        processor_factory: Callable[[], Any] | None = None,
    ) -> None:
        self.repository = repository
        self.uploads_dir = uploads_dir
        self.artifacts_dir = artifacts_dir
        self.max_upload_bytes = max_upload_bytes
        self.embedding_provider = embedding_provider
        self.processor_factory = processor_factory or self._default_processor

    @staticmethod
    def _default_processor() -> Any:
        from .docling_runtime import configure_docling_artifacts

        configure_docling_artifacts()
        from docling_graph.core.extractors.document_processor import DocumentProcessor

        return DocumentProcessor(
            docling_config="ocr",
            chunker_config={
                "tokenizer_name": "tiktoken",
                "chunk_max_tokens": 512,
                "merge_peers": True,
            },
            llm_input_format="doclang",
        )

    async def ingest_pdf(
        self,
        filename: str,
        data: bytes,
        mime_type: str | None = "application/pdf",
        metadata: dict[str, Any] | None = None,
    ) -> KnowledgeSource:
        safe_name = _safe_filename(filename)
        if Path(safe_name).suffix.lower() != ".pdf":
            raise ValueError("KB-01 currently accepts PDF files only.")
        if not data:
            raise ValueError("Uploaded PDF is empty.")
        if len(data) > self.max_upload_bytes:
            raise ValueError(
                f"Uploaded PDF exceeds the {self.max_upload_bytes // (1024 * 1024)} MB limit."
            )

        content_hash = hashlib.sha256(data).hexdigest()
        duplicate = await self._find_duplicate(content_hash)
        if duplicate is not None:
            return duplicate

        storage_dir = self.uploads_dir / content_hash
        storage_dir.mkdir(parents=True, exist_ok=True)
        file_path = storage_dir / safe_name
        if not file_path.exists():
            file_path.write_bytes(data)

        source = KnowledgeSource(
            kind=SourceKind.FILE,
            title=safe_name,
            filename=safe_name,
            mime_type=mime_type or "application/pdf",
            file_path=str(file_path),
            metadata={
                **(metadata or {}),
                "content_hash": content_hash,
                "storage_path": str(file_path),
                "parser": "docling-graph",
            },
        )
        await self.repository.save_source(source)

        try:
            parsed = await asyncio.to_thread(self._parse_pdf, file_path)
            artifact_dir = self.artifacts_dir / source.id
            artifact_dir.mkdir(parents=True, exist_ok=True)
            docling_json_path = artifact_dir / "document.docling.json"
            markdown_path = artifact_dir / "document.md"
            docling_json_path.write_text(parsed.docling_json, encoding="utf-8")
            markdown_path.write_text(parsed.markdown, encoding="utf-8")

            chunks = self._knowledge_chunks(source, parsed)
            if self.embedding_provider is not None and chunks:
                embeddings = await self.embedding_provider.embed(
                    [chunk.content for chunk in chunks]
                )
                if len(embeddings) != len(chunks):
                    raise RuntimeError("Embedding provider returned an unexpected batch size.")
                for chunk, embedding in zip(chunks, embeddings, strict=True):
                    chunk.embedding = embedding

            source.text = parsed.markdown
            source.char_count = len(parsed.markdown)
            source.chunk_count = len(chunks)
            source.metadata.update(
                {
                    "page_count": parsed.page_count,
                    "docling_json_path": str(docling_json_path),
                    "markdown_path": str(markdown_path),
                    "chunker": "docling-graph/HybridChunker",
                    "chunk_size_tokens": 512,
                    "chunk_serialization": "doclang",
                    "chunk_tokenizer": "tiktoken/cl100k_base",
                }
            )
            source.updated_at = utc_now()
            await self.repository.save_source(source)
            await self.repository.save_chunks(source.id, chunks)
            source.status = SourceStatus.READY
            source.updated_at = utc_now()
            await self.repository.save_source(source)
            return source
        except Exception as exc:
            source.status = SourceStatus.ERROR
            source.error = str(exc)
            source.updated_at = utc_now()
            await self.repository.save_source(source)
            raise

    async def _find_duplicate(self, content_hash: str) -> KnowledgeSource | None:
        for source in await self.repository.list_sources():
            if (
                source.metadata.get("content_hash") == content_hash
                and source.status == SourceStatus.READY
            ):
                return source
        return None

    def _parse_pdf(self, file_path: Path) -> ParsedSource:
        processor = self.processor_factory()
        try:
            document = processor.convert_to_docling_doc(str(file_path))
            chunks, metadata = processor.extract_chunks_with_metadata(document)
            markdown = document.export_to_markdown()
            if not markdown.strip():
                raise RuntimeError("Docling did not extract readable text from the PDF.")
            page_count = len(getattr(document, "pages", {}) or {})
            return ParsedSource(
                markdown=markdown,
                docling_json=document.model_dump_json(indent=2),
                chunks=chunks,
                chunk_metadata=metadata,
                page_count=page_count,
            )
        finally:
            cleanup = getattr(processor, "cleanup", None)
            if callable(cleanup):
                cleanup(collect=False)

    @staticmethod
    def _knowledge_chunks(
        source: KnowledgeSource, parsed: ParsedSource
    ) -> list[KnowledgeChunk]:
        chunks: list[KnowledgeChunk] = []
        for index, (text, metadata) in enumerate(
            zip(parsed.chunks, parsed.chunk_metadata, strict=True)
        ):
            pages = [int(page) for page in metadata.get("page_numbers", [])]
            chunks.append(
                KnowledgeChunk(
                    id=f"{source.id}_chunk_{index:05d}",
                    source_id=source.id,
                    content=text,
                    chunk_index=index,
                    metadata={
                        "source_id": source.id,
                        "source_title": source.title,
                        "filename": source.filename,
                        "chunk_index": index,
                        "page_numbers": pages,
                        "page_start": min(pages) if pages else None,
                        "page_end": max(pages) if pages else None,
                        "doc_item_refs": metadata.get("doc_item_refs", []),
                        "item_geometry": metadata.get("item_geometry", []),
                        "headings": metadata.get("headings", []),
                        "token_count": metadata.get("token_count"),
                        "text_hash": metadata.get("text_hash"),
                        "char_length": metadata.get("char_length", len(text)),
                        "resplit_of": metadata.get("resplit_of"),
                        "parser": "docling-graph",
                        "chunker": "HybridChunker",
                    },
                )
            )
        return chunks

    async def list_sources(self) -> list[KnowledgeSource]:
        return await self.repository.list_sources()

    async def get_source(self, source_id: str) -> KnowledgeSource | None:
        return await self.repository.get_source(source_id)

    async def get_chunk(self, source_id: str, chunk_id: str) -> KnowledgeChunk | None:
        chunks = await self.repository.get_chunks(source_id)
        return next((chunk for chunk in chunks if chunk.id == chunk_id), None)

    async def search(
        self, query: str, source_ids: list[str] | None = None, top_k: int = 5
    ) -> list[dict[str, Any]]:
        query_embedding = None
        if self.embedding_provider is not None:
            query_embedding = await self.embedding_provider.embed(query)
        results = await self.repository.search_chunks(
            query=query,
            source_ids=source_ids,
            top_k=max(1, min(top_k, 20)),
            query_embedding=query_embedding,
        )
        for item in results:
            if not item.get("backend"):
                item["backend"] = (
                    "sqlite_hybrid" if query_embedding is not None else "sqlite_bm25"
                )
        return results
