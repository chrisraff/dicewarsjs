# Self-play plan and acceptance criteria

The search, training and deployment work reached playable opponents. See the
[current roster](README.md), [decisions](DECISIONS.md) and [results](RESULTS.md)
before proposing another run. The [original plan](https://github.com/bigintersmind/dicewarsjs/blob/5e5a70d8ff0fcb2234454b55b37c9b1025729488/docs/ml-bot/PLAN.md)
preserves the experiment designs, budgets and early checklists.

## Phase 0. Establish the search baseline

The goal was a repeatable improvement in outright wins. D-7 raised the bar from
Strategist to Lookahead. On 16,800 games with balanced seating, the tuned
Expectimax improved placement and tied Lookahead on wins. The follow-up
evaluation experiments stopped after two of four planned rounds. None of the
three structural features earned a change to the default scorer (D-8 through D-11).

Keep Expectimax as an evaluation bot. Record the actual Lookahead revision in any
new comparison. The [current strategy](README.md#evaluation) differs from the one
used in the original trials.

## Phase 1. Make the training data reproducible

The [self-play runner](../../scripts/selfplay.mjs) distributes disjoint seed
ranges across workers. The original four-worker run achieved 3.04× the throughput
of one worker. Measure the actual opponent field because search cost dominates
games with Lookahead (D-12 through D-15).

- A seed and a sequence of actions must reconstruct the same board, including
  rolls, placements and each decision's legal moves.
- Save compact actions with the final labels. [Reconstruct observations](../../src/arena/trajectoryExport.js)
  as needed. A recorded end of turn becomes STOP, including a forced end.
- Check the teacher's error, invalid-move and move-cap counters before using its
  games. Track completion rate and action counts along with throughput.
- A field of identical Lookahead seats produced almost all draws. Use a mixed
  field and split train and validation data by game.

## Phase 2. Learn from Lookahead

The original target was parity with the teacher. The first clone passed too often
and won no games despite ranking third by Elo. Increasing capacity did little.
The v2 features lifted win rate to 12.5% against Lookahead's 17.0% in the
eight-bot field. The team retained that gap in the record and moved to self-play
with the improved representation (D-16 through D-18).

The [training guide](../../ml/README.md) covers corpus generation, training,
export and parity checks. The game and arena run the same
[JavaScript inference code](../../src/ai/bcForward.js). ONNX is a separate
interoperability check. Preserve legal edge order, STOP last, and the Python
reference logits and choices on fixed inputs.

## Phase 3. Train and evaluate PPO

The [Node server](../../scripts/ppo-env-server.mjs) runs the engine and the
opponent league. The Python trainer controls one seat. Check the socket protocol,
action mask, throughput and checkpoint recovery before scaling a run. Training
uses fixed-size tensors. The current defaults allow 32 territory rows and 64
actions including STOP. Reject overflow. The browser sizes its rows to the board.

D-19 through D-26 document the fixed-field test, opponent league, from-scratch
control and resume protocol. The v2 run reached the strength target at 20M steps.
The paired win-rate advantage over Lookahead was 27.7 percentage points
(95% CI 25.0 to 30.4). The from-scratch control also won.

The v3 encoding added owner, income, turn order and clock information while
keeping older networks playable. Its 20M-step run beat both the v2 scratch
control and Survivor head-to-head (D-31). Extending the budget toward 40M
stopped at step 34,206,000. The candidate tied the incumbent on fresh seeds,
so the 20M weights stayed in the game (D-35).

## Phase 4. Decide whether to ship

- Use the [checkpoint procedure](../../scripts/shodan/RUNBOOK.md#5-evaluate-a-checkpoint)
  to evaluate a standalone candidate. Keep the frozen PPO seat and record the
  field, seed blocks, checkpoint and code revision. Report the paired win-rate
  difference and its 95% confidence interval. A strength win needs the entire
  interval above zero.
- Inspect the [strength curve](STRENGTH_CURVE.md) for plateaus and regression.
  Confirm a proposed replacement against the incumbent on fresh seeds.
- Judge a persona with the [behavior protocol](EVAL_HARNESS.md) and its
  [pre-registered criteria](PERSONAS.md#108-kill-gates-pre-committed). Record the
  outcome on its §10.8 bullet. D-27 through D-34 explain the shipped lineup.
- Verify that a shipped bot loads in the [picker and competition worker](../ai/DEVELOPER_GUIDE.md#registering-a-strategy).
  Check legal moves, seeded games and JS/Python parity. Append measurements and
  decisions, then add the session to the top of the [log](LOG.md).
