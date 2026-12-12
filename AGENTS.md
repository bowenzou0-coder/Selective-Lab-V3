# Selective Lab — agent playbook

## Rules
- Only Google (Gemini), Anthropic (Claude) and OpenAI (GPT/Codex) models may edit application code (`src/`, `api/`, `server.ts`, `scripts/`, configs). Other models: read-only, or question JSON drafts unless the user approves.
- Keep `batches/` out of git and keep EN/ZH parity (`src/client/i18n/en.ts` + `zh.ts`).
- Start with [`docs/CODEBASE_MAP.md`](docs/CODEBASE_MAP.md) to find files. Verify with `npm run lint && npm test && npm run build`.

## Frontend

- Start UI design and implementation with the `frontend` skill. In Codex, invoke `$frontend` or read `~/.codex/skills/frontend/SKILL.md`. Use `gemini-frontend-design` only if `frontend` is unavailable.
- From the `frontend` skill folder, run `python3 scripts/find.py --product "Selective Lab" --full` to pull the project's past design feedback.
- Primary device is a 12.9" iPad Pro in landscape (1366×1024, touch). Verify UI there first, then phone and desktop.
- Apply [`FRONTEND_DESIGN.md`](FRONTEND_DESIGN.md) for Selective Lab's visual identity, tokens, and interactions. The project's design system takes precedence over the skill's generic defaults.

## Questions: generate or paste
Use `docs/selective-lab-question-skill/SKILL.md` for both authoring and pasted questions (plain text or Claude.ai JSON). It holds the locked NSW format, counts, scope and quality gate; do not web-search NSW/NESA to re-verify them.

1. Read `SKILL.md` and `references/calibration-anchors-1.5x.json`; check `batches/scenarios-log.txt` so scenarios never repeat.
2. Default to one chat per batch with no subagents (keeps the skill cached); fan out only when the user prioritises speed over cost. Write section chunks straight to disk, never echo large JSON. Verify every answer, deduction and SVG in Node.
3. Fix fences, IDs, schema and rationale issues, then `node docs/selective-lab-question-skill/scripts/validate_manifest.mjs <file> --strict` until 0 errors and 0 warnings.
4. Merge and archive (auto-standardizes IDs to `<YYYY-MM-DD_bNN>_<sec>_<nn>_v1` and normalizes SVG fonts):
   `node docs/selective-lab-question-skill/scripts/merge_manifests.mjs <inputs...> --out batches/ready-to-import.json --batch-label YYYY-MM-DD_b01 --append-scenarios batches/scenarios-log.txt`, copy to `batches/archive/YYYY-MM-DD_b01.json`, re-validate strictly, then `npm run db:push -- batches/ready-to-import.json --dry-run` (runs the server-side `manifestValidator.ts` checks read-only).
5. Publish validated generated and pasted batches immediately for website review unless asked to draft, preview, review only or wait. Follow the question skill’s “Output & Local Sync” for follow-up edits. Keep the batch label and send only changed questions and affected passage groups. Skip sync when nothing changed.

## Flashcards
Use `.agents/skills/selective-flashcards/SKILL.md` (which reads `~/.agents/skills/anki-cards/SKILL.md` live for card-craft and diagrams, and overrides only rendering format, Year 6 scope/pronumeral keys, and Neon CLI sync). Write manifests to `batches/flashcards/` (gitignored), verify with `npm run flashcards:push -- <file> --dry-run`, then push with `npm run flashcards:push -- <file>`.

## Publishing and deploy
- No preview step. Do not auto-start `dev:demo` or any local preview after changes; verify with tests, e2e and screenshots instead. A temporary local server for screenshots/e2e is fine (`npm run dev:demo`, in-memory DB, PIN `1234` / admin `admin-dev`, so live Neon is never touched) — stop it when done.
- Ship verified work: when a change or coherent batch passes `npm run lint && npm test && npm run build` (plus e2e/screenshots where relevant), commit it, push to `main`, and deploy that exact commit with `npm run deploy`. Never deploy a dirty or uncommitted tree. In a multi-item loop, ship at verified milestones rather than after every edit, and always ship the finished verified work at the end. Docs/playbook-only changes: commit and push only; they ride the next app deploy.
- `npm run db:push -- <validated-archive>` writes to Neon using `DATABASE_URL` from the environment or `.env`; check its exit status and summary before reporting. Bank edits take effect on the next request (the server revalidates its cache).
- Secrets (`DATABASE_URL`, `SESSION_SECRET`) live in `.env` and Vercel production env; `ADMIN_EMAILS` controls admin access.
