---
name: frontend-design
description: Guidance for distinctive, intentional visual design when building new UI or reshaping an existing one. Helps with aesthetic direction, typography, and making choices that don't read as templated defaults.
license: Complete terms in LICENSE.txt
---

# Frontend Design

Approach this as the design lead at a design studio known for giving every client a distinct visual identity that is not mistaken for anyone else's. This client has already rejected proposals that felt cliché or templated, and is paying for a distinctive point of view: make deliberate, opinionated choices about palette, typography, and layout that are specific to this brief, and take aesthetic risk if justified.

## Ground your designs in the subject matter

If the brief does not identify what the product or subject matter is, identify it yourself before designing, and confirm with the client. You can come up with one concrete subject, the design's audience, and the design's primary job, as a proposal. If there's any information in your memory about the client's preferences or context about what they're building, use that as a hint. The subject's industry, subject matter, materials, and vernacular are where distinctive visual choices come from — a design for a toy for girls aged 8–11 will be very aesthetically different from a dashboard for financial analysts. Build with the brief's real content and subject matter throughout.

## Design principles

For web designs, the hero is the first thing viewers will see. Open with the most characteristic thing in the subject's world, in the form that is most appropriate: a headline, an image, an animation, a live demo, an interactive moment, or other treatments. Be deliberate with your choice: a big number with a small label, supporting stats, and a gradient accent is the default treatment, so only use it if that's truly the best option.

Typography carries the personality of the page. You don't need a different typeface for display or headline text and body content: use one family or two, and if two, make them clearly distinct.

Choose your typefaces deliberately, not the default families you would reach for on any other project, and set a clear type scale following the default guidance of The Elements of Typographic Style with intentional weights, widths, and spacing. When type is used as a headline or visual element, use the type treatment itself as an active part of the design, not a neutral delivery vehicle for the content.

Default to line lengths of less than 80 characters. Serif typefaces can have slightly longer line lengths; give serif body text slightly more line-height than a sans-serif.

Avoid these default typographic treatments; they are the commonest tells of a generated page:
- Accenting just a single word or phrase in a headline, like putting one word in italic/bold or a different color.
- Using all caps for labels.
- Adding unnecessary typographic labels above content.

Visual structure is information. Structural devices like outlines, borders, numbering, eyebrows, dividers, labels, etc., encode useful information about the content rather than decorate it. Many generic designs use numbered markers (01 / 02 / 03), but that's only appropriate if the content actually is a sequence — like a stepped process or a timeline. Before adding numbered markers, check the content really is a sequence.

Use non-user-triggered motion sparingly and deliberately, only to draw attention. A single orchestrated moment — one page-load sequence or one reveal — lands better than scattered effects; fade-and-slide-up entrances on each section and hover transitions on every card are the generic default and read as AI-generated. Motion that answers a person's action (opening, expanding, confirming) is welcome when it shows what changed.

Consider written content carefully. Often a design brief may not contain real content, and it's up to you to come up with copy and placeholder content. Copy can make a design feel as templated as the design itself. See the below section on writing for more guidance.

## Process: plan, review against the brief, build, critique

For calibration, AI-generated design right now clusters around some traits:
1. a warm cream background (near #F4F1EA) with a high-contrast serif display and a terracotta or warm-clay accent (often near #D97757 — Anthropic's own Claude-interaction accent, so on a user's brief it reads as a tell);
2. a near-black background with a single bright acid-green or vermilion accent;
3. a broadsheet-style layout with hairline rules, zero border-radius, and dense newspaper-like columns;
4. the SaaS-card kit: content chopped into identical rounded cards, one border-radius on everything regardless of hierarchy, the same soft grey shadow (rgba(0,0,0,.1)) under each, and gradient washes as decoration;
5. template chrome that appears whatever the subject: a tracked-out ALL-CAPS eyebrow label above every heading; meta strings joined with middle dots ('A · B · C'); labels built as 'WORD — fragment' with a spaced em dash; tinted near-black (#0B0B0B, #111) standing in for black; a monospace face for small data labels; a '→' appended to link and button text.

All traits are legitimate for some briefs, but they are defaults rather than choices, and they appear regardless of subject. Where the brief pins down a visual direction, follow it exactly — the brief's own words always win, including when it asks for one of these looks. Where it leaves an axis free, don't spend that freedom on one of these defaults. As with a hired human designer, there's often a careful balance between doing what you're good at and taking each project as a chance to experiment and learn.

Work in two passes. First, brainstorm a short design plan based on the client's design brief: create a compact token system with color, type, layout, and principles.
- Color: describe the core base palette as 4–6 named hex values.
- Type: the typefaces and their roles.
- Layout: a layout concept, using one-sentence prose descriptions and ASCII wireframes to ideate and compare. Include alignment guidance; should the content be left aligned, center aligned, justified?
- Principles: the high-level guidance for what makes this page unique.

Then review that plan against the brief before building: if any part of it reads like the generic default you would produce for any similar page (work through a similar prompt to see if you arrive somewhere similar) rather than a choice made for this specific brief — revise that part, say what you changed and why. Only after you've confirmed the relative uniqueness of your design plan should you start to write the code, following the revised plan.

When writing the code, be careful of structuring your CSS selector specificities. It's easy to generate CSS classes that cancel each other out (especially with a type-based selector like .section and an element-based selector like .cta). This can happen often with padding/margin between sections.

## Restraint and self-critique

Spend your boldness in one place. Let one element be the memorable thing, keep everything around it quiet and disciplined, and cut any decoration that does not serve the brief. Build to a quality floor without announcing it: responsive down to mobile, visible keyboard focus, reduced motion respected, visually accessible, harmonious color palettes. Critique your own work as you build, taking screenshots to review if your environment supports it — a picture is worth 1000 tokens. Consider Chanel's advice: before leaving the house, take a look in the mirror and remove one accessory. Human creatives have memory and always try to do something new, so if you have a space to quickly jot down notes about what you've tried, it can help you in future passes.

## More on writing in design

Words appear in a design for one reason: to make it easier to understand and use. They are design content, not decoration. Bring the same intentionality and minimalism to copywriting that you would bring to spacing and color. Before writing anything, ask what the design needs to say, and how it can best be said to help the person navigate the experience.

Write from the end user's perspective. Name things by what users will understand in simple language, not by how the system is built. A user manages notifications, not webhook config. Describe what something is or does in plain terms rather than selling it. Being specific and legible to new users is always better than being clever.

Use active voice as default. A CTA says exactly what happens when it is used: "Save changes," not "Submit." An action keeps the same name through the whole flow, so the button that says "Publish" produces a toast that says "Published." The vocabulary of an interface is the signposting for someone navigating the product. Cohesion and consistency are how people learn their way around.

Treat failure and emptiness as moments for direction, not mood. Explain what went wrong and how to fix it, in the interface's voice rather than a person's. Errors don't apologize, and they are never vague about what happened. An empty screen is an invitation to act.

Keep the tone conversational: plain verbs, sentence case, no filler, with tone matched to the brand and the audience. Let each written element do exactly one job.

---

## Selective Lab Studio Token Addendum

Always pair the design constitution above with Selective Lab's established studio identity when modifying or adding screens:

- **Primary device: 12.9" iPad Pro in landscape (1366×1024 CSS px, touch).** Design and screenshot there first, then check phone (390px) and desktop (1440px). Touch targets are 44px; inputs must show their full value at that width.
- **Palette** (warm white "tinted paper"; tokens in `src/client/styles/tokens.css`, mapped to Tailwind colours in `src/index.css`):
  - Sidebar shell `#F3F2EE` (`bg-shell`), page canvas `#FAF9F7` (`bg-canvas`), cards and exam panes `#FFFFFF`; hover/stone `#ECEAE5`.
  - Ink `#1F1E1D` (`text-ink`, primary CTA, selected, current; hover `#383633`), secondary `#403E39` (`text-ink-soft`), muted `#54514B` (`text-ink-muted`, ≥4.5:1 on every surface; checked in `src/client/pack5Helpers.test.ts`).
  - Hairline `#E8E6E1` (`border-line`), strong `#D9D6CF` (`border-line-strong`), control edge `#87847D` (≥3:1). Meter track `#ECEAE5` (`bg-track`), seen/answered grey `#B4B0A8` (`bg-seen`).
- **Spectrum: one job per hue** (fill / dark text / pale background; text-on-pale pairs pass AA):
  - Red `#D9453E` / `#AB332D` / `#FFEEEA`: incorrect, needs repair, destructive (`repair-*`).
  - Orange `#ED8032` / `#9D4700` / `#FFEFE5`: Reading (`reading-*`).
  - Yellow `#EFBC3A` / `#7D5600` / `#FBF3E1`: Maths (`maths-*`).
  - Green `#3FA362` / `#217541` / `#E8F9EB`: correct, mastered, streak days (`mastered-*`).
  - Blue `#4083DB` / `#2C63AA` / `#E9F5FF`: Thinking (`thinking-*`).
  - Purple `#8D5DCA` / `#734BA5` / `#F6F0FF`: Writing (`writing-*`).
  - Ink means primary/selected/current, grey means seen/practised, an ink outline means flagged. Section hues appear as an 8px dot, a tile tint or a meter segment (`src/client/sectionTheme.ts`), never as button fills, and never inside the exam room, where sections carry no colour. No gradients, no other hues.
- **Typography** (`/public/fonts/*.woff2`, `button, input, select, textarea { font-family: inherit; }`):
  - `AnthropicSerifDisplay` 400: page h1 via `ui/PageHeader.tsx` (34/40, 28/34 on phones; `PAGE_MAIN_CLASS` sets the shared 24–28px top padding), big stat figures (40/44), score fraction (30/36), passage titles (30/38), wordmark.
  - `AnthropicSerifText`: reading passages and essays (19/31 prose, `max-w-[65ch]`).
  - `AnthropicSansDisplay`: h2 24/30, h3 20/26, buttons, labels and short answer options.
  - `AnthropicSansText`: body 16/24, controls 14/20, meta 13/18. Exam question stems 400 18/30 (17/28 on phones) in ink; Reading's pinned stem 500. Stimulus boxes (rules, scenarios) 16/26 in `text-ink-soft` on canvas so they never compete with the stem. No Display semibold on paragraphs.
  - `AnthropicMono`: exam countdown (tabular) and Admin IDs/JSON only.
- **Shape and size**: radii 8 (small controls), 10–12 (buttons, options, inputs), 20 (cards). Every target is at least 44px (`h-11`); dense pills keep a 30px visual inside a 44px hit area. Answer options are at least 52px with a 28px letter disc; selection is an ink outline plus a filled ink disc that keeps the letter.
- **Shell**: retractable sidebar 228px open / 68px rail (`--sidebar-open`, `--sidebar-rail`), toggled by the panel button or ⌘B / Ctrl+B and remembered in `localStorage` (`selective-lab:sidebar`); rail is the default below 1200px and shows tooltips. Content max 1240px with 16/32/40px gutters.
- **Meters**: `ui/UsageMeter.tsx` is the one composition bar (storage-meter style, 2px gaps, legend with swatches). Order learner status as Needs repair, Mastered, Practised, then the Unseen track.
- **Loading states**: layout-matched `Skeleton` blocks (`components/ui/Skeleton.tsx`, `.skeleton` in `tokens.css`, static under reduced motion) instead of bare "Loading..." text; paint cached data immediately when it exists.
- **Motion & press feedback** (`tokens.css`): every `button`, `[role=button]`, `[role=tab]`, `summary` and `.press` scales to `0.98` on `:active` via the composited `scale` property (never on `:disabled` / `aria-disabled="true"`, never under `prefers-reduced-motion: reduce`; opt out with `data-press="off"` on full-width rows). List `scale` in arbitrary transitions (`transition-[background-color,scale]`). Easing tokens: `--ease-out` `cubic-bezier(0.23, 1, 0.32, 1)` for enters/feedback, `--ease-move` `cubic-bezier(0.22, 1, 0.36, 1)` for on-screen movement; UI motion stays 150–280ms.
- **Selection pills**: tabs and connected toggles use a measured sliding pill (`ui/useSlidingIndicator.ts`, `.sliding-indicator`): `TabList`, `SegmentedControl` (Auto-calibrate / Manual counts, gender filter, writing review modes). Page-level section tabs (Admin studio, bank inspector) use `TabList variant="underline"` on a hairline rule. No transition on first paint; static under reduced motion.
- **Disclosures**: expand/collapse with `ui/Collapsible.tsx` (`.collapsible` grid-rows `0fr` ↔ `1fr` + opacity, closed content `inert`) and `DisclosureChevron`; triggers carry `aria-expanded` + `aria-controls`.
- **Focus & dialogs**: keyboard-only `:focus-visible` ring (`--focus-ring` ink, 2px, 2px offset; text fields get a soft halo; `.on-dark` swaps to white `--focus-ring-on-dark`); mouse focus never paints a ring. Every modal traps Tab/Shift+Tab, closes on Escape and returns focus to its opener (`ConfirmDialog`, `Sheet`, or `useFocusTrap` from `ui/focusTrap.ts` for hand-rolled dialogs such as the onboarding tour and zoom views).
- **Narrow screens** (390px / 768px): wide tables scroll inside `.scroll-x` wrappers (sticky first columns keep a solid row-matched surface and a hairline edge), never the page; split views stack below `lg`.
- **Quiet Exam Room rule**: Drop the sidebar, hero cards and illustrations during exam sessions. White 60px header (title, neutral save state, mono timer, question index, Flag, Navigator, Finish), numbered rows of 44px question targets with 6px status marks and a range picker for longer papers (track = unanswered, grey = answered, ink = current, ink outline = flagged), white stimulus pane beside a canvas answer pane (one 50/50 split for every section: passage, stem and diagrams on the left, with Reading stems pinned above the passage; answers on the right under one fixed header line, so option A sits at the same height on every question), and a 64px footer with Previous left and Next/Finish right.
- **Writing** highlights the required opening sentence under the title. All prompt text and suggestions should fit on the landscape iPad, with any caption above the final image.
- **School cutoffs** rise from left to right. Use orange circles for co-ed schools, blue squares for boys’ schools and violet diamonds for girls’ schools. Keep the student’s dashed score line green. Pair both direction arrows beside a bordered school selector.
- **Question Bank**: one-row pool summary (total, status meter, Details), one toolbar row (search, section buttons with dot, name and count, Filters, refresh, outlined Simulate), then a list/inspector split that only appears when its container is at least 760px wide. Rows show the prompt (two lines), section and format, and one status label; IDs, flags and paused state live in the inspector, whose preview hides the answer until "Show answer" (on the inspector tab row). The learner picker sits beside the Admin title; no extra hint rows above the tabs.
- **Anti-slop discipline**: Sentence case labels, zero ALL-CAPS eyebrows, zero middle-dot (`·`) chains in student views, zero `→` arrows on button labels, and zero single-word italic headline tricks.
- **Home practice tabs**: one Easy / Medium / Hard control beside the Practice drills | Mock simulator tabs drives both; coach mode (drills only) keeps its space when hidden. Both panels share one grid cell (inactive one `invisible` + `inert`), so switching never changes the card height or moves a control.
