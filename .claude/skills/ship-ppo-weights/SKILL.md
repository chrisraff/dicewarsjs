---
name: ship-ppo-weights
description: Gate a standalone PPO checkpoint against Lookahead and verify an authorized update of the hidden PPO baseline.
disable-model-invocation: true
---

The hidden PPO seat holds the frozen v2 reference (D-35). For a playable bot, follow
[PERSONAS](../../../docs/ml-bot/PERSONAS.md) §10 and the
[registration guide](../../../docs/ai/DEVELOPER_GUIDE.md).

1. **Export and compare.** Follow [the runbook](../../../scripts/shodan/RUNBOOK.md#5-evaluate-a-checkpoint).
   Keep the standalone weights and their Python fixture together. The gate checks
   all logits within `1e-3` and exact argmax before playing. Without `--weights` the
   gate would compare the frozen model as both candidate and reference.
2. **Read the paired win-rate difference against Lookahead.** Only `BEAT` passes
   (95% confidence interval entirely above zero). For `TIE` or `BEHIND`, record
   the result and stop. Leave the tracked files intact.
3. **Replace the baseline only when the task calls for changing the reference.**
   Record the change to D-35 in `docs/ml-bot/DECISIONS.md`. With the training
   environment active, export the same checkpoint again from `ml/` in packed form.

   ```bash
   python -m dicewars_bc.export_weights --ckpt runs/ppo-v3-warm/ppo.pt \
     --out ../src/ai/ppoPolicyWeights.js --fixture ../tests/fixtures/bc/ppoForwardCases.json
   ```

   Substitute the checkpoint that passed. The `ppo:export` shortcut targets the tracer.
   A new encoding requires updating the expected PPO version in the parity test and
   the baseline documentation. The current trainer exports v3.

4. **Verify from the repository root.**

   ```bash
   npx vitest run tests/ai/ppoForward.test.js tests/ml/ppo-action-parity.test.js
   npm run arena -- --bots PPO,Lookahead --games 2
   ```

   Follow the repository's full checks. Append the field, seeds, paired result,
   Lookahead revision and candidate provenance to `docs/ml-bot/RESULTS.md`.
   Prepend the session to `docs/ml-bot/LOG.md` and update the ML overview if the reference changed.
