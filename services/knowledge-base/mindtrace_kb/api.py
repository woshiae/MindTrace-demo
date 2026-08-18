"""FastAPI surface for ingestion, retrieval, and incremental personal graphs."""

from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import BackgroundTasks, FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from vendor.notebooklm_lite.backend.config import ModelProfile, model_profile_identity
from vendor.notebooklm_lite.backend.infrastructure.llm_providers.litellm_provider import (
    LiteLLMProvider,
)
from vendor.notebooklm_lite.backend.infrastructure.repositories.seekdb_repository import (
    SeekDBRepository,
)

from .graph_repository import GraphRepository
from .graph_service import GraphBuildService
from .personal_graph_service import PERSONAL_GRAPH_ID
from .settings import Settings, get_settings
from .source_service import GroundedSourceService


class SearchRequest(BaseModel):
    query: str = Field(min_length=1, max_length=1000)
    source_ids: list[str] | None = None
    top_k: int = Field(default=5, ge=1, le=20)


class GraphBuildRequest(BaseModel):
    source_ids: list[str] = Field(min_length=1, max_length=1)
    mode: str = "initial"


class MergeCandidateDecision(BaseModel):
    action: str = Field(pattern="^(accept|reject)$")


def _source_info(source: Any, include_text: bool = False) -> dict[str, Any]:
    result = {
        "id": source.id,
        "kind": source.kind.value,
        "title": source.title,
        "filename": source.filename,
        "mime_type": source.mime_type,
        "status": source.status.value,
        "error": source.error,
        "chunk_count": source.chunk_count,
        "char_count": source.char_count,
        "metadata": source.metadata,
        "created_at": source.created_at,
        "updated_at": source.updated_at,
    }
    if include_text:
        result["text"] = source.text
    return result


def _optional_embedding_provider(settings: Settings) -> Any | None:
    if not settings.embedding_model or not settings.dashscope_api_key:
        return None
    return LiteLLMProvider(
        ModelProfile(
            model=settings.embedding_model,
            base_url=settings.embedding_base_url,
            api_key=settings.dashscope_api_key,
            adapter="openai_embedding",
        )
    )


def create_app(
    settings: Settings | None = None,
    processor_factory: Any | None = None,
) -> FastAPI:
    settings = settings or get_settings()
    embedding_provider = _optional_embedding_provider(settings)
    profile_id = None
    if embedding_provider is not None:
        profile_id = model_profile_identity(embedding_provider.profile)
    source_repository = SeekDBRepository(
        settings.database_path,
        allow_sqlite_vector_fallback=settings.allow_sqlite_fallback,
        embedding_profile_id=profile_id,
    )
    graph_repository = GraphRepository(settings.database_path)
    graph_repository.ensure_graph(PERSONAL_GRAPH_ID, {"graph_scope": "personal"})
    source_service = GroundedSourceService(
        repository=source_repository,
        uploads_dir=settings.uploads_dir,
        artifacts_dir=settings.artifacts_dir,
        max_upload_bytes=settings.max_upload_bytes,
        embedding_provider=embedding_provider,
        processor_factory=processor_factory,
    )
    graph_service = GraphBuildService(source_repository, graph_repository, settings)
    graph_service.personal_graph_service.bootstrap_latest_document()

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        yield
        await source_repository.close()
        graph_repository.close()

    app = FastAPI(
        title="MindTrace Knowledge Base",
        version="0.2.0",
        lifespan=lifespan,
    )
    app.state.settings = settings
    app.state.source_repository = source_repository
    app.state.graph_repository = graph_repository
    app.state.source_service = source_service
    app.state.graph_service = graph_service
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(settings.cors_origins),
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.get("/health")
    async def health() -> dict[str, Any]:
        return {
            "status": "ok",
            "service": "mindtrace-knowledge-base",
            "storage": source_repository.storage_status(),
            "graph_build_available": graph_service.available,
        }

    @app.post("/api/sources/upload", status_code=201)
    async def upload_source(file: UploadFile = File(...)) -> dict[str, Any]:
        try:
            source = await source_service.ingest_pdf(
                filename=file.filename or "upload.pdf",
                data=await file.read(),
                mime_type=file.content_type,
            )
            return _source_info(source)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @app.get("/api/sources")
    async def list_sources() -> dict[str, Any]:
        sources = await source_service.list_sources()
        return {"sources": [_source_info(source) for source in sources], "total": len(sources)}

    @app.get("/api/sources/{source_id}/content")
    async def source_content(source_id: str) -> FileResponse:
        source = await source_service.get_source(source_id)
        if source is None or not source.file_path:
            raise HTTPException(status_code=404, detail="Source not found")
        file_path = Path(source.file_path)
        if not file_path.is_file():
            raise HTTPException(status_code=404, detail="Stored source file is missing")
        return FileResponse(file_path, media_type=source.mime_type, filename=source.filename)

    @app.get("/api/sources/{source_id}/chunks/{chunk_id}")
    async def get_chunk(source_id: str, chunk_id: str) -> dict[str, Any]:
        chunk = await source_service.get_chunk(source_id, chunk_id)
        if chunk is None:
            raise HTTPException(status_code=404, detail="Chunk not found")
        return chunk.model_dump(mode="json", exclude={"embedding"})

    @app.get("/api/sources/{source_id}")
    async def get_source(source_id: str) -> dict[str, Any]:
        source = await source_service.get_source(source_id)
        if source is None:
            raise HTTPException(status_code=404, detail="Source not found")
        return _source_info(source, include_text=True)

    @app.get("/api/sources/{source_id}/graph")
    async def get_source_graph(source_id: str) -> dict[str, Any]:
        graph = graph_repository.get_document_graph_by_source(source_id)
        if graph is None:
            raise HTTPException(status_code=404, detail="Document graph not found")
        return graph

    @app.post("/api/search")
    async def search(request: SearchRequest) -> dict[str, Any]:
        try:
            results = await source_service.search(
                request.query, request.source_ids, request.top_k
            )
        except RuntimeError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        return {
            "results": [
                {
                    "chunk": item["chunk"].model_dump(mode="json", exclude={"embedding"}),
                    "score": item["score"],
                    "backend": item.get("backend"),
                }
                for item in results
            ]
        }

    @app.post("/api/graphs/build", status_code=202)
    async def build_graph(
        request: GraphBuildRequest, background_tasks: BackgroundTasks
    ) -> dict[str, Any]:
        if request.mode not in {"initial", "incremental"}:
            raise HTTPException(status_code=400, detail="Unsupported graph build mode.")
        if not graph_service.available:
            raise HTTPException(status_code=503, detail="DASHSCOPE_API_KEY is not configured.")
        source = await source_service.get_source(request.source_ids[0])
        if source is None or source.status.value != "ready":
            raise HTTPException(status_code=409, detail="Source is missing or not ready.")
        job = graph_service.create_job(request.source_ids)
        background_tasks.add_task(
            graph_service.run_job,
            job["job_id"],
            job["graph_id"],
            request.source_ids,
        )
        return {**job, "status": "pending"}

    @app.get("/api/jobs/{job_id}")
    async def get_job(job_id: str) -> dict[str, Any]:
        job = graph_repository.get_job(job_id)
        if job is None:
            raise HTTPException(status_code=404, detail="Job not found")
        return job

    @app.get("/api/graphs/{graph_id}")
    async def get_graph(graph_id: str) -> dict[str, Any]:
        graph = graph_repository.get_graph(graph_id)
        if graph is None:
            raise HTTPException(status_code=404, detail="Graph not found")
        return graph

    @app.get("/api/personal-graphs/default")
    async def get_default_personal_graph() -> dict[str, Any]:
        graph = graph_repository.get_graph(PERSONAL_GRAPH_ID)
        if graph is None:
            raise HTTPException(status_code=404, detail="Personal graph not found")
        return graph

    @app.get("/api/personal-graphs/default/revisions")
    async def get_default_personal_graph_revisions() -> dict[str, Any]:
        revisions = graph_repository.list_revisions(PERSONAL_GRAPH_ID)
        return {"graph_id": PERSONAL_GRAPH_ID, "revisions": revisions}

    @app.get("/api/personal-graphs/default/merge-candidates")
    async def get_default_merge_candidates(status: str | None = None) -> dict[str, Any]:
        candidates = graph_repository.list_merge_candidates(PERSONAL_GRAPH_ID, status)
        return {"graph_id": PERSONAL_GRAPH_ID, "candidates": candidates}

    @app.post("/api/merge-candidates/{candidate_id}/decision")
    async def decide_merge_candidate(
        candidate_id: str, decision: MergeCandidateDecision
    ) -> dict[str, Any]:
        try:
            return graph_service.personal_graph_service.resolve_candidate(
                candidate_id, decision.action
            )
        except ValueError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc

    @app.get("/api/concepts/{concept_id}")
    async def get_concept(
        concept_id: str, graph_id: str | None = None
    ) -> dict[str, Any]:
        concept = graph_repository.get_concept(concept_id, graph_id)
        if concept is None:
            raise HTTPException(status_code=404, detail="Concept not found")
        return concept

    return app
