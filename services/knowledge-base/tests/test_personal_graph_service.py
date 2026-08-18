from __future__ import annotations

from mindtrace_kb.graph_repository import GraphRepository
from mindtrace_kb.graph_service import _grounded_concept_id
from mindtrace_kb.personal_graph_service import PERSONAL_GRAPH_ID, PersonalGraphService


def _concept(name: str, *, level: str = "supporting") -> dict:
    return {
        "id": _grounded_concept_id(name),
        "canonical_name": name,
        "aliases": [],
        "kind": "method",
        "definition": f"{name}的定义",
        "core_idea": "",
        "explanation": "",
        "mechanism_steps": [],
        "formulae": [],
        "key_points": [],
        "examples": [],
        "boundaries": [],
        "confidence": "medium",
        "abstraction_level": level,
        "importance_score": 0.6,
    }


def _relation(relation_id: str, source: dict, target: dict, kind: str) -> dict:
    return {
        "id": relation_id,
        "source_concept_id": source["id"],
        "target_concept_id": target["id"],
        "source_name": source["canonical_name"],
        "target_name": target["canonical_name"],
        "relation_type": kind,
        "explanation": "测试关系",
        "confidence": "medium",
    }


def _mention(mention_id: str, source_id: str, target_id: str, text: str) -> dict:
    return {
        "id": mention_id,
        "concept_id": target_id,
        "relation_id": None,
        "source_id": source_id,
        "chunk_id": f"{source_id}_chunk_00000",
        "excerpt": text,
        "page_start": 1,
        "page_end": 1,
        "char_start": 0,
        "char_end": len(text),
        "bbox": [],
        "extraction_method": "test",
        "confidence": "high",
    }


def _persist_document(
    repository: GraphRepository,
    source_id: str,
    concepts: list[dict],
    relations: list[dict],
    mentions: list[dict],
) -> tuple[str, str]:
    job = repository.create_job([source_id])
    repository.mark_running(job["job_id"], job["graph_id"])
    repository.save_graph(
        graph_id=job["graph_id"],
        job_id=job["job_id"],
        source_ids=[source_id],
        concepts=concepts,
        relations=relations,
        mentions=mentions,
        metadata={"source_chunk_count": 1},
        finalize_job=False,
    )
    return job["job_id"], job["graph_id"]


def test_incremental_personal_graph_keeps_mentions_and_candidates(tmp_path) -> None:
    repository = GraphRepository(tmp_path / "mindtrace.db")
    service = PersonalGraphService(repository)
    repository.ensure_graph(PERSONAL_GRAPH_ID, {"graph_scope": "personal"})

    usability = _concept("可用性测试", level="core")
    interviews = _concept("用户访谈")
    relation_a = _relation("relation_a", interviews, usability, "supports")
    mentions_a = [
        _mention("mention_a1", "src_a", usability["id"], "可用性测试"),
        _mention("mention_a2", "src_a", interviews["id"], "用户访谈"),
    ]
    job_a, graph_a = _persist_document(
        repository, "src_a", [usability, interviews], [relation_a], mentions_a
    )
    first = service.merge_document(
        job_id=job_a,
        document_graph_id=graph_a,
        source_id="src_a",
        document_concepts=[usability, interviews],
        document_relations=[relation_a],
        document_mentions=mentions_a,
        metadata={"source_chunk_count": 1},
    )
    assert first["revision"] == 1

    usability_b = _concept("可用性测试", level="core")
    usability_b["definition"] = "第二篇文档中的可用性测试定义"
    usability_method = _concept("可用性测试方法")
    success_rate = _concept("任务成功率")
    relation_b = _relation("relation_b", usability_b, success_rate, "evaluates")
    mentions_b = [
        _mention("mention_b1", "src_b", usability_b["id"], "可用性测试"),
        _mention("mention_b2", "src_b", usability_method["id"], "可用性测试方法"),
        _mention("mention_b3", "src_b", success_rate["id"], "任务成功率"),
    ]
    job_b, graph_b = _persist_document(
        repository,
        "src_b",
        [usability_b, usability_method, success_rate],
        [relation_b],
        mentions_b,
    )
    source_graph = repository.get_document_graph_by_source("src_b")
    assert source_graph is not None
    assert source_graph["id"] == graph_b
    source_detail = repository.get_concept(usability_b["id"], graph_b)
    assert source_detail is not None
    assert source_detail["definition"] == "第二篇文档中的可用性测试定义"
    assert {mention["source_id"] for mention in source_detail["mentions"]} == {"src_b"}
    second = service.merge_document(
        job_id=job_b,
        document_graph_id=graph_b,
        source_id="src_b",
        document_concepts=[usability_b, usability_method, success_rate],
        document_relations=[relation_b],
        document_mentions=mentions_b,
        metadata={"source_chunk_count": 1},
    )
    assert second["revision"] == 2

    graph = repository.get_graph(PERSONAL_GRAPH_ID)
    assert graph is not None
    assert graph["counts"]["sources"] == 2
    assert [node["canonical_name"] for node in graph["nodes"]].count("可用性测试") == 1
    assert all(node["abstraction_level"] in {"core", "supporting", "detail"} for node in graph["nodes"])
    assert all(0 <= node["importance_score"] <= 1 for node in graph["nodes"])

    usability_id = next(
        node["id"] for node in graph["nodes"] if node["canonical_name"] == "可用性测试"
    )
    detail = repository.get_concept(usability_id)
    assert detail is not None
    assert {mention["source_id"] for mention in detail["mentions"]} == {"src_a", "src_b"}

    candidates = repository.list_merge_candidates(PERSONAL_GRAPH_ID, "pending")
    candidate = next(
        item
        for item in candidates
        if {item["left_name"], item["right_name"]} == {"可用性测试", "可用性测试方法"}
    )
    before_accept = graph["counts"]["concepts"]
    accepted = service.resolve_candidate(candidate["id"], "accept")
    assert accepted["status"] == "accepted"
    after = repository.get_graph(PERSONAL_GRAPH_ID)
    assert after is not None
    assert after["counts"]["concepts"] == before_accept - 1
    accepted_detail = repository.get_concept(usability_id)
    assert accepted_detail is not None
    assert {mention["source_id"] for mention in accepted_detail["mentions"]} == {
        "src_a",
        "src_b",
    }

    duplicate_job, _ = _persist_document(
        repository,
        "src_b",
        [usability_b, usability_method, success_rate],
        [relation_b],
        mentions_b,
    )
    duplicate = service.merge_document(
        job_id=duplicate_job,
        document_graph_id=graph_b,
        source_id="src_b",
        document_concepts=[usability_b, usability_method, success_rate],
        document_relations=[relation_b],
        document_mentions=mentions_b,
        metadata={"source_chunk_count": 1},
    )
    assert duplicate["idempotent"] is True
    assert repository.get_graph(PERSONAL_GRAPH_ID)["counts"] == after["counts"]

    revisions = repository.list_revisions(PERSONAL_GRAPH_ID)
    assert [item["event_type"] for item in revisions] == [
        "document_merged",
        "document_merged",
        "candidate_accepted",
    ]
    repository.close()


def test_bootstrap_uses_only_latest_completed_document_graph(tmp_path) -> None:
    repository = GraphRepository(tmp_path / "mindtrace.db")
    older = _concept("旧测试概念")
    newer = _concept("最近概念", level="core")
    _persist_document(
        repository,
        "src_old",
        [older],
        [],
        [_mention("old", "src_old", older["id"], "旧测试概念")],
    )
    _persist_document(
        repository,
        "src_new",
        [newer],
        [],
        [_mention("new", "src_new", newer["id"], "最近概念")],
    )
    repository.ensure_graph(PERSONAL_GRAPH_ID, {"graph_scope": "personal"})
    service = PersonalGraphService(repository)
    result = service.bootstrap_latest_document()
    assert result is not None
    graph = repository.get_graph(PERSONAL_GRAPH_ID)
    assert graph is not None
    assert graph["source_ids"] == ["src_new"]
    assert [item["canonical_name"] for item in graph["nodes"]] == ["最近概念"]
    assert graph["metadata"]["revision"] == 1
    repository.close()
