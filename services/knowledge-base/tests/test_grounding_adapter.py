from __future__ import annotations

from types import SimpleNamespace

from mindtrace_kb.graph_service import GraphBuildService
from mindtrace_kb.graph_template import ConceptRelation, MindTraceKnowledgeDocument, RelationKind


class DumpableGeometry:
    def model_dump(self, mode: str = "json"):
        return {"ref": "#/texts/1", "page_no": 3, "bbox": [1, 2, 3, 4]}


def test_grounding_adapter_creates_precise_mention() -> None:
    record = SimpleNamespace(
        text="A learned index predicts a position.",
        page_numbers=(3,),
        item_geometry=(DumpableGeometry(),),
        doc_item_refs=("#/texts/1",),
    )
    ledger = SimpleNamespace(chunks={7: record})
    mentions = GraphBuildService._mentions_for_node(
        target_id="Concept_abc",
        target_kind="concept",
        provenance={
            "match": "verbatim",
            "chunks": [7],
            "pages": [3],
            "spans": [{"chunk": 7, "start": 2, "end": 15}],
        },
        ledger=ledger,
        source_id="src_1",
    )

    assert len(mentions) == 1
    assert mentions[0]["chunk_id"] == "src_1_chunk_00007"
    assert mentions[0]["page_start"] == 3
    assert mentions[0]["char_start"] == 2
    assert mentions[0]["bbox"][0]["bbox"] == [1, 2, 3, 4]


def test_nfkc_fallback_and_relation_endpoint_closure() -> None:
    record = SimpleNamespace(
        text="我完成了⽤户访谈。",
        page_numbers=(1,),
        item_geometry=(DumpableGeometry(),),
        doc_item_refs=("#/texts/1",),
    )
    ledger = SimpleNamespace(chunks={0: record})
    mentions = GraphBuildService._mentions_for_node(
        target_id="Concept_user_interview",
        target_kind="concept",
        provenance={"scope": "document"},
        ledger=ledger,
        source_id="src_1",
        grounding_values=["用户访谈"],
    )
    assert mentions[0]["excerpt"] == "⽤户访谈"
    assert mentions[0]["extraction_method"] == "docling-graph:nfkc-verbatim"

    document = MindTraceKnowledgeDocument(
        title="课程项目",
        relations=[
            ConceptRelation(
                source_name="用户访谈",
                target_name="课程项目",
                relation_type=RelationKind.PART_OF,
                explanation="用户访谈是项目的一部分。",
            )
        ],
    )
    assert {item.canonical_name for item in document.concepts} == {"用户访谈", "课程项目"}

    concepts: dict[str, dict] = {}
    concept_mentions: dict[str, list[dict]] = {}
    added = GraphBuildService._materialize_relation_endpoints(
        relation_candidates=[
            (
                "relation_1",
                {
                    "source_name": "用户访谈",
                    "target_name": "课程项目",
                    "confidence": "medium",
                },
                [],
            )
        ],
        concepts_by_name=concepts,
        concept_mentions=concept_mentions,
        ledger=ledger,
        source_id="src_1",
    )
    assert added == 1
    assert {item["canonical_name"] for item in concepts.values()} == {"用户访谈"}

    relation_record = SimpleNamespace(
        text="项目使用可用性测试验证学习计划工具原型。",
        page_numbers=(2,),
        item_geometry=(DumpableGeometry(),),
        doc_item_refs=("#/texts/2",),
    )
    relation_mentions = GraphBuildService._mentions_for_node(
        target_id="Relation_1",
        target_kind="relation",
        provenance={"scope": "document"},
        ledger=SimpleNamespace(chunks={2: relation_record}),
        source_id="src_1",
        grounding_values=["项目使用可用性测试来验证学习计划工具原型。"],
        cooccurrence_values=["可用性测试", "学习计划工具原型"],
    )
    assert relation_mentions[0]["extraction_method"] == "docling-graph:endpoint-cooccurrence"
    assert relation_mentions[0]["approximate"] is True
