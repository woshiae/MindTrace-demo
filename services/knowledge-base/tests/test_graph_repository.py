from __future__ import annotations

from pathlib import Path

from mindtrace_kb.graph_repository import GraphRepository


def test_graph_repository_persists_grounded_graph(tmp_path: Path) -> None:
    repository = GraphRepository(tmp_path / "mindtrace.db")
    job = repository.create_job(["src_1"])
    repository.mark_running(job["job_id"], job["graph_id"])
    duplicate = repository.create_job(["src_1"])
    assert duplicate == job

    concepts = [
        {
            "id": "Concept_abc",
            "canonical_name": "Learned index",
            "kind": "concept",
            "definition": "An index model that predicts positions.",
        },
        {
            "id": "Concept_def",
            "canonical_name": "Error correction",
            "kind": "method",
            "definition": "Search around a predicted position.",
        },
    ]
    relations = [
        {
            "id": "ConceptRelation_rel",
            "source_concept_id": "Concept_abc",
            "target_concept_id": "Concept_def",
            "relation_type": "uses",
            "explanation": "Prediction error requires correction.",
            "confidence": "high",
        }
    ]
    mentions = [
        {
            "id": "mention_1",
            "concept_id": "Concept_abc",
            "relation_id": None,
            "source_id": "src_1",
            "chunk_id": "src_1_chunk_00000",
            "excerpt": "A learned index predicts a key position.",
            "page_start": 1,
            "page_end": 1,
            "bbox": [{"page_no": 1, "bbox": [10, 20, 200, 60]}],
            "extraction_method": "docling-graph:verbatim",
            "confidence": "high",
        },
        {
            "id": "mention_2",
            "concept_id": None,
            "relation_id": "ConceptRelation_rel",
            "source_id": "src_1",
            "chunk_id": "src_1_chunk_00001",
            "excerpt": "Prediction error requires local correction.",
            "page_start": 2,
            "page_end": 2,
            "bbox": [],
            "extraction_method": "docling-graph:verbatim",
            "confidence": "high",
        },
    ]
    counts = repository.save_graph(
        graph_id=job["graph_id"],
        job_id=job["job_id"],
        source_ids=["src_1"],
        concepts=concepts,
        relations=relations,
        mentions=mentions,
        metadata={"source_chunk_count": 2},
    )

    assert counts == {
        "sources": 1,
        "chunks": 2,
        "concepts": 2,
        "relations": 1,
        "mentions": 2,
    }
    graph = repository.get_graph(job["graph_id"])
    assert graph is not None and graph["status"] == "completed"
    assert len(graph["nodes"]) == 2
    assert graph["edges"][0]["relation_type"] == "uses"
    concept = repository.get_concept("Concept_abc")
    assert concept is not None
    assert concept["mentions"][0]["page_start"] == 1
    repository.close()
