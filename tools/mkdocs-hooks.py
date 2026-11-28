"""MkDocs hook: rewrite repository-relative links leaving docs/ to GitHub URLs.

Axiom's Markdown docs intentionally cite specs, tests, packages, and examples using
repo-relative paths (verified locally by `test/docs/link-integrity.test.ts`). When built
for GitHub Pages, those paths lie outside `docs/` and would 404 as relative URLs. This hook
rewrites verified repo-outside-docs links to `https://github.com/AZX-PBC-OSS/axiom/{blob,tree}/main/...`
while leaving all in-docs links untouched for `mkdocs build --strict` to validate.
"""

from __future__ import annotations

import os
import posixpath
import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
REPO_URL = "https://github.com/AZX-PBC-OSS/axiom"
LINK_RE = re.compile(r"(\[[^\]]*\]\()([^)\s]+)(\))")
FENCE_RE = re.compile(r"^```.*?^```", re.MULTILINE | re.DOTALL)


def _rewrite_segment(segment: str, page_dir_from_repo: str) -> str:
    def replace(match: re.Match[str]) -> str:
        prefix, target, suffix = match.groups()
        if re.match(r"^(?:[a-zA-Z][a-zA-Z0-9+.-]*:|//|#)", target):
            return match.group(0)
        path_part, sep, fragment = target.partition("#")
        if not path_part:
            return match.group(0)
        resolved = posixpath.normpath(posixpath.join(page_dir_from_repo, path_part))
        if resolved.startswith(".."):
            return match.group(0)
        disk_path = REPO_ROOT / resolved
        if not disk_path.exists():
            # Leave missing targets untouched so strict mode still flags them.
            return match.group(0)
        # Keep links to Markdown files or index-bearing directories inside docs/ so MkDocs
        # resolves and strictly validates them; directories without an index (such as docs/adr/)
        # and paths outside docs/ rewrite to GitHub so they never 404 on GitHub Pages.
        if resolved == "docs" or resolved.startswith("docs/"):
            if disk_path.is_file():
                return match.group(0)
            if (disk_path / "index.md").exists() or (disk_path / "README.md").exists():
                return match.group(0)
        kind = "tree" if disk_path.is_dir() else "blob"
        url = f"{REPO_URL}/{kind}/main/{resolved}{sep}{fragment}"
        return f"{prefix}{url}{suffix}"

    return LINK_RE.sub(replace, segment)


def on_page_markdown(markdown: str, page, config, files) -> str:  # noqa: ANN001
    page_dir_from_repo = posixpath.dirname(posixpath.join("docs", page.file.src_uri))
    parts: list[str] = []
    last = 0
    for fence in FENCE_RE.finditer(markdown):
        parts.append(_rewrite_segment(markdown[last : fence.start()], page_dir_from_repo))
        parts.append(fence.group(0))
        last = fence.end()
    parts.append(_rewrite_segment(markdown[last:], page_dir_from_repo))
    return "".join(parts)
