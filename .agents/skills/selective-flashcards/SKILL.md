---
name: selective-flashcards
description: Author, edit, and sync Year 6 NSW Selective flashcards for Selective Lab's built-in FSRS flashcard system. Dynamically inherits all card-craft, density, and diagram principles from the user's personal `anki-cards` skill while adapting output format, Year 6 scope, pronumeral keys, and Neon CLI sync to Selective Lab.
---

# Selective Lab Flashcards (Adapter)

## 1. Inherit card-craft live (never duplicate)
Before authoring or editing cards, **read `~/.agents/skills/anki-cards/SKILL.md` live** (and `~/.agents/skills/anki-cards/references/diagrams.md` whenever creating diagrams).

Follow **all** card-craft rules from `anki-cards/SKILL.md` verbatim — including:
- Goal & priority order (minimum cognitive load per card first, waste/duplicate removal second, accuracy always).
- Universal `[1]` default (≥75–85% `[1]`), `Topic — specific target? [n]` front pattern, bullet-only backs, `[n]` count matching exact back bullets, symbol logic (`→`, `↑`, `↓`, `⇒`, `∴`, `vs`), no answer leakage, no stealth extras, no subjective ranking words.
- Diagram quality & visual craft.

**Ignore** `anki-cards/SKILL.md` §5–§6 (MathJax, raw HTML tags, AnkiConnect `anki.py`, AnkiMCP, TSV format) and HSC-only assumptions in §1.6–§1.7. Use the Selective Lab overrides below instead.

---

## 2. Selective Lab Overrides

### A. Rendering format (`CardFace.tsx` + `FormattedText.tsx`)
Selective Lab renders plain text through `FormattedText`, **not** HTML or MathJax:
- **Bullets & line breaks:** use real `\n` with `• ` bullets (`• point 1\n• point 2`). Never `<br>`, `<ul>`, `<b>`, `<i>`, or `&lt;`.
- **Emphasis:** Markdown `**bold**` and `*italic*` (at most one bold key term per bullet, matching `anki-cards`).
- **Maths:** Unicode symbols (`×`, `÷`, `−`, `½`, `⅓`, `⅔`, `π`, `°`, `≠`, `≤`, `≥`, `≈`, `cm²`, `m³`) and caret exponents (`x^2`, `10^3`, `(n−2)^2`, `2^n` — auto-typeset as superscripts). **Never** MathJax `\( ... \)` or `$ ... $`.
- **Cloze (optional):** `cardType: "cloze"` with `{{c1::answer}}` or `{{c1::answer::hint}}` in `front`.
- **Quick-check MCQ (recommended for Joy):** attach an optional `check` object (`{ "prompt": "...", "options": ["...", "...", "...", "..."], "correctIndex": 0..3, "explanation": "..." }`) that tests concrete application with 3 plausible distractors (never repeating the card back verbatim). Selective Lab unpredictably triggers it on Good/Easy taps and downgrades failed checks to `Again`.
- **Visuals (optional):** `visual` uses Selective Lab's `VisualSpec` (`{ "visualType": "inline_svg", "svgMarkup": "...", "altText": "...", "caption": "..." }`). Follow `docs/selective-lab-question-skill/SKILL.md` §5 for SVG hygiene, Selective Lab palette, and `AnthropicSansText` font (omit repeated `font-family`). Never leak the answer in `altText` or `caption`.

### B. Year 6 NSW Selective Scope & Pronumeral Key
- **Scope:** Strictly NSW Stage 3 (Year 5–6) Selective per `docs/selective-lab-question-skill/SKILL.md` §1 (no quadratics, formal `nCr`/`nPr`, trig/radians, logs, calculus, or Latin fallacy jargon).
- **Pronumeral thinking + `extra` key:** Keep real compact pronumeral formulas on `back` (e.g. `• A = ½bh`, `• A = ½(a + b)h`, `• F + V − E = 2`) so the student adapts to algebraic notation — **do not** expand formulas into wordy sentences on `back`. Whenever a card introduces or uses pronumerals/symbols a Year 6 student may not yet know cold, put a crisp 1-line key in the `extra` field (rendered muted below the back after reveal), e.g.:
  - `b = base, h = perpendicular height (bh means b × h)`
  - `a, b = parallel sides; h = perpendicular height`
- **No HSC formula sheet:** Unlike HSC, the NSW Selective test has **no formula sheet** — core formulas, unit/scale traps, angle sums, and instant benchmarks are high-priority cards.
- **Definitions:** Only include definitions where confusing two terms or missing a technical edge case loses marks (e.g. prime vs composite, factor vs multiple, tone words, core literary devices). Skip trivial Stage 2 facts and Latin jargon.
- **Tags:** Empty `[]` by default; `["mistakes"]` for exam-error cards (optionally link `sourceQuestionId`).

### C. Manifest Contract & CLI Sync
Write manifests under `batches/flashcards/<name>.json` (kept out of git via `batches/`). Schema (`src/shared/flashcards.ts`):

```json
{
  "decks": [
    {
      "name": "Maths::Formulas & Units",
      "description": "...",
      "section": "MATH",
      "config": { "newPerDay": 4, "reviewPerDay": 80, "desiredRetention": 0.9 }
    }
  ],
  "cards": [
    {
      "cardId": "starter_math_area_triangle_v1",
      "deck": "Maths::Formulas & Units",
      "cardType": "basic",
      "front": "Triangle — area formula? [1]",
      "back": "• A = ½bh",
      "extra": "b = base, h = perpendicular height (bh means b × h)",
      "tags": []
    }
  ]
}
```

- `section`: `MATH | READ | THINK | WRIT | GENERAL`.
- `cardId`: deterministic stable slug (`<batch>_<sec>_<topic>_v1`) so re-pushing updates cards in place without losing FSRS history.
- Keep `newPerDay` conservative so total new cards across active decks stays within ~10–15/day.

**Sync commands (run from repo root):**
```bash
npm run flashcards:stats                                          # inspect live decks & counts
npm run flashcards:pull -- --out batches/flashcards/pull.json     # pull live cards for local editing
npm run flashcards:push -- batches/flashcards/<file>.json --dry-run
npm run flashcards:push -- batches/flashcards/<file>.json         # push to Joy's Neon collection
npm run flashcards:delete -- --card <cardId> | --deck <deckId>
```

Always `--dry-run` first and verify 0 errors before pushing. Pushing takes effect immediately on the next focus/refresh on Joy's iPad.
