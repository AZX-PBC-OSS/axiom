"""MkDocs hook: normalize custom code fences and rewrite repository-relative links.

Axiom's Markdown docs intentionally cite specs, tests, packages, and examples using
repo-relative paths (verified offline by `tools/check-docs-links.ts` in `pnpm docs:check`), and use
repo-specific fence markers (`axiom-schema`, `axiom`, `ladder-l0..l4`, `no-extract`, and the ids and
flags `tools/extract-doc-snippets.ts` addresses a snippet by) that extractors read directly from
source files. At MkDocs build time this hook:

1. Normalizes custom fence info strings for Pygments/Material rendering without modifying
   source Markdown files: the ladder ids become a titled block, and the snippet corpus's own
   tokens are dropped so the language is all that reaches the highlighter.
2. Rewrites verified repo-outside-docs links (and index-less `docs/` directories) to
   GitHub URLs derived from `config["repo_url"]`, skipping fenced blocks and inline code
   spans while still matching links whose label contains inline code.
3. Marks links to `docs/llms.txt` with `{ target="_blank" data-md-instant="false" }` so
   Material's instant navigation does not try to XHR-load raw plain text.
"""

from __future__ import annotations

import posixpath
import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
REPO_URL = "https://github.com/AZX-PBC-OSS/axiom"

SCHEME_OR_FRAGMENT_RE = re.compile(r"^(?:[a-zA-Z][a-zA-Z0-9+.-]*:|//|#)")
OPEN_FENCE_RE = re.compile(r"^([ \t]*)(`{3,}|~{3,})(.*)$")
LADDER_FENCE_RE = re.compile(r"^(ts|tsx)\s+ladder-(l[0-4])$")
# A TypeScript fence's info string may also carry snippet-corpus metadata: the id the corpus
# addresses a block by (`quickstart`) and the flags describing it (`no-extract`, `react-native`).
# `tools/extract-doc-snippets.ts` reads them, Pygments does not, so a bare lowercase-hyphenated
# token after the language is dropped. A rendering attribute carries `=` or `{...}` and is kept.
TS_FENCE_RE = re.compile(r"^(typescript|tsx|ts)(?:\s+(.*))?$")
SNIPPET_TOKEN_RE = re.compile(r"^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$")
ATTR_LIST_RE = re.compile(r"[ ]*\{[^}\n]*\}")
LLMS_ATTR_LIST = '{ target="_blank" data-md-instant="false" }'


def _fence_tokens(attributes: str) -> list[str]:
    """Split outside quotes, retaining spelling; shlex either splits inside quotes or drops them."""
    tokens: list[str] = []
    start: int | None = None
    quote: str | None = None
    escaped = False
    for index, char in enumerate(attributes):
        if start is None:
            if char.isspace():
                continue
            start = index
        if quote is not None:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == quote:
                quote = None
        elif char in ('"', "'"):
            quote = char
        elif char.isspace():
            tokens.append(attributes[start:index])
            start = None
    if start is not None:
        tokens.append(attributes[start:])
    return tokens


def _normalize_fence_info(info: str) -> str:
    stripped = info.strip()
    if not stripped:
        return info
    ladder_match = LADDER_FENCE_RE.match(stripped)
    if ladder_match:
        lang, level = ladder_match.groups()
        return f'{lang} title="Adoption Ladder {level}"'
    if stripped == "axiom-schema":
        return 'json title="axiom-schema (verified)"'
    if stripped == "axiom":
        return 'yaml title="Expr v1 (verified)"'
    ts_match = TS_FENCE_RE.match(stripped)
    if ts_match:
        lang, attributes = ts_match.groups()
        kept = [
            token
            for token in _fence_tokens(attributes or "")
            if not SNIPPET_TOKEN_RE.match(token)
        ]
        return " ".join([lang, *kept])
    return info


def _find_code_span_end(text: str, start: int) -> int | None:
    """Return the index right after the closing backtick run matching `text[start]`, or None."""
    n = len(text)
    tick_end = start
    while tick_end < n and text[tick_end] == "`":
        tick_end += 1
    tick_count = tick_end - start
    pos = tick_end
    while pos < n:
        idx = text.find("`", pos)
        if idx == -1:
            return None
        run_end = idx
        while run_end < n and text[run_end] == "`":
            run_end += 1
        if run_end - idx == tick_count:
            return run_end
        pos = run_end
    return None


def _find_link_label_end(text: str, start: int) -> int | None:
    """Return the index of the `]` matching `text[start] == '['`, skipping code spans."""
    n = len(text)
    depth = 1
    pos = start + 1
    while pos < n:
        ch = text[pos]
        if ch == "\\" and pos + 1 < n:
            pos += 2
            continue
        if ch == "`":
            code_end = _find_code_span_end(text, pos)
            if code_end is not None:
                pos = code_end
                continue
            while pos < n and text[pos] == "`":
                pos += 1
            continue
        if ch == "\n":
            # Do not let an unmatched `[` span across a paragraph break.
            next_pos = pos + 1
            while next_pos < n and text[next_pos] in (" ", "\t", "\r"):
                next_pos += 1
            if next_pos < n and text[next_pos] == "\n":
                return None
            pos += 1
            continue
        if ch == "[":
            depth += 1
        elif ch == "]":
            depth -= 1
            if depth == 0:
                return pos
        pos += 1
    return None


def _parse_link_destination(text: str, open_paren: int) -> tuple[str, str, int] | None:
    """Parse `(target)` or `(target "title")` starting at `open_paren`."""
    n = len(text)
    pos = open_paren + 1
    if pos >= n or text[pos].isspace() or text[pos] == ")":
        return None
    paren_depth = 0
    while pos < n and not text[pos].isspace():
        ch = text[pos]
        if ch == "(":
            paren_depth += 1
        elif ch == ")":
            if paren_depth == 0:
                break
            paren_depth -= 1
        pos += 1
    target = text[open_paren + 1 : pos]
    if not target or pos >= n:
        return None
    if text[pos] == ")":
        return target, ")", pos + 1
    if text[pos] in (" ", "\t"):
        quote: str | None = None
        scan = pos
        while scan < n and text[scan] != "\n":
            ch = text[scan]
            if quote is not None:
                if ch == "\\" and scan + 1 < n:
                    scan += 2
                    continue
                if ch == quote:
                    quote = None
            else:
                if ch in ('"', "'"):
                    quote = ch
                elif ch == ")":
                    return target, text[pos : scan + 1], scan + 1
            scan += 1
    return None


def _rewrite_link(
    label_and_open: str,
    target: str,
    tail: str,
    has_attr_list: bool,
    page_dir_from_repo: str,
    repo_url: str,
) -> str:
    if SCHEME_OR_FRAGMENT_RE.match(target):
        return f"{label_and_open}{target}{tail}"
    path_part, sep, fragment = target.partition("#")
    if not path_part:
        return f"{label_and_open}{target}{tail}"
    resolved = posixpath.normpath(posixpath.join(page_dir_from_repo, path_part))
    if resolved.startswith(".."):
        return f"{label_and_open}{target}{tail}"
    disk_path = REPO_ROOT / resolved
    if not disk_path.exists():
        # Leave missing targets untouched so strict mode still flags them.
        return f"{label_and_open}{target}{tail}"
    # Keep links to Markdown files or index-bearing directories inside docs/ so MkDocs
    # resolves and strictly validates them; directories without an index (such as docs/adr/)
    # and paths outside docs/ rewrite to GitHub so they never 404 on GitHub Pages.
    if resolved == "docs" or resolved.startswith("docs/"):
        if disk_path.is_file():
            if resolved == "docs/llms.txt" and not has_attr_list:
                return f"{label_and_open}{target}{tail}{LLMS_ATTR_LIST}"
            return f"{label_and_open}{target}{tail}"
        if (disk_path / "index.md").exists() or (disk_path / "README.md").exists():
            return f"{label_and_open}{target}{tail}"
    kind = "tree" if disk_path.is_dir() else "blob"
    url = f"{repo_url}/{kind}/main/{resolved}{sep}{fragment}"
    return f"{label_and_open}{url}{tail}"


def _rewrite_prose(text: str, page_dir_from_repo: str, repo_url: str) -> str:
    out: list[str] = []
    n = len(text)
    pos = 0
    while pos < n:
        ch = text[pos]
        if ch == "\\" and pos + 1 < n:
            out.append(text[pos : pos + 2])
            pos += 2
            continue
        if ch == "`":
            code_end = _find_code_span_end(text, pos)
            if code_end is not None:
                out.append(text[pos:code_end])
                pos = code_end
                continue
            tick_end = pos
            while tick_end < n and text[tick_end] == "`":
                tick_end += 1
            out.append(text[pos:tick_end])
            pos = tick_end
            continue
        if ch == "[":
            label_end = _find_link_label_end(text, pos)
            if label_end is not None and label_end + 1 < n and text[label_end + 1] == "(":
                parsed = _parse_link_destination(text, label_end + 1)
                if parsed is not None:
                    target, tail, next_pos = parsed
                    has_attr_list = bool(ATTR_LIST_RE.match(text, next_pos))
                    out.append(
                        _rewrite_link(
                            text[pos : label_end + 2],
                            target,
                            tail,
                            has_attr_list,
                            page_dir_from_repo,
                            repo_url,
                        )
                    )
                    pos = next_pos
                    continue
            out.append("[")
            pos += 1
            continue
        next_special = pos + 1
        while next_special < n and text[next_special] not in ("\\", "`", "["):
            next_special += 1
        out.append(text[pos:next_special])
        pos = next_special
    return "".join(out)


def _is_closing_fence(body: str, fence_char: str, fence_len: int) -> bool:
    stripped = body.lstrip(" \t")
    if not stripped or stripped[0] != fence_char:
        return False
    run_len = 0
    while run_len < len(stripped) and stripped[run_len] == fence_char:
        run_len += 1
    return run_len >= fence_len and stripped[run_len:].strip(" \t") == ""


def on_page_markdown(markdown: str, page, config, files) -> str:  # noqa: ANN001
    repo_url = (config.get("repo_url") or REPO_URL).rstrip("/")
    page_dir_from_repo = posixpath.dirname(posixpath.join("docs", page.file.src_uri))

    output: list[str] = []
    prose_lines: list[str] = []
    open_fence: tuple[str, int] | None = None

    for line in markdown.splitlines(keepends=True):
        body = line.rstrip("\r\n")
        eol = line[len(body) :]

        if open_fence is None:
            match = OPEN_FENCE_RE.match(body)
            if match is not None:
                indent, fence, info = match.groups()
                fence_char = fence[0]
                # CommonMark: backtick fence info strings cannot contain backticks.
                if not (fence_char == "`" and "`" in info):
                    if prose_lines:
                        output.append(
                            _rewrite_prose("".join(prose_lines), page_dir_from_repo, repo_url)
                        )
                        prose_lines.clear()
                    output.append(f"{indent}{fence}{_normalize_fence_info(info)}{eol}")
                    open_fence = (fence_char, len(fence))
                    continue
            prose_lines.append(line)
        else:
            output.append(line)
            if _is_closing_fence(body, open_fence[0], open_fence[1]):
                open_fence = None

    if prose_lines:
        output.append(_rewrite_prose("".join(prose_lines), page_dir_from_repo, repo_url))

    return "".join(output)
