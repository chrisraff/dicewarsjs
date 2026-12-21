# Self-play bots

The game ships three self-play opponents. Conqueror leads head-to-head, Blitz won the most games in the six-bot field, and Survivor had the best average placement there. The [July 2026 results](RESULTS.md) record the field and seed blocks behind those claims. Strength depends on the matchup.

Conqueror uses the 20M-step v3 checkpoint. The run extending it toward 40M stopped at 34,206,000 steps after regression and a tie against the incumbent (D-35). Blitz uses a v3 fine-tune. Survivor kept its v2 weights. The frozen PPO and behavioral-cloning (BC) baselines and the Expectimax search bot remain available to evaluation tools.

## Read before changing the pipeline

1. [Plan](PLAN.md) covers the phases, experiments and acceptance criteria.
2. [Decisions](DECISIONS.md) records design choices and pre-registered gates. Append new decisions.
3. [Log](LOG.md) is the session journal. Add the latest entry below the header.
4. [Results](RESULTS.md) is the empirical record. Append measurements with the field, seeds and conditions.
5. [Personas](PERSONAS.md) defines the styles and retraining gates. Record the dated outcome on the corresponding §10.8 bullet. See also the [second pilot findings](BATCH2_REPILOT_FINDINGS.md).

## Pipeline

The [JavaScript engine](../../src/engine/) owns the rules in training and play. Each decision selects a legal attack or STOP. An attack triggers another decision unless it wins the game. The model sees the observable board and exact dice odds. The battle RNG stays in the engine. Use an explicit seed and the provided per-decision random stream throughout.

- **Imitation.** `npm run selfplay` writes seeded JSONL trajectories. `npm run encode-corpus` reconstructs the boards, labels and action masks. The [BC trainer](../../ml/dicewars_bc/) learns from a teacher's decisions.
- **Self-play.** The [PPO trainer](../../ml/dicewars_ppo/) talks to `npm run ppo:env-server` over a socket. See the [training runbook](../../scripts/shodan/RUNBOOK.md) before starting a long run.
- **Inference.** The [exporter](../../ml/dicewars_bc/export_weights.py) writes model weights and parity fixtures. The browser runs [the same JS forward pass](../../src/ai/bcForward.js) as the arena. The [game and competition worker](../ai/DEVELOPER_GUIDE.md) load just the selected models. Inference uses the highest live territory ID plus one row for the zero sentinel. Training uses a fixed height.

The [observation encoder](../../src/arena/encodeObservation.js) is shared by training and inference. Keep feature columns append-only. Change `ENCODING_VERSION`, corpus metadata and trainers together. Current training consumes v3. Inference also accepts v2, whose weights consume the original column prefixes. The [socket frame](../../scripts/lib/obs-frame.mjs) has a separate header for signals the policy cannot see.

## Evaluation

Follow the [standalone export recipe](../../scripts/shodan/RUNBOOK.md#5-evaluate-a-checkpoint) to compare a trial against Lookahead with `npm run ppo:gate`. Without `--weights` the command uses the frozen PPO model as the candidate too. The current strategy is [ff416ae](https://github.com/bigintersmind/dicewarsjs/commit/ff416ae416f4b15db8bdf9ff96eac125714eec69), which added limits to the late-game attack rule. D-7 and older reports refer to `596f781`. For historical comparisons, check the recorded code revision. Keep the frozen PPO seat in the reference field and the playable personas out of it. A single seed cannot establish an improvement. Report the paired difference and 95% confidence interval.

- [Strength curves](STRENGTH_CURVE.md) grade each checkpoint, identify regression and plateau windows, and require fresh-seed confirmation before shipping.
- [Behavior evaluation](EVAL_HARNESS.md) measures how a bot plays. Use the pre-registered persona thresholds alongside the strength results.
- `npm run arena:sweep` measures multi-seed performance in a chosen field. `npm run arena:ml` runs the persona comparison.

The [original progress dashboard](https://github.com/bigintersmind/dicewarsjs/blob/5e5a70d8ff0fcb2234454b55b37c9b1025729488/docs/ml-bot/README.md) preserves earlier feasibility estimates and implementation milestones.
