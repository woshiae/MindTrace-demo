"""MindTrace's graph-ready Docling-Graph extraction template."""

from __future__ import annotations

from enum import Enum
from typing import Any, Literal
import unicodedata

from pydantic import BaseModel, ConfigDict, Field, model_validator


def edge(label: str, **kwargs: Any) -> Any:
    """Docling-Graph edge helper copied from its shipped templates."""
    if "default" not in kwargs and "default_factory" not in kwargs:
        kwargs["default"] = None
    return Field(json_schema_extra={"edge_label": label}, **kwargs)


class ConceptKind(str, Enum):
    CONCEPT = "concept"
    METHOD = "method"
    MODEL = "model"
    FORMULA = "formula"
    SYSTEM = "system"
    PROBLEM = "problem"
    DATA_STRUCTURE = "data_structure"
    METRIC = "metric"
    OTHER = "other"


class RelationKind(str, Enum):
    USES = "uses"
    SUPPORTS = "supports"
    CONTRASTS = "contrasts"
    EXTENDS = "extends"
    PREREQUISITE = "prerequisite"
    GUIDES = "guides"
    PART_OF = "part_of"
    CAUSES = "causes"
    EVALUATES = "evaluates"


class Formula(BaseModel):
    """A formula embedded in its parent concept, not a standalone graph node."""

    model_config = ConfigDict(is_entity=False, extra="ignore")

    expression: str = Field(description="Formula exactly as expressed in the source")
    explanation: str = ""
    variables: list[str] = Field(
        default_factory=list,
        description="Short `symbol: meaning` entries grounded in the source",
    )


class Concept(BaseModel):
    """A reusable knowledge object, never a user-skill assessment."""

    model_config = ConfigDict(
        graph_id_fields=["canonical_name"],
        graph_max_instances=40,
        extra="ignore",
    )

    canonical_name: str = Field(
        description=(
            "Canonical knowledge name appearing in the material. Create a node only when the "
            "idea can be independently explained or reused across sections or documents. Put "
            "one-off examples, local operations, incidental tools, and descriptive fragments "
            "inside a parent concept instead of creating separate nodes. Avoid vague labels."
        )
    )
    aliases: list[str] = Field(default_factory=list)
    kind: ConceptKind = ConceptKind.CONCEPT
    definition: str = ""
    core_idea: str = ""
    explanation: str = ""
    mechanism_steps: list[str] = Field(default_factory=list)
    formulae: list[Formula] = Field(default_factory=list)
    key_points: list[str] = Field(default_factory=list)
    examples: list[str] = Field(default_factory=list)
    boundaries: list[str] = Field(default_factory=list)
    confidence: str = "medium"
    abstraction_level: Literal["core", "supporting", "detail"] = Field(
        default="supporting",
        description=(
            "core for a document's central theory, method, model, or problem; supporting for "
            "knowledge needed to understand a core concept; detail for examples, local steps, "
            "specific tools, or supplementary facts"
        ),
    )
    importance_score: float = Field(
        default=0.5,
        ge=0.0,
        le=1.0,
        description="Initial semantic importance in this document; it is recalibrated deterministically",
    )


class ConceptRelation(BaseModel):
    """A directional relationship whose endpoints must name extracted concepts."""

    model_config = ConfigDict(
        graph_id_fields=["source_name", "target_name", "relation_type"],
        graph_max_instances=80,
        extra="ignore",
    )

    source_name: str = Field(description="canonical_name of the source concept")
    target_name: str = Field(description="canonical_name of the target concept")
    relation_type: RelationKind
    explanation: str = Field(description="Why the directed relationship holds")
    confidence: str = "medium"


class MindTraceKnowledgeDocument(BaseModel):
    """Knowledge contained in one document, without claims about user mastery."""

    model_config = ConfigDict(
        graph_id_fields=["title"],
        extra="ignore",
    )

    title: str = Field(description="Document title")
    summary: str = Field(default="", description="Substantive knowledge summary")
    concepts: list[Concept] = edge("CONTAINS_CONCEPT", default_factory=list)
    relations: list[ConceptRelation] = edge("CONTAINS_RELATION", default_factory=list)
    open_questions: list[str] = Field(default_factory=list)
    uncertainties: list[str] = Field(default_factory=list)

    @model_validator(mode="after")
    def include_relation_endpoints(self) -> "MindTraceKnowledgeDocument":
        """Keep graph relations closed over their explicitly named endpoints."""

        def key(value: str) -> str:
            return unicodedata.normalize("NFKC", value).strip().casefold()

        known = {key(concept.canonical_name) for concept in self.concepts}
        for relation in self.relations:
            for name in (relation.source_name, relation.target_name):
                normalized = key(name)
                if normalized and normalized not in known:
                    self.concepts.append(
                        Concept(
                            canonical_name=name.strip(),
                            kind=ConceptKind.CONCEPT,
                            confidence="medium",
                        )
                    )
                    known.add(normalized)
        return self
