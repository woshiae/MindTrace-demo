# MindTrace Knowledge Base Sidecar

`KB-02` is a local FastAPI service for restart-safe PDF ingestion, grounded
full-document chunks, retrieval, per-document extraction, and a durable
incremental personal knowledge graph. It keeps every source Mention while
reusing concepts across documents.

## Reuse policy

The sidecar does not implement its own PDF parser, semantic chunker, vector
store, generic graph extractor, or LLM abstraction:

- NotebookLM-Lite supplies source/chunk models, `SeekDBRepository`, retrieval,
  and the optional embedding provider.
- Docling-Graph supplies Docling conversion, HybridChunker, Pydantic extraction,
  deterministic graph IDs, the detailed provenance ledger, and audited graph
  fusion / alias-candidate reports.
- pyseekdb supplies the native retrieval index when embeddings are configured.
- RapidFuzz supplies advisory Chinese name similarity for merge candidates;
  fuzzy pairs are never merged automatically.

See [UPSTREAM.md](./UPSTREAM.md) for pinned commits and licenses.

## Local setup (PowerShell)

```powershell
cd D:\price\app\services\knowledge-base
D:\anaconda\Scripts\conda.exe create -p .\.venv311 python=3.11 -y
.\.venv311\python.exe -m pip install --upgrade pip setuptools wheel
.\.venv311\python.exe -m pip install -r requirements.txt -i https://pypi.org/simple --timeout 180
Copy-Item config.example.env .env
.\.venv311\python.exe -m uvicorn main:app --reload --port 8000
```

Python 3.11-3.13 is required because SeekDB does not publish a Python 3.10
build.

`main.py` loads `D:\price\app\.env.local` first and then the sidecar `.env`,
without overriding already-exported environment variables.

The service uses Docling-Graph's built-in DocLang serialization and tiktoken
chunking, so it does not need to download a Hugging Face tokenizer. Download
Docling's reusable OCR/layout model cache once (the mirror is useful in China):

```powershell
$env:HF_ENDPOINT="https://hf-mirror.com"
.\.venv311\Scripts\docling-tools.exe models download layout
.\.venv311\Scripts\docling-tools.exe models download tableformer
.\.venv311\Scripts\docling-tools.exe models download rapidocr --rapidocr-backend-lang onnxruntime:chinese
```

Runtime data is written under `services/knowledge-base/data/` and is ignored
by Git. A real parser/retrieval smoke test can be repeated with any PDF:

```powershell
.\.venv311\python.exe -m scripts.smoke_ingest D:\path\to\paper.pdf
```

After ingestion, run the real Qwen + Docling-Graph extraction with the returned
source ID:

```powershell
.\.venv311\python.exe -m scripts.smoke_graph SOURCE_ID
```

The runtime automatically disables Docling's optional `torch.compile` pass on
Windows to avoid the PyTorch Inductor/GBK source-decoding failure; inference
results are unchanged.

## Optional native vector indexing

The default development mode uses NotebookLM-Lite's SQLite/BM25 compatibility
path. To enable embeddings and native SeekDB writes, configure:

```text
MINDTRACE_EMBEDDING_MODEL=text-embedding-v4
MINDTRACE_EMBEDDING_BASE_URL=https://dashscope.aliyuncs.com/compatible-mode/v1
MINDTRACE_KB_SQLITE_FALLBACK=true
```

The embedding identity is recorded by NotebookLM-Lite so incompatible model
changes cannot silently query old vectors.

`pyseekdb` currently provides its embedded engine on Linux only. Native SeekDB
therefore activates in a Linux/WSL deployment; Windows development deliberately
uses the restart-safe SQLite/BM25 fallback. The `/health` response reports the
backend actually in use, so a fallback is never mistaken for native SeekDB.

## API

```text
GET  /health
POST /api/sources/upload
GET  /api/sources
GET  /api/sources/{source_id}
GET  /api/sources/{source_id}/graph
GET  /api/sources/{source_id}/content
GET  /api/sources/{source_id}/chunks/{chunk_id}
POST /api/search
POST /api/graphs/build
GET  /api/jobs/{job_id}
GET  /api/graphs/{graph_id}
GET  /api/concepts/{concept_id}
GET  /api/personal-graphs/default
GET  /api/personal-graphs/default/revisions
GET  /api/personal-graphs/default/merge-candidates
POST /api/merge-candidates/{candidate_id}/decision
```

`GET /api/sources/{source_id}/graph` returns that source's immutable document
graph. `GET /api/concepts/{concept_id}?graph_id=...` returns the concept fields
and Mentions from that exact graph. The Web UI uses these endpoints when a
material card is selected; **查看全部文档** switches back to `personal_default`.

Graph builds are asynchronous. Each new PDF first produces an immutable
document graph, then the completed job points to `personal_default`. Poll the
job and read its `graph_id`. Repeating a previously merged source is
idempotent.

Each personal concept carries `importance_score` (`0..1`) and
`abstraction_level` (`core`, `supporting`, or `detail`). Detail nodes remain in
storage even when the Web UI hides them in core or standard views.

Exact normalized identities and confirmed aliases reuse nodes. Ambiguous
names remain separate and are persisted as `pending` merge candidates. A human
decision can accept (transactionally redirecting relations and Mentions) or
reject a candidate. Every document merge and accepted candidate is recorded as
a personal-graph revision event.

For an existing KB-01 database, the first KB-02 startup bootstraps only the
most recently completed document graph when `personal_default` is empty. Older
smoke/test graphs are not silently mixed into the personal graph.

## Verification

```powershell
$env:TEMP=(Resolve-Path .\data).Path
$env:TMP=$env:TEMP
.\.venv311\python.exe -m pytest
```

The automated suite exercises deduplicated source ingestion, chunk/page/bbox
persistence, BM25 retrieval, graph transactions, two-document incremental
fusion, cross-source Mention retention, merge-candidate decisions, revisions,
and idempotency without calling external models.

The 2026-08-16 real-PDF smoke fixture completed with 1 source, 1 chunk, 4
concepts, 2 relations, and 6 source-grounded mentions. Graph and concept API
reads both returned HTTP 200.

## KB-02 boundary

Included: one immutable graph per PDF, one durable personal graph, incremental
concept/relation/Mention writes, exact node reuse, audited ambiguous merge
candidates, human accept/reject, revision events, granularity scores and Web
view filters.

Deferred: source deletion rollback, PDF replacement/versioning, multiple
knowledge workspaces, community detection, Agent recommendations, and automatic
embedding-model provisioning.
