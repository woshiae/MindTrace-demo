# Upstream reuse

MindTrace deliberately reuses existing open-source ingestion, retrieval, and
graph-building projects. Project-specific code should remain a thin adapter.

## NotebookLM-Lite

- Repository: https://github.com/LRriver/NotebookLM-Lite
- Pinned commit: `0fb41d0d79267b29300ba31c12b8a5217cf416ad`
- License: Apache License 2.0
- Vendored path: `vendor/notebooklm_lite/backend`
- Unmodified license: `vendor/notebooklm_lite/LICENSE`

The complete upstream backend package is vendored so its relative imports and
repository behavior stay intact. MindTrace currently calls its domain models,
`SeekDBRepository`, `SeekDBVectorStore`, and `LiteLLMProvider`.

## Docling-Graph

- Repository: https://github.com/docling-project/docling-graph
- Reviewed commit: `19815e3147503f78a06e263255667e237830bab9`
- Package version: `1.9.1`
- License: MIT
- Integration: pinned Python dependency; not copied

MindTrace uses its `DocumentProcessor`, HybridChunker integration, deterministic
node IDs, graph conversion, and detailed provenance ledger. The custom
OpenAI-compatible client follows upstream example
`docs/examples/scripts/12_custom_llm_client.py`.

## SeekDB

- Repository: https://github.com/oceanbase/pyseekdb
- License: Apache License 2.0
- Integration: Python dependency used through NotebookLM-Lite's repository

SQLite fallback is enabled for local development when no embedding model is
configured. The current embedded `pylibseekdb` runtime is Linux-only, so Windows
uses the upstream repository's explicit SQLite/BM25 fallback; a Linux/WSL
deployment can switch to native SeekDB when a compatible embedding profile is
supplied.
