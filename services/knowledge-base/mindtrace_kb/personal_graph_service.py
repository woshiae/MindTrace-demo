"""Incremental, deterministic fusion into MindTrace's durable personal graph."""

from __future__ import annotations

import copy
import hashlib
import math
import os
import unicodedata
from collections import Counter
from typing import Any

import networkx as nx

# LiteLLM otherwise performs a best-effort internet fetch during import. The
# bundled cost map is sufficient for this local sidecar and avoids a long
# startup timeout on restricted networks.
os.environ.setdefault("LITELLM_LOCAL_MODEL_COST_MAP", "true")

from rapidfuzz import fuzz

from .graph_repository import GraphRepository
from .graph_template import MindTraceKnowledgeDocument


PERSONAL_GRAPH_ID = "personal_default"
_META_KEYS = {
    "id",
    "label",
    "type",
    "__class__",
    "__provenance__",
    "__conflicts__",
}
_LEVEL_WEIGHT = {"core": 1.0, "supporting": 0.62, "detail": 0.28}


def _docling_merge_api() -> tuple[Any, Any]:
    # Lazy import keeps FastAPI startup quick. A real graph build has already
    # loaded Docling-Graph by the time fusion begins.
    from docling_graph import GraphMerger, MergePolicy

    return GraphMerger, MergePolicy


def _key(value: str) -> str:
    return unicodedata.normalize("NFKC", value).strip().casefold()


def _stable_id(prefix: str, *parts: Any, digest_size: int = 12) -> str:
    raw = "|".join(str(part) for part in parts).encode("utf-8")
    return f"{prefix}_{hashlib.blake2b(raw, digest_size=digest_size).hexdigest()}"


def _relation_key(relation: dict[str, Any]) -> tuple[str, str, str]:
    return (
        _key(str(relation.get("source_name") or "")),
        _key(str(relation.get("target_name") or "")),
        str(relation.get("relation_type") or "supports"),
    )


def _list_union(left: list[Any], right: list[Any]) -> list[Any]:
    result = copy.deepcopy(left)
    seen = {repr(item) for item in result}
    for item in right:
        marker = repr(item)
        if marker not in seen:
            result.append(copy.deepcopy(item))
            seen.add(marker)
    return result


def _merge_concept_payload(left: dict[str, Any], right: dict[str, Any]) -> dict[str, Any]:
    merged = copy.deepcopy(left)
    for key, value in right.items():
        if key in {"id", "canonical_name"}:
            continue
        current = merged.get(key)
        if isinstance(current, list) and isinstance(value, list):
            merged[key] = _list_union(current, value)
        elif current in (None, "", [], {}) and value not in (None, "", [], {}):
            merged[key] = copy.deepcopy(value)
    aliases = [
        *list(merged.get("aliases") or []),
        *list(right.get("aliases") or []),
    ]
    if right.get("canonical_name") and _key(right["canonical_name"]) != _key(merged["canonical_name"]):
        aliases.append(str(right["canonical_name"]))
    merged["aliases"] = _list_union([], aliases)
    merged["importance_score"] = max(
        float(left.get("importance_score", 0.5)),
        float(right.get("importance_score", 0.5)),
    )
    return merged


def calibrate_concepts(
    concepts: list[dict[str, Any]],
    relations: list[dict[str, Any]],
    mentions: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Assign stable graph-relative importance without discarding detail nodes."""

    if not concepts:
        return concepts
    degree: Counter[str] = Counter()
    for relation in relations:
        degree[str(relation.get("source_concept_id") or "")] += 1
        degree[str(relation.get("target_concept_id") or "")] += 1
    mention_count: Counter[str] = Counter(
        str(item.get("concept_id")) for item in mentions if item.get("concept_id")
    )
    max_degree = max(degree.values(), default=1)
    max_mentions = max(mention_count.values(), default=1)
    rich_fields = (
        "definition",
        "core_idea",
        "explanation",
        "mechanism_steps",
        "formulae",
        "key_points",
        "examples",
        "boundaries",
    )
    scored: list[dict[str, Any]] = []
    for original in concepts:
        item = copy.deepcopy(original)
        declared = min(1.0, max(0.0, float(item.get("importance_score", 0.5))))
        declared_level = str(item.get("abstraction_level") or "supporting")
        richness = sum(bool(item.get(field)) for field in rich_fields) / len(rich_fields)
        score = (
            0.32 * declared
            + 0.18 * _LEVEL_WEIGHT.get(declared_level, 0.62)
            + 0.20 * (degree[item["id"]] / max_degree)
            + 0.20 * (mention_count[item["id"]] / max_mentions)
            + 0.10 * richness
        )
        item["importance_score"] = round(min(1.0, max(0.0, score)), 3)
        scored.append(item)

    ranked = sorted(
        scored,
        key=lambda item: (-float(item["importance_score"]), _key(item["canonical_name"])),
    )
    core_count = min(15, max(1, math.ceil(len(ranked) * 0.28)))
    supporting_end = min(len(ranked), max(core_count, math.ceil(len(ranked) * 0.72)))
    for index, item in enumerate(ranked):
        item["abstraction_level"] = (
            "core" if index < core_count else "supporting" if index < supporting_end else "detail"
        )
    return scored


class PersonalGraphService:
    def __init__(self, repository: GraphRepository) -> None:
        self.repository = repository

    def bootstrap_latest_document(self) -> dict[str, Any] | None:
        current = self.repository.get_graph(PERSONAL_GRAPH_ID)
        if current and int((current.get("counts") or {}).get("concepts", 0)) > 0:
            return None
        latest = self.repository.get_latest_completed_document_graph()
        if latest is None or len(latest.get("source_ids") or []) != 1:
            return None
        source_id = str(latest["source_ids"][0])
        concepts = list(latest.get("nodes") or [])
        relations = list(latest.get("edges") or [])
        mentions = self._remap_mentions(
            list(latest.get("mentions") or []),
            concepts,
            relations,
            concepts,
            relations,
        )
        concepts = calibrate_concepts(concepts, relations, mentions)
        return self.repository.apply_personal_merge(
            graph_id=PERSONAL_GRAPH_ID,
            job_id="bootstrap_latest_document",
            source_id=source_id,
            document_graph_id=str(latest["id"]),
            concepts=concepts,
            relations=relations,
            mentions=mentions,
            candidates=[],
            metadata={
                **dict(latest.get("metadata") or {}),
                "source_chunk_count": int((latest.get("counts") or {}).get("chunks", 0)),
            },
            merge_report={
                "strategy": "bootstrap_latest_completed_document_graph",
                "document_graph_id": latest["id"],
                "pending_candidates": 0,
            },
        )

    def merge_document(
        self,
        *,
        job_id: str,
        document_graph_id: str,
        source_id: str,
        document_concepts: list[dict[str, Any]],
        document_relations: list[dict[str, Any]],
        document_mentions: list[dict[str, Any]],
        metadata: dict[str, Any],
    ) -> dict[str, Any]:
        if self.repository.has_personal_revision(PERSONAL_GRAPH_ID, source_id):
            self.repository.complete_job_for_graph(job_id, PERSONAL_GRAPH_ID)
            graph = self.repository.get_graph(PERSONAL_GRAPH_ID) or {}
            return {
                "revision": int((graph.get("metadata") or {}).get("revision", 0)),
                "idempotent": True,
            }

        current = self.repository.get_graph(PERSONAL_GRAPH_ID)
        current_concepts = list((current or {}).get("nodes") or [])
        current_relations = list((current or {}).get("edges") or [])
        current_mentions = self.repository.list_mentions(PERSONAL_GRAPH_ID)

        incoming_concepts, incoming_relations = self._rewrite_known_aliases(
            current_concepts, document_concepts, document_relations
        )
        inputs = []
        if current_concepts or current_relations:
            inputs.append(self._as_docling_graph(current_concepts, current_relations))
        inputs.append(self._as_docling_graph(incoming_concepts, incoming_relations))
        GraphMerger, MergePolicy = _docling_merge_api()
        merger = GraphMerger(
            inputs,
            template=MindTraceKnowledgeDocument,
            policy=MergePolicy(
                precedence="input-order",
                conflicts="variants",
                combine_fields={"definition", "core_idea", "explanation", "summary"},
                rekey=False,
                strict_template_check=False,
            ),
        )
        merged_graph, report = merger.merge()
        concepts, relations = self._from_docling_graph(merged_graph)
        remapped_mentions = self._remap_mentions(
            document_mentions,
            incoming_concepts,
            incoming_relations,
            concepts,
            relations,
        )
        all_mentions = [*current_mentions, *remapped_mentions]
        concepts = calibrate_concepts(concepts, relations, all_mentions)
        candidates = self._candidate_records(
            report.model_dump(mode="json"),
            concepts,
            current_concepts,
            incoming_concepts,
        )
        merge_report = report.model_dump(mode="json")
        merge_report["pending_candidates"] = len(candidates)
        return self.repository.apply_personal_merge(
            graph_id=PERSONAL_GRAPH_ID,
            job_id=job_id,
            source_id=source_id,
            document_graph_id=document_graph_id,
            concepts=concepts,
            relations=relations,
            mentions=remapped_mentions,
            candidates=candidates,
            metadata=metadata,
            merge_report=merge_report,
        )

    def resolve_candidate(self, candidate_id: str, action: str) -> dict[str, Any]:
        candidate = self.repository.get_merge_candidate(candidate_id)
        if candidate is None:
            raise ValueError("Merge candidate not found.")
        if candidate.get("status") != "pending":
            raise ValueError("Merge candidate has already been resolved.")
        if action == "reject":
            self.repository.set_merge_candidate_status(candidate_id, "rejected")
            return {"candidate_id": candidate_id, "status": "rejected"}
        if action != "accept":
            raise ValueError("Action must be accept or reject.")

        graph = self.repository.get_graph(PERSONAL_GRAPH_ID)
        if graph is None:
            raise ValueError("Personal graph not found.")
        concepts = list(graph.get("nodes") or [])
        relations = copy.deepcopy(list(graph.get("edges") or []))
        mentions = self.repository.list_mentions(PERSONAL_GRAPH_ID)
        concepts_by_id = {item["id"]: item for item in concepts}
        keep_id = str(candidate["left_concept_id"])
        merge_id = str(candidate["right_concept_id"])
        keep = concepts_by_id.get(keep_id)
        merged_away = concepts_by_id.get(merge_id)
        if keep is None or merged_away is None:
            raise ValueError("One of the candidate concepts no longer exists.")

        survivor = _merge_concept_payload(keep, merged_away)
        survivor["id"] = keep_id
        survivor_name = str(survivor["canonical_name"])
        updated_concepts = [
            survivor if item["id"] == keep_id else item
            for item in concepts
            if item["id"] != merge_id
        ]
        relation_signatures: dict[str, tuple[str, str, str]] = {}
        for relation in relations:
            if relation.get("source_concept_id") == merge_id:
                relation["source_concept_id"] = keep_id
                relation["source_name"] = survivor_name
            if relation.get("target_concept_id") == merge_id:
                relation["target_concept_id"] = keep_id
                relation["target_name"] = survivor_name
            relation_signatures[relation["id"]] = _relation_key(relation)

        normalized_graph = self._as_docling_graph(updated_concepts, relations)
        GraphMerger, MergePolicy = _docling_merge_api()
        normalized, _report = GraphMerger(
            [normalized_graph],
            template=MindTraceKnowledgeDocument,
            policy=MergePolicy(
                precedence="input-order",
                conflicts="variants",
                combine_fields={"definition", "core_idea", "explanation", "summary"},
                rekey=False,
                strict_template_check=False,
            ),
        ).merge()
        final_concepts, final_relations = self._from_docling_graph(normalized)
        final_relation_ids = {_relation_key(item): item["id"] for item in final_relations}
        final_concept_ids = {_key(item["canonical_name"]): item["id"] for item in final_concepts}
        final_keep_id = final_concept_ids[_key(survivor_name)]

        remapped_mentions: dict[str, dict[str, Any]] = {}
        for original in mentions:
            item = copy.deepcopy(original)
            if item.get("concept_id"):
                target_id = str(item["concept_id"])
                if target_id == merge_id:
                    target_id = final_keep_id
                item["concept_id"] = target_id
                item["relation_id"] = None
                target_kind = "concept"
            else:
                signature = relation_signatures.get(str(item.get("relation_id") or ""))
                target_id = final_relation_ids.get(signature) if signature else None
                if not target_id:
                    continue
                item["concept_id"] = None
                item["relation_id"] = target_id
                target_kind = "relation"
            item["id"] = _stable_id(
                "mention",
                item.get("source_id"),
                target_kind,
                target_id,
                item.get("chunk_id"),
                item.get("char_start"),
                item.get("char_end"),
            )
            remapped_mentions[item["id"]] = item

        final_mentions = list(remapped_mentions.values())
        final_concepts = calibrate_concepts(final_concepts, final_relations, final_mentions)
        resolution = {
            "candidate_id": candidate_id,
            "kept_concept_id": final_keep_id,
            "merged_concept_id": merge_id,
            "kept_name": survivor_name,
            "merged_name": merged_away["canonical_name"],
        }
        result = self.repository.replace_personal_graph_after_resolution(
            graph_id=PERSONAL_GRAPH_ID,
            candidate_id=candidate_id,
            concepts=final_concepts,
            relations=final_relations,
            mentions=final_mentions,
            resolution=resolution,
        )
        return {"candidate_id": candidate_id, "status": "accepted", **result}

    @staticmethod
    def _rewrite_known_aliases(
        current: list[dict[str, Any]],
        incoming_concepts: list[dict[str, Any]],
        incoming_relations: list[dict[str, Any]],
    ) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        aliases: dict[str, str] = {}
        for concept in current:
            canonical = str(concept["canonical_name"])
            aliases[_key(canonical)] = canonical
            for alias in concept.get("aliases") or []:
                aliases[_key(str(alias))] = canonical

        replacements: dict[str, str] = {}
        concepts = copy.deepcopy(incoming_concepts)
        for concept in concepts:
            original = str(concept["canonical_name"])
            canonical = aliases.get(_key(original))
            if canonical and _key(canonical) != _key(original):
                replacements[_key(original)] = canonical
                concept["canonical_name"] = canonical
                concept["aliases"] = _list_union(
                    list(concept.get("aliases") or []), [original]
                )
        relations = copy.deepcopy(incoming_relations)
        for relation in relations:
            for field in ("source_name", "target_name"):
                replacement = replacements.get(_key(str(relation.get(field) or "")))
                if replacement:
                    relation[field] = replacement
        return concepts, relations

    @staticmethod
    def _as_docling_graph(
        concepts: list[dict[str, Any]], relations: list[dict[str, Any]]
    ) -> nx.DiGraph:
        graph = nx.DiGraph()
        root_id = "MindTraceKnowledgeDocument_personal"
        graph.add_node(
            root_id,
            label="MindTraceKnowledgeDocument",
            type="entity",
            __class__="MindTraceKnowledgeDocument",
            title="MindTrace Personal Knowledge Graph",
            summary="",
            concepts=None,
            relations=None,
            open_questions=[],
            uncertainties=[],
        )
        for concept in concepts:
            attrs = copy.deepcopy(concept)
            node_id = str(attrs.pop("id"))
            attrs.update({"label": "Concept", "type": "entity", "__class__": "Concept"})
            graph.add_node(node_id, **attrs)
            graph.add_edge(root_id, node_id, label="CONTAINS_CONCEPT")
        for relation in relations:
            attrs = copy.deepcopy(relation)
            node_id = str(attrs.pop("id"))
            attrs.pop("source_concept_id", None)
            attrs.pop("target_concept_id", None)
            attrs.update(
                {"label": "ConceptRelation", "type": "entity", "__class__": "ConceptRelation"}
            )
            graph.add_node(node_id, **attrs)
            graph.add_edge(root_id, node_id, label="CONTAINS_RELATION")
        graph.graph.update(
            {
                "format": "docling-graph/v2",
                "template_name": MindTraceKnowledgeDocument.__name__,
                "id_fields_map": {
                    "MindTraceKnowledgeDocument": ["title"],
                    "Concept": ["canonical_name"],
                    "ConceptRelation": ["source_name", "target_name", "relation_type"],
                },
            }
        )
        return graph

    @staticmethod
    def _from_docling_graph(
        graph: nx.DiGraph,
    ) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        concepts: list[dict[str, Any]] = []
        relation_nodes: list[tuple[str, dict[str, Any]]] = []
        variants: dict[str, list[dict[str, Any]]] = {}
        for source, target, attrs in graph.edges(data=True):
            if attrs.get("label") == "HAS_CONFLICT_VARIANT":
                variants.setdefault(str(source), []).append(
                    {
                        key: copy.deepcopy(value)
                        for key, value in graph.nodes[target].items()
                        if key not in _META_KEYS
                    }
                )
        for node_id, attrs in graph.nodes(data=True):
            class_name = attrs.get("__class__")
            payload = {
                key: copy.deepcopy(value)
                for key, value in attrs.items()
                if key not in _META_KEYS
            }
            if class_name == "Concept":
                # Conflict-variant helper nodes intentionally omit identity
                # fields; their values are attached to the canonical node
                # through HAS_CONFLICT_VARIANT above.
                if not str(payload.get("canonical_name") or "").strip():
                    continue
                payload["id"] = str(node_id)
                payload.setdefault("aliases", [])
                payload.setdefault("kind", "concept")
                payload.setdefault("confidence", "medium")
                payload.setdefault("abstraction_level", "supporting")
                payload.setdefault("importance_score", 0.5)
                if variants.get(str(node_id)):
                    payload["conflict_variants"] = variants[str(node_id)]
                concepts.append(payload)
            elif class_name == "ConceptRelation":
                relation_nodes.append((str(node_id), payload))

        concept_ids = {_key(item["canonical_name"]): item["id"] for item in concepts}
        relations: list[dict[str, Any]] = []
        for node_id, payload in relation_nodes:
            source_id = concept_ids.get(_key(str(payload.get("source_name") or "")))
            target_id = concept_ids.get(_key(str(payload.get("target_name") or "")))
            if not source_id or not target_id:
                continue
            payload.update(
                {
                    "id": node_id,
                    "source_concept_id": source_id,
                    "target_concept_id": target_id,
                    "relation_type": str(payload.get("relation_type") or "supports"),
                    "confidence": str(payload.get("confidence") or "medium"),
                }
            )
            relations.append(payload)
        concepts.sort(key=lambda item: _key(item["canonical_name"]))
        relations.sort(key=lambda item: item["id"])
        return concepts, relations

    @staticmethod
    def _remap_mentions(
        mentions: list[dict[str, Any]],
        incoming_concepts: list[dict[str, Any]],
        incoming_relations: list[dict[str, Any]],
        merged_concepts: list[dict[str, Any]],
        merged_relations: list[dict[str, Any]],
    ) -> list[dict[str, Any]]:
        merged_concept_ids = {
            _key(item["canonical_name"]): item["id"] for item in merged_concepts
        }
        concept_targets = {
            item["id"]: merged_concept_ids.get(_key(item["canonical_name"]))
            for item in incoming_concepts
        }
        merged_relation_ids = {_relation_key(item): item["id"] for item in merged_relations}
        relation_targets = {
            item["id"]: merged_relation_ids.get(_relation_key(item)) for item in incoming_relations
        }
        results: list[dict[str, Any]] = []
        for original in mentions:
            item = copy.deepcopy(original)
            if item.get("concept_id"):
                target_id = concept_targets.get(item["concept_id"])
                if not target_id:
                    continue
                item["concept_id"] = target_id
                item["relation_id"] = None
                target_kind = "concept"
            else:
                target_id = relation_targets.get(item.get("relation_id"))
                if not target_id:
                    continue
                item["concept_id"] = None
                item["relation_id"] = target_id
                target_kind = "relation"
            item["id"] = _stable_id(
                "mention",
                item.get("source_id"),
                target_kind,
                target_id,
                item.get("chunk_id"),
                item.get("char_start"),
                item.get("char_end"),
            )
            results.append(item)
        return results

    @staticmethod
    def _candidate_records(
        report: dict[str, Any],
        merged_concepts: list[dict[str, Any]],
        current_concepts: list[dict[str, Any]],
        incoming_concepts: list[dict[str, Any]],
    ) -> list[dict[str, Any]]:
        concepts_by_id = {item["id"]: item for item in merged_concepts}
        merged_by_name = {
            _key(item["canonical_name"]): item for item in merged_concepts
        }
        records: dict[tuple[str, str], dict[str, Any]] = {}

        def add(left_id: str, right_id: str, reason: str, similarity: float | None) -> None:
            if left_id == right_id or left_id not in concepts_by_id or right_id not in concepts_by_id:
                return
            left = concepts_by_id[left_id]
            right = concepts_by_id[right_id]
            if _key(left["canonical_name"]) == _key(right["canonical_name"]):
                return
            pair = (left_id, right_id)
            records[pair] = {
                "id": _stable_id("candidate", PERSONAL_GRAPH_ID, left_id, right_id),
                "graph_id": PERSONAL_GRAPH_ID,
                "left_concept_id": left_id,
                "right_concept_id": right_id,
                "left_name": left["canonical_name"],
                "right_name": right["canonical_name"],
                "left_kind": left.get("kind", "concept"),
                "right_kind": right.get("kind", "concept"),
                "reason": reason,
                "similarity": similarity,
                "status": "pending",
            }

        for candidate in report.get("alias_candidates") or []:
            if candidate.get("class") != "Concept":
                continue
            keep_id = str(candidate.get("keep_id") or "")
            for merge_id in candidate.get("merge_ids") or []:
                add(
                    keep_id,
                    str(merge_id),
                    "docling_graph_alias_candidate",
                    candidate.get("similarity"),
                )

        # RapidFuzz broadens upstream's conservative containment proposals but
        # remains advisory: no fuzzy pair is ever auto-merged.
        for original_left in current_concepts:
            left = merged_by_name.get(_key(original_left["canonical_name"]))
            if left is None:
                continue
            for original_right in incoming_concepts:
                right = merged_by_name.get(_key(original_right["canonical_name"]))
                if right is None:
                    continue
                if left["id"] == right["id"]:
                    continue
                left_name = str(left["canonical_name"])
                right_name = str(right["canonical_name"])
                score = max(
                    fuzz.token_sort_ratio(left_name, right_name),
                    fuzz.partial_ratio(left_name, right_name),
                ) / 100.0
                if score >= 0.80:
                    add(left["id"], right["id"], "rapidfuzz_name_similarity", round(score, 4))
        return list(records.values())


__all__ = ["PERSONAL_GRAPH_ID", "PersonalGraphService", "calibrate_concepts"]
