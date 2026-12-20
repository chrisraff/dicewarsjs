---
name: game-test
description: Run tests related to recently changed files, mapping source changes to the correct test suites
---

Run only the tests for what changed. Never run the full suite (`npm test` or `npm run test:coverage`) from a subagent: CLAUDE.md leaves that to the main agent, once, at the end.

1. Check `git diff --name-only` for changed files
2. Map changed files to test folders. Each `src/<area>/` has a matching `tests/<area>/`:
   - `src/ai/` → `npx vitest run tests/ai/`
   - `src/arena/` → `npx vitest run tests/arena/`
   - `src/audio/` → `npx vitest run tests/audio/`
   - `src/controller/` → `npx vitest run tests/controller/`
   - `src/engine/` → `npx vitest run tests/engine/`
   - `src/game/` → `npx vitest run tests/game/`
   - `src/renderer/` → `npx vitest run tests/renderer/`
   - `src/store/` → `npx vitest run tests/store/`
   - `src/ui/` → `npx vitest run tests/ui/`
   - `src/utils/` → `npx vitest run tests/utils/`
   - `scripts/` → `npx vitest run tests/scripts/`, plus `tests/ml/` for the PPO env, league, probe, obs-frame and self-play scripts
   - `server/` → `npx vitest run tests/server/`
   - `ml/` (Python) → the trainers' own pytest suite in `ml/tests/`, not Vitest
   - Anything else (for example `src/main.jsx`): find the closest tests with `grep -rl <module name> tests/` and run those files
3. If several areas changed, pass each folder to one `npx vitest run` call
4. If no changed files are detected, ask the user which tests to run
