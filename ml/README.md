# DiceWarsJS policy training

`dicewars_bc` imitates Lookahead from recorded games. `dicewars_ppo` trains against
Node opponents and repacks its actor into the same checkpoint format. The game runs
the exported weights through the [synchronous JavaScript forward pass](../src/ai/bcForward.js).
An ONNX exporter provides a separate interoperability and numerical parity check.

## Setup

Use Python 3.10 or newer. From the repository root, create a local environment.

```bash
cd ml
python -m venv .venv
source .venv/bin/activate
pip install -e '.[onnx,rl,dev]'
```

For BC and ONNX alone, use `'.[onnx,dev]'`. The `rl` extra adds Gymnasium, Stable
Baselines3, sb3-contrib and TensorBoard. CPU works for tests and local trials.
For GPU training on shodan follow the [runbook](../scripts/shodan/RUNBOOK.md).
The RL dependencies can change an existing CUDA torch build. To hold a specific
build, include it in a constraints file and install with
`pip install -c constraints.txt -e '.[onnx,rl,dev]'`. Verify CUDA availability on
the training host before a long run.

## Clone a teacher

Generate games and pack the teacher's decisions from the repository root.

```bash
npm run selfplay -- --seed-start 1 --seed-count 300 --out data/selfplay/corpus.jsonl
npm run encode-corpus -- --in data/selfplay/corpus.jsonl
```

Run the Python commands below from `ml/`.

```bash
python -m dicewars_bc.train --corpus ../data/selfplay/encoded/corpus --device cpu
```

The split is by game to keep correlated decisions together. By default the trainer
saves the best validation move-match accuracy to `checkpoints/bc_model.pt`.
`--select-by stop-cal` favors policies that match the teacher's STOP rate.
`--stop-weight` and `--focal-gamma` adjust the training loss.

The model pools present territories and player seats into a shared context.
It scores each legal attack and one STOP edge, and predicts win and placement.
The packed corpus manifest records the column order and CSR edge layout. Change
the [JS encoder](../src/arena/encodeObservation.js), Python version guards and
wire widths together. Version 3 uses 13 node, 7 player, 7 board and 10 edge features.

## Train with self-play

```bash
python -m dicewars_ppo.train_tracer --checkpoint checkpoints/bc_model.pt
python -m dicewars_ppo.train --checkpoint checkpoints/bc_model.pt --help
```

The tracer runs a small warm start and verifies the repacked actor. Pass a
current-encoding checkpoint explicitly. The historical default filename contains
`v2-base`, while the live learner requires the current observation encoding.

Each Gymnasium environment connects to one [Node server](../scripts/ppo-env-server.mjs)
that plays the other seats. The server sends a frame for each decision and one
terminal frame. MaskablePPO masks padding beyond the legal edges. Reward shaping
extends the frame header without changing policy inputs.

For a long run `--snapshot-dir` supplies league opponents, `--state-dir` keeps
resumable SB3 checkpoints and `--eval-dir` saves durable checkpoints and parity
fixtures for [strength scoring](../docs/ml-bot/STRENGTH_CURVE.md). Use a distinct
directory for each. See the [ML guide](../docs/ml-bot/README.md) for evaluation
and shipping procedures.

## Export

```bash
python -m dicewars_bc.export_weights --ckpt checkpoints/bc_model.pt \
  --out candidate.weights.js --fixture candidate.fixture.json --no-packed
python -m dicewars_bc.export_onnx --ckpt checkpoints/bc_model.pt \
  --out bc_policy.onnx --require-parity
```

Standalone JS exports use `--no-packed`. The default packed module imports
`unpackPolicyWeights.js` from its own directory. The named export commands overwrite repository
files. For a trial, keep both standalone files together and pass the weights to
`npm run ppo:gate -- --weights ml/candidate.weights.js --name Trial` from the root.
The current exporter accepts v3 checkpoints. Frozen v2 exports still run in JS.

The ONNX sidecar `bc_policy.onnx.json` records the encoding version, I/O contract
and `parityChecked`. A failed parity check, including a non-finite result, leaves
the existing export intact. Without ONNX Runtime, an export warns and records `false`
unless `--require-parity` makes it fail. The exporter selects TorchScript
(`dynamo=False` where supported) for stable `dynamic_axes` across torch versions.
Deprecation warnings are expected.

| Input | Type | Shape |
| --- | --- | --- |
| `nodes` | float32 | `[batch, maxAreas, nodeFeatures]` |
| `players` | float32 | `[batch, players, playerFeatures]` |
| `board` | float32 | `[batch, boardFeatures]` |
| `edge_feat` | float32 | `[edges, edgeFeatures]` |
| `edge_from`, `edge_to` | int64 | `[edges]` |
| `edge_batch` | int64 | `[edges]`, all zero for one decision |

The batch, player and edge counts are dynamic. Outputs are `edge_logits[edges]`
and `value[batch, 2]`. Take the argmax over each decision's legal edges,
including the final STOP.

## Verify

```bash
ruff check .
REQUIRE_ONNX=1 python -m pytest
```

[CI](../.github/workflows/ml-ci.yml) requires ONNX parity. Install the RL extra
for SB3 tests and have Node available for live server tests. The wire tests compare
both header variants against committed JS frames. After an intentional format
change, regenerate them with `node tests/fixtures/gen_obs_frame_fixture.mjs`.
