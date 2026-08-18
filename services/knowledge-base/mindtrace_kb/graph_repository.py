"""SQLite persistence for MindTrace graphs, jobs, and grounded mentions."""

from __future__ import annotations

import hashlib
import json
import sqlite3
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from uuid import uuid4


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, default=str)


class GraphRepository:
    def __init__(self, database_path: str | Path) -> None:
        self.database_path = Path(database_path)
        self.database_path.parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(self.database_path, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._conn.execute("PRAGMA journal_mode=WAL")
        self._conn.execute("PRAGMA foreign_keys=ON")
        self._lock = threading.RLock()
        self._init_schema()

    def _init_schema(self) -> None:
        with self._lock, self._conn:
            self._conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS graphs (
                    id TEXT PRIMARY KEY,
                    status TEXT NOT NULL,
                    source_ids TEXT NOT NULL,
                    counts TEXT NOT NULL DEFAULT '{}',
                    metadata TEXT NOT NULL DEFAULT '{}',
                    error TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS graph_jobs (
                    id TEXT PRIMARY KEY,
                    graph_id TEXT NOT NULL,
                    status TEXT NOT NULL,
                    request TEXT NOT NULL,
                    error TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY(graph_id) REFERENCES graphs(id) ON DELETE CASCADE
                );
                CREATE TABLE IF NOT EXISTS concepts (
                    id TEXT NOT NULL,
                    graph_id TEXT NOT NULL,
                    canonical_name TEXT NOT NULL,
                    kind TEXT NOT NULL,
                    payload TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY(graph_id) REFERENCES graphs(id) ON DELETE CASCADE,
                    PRIMARY KEY(graph_id, id),
                    UNIQUE(graph_id, canonical_name)
                );
                CREATE INDEX IF NOT EXISTS idx_concepts_graph ON concepts(graph_id);
                CREATE TABLE IF NOT EXISTS relations (
                    id TEXT NOT NULL,
                    graph_id TEXT NOT NULL,
                    source_concept_id TEXT NOT NULL,
                    target_concept_id TEXT NOT NULL,
                    relation_type TEXT NOT NULL,
                    explanation TEXT NOT NULL,
                    confidence TEXT NOT NULL,
                    payload TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY(graph_id) REFERENCES graphs(id) ON DELETE CASCADE,
                    FOREIGN KEY(graph_id, source_concept_id) REFERENCES concepts(graph_id, id) ON DELETE CASCADE,
                    FOREIGN KEY(graph_id, target_concept_id) REFERENCES concepts(graph_id, id) ON DELETE CASCADE,
                    PRIMARY KEY(graph_id, id)
                );
                CREATE INDEX IF NOT EXISTS idx_relations_graph ON relations(graph_id);
                CREATE TABLE IF NOT EXISTS mentions (
                    id TEXT NOT NULL,
                    graph_id TEXT NOT NULL,
                    concept_id TEXT,
                    relation_id TEXT,
                    source_id TEXT NOT NULL,
                    chunk_id TEXT NOT NULL,
                    excerpt TEXT NOT NULL,
                    page_start INTEGER,
                    page_end INTEGER,
                    char_start INTEGER,
                    char_end INTEGER,
                    bbox TEXT,
                    extraction_method TEXT NOT NULL,
                    confidence TEXT NOT NULL,
                    payload TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY(graph_id) REFERENCES graphs(id) ON DELETE CASCADE,
                    FOREIGN KEY(graph_id, concept_id) REFERENCES concepts(graph_id, id) ON DELETE CASCADE,
                    FOREIGN KEY(graph_id, relation_id) REFERENCES relations(graph_id, id) ON DELETE CASCADE,
                    PRIMARY KEY(graph_id, id),
                    CHECK ((concept_id IS NOT NULL) != (relation_id IS NOT NULL))
                );
                CREATE INDEX IF NOT EXISTS idx_mentions_concept ON mentions(concept_id);
                CREATE INDEX IF NOT EXISTS idx_mentions_relation ON mentions(relation_id);
                CREATE INDEX IF NOT EXISTS idx_mentions_source ON mentions(source_id);
                CREATE TABLE IF NOT EXISTS personal_graph_revisions (
                    id TEXT PRIMARY KEY,
                    graph_id TEXT NOT NULL,
                    revision INTEGER NOT NULL,
                    source_id TEXT NOT NULL,
                    document_graph_id TEXT NOT NULL,
                    counts TEXT NOT NULL DEFAULT '{}',
                    merge_report TEXT NOT NULL DEFAULT '{}',
                    created_at TEXT NOT NULL,
                    FOREIGN KEY(graph_id) REFERENCES graphs(id) ON DELETE CASCADE,
                    FOREIGN KEY(document_graph_id) REFERENCES graphs(id) ON DELETE CASCADE,
                    UNIQUE(graph_id, revision),
                    UNIQUE(graph_id, source_id)
                );
                CREATE INDEX IF NOT EXISTS idx_personal_revisions_graph
                    ON personal_graph_revisions(graph_id, revision);
                CREATE TABLE IF NOT EXISTS personal_graph_events (
                    id TEXT PRIMARY KEY,
                    graph_id TEXT NOT NULL,
                    revision INTEGER NOT NULL,
                    event_type TEXT NOT NULL,
                    payload TEXT NOT NULL DEFAULT '{}',
                    created_at TEXT NOT NULL,
                    FOREIGN KEY(graph_id) REFERENCES graphs(id) ON DELETE CASCADE,
                    UNIQUE(graph_id, revision)
                );
                CREATE INDEX IF NOT EXISTS idx_personal_events_graph_revision
                    ON personal_graph_events(graph_id, revision);
                CREATE TABLE IF NOT EXISTS merge_candidates (
                    id TEXT PRIMARY KEY,
                    graph_id TEXT NOT NULL,
                    left_concept_id TEXT NOT NULL,
                    right_concept_id TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'pending',
                    reason TEXT NOT NULL,
                    similarity REAL,
                    payload TEXT NOT NULL DEFAULT '{}',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY(graph_id) REFERENCES graphs(id) ON DELETE CASCADE,
                    UNIQUE(graph_id, left_concept_id, right_concept_id)
                );
                CREATE INDEX IF NOT EXISTS idx_merge_candidates_graph_status
                    ON merge_candidates(graph_id, status);
                """
            )
            self._conn.execute("PRAGMA optimize")

    def create_job(self, source_ids: list[str]) -> dict[str, str]:
        graph_key = "|".join(sorted(source_ids)).encode("utf-8")
        graph_id = f"graph_{hashlib.blake2b(graph_key, digest_size=12).hexdigest()}"
        job_id = f"job_{uuid4().hex}"
        now = _now()
        with self._lock, self._conn:
            active = self._conn.execute(
                """
                SELECT id FROM graph_jobs
                WHERE graph_id=? AND status IN ('pending','running')
                ORDER BY created_at DESC LIMIT 1
                """,
                (graph_id,),
            ).fetchone()
            if active is not None:
                return {"job_id": str(active["id"]), "graph_id": graph_id}
            self._conn.execute(
                """
                INSERT INTO graphs(id,status,source_ids,created_at,updated_at) VALUES(?,?,?,?,?)
                ON CONFLICT(id) DO UPDATE SET status='pending',source_ids=excluded.source_ids,
                    counts='{}',metadata='{}',error=NULL,updated_at=excluded.updated_at
                """,
                (graph_id, "pending", _json(source_ids), now, now),
            )
            self._conn.execute(
                "INSERT INTO graph_jobs(id,graph_id,status,request,created_at,updated_at) VALUES(?,?,?,?,?,?)",
                (job_id, graph_id, "pending", _json({"source_ids": source_ids}), now, now),
            )
        return {"job_id": job_id, "graph_id": graph_id}

    def mark_running(self, job_id: str, graph_id: str) -> None:
        now = _now()
        with self._lock, self._conn:
            self._conn.execute(
                "UPDATE graph_jobs SET status='running',updated_at=? WHERE id=?", (now, job_id)
            )
            self._conn.execute(
                "UPDATE graphs SET status='building',updated_at=? WHERE id=?", (now, graph_id)
            )

    def mark_failed(self, job_id: str, graph_id: str, error: str) -> None:
        now = _now()
        message = error[:2000]
        with self._lock, self._conn:
            self._conn.execute(
                "UPDATE graph_jobs SET status='failed',error=?,updated_at=? WHERE id=?",
                (message, now, job_id),
            )
            self._conn.execute(
                "UPDATE graphs SET status='failed',error=?,updated_at=? WHERE id=?",
                (message, now, graph_id),
            )

    def mark_job_failed(self, job_id: str, error: str) -> None:
        now = _now()
        with self._lock, self._conn:
            self._conn.execute(
                "UPDATE graph_jobs SET status='failed',error=?,updated_at=? WHERE id=?",
                (error[:2000], now, job_id),
            )

    def save_graph(
        self,
        graph_id: str,
        job_id: str,
        source_ids: list[str],
        concepts: list[dict[str, Any]],
        relations: list[dict[str, Any]],
        mentions: list[dict[str, Any]],
        metadata: dict[str, Any],
        finalize_job: bool = True,
    ) -> dict[str, int]:
        counts = {
            "sources": len(source_ids),
            "chunks": int(metadata.get("source_chunk_count", 0)),
            "concepts": len(concepts),
            "relations": len(relations),
            "mentions": len(mentions),
        }
        now = _now()
        with self._lock, self._conn:
            self._conn.execute("DELETE FROM mentions WHERE graph_id=?", (graph_id,))
            self._conn.execute("DELETE FROM relations WHERE graph_id=?", (graph_id,))
            self._conn.execute("DELETE FROM concepts WHERE graph_id=?", (graph_id,))
            self._conn.executemany(
                """
                INSERT INTO concepts(id,graph_id,canonical_name,kind,payload,created_at,updated_at)
                VALUES(?,?,?,?,?,?,?)
                """,
                [
                    (
                        item["id"], graph_id, item["canonical_name"], item["kind"],
                        _json(item), now, now,
                    )
                    for item in concepts
                ],
            )
            self._conn.executemany(
                """
                INSERT INTO relations(
                    id,graph_id,source_concept_id,target_concept_id,relation_type,
                    explanation,confidence,payload,created_at,updated_at
                ) VALUES(?,?,?,?,?,?,?,?,?,?)
                """,
                [
                    (
                        item["id"], graph_id, item["source_concept_id"],
                        item["target_concept_id"], item["relation_type"],
                        item.get("explanation", ""), item.get("confidence", "medium"),
                        _json(item), now, now,
                    )
                    for item in relations
                ],
            )
            self._conn.executemany(
                """
                INSERT INTO mentions(
                    id,graph_id,concept_id,relation_id,source_id,chunk_id,excerpt,
                    page_start,page_end,char_start,char_end,bbox,extraction_method,
                    confidence,payload,created_at
                ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                """,
                [
                    (
                        item["id"], graph_id, item.get("concept_id"), item.get("relation_id"),
                        item["source_id"], item["chunk_id"], item["excerpt"],
                        item.get("page_start"), item.get("page_end"), item.get("char_start"),
                        item.get("char_end"), _json(item.get("bbox")) if item.get("bbox") else None,
                        item.get("extraction_method", "docling-graph"),
                        item.get("confidence", "medium"), _json(item), now,
                    )
                    for item in mentions
                ],
            )
            self._conn.execute(
                """
                UPDATE graphs SET status='completed',source_ids=?,counts=?,metadata=?,error=NULL,
                    updated_at=? WHERE id=?
                """,
                (_json(source_ids), _json(counts), _json(metadata), now, graph_id),
            )
            if finalize_job:
                self._conn.execute(
                    "UPDATE graph_jobs SET status='completed',error=NULL,updated_at=? WHERE id=?",
                    (now, job_id),
                )
        return counts

    def ensure_graph(self, graph_id: str, metadata: dict[str, Any] | None = None) -> None:
        now = _now()
        with self._lock, self._conn:
            self._conn.execute(
                """
                INSERT INTO graphs(id,status,source_ids,counts,metadata,created_at,updated_at)
                VALUES(?, 'completed', '[]', '{}', ?, ?, ?)
                ON CONFLICT(id) DO NOTHING
                """,
                (graph_id, _json(metadata or {}), now, now),
            )

    def has_personal_revision(self, graph_id: str, source_id: str) -> bool:
        with self._lock:
            row = self._conn.execute(
                "SELECT 1 FROM personal_graph_revisions WHERE graph_id=? AND source_id=?",
                (graph_id, source_id),
            ).fetchone()
        return row is not None

    def list_mentions(self, graph_id: str) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT payload FROM mentions WHERE graph_id=? ORDER BY created_at,id",
                (graph_id,),
            ).fetchall()
        return [json.loads(row["payload"]) for row in rows]

    def complete_job_for_graph(self, job_id: str, graph_id: str) -> None:
        now = _now()
        with self._lock, self._conn:
            self._conn.execute(
                "UPDATE graph_jobs SET graph_id=?,status='completed',error=NULL,updated_at=? WHERE id=?",
                (graph_id, now, job_id),
            )

    def apply_personal_merge(
        self,
        *,
        graph_id: str,
        job_id: str,
        source_id: str,
        document_graph_id: str,
        concepts: list[dict[str, Any]],
        relations: list[dict[str, Any]],
        mentions: list[dict[str, Any]],
        candidates: list[dict[str, Any]],
        metadata: dict[str, Any],
        merge_report: dict[str, Any],
    ) -> dict[str, Any]:
        """Atomically append one document's delta to a durable personal graph."""

        now = _now()
        self.ensure_graph(graph_id, {"graph_scope": "personal"})
        with self._lock, self._conn:
            existing_revision = self._conn.execute(
                "SELECT revision FROM personal_graph_revisions WHERE graph_id=? AND source_id=?",
                (graph_id, source_id),
            ).fetchone()
            if existing_revision is not None:
                self._conn.execute(
                    "UPDATE graph_jobs SET graph_id=?,status='completed',error=NULL,updated_at=? WHERE id=?",
                    (graph_id, now, job_id),
                )
                return {"revision": int(existing_revision["revision"]), "idempotent": True}

            graph_row = self._conn.execute(
                "SELECT source_ids,counts,metadata FROM graphs WHERE id=?", (graph_id,)
            ).fetchone()
            source_ids = json.loads(graph_row["source_ids"]) if graph_row else []
            if source_id not in source_ids:
                source_ids.append(source_id)
            previous_counts = json.loads(graph_row["counts"]) if graph_row else {}
            previous_metadata = json.loads(graph_row["metadata"]) if graph_row else {}

            self._conn.executemany(
                """
                INSERT INTO concepts(id,graph_id,canonical_name,kind,payload,created_at,updated_at)
                VALUES(?,?,?,?,?,?,?)
                ON CONFLICT(graph_id,id) DO UPDATE SET
                    canonical_name=excluded.canonical_name,kind=excluded.kind,
                    payload=excluded.payload,updated_at=excluded.updated_at
                """,
                [
                    (
                        item["id"], graph_id, item["canonical_name"], item["kind"],
                        _json(item), now, now,
                    )
                    for item in concepts
                ],
            )
            self._conn.executemany(
                """
                INSERT INTO relations(
                    id,graph_id,source_concept_id,target_concept_id,relation_type,
                    explanation,confidence,payload,created_at,updated_at
                ) VALUES(?,?,?,?,?,?,?,?,?,?)
                ON CONFLICT(graph_id,id) DO UPDATE SET
                    source_concept_id=excluded.source_concept_id,
                    target_concept_id=excluded.target_concept_id,
                    relation_type=excluded.relation_type,explanation=excluded.explanation,
                    confidence=excluded.confidence,payload=excluded.payload,
                    updated_at=excluded.updated_at
                """,
                [
                    (
                        item["id"], graph_id, item["source_concept_id"],
                        item["target_concept_id"], item["relation_type"],
                        item.get("explanation", ""), item.get("confidence", "medium"),
                        _json(item), now, now,
                    )
                    for item in relations
                ],
            )
            self._conn.executemany(
                """
                INSERT INTO mentions(
                    id,graph_id,concept_id,relation_id,source_id,chunk_id,excerpt,
                    page_start,page_end,char_start,char_end,bbox,extraction_method,
                    confidence,payload,created_at
                ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                ON CONFLICT(graph_id,id) DO UPDATE SET payload=excluded.payload
                """,
                [
                    (
                        item["id"], graph_id, item.get("concept_id"), item.get("relation_id"),
                        item["source_id"], item["chunk_id"], item["excerpt"],
                        item.get("page_start"), item.get("page_end"), item.get("char_start"),
                        item.get("char_end"), _json(item.get("bbox")) if item.get("bbox") else None,
                        item.get("extraction_method", "docling-graph"),
                        item.get("confidence", "medium"), _json(item), now,
                    )
                    for item in mentions
                ],
            )
            self._conn.executemany(
                """
                INSERT INTO merge_candidates(
                    id,graph_id,left_concept_id,right_concept_id,status,reason,
                    similarity,payload,created_at,updated_at
                ) VALUES(?,?,?,?,?,?,?,?,?,?)
                ON CONFLICT(graph_id,left_concept_id,right_concept_id) DO UPDATE SET
                    reason=excluded.reason,similarity=excluded.similarity,
                    payload=excluded.payload,updated_at=excluded.updated_at
                WHERE merge_candidates.status='pending'
                """,
                [
                    (
                        item["id"], graph_id, item["left_concept_id"],
                        item["right_concept_id"], item.get("status", "pending"),
                        item["reason"], item.get("similarity"), _json(item), now, now,
                    )
                    for item in candidates
                ],
            )

            revision = int(previous_metadata.get("revision", 0)) + 1
            counts = {
                "sources": len(source_ids),
                "chunks": int(previous_counts.get("chunks", 0))
                + int(metadata.get("source_chunk_count", 0)),
                "concepts": int(self._conn.execute(
                    "SELECT COUNT(*) AS count FROM concepts WHERE graph_id=?", (graph_id,)
                ).fetchone()["count"]),
                "relations": int(self._conn.execute(
                    "SELECT COUNT(*) AS count FROM relations WHERE graph_id=?", (graph_id,)
                ).fetchone()["count"]),
                "mentions": int(self._conn.execute(
                    "SELECT COUNT(*) AS count FROM mentions WHERE graph_id=?", (graph_id,)
                ).fetchone()["count"]),
            }
            revision_id = f"revision_{uuid4().hex}"
            self._conn.execute(
                """
                INSERT INTO personal_graph_revisions(
                    id,graph_id,revision,source_id,document_graph_id,counts,merge_report,created_at
                ) VALUES(?,?,?,?,?,?,?,?)
                """,
                (
                    revision_id, graph_id, revision, source_id, document_graph_id,
                    _json(counts), _json(merge_report), now,
                ),
            )
            self._conn.execute(
                """
                INSERT INTO personal_graph_events(id,graph_id,revision,event_type,payload,created_at)
                VALUES(?,?,?,?,?,?)
                """,
                (
                    f"event_{uuid4().hex}", graph_id, revision, "document_merged",
                    _json(
                        {
                            "source_id": source_id,
                            "document_graph_id": document_graph_id,
                            "counts": counts,
                            "merge_report": merge_report,
                        }
                    ),
                    now,
                ),
            )
            merged_metadata = {
                **previous_metadata,
                "graph_scope": "personal",
                "revision": revision,
                "last_document_graph_id": document_graph_id,
                "last_merge_report": merge_report,
            }
            self._conn.execute(
                """
                UPDATE graphs SET status='completed',source_ids=?,counts=?,metadata=?,
                    error=NULL,updated_at=? WHERE id=?
                """,
                (_json(source_ids), _json(counts), _json(merged_metadata), now, graph_id),
            )
            self._conn.execute(
                "UPDATE graph_jobs SET graph_id=?,status='completed',error=NULL,updated_at=? WHERE id=?",
                (graph_id, now, job_id),
            )
        return {"revision": revision, "counts": counts, "idempotent": False}

    def list_merge_candidates(
        self, graph_id: str, status: str | None = None
    ) -> list[dict[str, Any]]:
        query = "SELECT * FROM merge_candidates WHERE graph_id=?"
        params: tuple[Any, ...] = (graph_id,)
        if status:
            query += " AND status=?"
            params = (graph_id, status)
        query += " ORDER BY created_at,id"
        with self._lock:
            rows = self._conn.execute(query, params).fetchall()
        results: list[dict[str, Any]] = []
        for row in rows:
            item = json.loads(row["payload"])
            item.update(
                {
                    "id": row["id"],
                    "graph_id": row["graph_id"],
                    "status": row["status"],
                    "similarity": row["similarity"],
                    "created_at": row["created_at"],
                    "updated_at": row["updated_at"],
                }
            )
            results.append(item)
        return results

    def get_merge_candidate(self, candidate_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM merge_candidates WHERE id=?", (candidate_id,)
            ).fetchone()
        if row is None:
            return None
        item = json.loads(row["payload"])
        item.update(dict(row))
        return item

    def set_merge_candidate_status(self, candidate_id: str, status: str) -> None:
        now = _now()
        with self._lock, self._conn:
            self._conn.execute(
                "UPDATE merge_candidates SET status=?,updated_at=? WHERE id=?",
                (status, now, candidate_id),
            )

    def replace_personal_graph_after_resolution(
        self,
        *,
        graph_id: str,
        candidate_id: str,
        concepts: list[dict[str, Any]],
        relations: list[dict[str, Any]],
        mentions: list[dict[str, Any]],
        resolution: dict[str, Any],
    ) -> dict[str, Any]:
        """Commit a human-confirmed alias merge as one recoverable revision."""

        now = _now()
        with self._lock, self._conn:
            graph_row = self._conn.execute(
                "SELECT counts,metadata FROM graphs WHERE id=?", (graph_id,)
            ).fetchone()
            if graph_row is None:
                raise ValueError("Personal graph not found.")
            metadata = json.loads(graph_row["metadata"])
            counts = json.loads(graph_row["counts"])
            revision = int(metadata.get("revision", 0)) + 1

            self._conn.execute("DELETE FROM mentions WHERE graph_id=?", (graph_id,))
            self._conn.execute("DELETE FROM relations WHERE graph_id=?", (graph_id,))
            self._conn.execute("DELETE FROM concepts WHERE graph_id=?", (graph_id,))
            self._conn.executemany(
                """
                INSERT INTO concepts(id,graph_id,canonical_name,kind,payload,created_at,updated_at)
                VALUES(?,?,?,?,?,?,?)
                """,
                [
                    (
                        item["id"], graph_id, item["canonical_name"], item["kind"],
                        _json(item), now, now,
                    )
                    for item in concepts
                ],
            )
            self._conn.executemany(
                """
                INSERT INTO relations(
                    id,graph_id,source_concept_id,target_concept_id,relation_type,
                    explanation,confidence,payload,created_at,updated_at
                ) VALUES(?,?,?,?,?,?,?,?,?,?)
                """,
                [
                    (
                        item["id"], graph_id, item["source_concept_id"],
                        item["target_concept_id"], item["relation_type"],
                        item.get("explanation", ""), item.get("confidence", "medium"),
                        _json(item), now, now,
                    )
                    for item in relations
                ],
            )
            self._conn.executemany(
                """
                INSERT INTO mentions(
                    id,graph_id,concept_id,relation_id,source_id,chunk_id,excerpt,
                    page_start,page_end,char_start,char_end,bbox,extraction_method,
                    confidence,payload,created_at
                ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                """,
                [
                    (
                        item["id"], graph_id, item.get("concept_id"), item.get("relation_id"),
                        item["source_id"], item["chunk_id"], item["excerpt"],
                        item.get("page_start"), item.get("page_end"), item.get("char_start"),
                        item.get("char_end"), _json(item.get("bbox")) if item.get("bbox") else None,
                        item.get("extraction_method", "docling-graph"),
                        item.get("confidence", "medium"), _json(item), now,
                    )
                    for item in mentions
                ],
            )
            counts.update(
                {
                    "concepts": len(concepts),
                    "relations": len(relations),
                    "mentions": len(mentions),
                }
            )
            metadata.update(
                {
                    "revision": revision,
                    "last_resolution": resolution,
                }
            )
            self._conn.execute(
                "UPDATE merge_candidates SET status='accepted',updated_at=? WHERE id=?",
                (now, candidate_id),
            )
            self._conn.execute(
                """
                UPDATE merge_candidates SET status='superseded',updated_at=?
                WHERE graph_id=? AND status='pending' AND id<>?
                    AND (left_concept_id=? OR right_concept_id=?)
                """,
                (
                    now,
                    graph_id,
                    candidate_id,
                    resolution["merged_concept_id"],
                    resolution["merged_concept_id"],
                ),
            )
            self._conn.execute(
                "UPDATE graphs SET counts=?,metadata=?,updated_at=? WHERE id=?",
                (_json(counts), _json(metadata), now, graph_id),
            )
            self._conn.execute(
                """
                INSERT INTO personal_graph_events(id,graph_id,revision,event_type,payload,created_at)
                VALUES(?,?,?,?,?,?)
                """,
                (
                    f"event_{uuid4().hex}", graph_id, revision, "candidate_accepted",
                    _json(resolution), now,
                ),
            )
        return {"revision": revision, "counts": counts}

    def list_revisions(self, graph_id: str) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM personal_graph_events WHERE graph_id=? ORDER BY revision",
                (graph_id,),
            ).fetchall()
        results = []
        for row in rows:
            item = dict(row)
            item["payload"] = json.loads(item["payload"])
            results.append(item)
        return results

    def get_job(self, job_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute("SELECT * FROM graph_jobs WHERE id=?", (job_id,)).fetchone()
        return dict(row) if row else None

    def get_graph(self, graph_id: str) -> dict[str, Any] | None:
        with self._lock:
            graph = self._conn.execute("SELECT * FROM graphs WHERE id=?", (graph_id,)).fetchone()
            if graph is None:
                return None
            concepts = self._conn.execute(
                "SELECT payload FROM concepts WHERE graph_id=? ORDER BY canonical_name", (graph_id,)
            ).fetchall()
            relations = self._conn.execute(
                "SELECT payload FROM relations WHERE graph_id=? ORDER BY id", (graph_id,)
            ).fetchall()
        result = dict(graph)
        result["source_ids"] = json.loads(result["source_ids"])
        result["counts"] = json.loads(result["counts"])
        result["metadata"] = json.loads(result["metadata"])
        result["nodes"] = [json.loads(row["payload"]) for row in concepts]
        result["edges"] = [json.loads(row["payload"]) for row in relations]
        return result

    def get_document_graph_by_source(self, source_id: str) -> dict[str, Any] | None:
        """Return the latest immutable document graph produced for one source."""
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT id,source_ids FROM graphs
                WHERE id<>? AND status='completed'
                ORDER BY updated_at DESC, rowid DESC
                """,
                ("personal_default",),
            ).fetchall()
        for row in rows:
            try:
                source_ids = json.loads(row["source_ids"])
            except (TypeError, json.JSONDecodeError):
                continue
            if source_id in source_ids:
                return self.get_graph(str(row["id"]))
        return None

    def get_latest_completed_document_graph(self) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(
                """
                SELECT id FROM graphs
                WHERE id<>'personal_default' AND status='completed'
                    AND CAST(json_extract(counts,'$.concepts') AS INTEGER)>0
                ORDER BY updated_at DESC, rowid DESC LIMIT 1
                """
            ).fetchone()
        if row is None:
            return None
        graph = self.get_graph(str(row["id"]))
        if graph is not None:
            graph["mentions"] = self.list_mentions(str(row["id"]))
        return graph

    def get_concept(
        self, concept_id: str, graph_id: str | None = None
    ) -> dict[str, Any] | None:
        with self._lock:
            if graph_id:
                row = self._conn.execute(
                    "SELECT graph_id,payload FROM concepts WHERE graph_id=? AND id=? LIMIT 1",
                    (graph_id, concept_id),
                ).fetchone()
            else:
                row = self._conn.execute(
                    """
                    SELECT graph_id,payload FROM concepts WHERE id=?
                    ORDER BY CASE WHEN graph_id='personal_default' THEN 0 ELSE 1 END,
                        updated_at DESC LIMIT 1
                    """,
                    (concept_id,),
                ).fetchone()
            if row is None:
                return None
            mentions = self._conn.execute(
                "SELECT payload FROM mentions WHERE graph_id=? AND concept_id=? ORDER BY created_at",
                (row["graph_id"], concept_id),
            ).fetchall()
        result = json.loads(row["payload"])
        result["mentions"] = [json.loads(item["payload"]) for item in mentions]
        return result

    def close(self) -> None:
        with self._lock:
            self._conn.close()
