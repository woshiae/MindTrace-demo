"""Asynchronous document extraction followed by incremental graph fusion."""

from __future__ import annotations

import asyncio
import hashlib
import unicodedata
from enum import Enum
from pathlib import Path
from typing import Any

from .graph_repository import GraphRepository
from .graph_template import MindTraceKnowledgeDocument
from .llm_client import QwenJsonClient
from .personal_graph_service import PersonalGraphService, calibrate_concepts
from .settings import Settings


META_KEYS = {"id", "label", "type", "__class__", "__provenance__"}


def _plain(value: Any) -> Any:
    if isinstance(value, Enum):
        return value.value
    if isinstance(value, dict):
        return {str(key): _plain(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_plain(item) for item in value]
    return value


def _stable_mention_id(target_id: str, chunk_id: int, start: int | None, end: int | None) -> str:
    raw = f"{target_id}|{chunk_id}|{start}|{end}".encode("utf-8")
    return f"mention_{hashlib.blake2b(raw, digest_size=12).hexdigest()}"


def _concept_key(name: str) -> str:
    return unicodedata.normalize("NFKC", name).strip().casefold()


def _grounded_concept_id(name: str) -> str:
    digest = hashlib.blake2b(_concept_key(name).encode("utf-8"), digest_size=8).hexdigest()
    return f"Concept_{digest}"


class GraphBuildService:
    def __init__(
        self,
        source_repository: Any,
        graph_repository: GraphRepository,
        settings: Settings,
    ) -> None:
        self.source_repository = source_repository
        self.graph_repository = graph_repository
        self.settings = settings
        self.personal_graph_service = PersonalGraphService(graph_repository)

    @property
    def available(self) -> bool:
        return bool(self.settings.dashscope_api_key and self.settings.text_model)

    def create_job(self, source_ids: list[str]) -> dict[str, str]:
        if len(source_ids) != 1:
            raise ValueError("KB-01 builds one source at a time.")
        return self.graph_repository.create_job(source_ids)

    async def run_job(self, job_id: str, graph_id: str, source_ids: list[str]) -> None:
        self.graph_repository.mark_running(job_id, graph_id)
        document_saved = False
        try:
            source = await self.source_repository.get_source(source_ids[0])
            if source is None or source.status.value != "ready":
                raise RuntimeError("Source is missing or not ready for graph construction.")
            result = await asyncio.to_thread(self._build_sync, graph_id, source)
            result["concepts"] = calibrate_concepts(
                result["concepts"], result["relations"], result["mentions"]
            )
            self.graph_repository.save_graph(
                graph_id=graph_id,
                job_id=job_id,
                source_ids=source_ids,
                concepts=result["concepts"],
                relations=result["relations"],
                mentions=result["mentions"],
                metadata=result["metadata"],
                finalize_job=False,
            )
            document_saved = True
            await asyncio.to_thread(
                self.personal_graph_service.merge_document,
                job_id=job_id,
                document_graph_id=graph_id,
                source_id=source.id,
                document_concepts=result["concepts"],
                document_relations=result["relations"],
                document_mentions=result["mentions"],
                metadata=result["metadata"],
            )
        except Exception as exc:
            if document_saved:
                self.graph_repository.mark_job_failed(job_id, str(exc))
            else:
                self.graph_repository.mark_failed(job_id, graph_id, str(exc))

    def _build_sync(self, graph_id: str, source: Any) -> dict[str, Any]:
        from .docling_runtime import configure_docling_artifacts

        configure_docling_artifacts()
        from docling_graph import PipelineConfig, run_pipeline

        docling_json_path = Path(source.metadata.get("docling_json_path", ""))
        if not docling_json_path.is_file():
            raise RuntimeError("The persisted DoclingDocument JSON is missing.")

        output_dir = self.settings.artifacts_dir / source.id / "graphs" / graph_id
        output_dir.mkdir(parents=True, exist_ok=True)
        client = QwenJsonClient(
            model=self.settings.text_model,
            base_url=self.settings.text_base_url,
            api_key=self.settings.dashscope_api_key,
        )
        config = PipelineConfig(
            source=str(docling_json_path),
            template=MindTraceKnowledgeDocument,
            backend="llm",
            inference="remote",
            llm_client=client,
            processing_mode="many-to-one",
            extraction_contract="auto",
            llm_input_format="doclang",
            structured_output=False,
            use_chunking=True,
            chunk_max_tokens=512,
            provenance="detailed",
            parallel_workers=2,
            output_dir=str(output_dir),
            dump_to_disk=True,
            export_docling_json=False,
            export_docling=False,
            export_markdown=False,
            export_doclang=False,
            gc_collect=False,
        )
        try:
            context = run_pipeline(config, mode="api")
        except Exception as exc:
            diagnostic = str(client.last_call_diagnostics.get("error") or "")
            lowered = diagnostic.casefold()
            if any(marker in lowered for marker in ("connection error", "timeout", "timed out", "connecterror")):
                raise RuntimeError(
                    "无法连接 DashScope Qwen。请确认知识库 sidecar 具有联网权限，然后重试构建；PDF 已完成入库，无需重新上传。"
                ) from exc
            if diagnostic:
                raise RuntimeError(f"Qwen 抽取失败：{diagnostic[:800]}") from exc
            raise
        graph = context.knowledge_graph
        ledger = context.provenance
        if graph is None or ledger is None:
            raise RuntimeError("Docling-Graph did not produce a grounded graph.")

        concepts_by_name: dict[str, dict[str, Any]] = {}
        concept_mentions: dict[str, list[dict[str, Any]]] = {}
        relation_candidates: list[tuple[str, dict[str, Any], list[dict[str, Any]]]] = []

        for node_id, raw_attrs in graph.nodes(data=True):
            attrs = _plain(dict(raw_attrs))
            class_name = attrs.get("__class__")
            if class_name not in {"Concept", "ConceptRelation"}:
                continue
            payload = {key: value for key, value in attrs.items() if key not in META_KEYS}
            grounding_values = (
                [str(payload.get("canonical_name") or "")]
                if class_name == "Concept"
                else [str(payload.get("explanation") or "")]
            )
            cooccurrence_values = (
                None
                if class_name == "Concept"
                else [
                    str(payload.get("source_name") or ""),
                    str(payload.get("target_name") or ""),
                ]
            )
            mentions = self._mentions_for_node(
                target_id=str(node_id),
                target_kind="concept" if class_name == "Concept" else "relation",
                provenance=attrs.get("__provenance__"),
                ledger=ledger,
                source_id=source.id,
                grounding_values=grounding_values,
                cooccurrence_values=cooccurrence_values,
            )
            if not mentions:
                continue
            payload["id"] = str(node_id)
            payload["provenance"] = attrs.get("__provenance__")
            if class_name == "Concept":
                canonical_name = str(payload.get("canonical_name", "")).strip()
                if not canonical_name:
                    continue
                payload["canonical_name"] = canonical_name
                payload["kind"] = str(payload.get("kind") or "concept")
                concepts_by_name[_concept_key(canonical_name)] = payload
                concept_mentions[str(node_id)] = mentions
            else:
                relation_candidates.append((str(node_id), payload, mentions))

        synthesized_endpoints = self._materialize_relation_endpoints(
            relation_candidates=relation_candidates,
            concepts_by_name=concepts_by_name,
            concept_mentions=concept_mentions,
            ledger=ledger,
            source_id=source.id,
        )
        concepts = list(concepts_by_name.values())
        concept_ids = {
            _concept_key(item["canonical_name"]): item["id"] for item in concepts
        }
        relations: list[dict[str, Any]] = []
        relation_mentions: dict[str, list[dict[str, Any]]] = {}
        skipped_relations = 0
        for relation_id, payload, mentions in relation_candidates:
            source_id = concept_ids.get(_concept_key(str(payload.get("source_name", ""))))
            target_id = concept_ids.get(_concept_key(str(payload.get("target_name", ""))))
            if not source_id or not target_id:
                skipped_relations += 1
                continue
            payload.update(
                {
                    "id": relation_id,
                    "source_concept_id": source_id,
                    "target_concept_id": target_id,
                    "relation_type": str(payload.get("relation_type") or "supports"),
                    "confidence": str(payload.get("confidence") or "medium"),
                }
            )
            relations.append(payload)
            relation_mentions[relation_id] = mentions

        mentions: list[dict[str, Any]] = []
        for concept in concepts:
            for mention in concept_mentions.get(concept["id"], []):
                mentions.append({**mention, "concept_id": concept["id"], "relation_id": None})
        for relation in relations:
            for mention in relation_mentions.get(relation["id"], []):
                mentions.append({**mention, "concept_id": None, "relation_id": relation["id"]})

        if not concepts:
            raise RuntimeError("No source-grounded concepts were produced.")
        return {
            "concepts": concepts,
            "relations": relations,
            "mentions": mentions,
            "metadata": {
                "source_chunk_count": source.chunk_count,
                "docling_graph_nodes": graph.number_of_nodes(),
                "docling_graph_edges": graph.number_of_edges(),
                "skipped_unresolved_relations": skipped_relations,
                "synthesized_grounded_relation_endpoints": synthesized_endpoints,
                "template": MindTraceKnowledgeDocument.__name__,
                "output_dir": str(output_dir),
                "provenance_resolution": ledger.resolution,
            },
        }

    @staticmethod
    def _materialize_relation_endpoints(
        relation_candidates: list[tuple[str, dict[str, Any], list[dict[str, Any]]]],
        concepts_by_name: dict[str, dict[str, Any]],
        concept_mentions: dict[str, list[dict[str, Any]]],
        ledger: Any,
        source_id: str,
    ) -> int:
        """Close relations only over endpoint names found verbatim in the source."""

        added = 0
        for _relation_id, relation, _mentions in relation_candidates:
            for field in ("source_name", "target_name"):
                name = str(relation.get(field) or "").strip()
                key = _concept_key(name)
                if not key or key in concepts_by_name:
                    continue
                concept_id = _grounded_concept_id(name)
                mentions = GraphBuildService._mentions_for_node(
                    target_id=concept_id,
                    target_kind="concept",
                    provenance=None,
                    ledger=ledger,
                    source_id=source_id,
                    grounding_values=[name],
                )
                if not mentions:
                    continue
                concepts_by_name[key] = {
                    "id": concept_id,
                    "canonical_name": name,
                    "aliases": [],
                    "kind": "concept",
                    "definition": "",
                    "core_idea": "",
                    "explanation": "",
                    "mechanism_steps": [],
                    "formulae": [],
                    "key_points": [],
                    "examples": [],
                    "boundaries": [],
                    "confidence": str(relation.get("confidence") or "medium"),
                    "provenance": {"method": "grounded_relation_endpoint_closure"},
                }
                concept_mentions[concept_id] = mentions
                added += 1
        return added

    @staticmethod
    def _mentions_for_node(
        target_id: str,
        target_kind: str,
        provenance: dict[str, Any] | None,
        ledger: Any,
        source_id: str,
        grounding_values: list[str] | None = None,
        cooccurrence_values: list[str] | None = None,
    ) -> list[dict[str, Any]]:
        mentions: list[dict[str, Any]] = []
        views = []
        if provenance and provenance.get("status") != "unresolved":
            views = (
                provenance.get("sources", [])
                if provenance.get("multi_document")
                else [provenance]
            )
        for view in views:
            spans_by_chunk = {
                int(span["chunk"]): (int(span["start"]), int(span["end"]))
                for span in view.get("spans", [])
                if {"chunk", "start", "end"}.issubset(span)
            }
            for raw_chunk_id in view.get("chunks", []):
                chunk_id = int(raw_chunk_id)
                record = ledger.chunks.get(chunk_id)
                if record is None:
                    continue
                start, end = spans_by_chunk.get(chunk_id, (None, None))
                excerpt = record.text[start:end] if start is not None and end is not None else record.text[:300]
                pages = list(record.page_numbers)
                geometry = [item.model_dump(mode="json") for item in record.item_geometry]
                mentions.append(
                    {
                        "id": _stable_mention_id(target_id, chunk_id, start, end),
                        "source_id": source_id,
                        "chunk_id": f"{source_id}_chunk_{chunk_id:05d}",
                        "excerpt": excerpt,
                        "page_start": min(pages) if pages else None,
                        "page_end": max(pages) if pages else None,
                        "char_start": start,
                        "char_end": end,
                        "bbox": geometry,
                        "extraction_method": f"docling-graph:{view.get('match', 'observed')}",
                        "confidence": "high" if view.get("match") == "verbatim" else "medium",
                        "target_kind": target_kind,
                        "approximate": bool(view.get("approximate", False)),
                        "doc_item_refs": list(record.doc_item_refs),
                    }
                )
        if mentions:
            return mentions

        # Docling's strict locator can miss visually identical compatibility
        # characters (for example `⽤` in a PDF versus normalized `用` from the
        # model). Re-run exact matching under NFKC while retaining source spans.
        for value in grounding_values or []:
            if not value.strip():
                continue
            located: list[tuple[int, Any, tuple[int, int]]] = []
            for chunk_id, record in ledger.chunks.items():
                span = GraphBuildService._nfkc_span(record.text, value)
                if span is not None:
                    located.append((int(chunk_id), record, span))
            if not located:
                continue
            for chunk_id, record, (start, end) in located:
                pages = list(record.page_numbers)
                mentions.append(
                    {
                        "id": _stable_mention_id(target_id, chunk_id, start, end),
                        "source_id": source_id,
                        "chunk_id": f"{source_id}_chunk_{chunk_id:05d}",
                        "excerpt": record.text[start:end],
                        "page_start": min(pages) if pages else None,
                        "page_end": max(pages) if pages else None,
                        "char_start": start,
                        "char_end": end,
                        "bbox": [item.model_dump(mode="json") for item in record.item_geometry],
                        "extraction_method": "docling-graph:nfkc-verbatim",
                        "confidence": "high",
                        "target_kind": target_kind,
                        "approximate": False,
                        "doc_item_refs": list(record.doc_item_refs),
                    }
                )
            return mentions

        needles = [value for value in cooccurrence_values or [] if value.strip()]
        if len(needles) >= 2:
            for chunk_id, record in ledger.chunks.items():
                spans = [GraphBuildService._nfkc_span(record.text, value) for value in needles]
                if any(span is None for span in spans):
                    continue
                resolved_spans = [span for span in spans if span is not None]
                start = min(span[0] for span in resolved_spans)
                end = max(span[1] for span in resolved_spans)
                pages = list(record.page_numbers)
                mentions.append(
                    {
                        "id": _stable_mention_id(target_id, int(chunk_id), start, end),
                        "source_id": source_id,
                        "chunk_id": f"{source_id}_chunk_{int(chunk_id):05d}",
                        "excerpt": record.text[start:end],
                        "page_start": min(pages) if pages else None,
                        "page_end": max(pages) if pages else None,
                        "char_start": start,
                        "char_end": end,
                        "bbox": [item.model_dump(mode="json") for item in record.item_geometry],
                        "extraction_method": "docling-graph:endpoint-cooccurrence",
                        "confidence": "medium",
                        "target_kind": target_kind,
                        "approximate": True,
                        "doc_item_refs": list(record.doc_item_refs),
                    }
                )
            if mentions:
                return mentions
        return []

    @staticmethod
    def _nfkc_span(text: str, value: str) -> tuple[int, int] | None:
        normalized_chars: list[str] = []
        source_indices: list[int] = []
        for index, char in enumerate(text):
            normalized = unicodedata.normalize("NFKC", char)
            normalized_chars.extend(normalized)
            source_indices.extend([index] * len(normalized))
        needle = unicodedata.normalize("NFKC", value).strip()
        if not needle:
            return None
        start = "".join(normalized_chars).find(needle)
        if start < 0:
            return None
        end = start + len(needle)
        return source_indices[start], source_indices[end - 1] + 1
