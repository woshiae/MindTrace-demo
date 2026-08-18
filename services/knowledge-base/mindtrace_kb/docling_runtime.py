"""Connect Docling's official model downloader cache to its runtime."""

from __future__ import annotations

import os
from pathlib import Path


def configure_docling_artifacts() -> Path | None:
    """Use `docling-tools models download` output for offline inference.

    An explicit DOCLING_ARTIFACTS_PATH keeps precedence. Docling's downloader
    otherwise writes to `<cache_dir>/models`, while the parser does not select
    that path automatically.
    """

    from docling.datamodel.settings import settings

    # torch.compile reads Inductor templates with the active Windows code page;
    # on GBK systems this can fail before inference. Compilation is only an
    # optimization, so use Docling's supported eager mode on Windows.
    if os.name == "nt":
        settings.inference.compile_torch_models = False

    if settings.artifacts_path is not None:
        return Path(settings.artifacts_path).expanduser().resolve()
    downloaded_models = (Path(settings.cache_dir) / "models").expanduser()
    if downloaded_models.is_dir():
        settings.artifacts_path = downloaded_models
        return downloaded_models.resolve()
    return None
