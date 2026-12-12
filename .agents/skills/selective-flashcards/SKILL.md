---
name: selective-flashcards
description: Author, edit, and sync Year 6 NSW Selective flashcards for Selective Lab's built-in FSRS flashcard system. Dynamically inherits minimal atomic card-craft from the user's personal `anki-cards` skill while overriding fronts to ELI5 Year 6 clarity, actively encouraging inline SVG diagrams, and adapting output format, pronumeral keys, and Neon CLI sync to Selective Lab.
---

# Selective Lab Flashcards (Adapter)

## 1. Inherit atomic card-craft live (never duplicate)
Before authoring or editing cards, **read `~/.agents/skills/anki-cards/SKILL.md` live** (and `~/.agents/skills/anki-cards/references/diagrams.md` when drawing diagrams).

Follow the **back-density & anti-bloat rules** from `anki-cards/SKILL.md` verbatim — including:
- Goal & priority order (minimum cognitive load per card first, waste/duplicate removal second, accuracy always).
- Universal `[1]` default (≥75–85% `[1]`), bullet-only backs, `[n]` count matching exact back bullets, symbol logic (`→`, `↑`, `↓`, `⇒`, `∴`, `vs`), no answer leakage, no stealth extras, no subjective ranking words (`main`, `key`, `major`, `chief`).

**Override** `anki-cards/SKILL.md` §2 Front phrasing (use ELI5 Year 6 questions below instead of compressed HSC telegraphese), §5–§6 (MathJax, raw HTML tags, AnkiConnect `anki.py`, AnkiMCP, TSV format), and HSC-only assumptions in §1.6–§1.7. Use the Selective Lab rules below instead.

---

## 2. Selective Lab Overrides

### A. ELI5 Fronts + Minimal Atomic Backs (Override `anki-cards` §2)
The student is in Year 6 — do **not** assume HSC-level inference or compressed shorthand on the front:
- **Plain, concrete ELI5 questions on `front`:** Write a clear, natural Year 6 question that spells out the setup directly with zero guesswork — avoid telegraphic `Topic — abstract noun?` or `Word — 'X' ⇒ attitude?` shorthand. Whenever a front uses abstract letters (`n`, `k`, `L`, `a`, `b`, `c`), ground them in plain words or a tiny concrete hook (without leaking the answer) so the prompt never reads like an abstract algebra riddle.
  - Bad (HSC shorthand): `Rhombus or kite — area formula using diagonals? [1]`
  - Good (ELI5 Year 6): `How do you find the area of a rhombus or kite using its two diagonals? [1]`
  - Bad (vague abstract letters): `Repeating cycle of length L — what does remainder 0 mean when dividing k by L? [1]`
  - Good (concrete ELI5): `Suppose items repeat in a cycle of length L (like a 5-colour pattern over and over). When you divide a position number by L and get remainder 0, which item in the cycle is it? [1]`
  - Bad: `Ratio transfer (A gives items to B) — what quantity stays invariant? [1]`
  - Good: `In a ratio problem where A gives some items to B, what amount stays the same? [1]`
  - Bad: `Tone word — 'sceptical' ⇒ attitude? [1]`
  - Good: `If a writer's tone is 'sceptical', what attitude are they showing? [1]`
- **Still keep every card-craft guard on `front`:** end with `[n]` matching the exact back bullet count, match verb/plurality to the back, avoid subjective ranking words (`main`/`key`/`major`), and **never** leak the answer.
- **Keep `back` strictly minimal and atomic:** Do **not** bloat `back` into paragraphs. Keep `≥75–85%` `[1]` cards, 1–5 words or one compact formula per bullet, so recall stays effortless and fast.

### B. Diagrams Actively Encouraged — Choose Front (`visual`) vs Back (`backVisual`) Carefully
Visualisation is the easiest way for a Year 6 learner to grasp maths, geometry, 3D solids, angles, units/scaling, logic overlaps, and spatial Thinking — and Selective Lab supports **both** front diagrams (`visual`) and back diagrams (`backVisual`):
- **Use `visual` (front)** when seeing the setup, shape, or labels makes the question click *without* leaking the answer (e.g. rhombus with perpendicular diagonals `d₁` and `d₂`, triangle with `b` and `h`, circle with `r`, parallel lines with angles `a, b, c, d`, clock face, compass, Venn overlap).
- **Use `backVisual` (back)** when the whole visual payoff *is* the answer, worked breakdown, or right-vs-wrong contrast — e.g.:
  - Cube nets: show the **two invalid nets** (`2×2 block ✗`, `4-in-a-row same side ✗`) alongside a **valid cross** (`✓`) on `backVisual` — **never** waste the front with a vague `?` placeholder box!
  - Painted `n × n × n` cubes: plain `n × n × n` cube on `visual` (front) → highlighted corners / edges / face centres / hidden inner core on `backVisual` (back).
  - Polygon interior angles: plain polygon on `visual` → polygon sliced by diagonals into `(n − 2)` triangles on `backVisual`.
  - Semicircle perimeter, `1 m² = 100 cm × 100 cm`, `k²` scaling, isosceles/trapezium/rhombus tick marks, unfolded paper symmetry, filled Pascal grid numbers (`1, 1, 1 / 1, 2, 3 / 1, 3, 6`).
- **Seamless zero-scroll swap:** If a card has *only* `backVisual`, it appears cleanly below the back bullets after reveal. If a card has *both* `visual` and `backVisual`, Selective Lab upgrades the top diagram in-place to `backVisual` upon reveal — keeping every card single-screen with zero vertical scroll.
- **Schema:** Both `visual` and `backVisual` use `{ "visualType": "inline_svg", "svgMarkup": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"...\" font-family=\"AnthropicSansText\">...</svg>", "altText": "...", "caption": "..." }` (**must** use `visualType: "inline_svg"`, never `"kind": "svg"`).
- **Frameless fit & hygiene:** Compact viewBoxes (`0 0 360 180` to `420 195`, or `0 0 280 185` for square/isometric shapes) that sit crisply inside `max-h-[210px] sm:max-h-[235px]`. Use Selective Lab's palette (`#FFFFFF`, `#FAF8F5`, `#F3EFE8`, ink `#113C36` / `#4A5955` / `#78756E`, borders `#E5DFD5` / `#CFC6B9`, accents `#F29A63`, `#1F7A4C`, `#3B5B6D`, `#B83A28`), `font-family="AnthropicSansText"` once on `<svg>`, and Unicode `²`/`³`/`₁`/`₂`/`°` inside SVG `<text>` (never raw `^`). Front visuals and their `altText`/`caption` must **never** leak the answer.

### C. Quick-Check MCQs (`check`) — Selective-Grade Craft (No Easy Slop)
Selective Lab unpredictably triggers a card's `check` MCQ on `Good`/`Easy` taps (and downgrades failed checks to `Again`) so the learner cannot coast by tapping `Good` blindly. Apply the distractor & question-craft essence of `docs/selective-lab-question-skill/SKILL.md` §4:
- **Test ONLY this card's single concept** through a fresh, concrete Year 6 application (numbers, mini-scenario, short sentence, or realistic snippet) — **never** restate the card's back verbatim or ask a trivial definition lookup that can be guessed in 1 second.
- **Diagnostic single-error distractors (all 3 wrong options must be genuinely tempting):** Every wrong option must be the exact result of one specific student mistake — e.g.:
  - *Maths:* forgetting `½` (`bh` instead of `½bh`), using the slanted side instead of perpendicular height, forgetting the flat diameter on a semicircle (`πr` instead of `πr + 2r`), off-by-one (`n` instead of `n−1` gaps, `b − a` instead of `b − a + 1`), linear scaling (`k` instead of `k²`/`k³`), subtracting 20% instead of `÷ 1.2`.
  - *Thinking:* picking the converse/inverse trap, confusing "some A are B" with "some A are not B", picking an appealing off-topic fact instead of attacking the evidence→conclusion bridge.
  - *Reading / Writing:* contrasting the closest real cousin word (`ambivalent` vs `indifferent`, `sceptical` vs `cynical`, `subsequently` vs `consequently`, `despite` vs `although`, `its` vs `it's`), never obviously silly/unrelated words.
- **Strict answer hygiene:** Equal-length, equally plausible options (correct option never noticeably longer than distractors); zero `"all/none of the above"`; rotate `correctIndex` evenly across `0..3`; verify every maths calculation silently in Node; include a crisp 1-line `explanation` naming both why the answer works and the trap.

### D. Rendering Format (`CardFace.tsx` + `FormattedText.tsx`)
Selective Lab renders plain text through `FormattedText`, **not** HTML or MathJax:
- **Bullets & line breaks:** use real `\n` with `• ` bullets (`• point 1\n• point 2`). Never `<br>`, `<ul>`, `<b>`, `<i>`, or `&lt;`.
- **Emphasis:** Markdown `**bold**` and `*italic*` (at most one bold key term per bullet, matching `anki-cards`).
- **Maths:** Unicode symbols (`×`, `÷`, `−`, `½`, `⅓`, `⅔`, `π`, `°`, `≠`, `≤`, `≥`, `≈`, `cm²`, `m³`, `₁`, `₂`) and caret exponents (`x^2`, `10^3`, `(n−2)^2`, `2^n` — auto-typeset as superscripts). **Never** MathJax `\( ... \)` or `$ ... $`.
- **Cloze (optional):** `cardType: "cloze"` with `{{c1::answer}}` or `{{c1::answer::hint}}` in `front`.

### E. Year 6 NSW Selective Scope & Pronumeral Key
- **Scope:** Strictly NSW Stage 3 (Year 5–6) Selective per `docs/selective-lab-question-skill/SKILL.md` §1 (no quadratics, formal `nCr`/`nPr`, trig/radians, logs, calculus, or Latin fallacy jargon).
- **Pronumeral thinking + `extra` key:** Keep real compact pronumeral formulas on `back` (e.g. `• A = ½bh`, `• A = ½d₁d₂`, `• F + V − E = 2`) so the student adapts to algebraic notation — **do not** expand formulas into wordy sentences on `back`. Whenever a card uses pronumerals or symbols a Year 6 student may not know cold, put a crisp 1-line plain-English key in `extra` (rendered muted below the back after reveal), e.g.:
  - `A = area, b = base, h = straight-up height at 90° to base (bh means b × h).`
  - `d₁, d₂ = lengths of the two diagonals (d₁d₂ means d₁ × d₂).`
- **No HSC formula sheet:** Unlike HSC, the NSW Selective test has **no formula sheet** — core formulas, unit/scale traps, angle sums, and instant benchmarks are high-priority cards.
- **Definitions:** Only include definitions where confusing two terms or missing a technical edge case loses marks (e.g. prime vs composite, factor vs multiple, tone words, core literary devices). Skip trivial Stage 2 facts and Latin jargon.
- **Tags:** Empty `[]` by default; `["mistakes"]` for exam-error cards (optionally link `sourceQuestionId`).

### F. Manifest Contract & CLI Sync
Write manifests under `batches/flashcards/<name>.json` (kept out of git via `batches/`). Schema (`src/shared/flashcards.ts`):

```json
{
  "decks": [
    {
      "name": "Maths::Formulas & Units",
      "description": "...",
      "section": "MATH",
      "config": { "newPerDay": 15, "reviewPerDay": 200, "desiredRetention": 0.94 }
    }
  ],
  "cards": [
    {
      "cardId": "starter_math_area_rhombus_kite_v1",
      "deck": "Maths::Formulas & Units",
      "cardType": "basic",
      "front": "How do you find the area of a rhombus or kite using its two diagonals? [1]",
      "back": "• A = ½d₁d₂",
      "extra": "A = area; d₁, d₂ = lengths of the two diagonals (d₁d₂ means d₁ × d₂).",
      "tags": []
    }
  ]
}
```

- `section`: `MATH | READ | THINK | WRIT | GENERAL`.
- `cardId`: deterministic stable slug (`<batch>_<sec>_<topic>_v1`) so re-pushing updates cards in place without losing FSRS history.
- Today's one-tap session defaults to **15 new cards/day** (user-adjustable `0–100` on the Flashcards hub, persisted in `LearnerPreferences.flashcardsDailyNewLimit`) while due reviews stack normally; individual deck configs default to `newPerDay: 15`.
- Curated decks live under the shared pool (`__shared__`); every user has isolated per-user FSRS review states and logs.

**Sync commands (run from repo root):**
```bash
npm run flashcards:stats                                          # inspect live decks & Joy's progress
npm run flashcards:pull -- --out batches/flashcards/pull.json     # pull live shared pool for local editing
npm run flashcards:push -- batches/flashcards/<file>.json --dry-run
npm run flashcards:push -- batches/flashcards/<file>.json         # push to shared Neon pool (__shared__)
npm run flashcards:delete -- --card <cardId> | --deck <deckId>
```

Always `--dry-run` first and verify 0 errors before pushing. Pushing updates cards in place immediately on the next focus/refresh on Joy's iPad.
