#!/usr/bin/env python3
"""Regenerate the bundled Noto Sans TC subset and its glyph manifest.

The panel font is a subset, so any new UI string can introduce a glyph the
browser renders as a box. Run this after changing UI text:

    python3 scripts/farm-v2-font-subset.py /path/to/NotoSansTC[wght].ttf

Requires fonttools + brotli (pip install fonttools brotli). The source font is
the Google Fonts variable build of Noto Sans TC (SIL OFL 1.1).
"""
import hashlib
import json
import pathlib
import subprocess
import sys
import tempfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
TARGET = ROOT / "artifacts/qiankun-farm/src/game/v2/farm-v2-noto-sans-tc.woff2"
MANIFEST = TARGET.with_suffix(".glyphs.json")
PUNCTUATION = "，。、；：「」『』（）？！…─·～％＄＆＃＠＊＋－＝／＼｜【】〈〉《》　"


def charset() -> set[str]:
    from fontTools.ttLib import TTFont

    chars = {chr(cp) for cp in range(0x20, 0x7F)}
    chars |= set(PUNCTUATION)
    if TARGET.exists():
        font = TTFont(str(TARGET))
        for table in font["cmap"].tables:
            chars |= {chr(cp) for cp in table.cmap}
    for path in (ROOT / "artifacts/qiankun-farm/src").rglob("*"):
        if path.suffix in {".ts", ".tsx", ".css", ".html"} and not path.name.endswith((".test.ts", ".test.tsx")):
            chars |= set(path.read_text(encoding="utf-8", errors="ignore"))
    return {c for c in chars if c.isprintable() and c not in "\n\r\t"}


def main(source: str) -> None:
    from fontTools.ttLib import TTFont

    text = "".join(sorted(charset()))
    with tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False, encoding="utf-8") as handle:
        handle.write(text)
        text_file = handle.name
    subprocess.run(
        [sys.executable, "-m", "fontTools.subset", source, f"--text-file={text_file}",
         "--flavor=woff2", "--layout-features=*", f"--output-file={TARGET}"],
        check=True,
    )
    data = TARGET.read_bytes()
    font = TTFont(str(TARGET))
    codepoints = sorted({cp for table in font["cmap"].tables for cp in table.cmap})
    ranges: list[list[int]] = []
    for cp in codepoints:
        if ranges and cp == ranges[-1][1] + 1:
            ranges[-1][1] = cp
        else:
            ranges.append([cp, cp])
    MANIFEST.write_text(json.dumps({
        "_comment": "Generated from the bundled woff2 by scripts/farm-v2-font-subset.py.",
        "sha256": hashlib.sha256(data).hexdigest(),
        "bytes": len(data),
        "ranges": ranges,
    }, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"{TARGET.name}: {len(data)} bytes, {len(codepoints)} codepoints")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("usage: farm-v2-font-subset.py /path/to/NotoSansTC[wght].ttf")
    main(sys.argv[1])
