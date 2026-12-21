# Continuous integration

[ci.yml](../.github/workflows/ci.yml) runs on pull requests to `master` and pushes to `master` except generated changes confined to `public/data/`. It runs the [quality checks](../CONTRIBUTING.md#quality-checks) on Node 22 with coverage, keeps the report for seven days and runs AI benchmarks separately. Vitest starts the live PPO environment server for four socket checks. To isolate one, run the corresponding command below.

```bash
npm run ppo:env-smoke
npm run ppo:disconnect-smoke
npm run ppo:booking-smoke
npm run ppo:shaped-smoke
```

## Other workflows

- `deploy.yml` builds the site and deploys `dist/` to GitHub Pages on every push to `master`, and on manual dispatch. Deploys are serialized, and a run still in flight is cancelled when a newer one starts.
- `tournament.yml` runs the online tournament daily at 06:00 UTC, on manual dispatch, and on pushes that touch `community-bots/`, `src/arena/`, or `src/engine/`. It commits the refreshed results under `public/data/`, which in turn triggers a deploy so the live leaderboard updates.
- `validate-bots.yml` runs `validate-community-bots` on pull requests that touch `community-bots/`, and uploads the output as an artifact. It executes PR-supplied code, so it holds no secrets and only a read-only token.
- `validate-bots-comment.yml` picks up that artifact on `workflow_run` and posts the result as a PR comment. It holds the write token but never runs PR code. The comment is informational and is not a merge gate.
- `ml-ci.yml` is the Python CI for the `ml/` trainer package: ruff plus pytest on Python 3.11, scoped to changes under `ml/` or to the two files that carry the JS side of the encoding contract.
- `claude.yml` runs Claude Code on issues and comments that mention `@claude`.
