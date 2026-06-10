# Goal
Execute the audit improvements for this Three.js interactive-me project, one independent item per iteration, until TODO.md is empty.

# Definition of done
TODO.md has no unchecked `- [ ]` items. First line says `DONE`. `npm run build` succeeds with no TypeScript errors.

# Project context
- Stack: Vite 8 + TypeScript + Three.js r183, vanilla TS (no React).
- Entry: `src/main.ts` (1.5k lines — being split). Other modules: `character.ts`, `interactable.ts`, `environment.ts`, `emotes.ts`.
- Public assets: `/public/models/animations/*.glb` (23 files × 5.3 MB each — Meshy exports), `/public/models/objects/*.glb`, `/public/textures/*`.
- Dev server: `npm run dev`. Build: `npm run build`. Type-check is part of build.
- Each TODO item is a self-contained PR-sized change. Do NOT batch items.

# State file
`TODO.md` (project root).

# Loop instructions

1. Read `TODO.md`.
2. If every item is `[x]` → overwrite first line with `DONE` and STOP.
3. Otherwise: pick the FIRST `- [ ]` unchecked item.
4. Read the item's description carefully. If it lists multiple files or sub-changes, those go to ONE worker — keep the unit cohesive.
5. Dispatch Task subagents with `subagent_type="general-purpose"` in a SINGLE message when independent:
   - **1+ worker agent(s)**: do the actual code change. Worker prompt MUST include:
     - The exact file path(s) to edit
     - What to change and what NOT to touch
     - The success criterion the verifier will check
     - "Report changes in under 150 words"
   - **1 verifier agent** (separate Task call, run AFTER workers complete): given the success criterion, re-reads the files and reports `PASS` or `FAIL: <reason>`.
6. If verifier passes:
   - Mark item `[x]` in TODO.md
   - Run `npm run build` to confirm no TS errors. If it fails, revert via git and mark the item with hint instead of done.
   - `git add` only the files changed by this iteration and commit with message `ralph: <item title>`.
7. If verifier fails ONCE: retry with a refined worker prompt (one more attempt).
8. If verifier fails TWICE on same item: append a `**Hint for next iteration on item N:**` line under the item in TODO.md and stop. Next iteration reads the hint.
9. Output a one-line summary of what you did this iteration and stop.

# Constraints
- One TODO item per iteration. No batching.
- Never delete items from TODO.md, only check them off.
- New sub-tasks discovered during work → append to bottom of TODO.md, don't interleave.
- Subagents must NOT edit files outside their dispatched scope.
- Never commit broken builds — verify with `npm run build` before commit.
- Never use `git add -A` — only `git add <specific files>`.
- Never `git push` — local commits only.

# Hints
<!-- Loop appends hints here when stuck on a specific item -->
