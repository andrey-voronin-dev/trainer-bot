"""Owner's decision: no emoji in the bot or the Mini App — they look cheap; which ones,
if any, come back is decided separately. Typographic signs stay: ✓ ✕ × ‹ › ⇄ ↻ ★ ☆."""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WEBAPP_SRC = ROOT / "webapp" / "src"

# Pictographs, the emoji-capable symbol blocks (minus ★ ☆ ✓ ✕) and the emoji
# presentation selector / joiner.
EMOJI = re.compile(
    "[\U0001F000-\U0001FAFF\u2600-\u2604\u2607-\u2712\u2714\u2716-\u27BF\u2B00-\u2BFF\uFE0F\u200D]"
)


def _sources() -> list[Path]:
    bot = sorted((ROOT / "bot").rglob("*.py"))
    webapp = [
        p for p in sorted(WEBAPP_SRC.rglob("*"))
        if p.suffix in {".ts", ".tsx", ".css"}
        and not p.name.endswith((".test.ts", ".test.tsx"))
        and p.relative_to(WEBAPP_SRC).parts[0] != "test"
    ]
    return bot + webapp


def test_no_emoji_in_the_bot_or_the_mini_app():
    found = [
        f"{path.relative_to(ROOT)}:{number}: {line.strip()}"
        for path in _sources()
        for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1)
        if EMOJI.search(line)
    ]
    assert found == []


def test_the_check_tells_emoji_from_typographic_signs():
    assert EMOJI.search("✓ ✕ × ‹ › ⇄ ↻ ★ ☆ ▶ — «» №") is None
    for emoji in ("\U0001F94A", "\U0001F4AA", "⚖️", "✏", "➡", "⬅"):
        assert EMOJI.search(emoji), repr(emoji)
