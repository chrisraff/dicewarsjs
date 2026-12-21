# shodan PPO long-run runbook (ml-bot Phase-3 task C/E, PR-6)

The operator guide for the **long BEAT run** — the disconnect-surviving, auto-restarting PPO training
job that PR-6 wraps around the PR-4 driver (`train.py`) and the PR-5 idempotent checkpoint/resume
core. It runs on **shodan** (Windows + WSL2 Ubuntu, RTX 4070 Ti). Read this end-to-end once before
launching: the long run burns days of GPU, so the pre-flight gates below exist to make sure that time
is not wasted.

Files in this directory:

| File                 | What it is                                                                             |
| -------------------- | -------------------------------------------------------------------------------------- |
| `ppo-train.sh`       | the bash launcher: production HPs + both resume halves + the bounded auto-restart loop |
| `ppo-train.cmd`      | Windows → WSL bridge (`wsl.exe -- bash … ppo-train.sh`) that Task Scheduler invokes    |
| `ppo-train-task.xml` | importable Task Scheduler definition (survives SSH teardown + reboot)                  |
| `RUNBOOK.md`         | this file                                                                              |

---

## 0. The contract you are operating under

- **Resume is statistically-consistent, bounded-skew — NOT bit-exact** ([D-26] Q3). The Python half
  (policy + optimizer + `num_timesteps` + RNG sidecar) and the Node league half
  (`league-state-<seedBase>.json`) resume **independently** (no two-phase commit), and the Node env
  workers cannot replay trajectories. A resumed run continuing on a slightly different random stream
  is **expected**, not a bug.
- **The budget is absolute** ([D-26] HOLE-D). The launcher always relaunches with the **same**
  `--timesteps`; `_remaining_timesteps` + `learn(reset_num_timesteps=False)` cap the campaign at that
  absolute total no matter how many times it restarts. Do **not** "top up" `TIMESTEPS` on a restart
  expecting more training — raise it deliberately and understand it changes the absolute target.
- **Two states are never silently retried** (PR-6 safety guard). `train.py` exits
  **`EXIT_POINTER_REJECTED` (3)** on an unrecoverable resume state, and the launcher treats that as
  **halt + alert**, never relaunch. See §6.
- **Pin the commit + encoding for the whole campaign.** The launcher records `git rev-parse HEAD` in
  `RUN_COMMIT` on first launch and **halts** if HEAD later drifts; it also refuses to launch unless
  `ENCODING_VERSION` matches `EXPECTED_ENCODING_VERSION` (default 3). A mid-run `git pull` that bumps the encoding makes pooled snapshots
  unloadable (`POINTER_ENCODING_SKEW`). Finish the campaign on one commit.

---

## 1. Prerequisites (one-time, on shodan)

```bash
# in WSL, at the repo root
cd ~/dicewarsjs            # or wherever you cloned it
cd ml && python -m venv .venv && source .venv/bin/activate
pip install -e '.[rl,dev]'     # training dependencies from ml/pyproject.toml
python -c "import torch; print(torch.__version__, torch.cuda.is_available())"   # expect True
```

- `pip install -e '.[rl,dev]'` **re-resolves torch from PyPI** and may replace your CUDA build — see
  `ml/README.md` for the `constraints.txt` pin if `torch.cuda.is_available()` flips to `False`.
- Use Node 22 inside WSL. The trainer starts one Node server per environment. Check
  `bash -lc 'node --version'` in the launch context. A scheduled task can pick up an old
  system binary even if your interactive shell uses nvm. For a manual nvm launch, run
  `. "$HOME/.nvm/nvm.sh" && nvm use 22` first. The supervisor inherits its PATH.
- Pass a current-encoding checkpoint explicitly, even for a scratch run. The historical
  default points to v2. For a v3 BC warm start, set `CHECKPOINT=checkpoints/v3-base/bc_model.pt`
  relative to `ml/` and use a fresh `RUN_NAME`. See [migrate_encoding.py](../../ml/dicewars_bc/migrate_encoding.py)
  if only the v2 artifact is available. The persona recipe in §8f uses a different checkpoint.

---

## 2. Gate BEFORE the long run — the PR-5 shodan validation checklist (BLOCKING)

Lean CI omits Stable Baselines3. Check the full training environment on shodan before relying on auto-restart for a multi-day job. Run the RL tests and the
[D-26] checklist:

```bash
cd ml && source .venv/bin/activate
python -m pytest tests/test_resume.py tests/test_train_args.py tests/test_train_common_args.py \
                 tests/test_snapshot_callback.py tests/test_train_tracer_args.py -q
```

Confirm (these are the [D-26] holes the long run depends on; the tests above pin each):

- [ ] `MaskablePPO.load` round-trips with **no `custom_objects`** and restores `num_timesteps`
      (PATH A / HOLE-C) — `test_load_resume_restores_num_timesteps_and_policy`.
- [ ] `--device cuda` resume restores the RNG sidecar **to CPU without crashing**
      (`test_load_resume_on_cuda_restores_rng_without_crash`, runs only with a GPU).
- [ ] `_setup_learn` caps at the **absolute** `--timesteps` under `reset_num_timesteps=False`
      (HOLE-D) — `test_resume_setup_learn_caps_at_absolute_budget`.
- [ ] **Corrupt-`.zip` fallback** rolls back to the retained prior pair, and **all-corrupt** raises
      `ResumeCheckpointError` (→ the halt path) — the two new PR-6 tests in `test_resume.py`.
- [ ] A **live forkserver two-half resume**: start a short run with `--state-dir` + `--league-state-dir`,
      kill it mid-flight, relaunch the SAME command, and confirm it resumes (see §4 smoke).

> With the RL dependencies installed, CPU tests exercise checkpoint loading and resuming.
> Verify GPU RNG restoration on the CUDA host before launching.

Also confirm the **turtle floor** before committing: the field must stay decisive. A quick
multi-seed check that global `decisiveRate >= 0.60` (no degenerate stall equilibrium) — see
`npm run ppo:league-probe` / `arena:sweep` decisiveRate output.

---

## 3. The from-scratch control run (sequenced BEFORE the long run) — [D-19] / [D-26] Q6

The task-A +33.4 BEAT was partly **fixed-field exploitation** (4 of 7 gate opponents, including all 3
strong, were training opponents — [D-23]). The control run proves a gate win is **real PPO learning**,
not that artifact: train from a fresh init (no BC warm start) for a short budget and confirm it learns
_something_ above chance.

```bash
CHECKPOINT=checkpoints/v3-base/bc_model.pt FROM_SCRATCH=1 RUN_NAME=ppo-v3-control TIMESTEPS=1000000 DEVICE=cuda \
    bash scripts/shodan/ppo-train.sh
```

`--from-scratch` is mutually exclusive with `--freeze-trunk` and relaxes `--lr`/`--ent-coef` only when
those are omitted; the launcher passes explicit production HPs, so set `LR`/`ENT_COEF` for the control
explicitly if you want the from-scratch exploration defaults instead. Gate it (see §5) and sanity-check
the curve in TensorBoard before spending days on the long run.

---

## 4. Launch the long run

### 4a. Interactive (good for the first launch + the live-resume smoke)

```bash
cd ~/dicewarsjs
source ml/.venv/bin/activate
CHECKPOINT=checkpoints/v3-base/bc_model.pt RUN_NAME=ppo-v3-warm bash scripts/shodan/ppo-train.sh
```

**Live two-half resume smoke** (do this once): let it write at least one checkpoint
(`ml/runs/ppo-v3-warm/state/latest.json` appears and its `step` advances), `Ctrl-C`, then re-run the exact
same command. It should log `resumed from … at num_timesteps=<N>` and continue — not restart at 0.

Common overrides (env vars; defaults in `ppo-train.sh` header):

| Var                                   | Default            | Meaning                                         |
| ------------------------------------- | ------------------ | ----------------------------------------------- |
| `TIMESTEPS`                           | `20000000`         | absolute env-step budget for the whole campaign |
| `N_ENVS`                              | `min(nproc-2, 12)` | parallel `SubprocVecEnv(forkserver)` workers    |
| `LR` / `ENT_COEF`                     | `2.5e-4` / `0.01`  | task-A BEAT production HPs                      |
| `CHECKPOINT_EVERY` / `SNAPSHOT_EVERY` | `100000`           | resume cadence / PFSP snapshot cadence (steps)  |
| `RESERVE_BASELINES`                   | `3`                | R, **locked** at 3 ([D-24]/B5)                  |
| `DEVICE`                              | `cuda`             | use `cpu` only for a smoke                      |
| `MAX_CONSECUTIVE_FAILS`               | `5`                | no-progress crash-loop bound                    |

### 4b. Unattended via Task Scheduler (survives SSH teardown + reboot)

1. Edit `ppo-train-task.xml`: set `<UserId>` (twice) to your account and the `<Command>` /
   `<WorkingDirectory>` to the Windows path of this `scripts\shodan` dir. Edit `ppo-train.cmd`'s
   `REPO_WSL_PATH` / `VENV_ACTIVATE` (or set them as env vars). Set `CHECKPOINT` and `RUN_NAME`
   in the task's process environment as in §4a. The bridge forwards both through `WSLENV`.
2. Import + start:
   ```bat
   schtasks /create /tn "dicewars-ppo-train" /xml scripts\shodan\ppo-train-task.xml
   schtasks /run    /tn "dicewars-ppo-train"
   ```
3. **GPU caveat:** WSL2 CUDA generally needs the user session. The template uses an
   `InteractiveToken` principal + a logon trigger — pair with auto-login to survive reboot. If you
   switch to "run whether logged on or not", verify `torch.cuda.is_available()` is `True` under that
   context first (the launcher preflight halts loudly otherwise).
4. **Why Task Scheduler and not `nohup` (the durability mechanism):** the run survives because the
   Task Scheduler _service_ owns the `wsl.exe` process for the whole run, which keeps the WSL2 **VM**
   alive. A `nohup`/`&` launch driven over SSH does NOT — when the launching `wsl.exe` returns nothing
   holds the VM open and WSL2 idle-reaps it within ~1–2 min (symptom: boot logs stop mid-startup at
   step 0, no error, `uptime` reset). So a hand-rolled supervisor `.sh` must background the arms then
   `wait` (the `wait` is what anchors the VM for the run's duration).
5. **Registering without the `.xml`:** `schtasks.exe` will **not run from inside WSL** ("cannot execute
   binary file: Exec format error" — interop binfmt isn't registered there); register from the
   PowerShell landing shell. Cleanest is the cmdlets (no `/tr` quoting), pointing at a supervisor:
   ```powershell
   Register-ScheduledTask -TaskName "dicewars-ppo-wave" -Force `
     -Action    (New-ScheduledTaskAction -Execute C:\Windows\System32\wsl.exe -Argument '-d Ubuntu -e /home/<you>/<supervisor>.sh') `
     -Trigger   (New-ScheduledTaskTrigger -AtStartup) `
     -Principal (New-ScheduledTaskPrincipal -UserId 'SHODAN\<you>' -LogonType Interactive) `
     -Settings  (New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew)
   Start-ScheduledTask -TaskName "dicewars-ppo-wave"
   ```
   `LogonType Interactive` needs the user logged into the console (verify with
   `(Get-CimInstance Win32_ComputerSystem).UserName`); a running task reads `LastTaskResult=267009`
   (`0x41301` = "currently running", **not** an error).

---

## 5. Evaluate a checkpoint

Keep the frozen PPO seat in the field (D-35). Run this from the repository root
with the training environment active. Substitute the chosen v3 checkpoint. A
checkpoint in `eval/` with both sibling files can go straight to the gate.

```bash
cd ml
python -m dicewars_bc.export_weights --ckpt runs/ppo-v3-warm/ppo.pt \
    --out runs/ppo-v3-warm/trial.weights.js \
    --fixture runs/ppo-v3-warm/trial.fixture.json --no-packed
cd ..
npm run ppo:gate -- --weights ml/runs/ppo-v3-warm/trial.weights.js --name Trial
```

Move both files together when gating on another machine. The gate loads the
sibling fixture, checks logits and argmax, then measures paired wins against
Lookahead (`ff416ae`) on the same maps and seat rotations. The default is 20 runs
of at least 150 games each. Keep `--weights` and `--name` when adding options such
as `--runs 40 --games 200`. The historical `ppo:export` writes over the PPO baseline.

For the D-7 strength gate, only `BEAT` passes. The paired win-rate difference
must have a 95% confidence interval entirely above zero. Apply the D-24 plateau
rule at the agreed budget. Record the field, seeds, win rates, difference, interval
and both code revisions in [RESULTS](../../docs/ml-bot/RESULTS.md).
Persona retrains also have separate reference and behavior criteria (§8).

---

## 6. Monitoring & recovery

**Monitor:**

- `ml/runs/<name>/launcher.log` — every attempt, exit code, restart, and ALERT (also on stdout).
- `ml/runs/<name>/tb/` — TensorBoard event files (one continuous run, merged by `num_timesteps`) +
  per-session `progress-<resumed_step>.csv` (a resume never truncates an earlier session's CSV).
- `ml/runs/<name>/state/latest.json` — the crash hinge; its `step` is the resume point.
- `nvidia-smi` in WSL — the learner should keep the GPU busy (it is the binding rate, [D-24]).

**When the launcher HALTS (`EXIT_POINTER_REJECTED` / exit 3 — "UNRECOVERABLE resume state"):**

`train.py` prints a cause-specific, **non-destructive** message via `describe_pointer_rejection`.
The recovery action depends on the cause:

- `corrupt-json` / `dangling-ref`: the **pointer** broke but the `ckpt-*.zip`/`.rng.pt` pairs on disk
  are likely still loadable. **Inspect them BEFORE deleting `latest.json`** (it is the breadcrumb to
  them). The corrupt-`.zip` fallback means a torn _newest_ zip auto-rolls back to the retained prior
  pair; a halt here means the pointer itself (or every retained pair) is unusable.
- `version-skew` / `encoding-skew`: the on-disk checkpoints are from an **incompatible build** — a
  fresh start is correct. This should not happen mid-campaign because the commit + encoding are
  pinned; if it does, something changed under the run (check `RUN_COMMIT`).

To **deliberately** restart a campaign, point `--state-dir`/`RUN_NAME` at a **fresh** directory rather
than leaving a rejected pointer in place — the launcher's halt is exactly there to stop a silent
restart-from-0 from re-burning days of GPU.

**When the launcher HALTS on a crash-loop** (`N` consecutive failures with no checkpoint progress,
launcher exit `EXIT_CRASH_LOOP` / `4`): the run is dying before it can checkpoint. Read the last
attempt's traceback (launcher.log / stdout) — common causes: a wedged Node env-server
(`ppo-env-server.mjs`), an OOM, or a GPU/driver fault. Fix the cause, then re-run; a failure _after_
the step advances resets the counter, so this only trips on a genuine no-progress loop. Under Task
Scheduler this is **not** auto-relaunched: `ppo-train.cmd` maps both intentional halt codes (`3` and
`4`) to `0`, so `<RestartOnFailure>` does not re-amplify the crash-loop — the task stops and waits for
you (re-run it with `schtasks /run` after fixing the cause).

**Stop the unattended run:** `schtasks /end /tn "dicewars-ppo-train"` (and disable the task if you do
not want it to relaunch at next logon/boot).

---

## 7. After the run

1. Record the §5 result in `docs/ml-bot/RESULTS.md` and `LOG.md`.
   Preserve the frozen reference weights when testing a candidate.
2. **Back up the finished run off-shodan** — the `ml/runs/<run>/` dir (`{ppo.pt, eval/, state, tb}`,
   ~32 MB) is the only copy until you do. shodan→mini, byte-exact through the ASCII-safe base64 path
   (PowerShell-over-SSH mangles raw bytes; base64 survives it):

   ```bash
   # on shodan: tar the run dir to /tmp first, then stream it decoded onto the mini
   ssh shodan "wsl -d Ubuntu bash -lc 'cd ~/dicewarsjs && tar czf /tmp/<run>.tgz ml/runs/<run>'"
   ssh shodan "wsl -d Ubuntu base64 -w0 /tmp/<run>.tgz" | tr -cd 'A-Za-z0-9+/=' \
     | ssh mini "python3 -c 'import sys,base64; sys.stdout.buffer.write(base64.b64decode(sys.stdin.read()))' > ~/backup/<run>.tgz"
   ```

   **Verify by per-file _content_ SHA, not the outer-tar SHA.** gzip embeds a timestamp, so re-tarring
   the same bytes yields a different archive hash — and the naive `sha … | cut -d" "` gets its delimiter
   eaten by the nested ssh→wsl→bash quoting (produces empty hashes, a silent false MISMATCH). Instead
   compare the file trees: `find ml/runs/<run> -type f -print0 | xargs -0 sha256sum` on shodan vs. the
   extracted tarball on the mini (`shasum -a 256`), each `sort`ed by path, then `diff`. Timestamp-
   independent, and it catches real corruption (the new `unpackPolicyWeights.js` guard throws on a
   corrupt base64 weight blob, so integrity matters).

3. **Delete the schtasks task** that §4b registered: `ssh shodan 'schtasks /Delete /TN "<name>" /F'` —
   NOT `Unregister-ScheduledTask -Confirm:$false` (the `$false` mangles to a literal `\False` through
   PowerShell-over-SSH and the delete no-ops). Its **AtStartup** trigger otherwise relaunches the
   _finished_ run on the next reboot. Also `rm` the supervisor script the task points at.

---

## 8. Persona training

See [PERSONAS](../../docs/ml-bot/PERSONAS.md) for hypotheses, control groups and
ship criteria. Vary one axis at a time. Give every arm a separate `RUN_NAME` for its
state, league and logs. The launcher still has historical v2 checkpoint defaults.
Use the v3 recipe in §8f for current training.

### 8a. Concurrent runs

Check CPU headroom first (§8e). Node assigns each worker an ephemeral port. Run
the supervisor under Task Scheduler (§4b) and keep it alive with `wait`. Monitor
each run in `ml/runs/<name>/launcher.log` and `tb/`.

### 8b. Per-task settings

Each task needs its own Windows process environment or a dedicated WSL supervisor.
The `ppo-train.cmd` bridge forwards `PERSONA`, `CHECKPOINT` and `RUN_NAME` through
`WSLENV`. It omits `EVAL_EVERY` and `EXPECTED_ENCODING_VERSION`. For a 500k evaluation
cadence, set `EVAL_EVERY=500000` inside WSL as in §8f. The default is 1M.

### 8c. Measure strength and style

Export the candidate as in §5 with `--no-packed`. The strength gate and behavior
profile both find a matching `.fixture.json` beside the `.weights.js` file.
Use the registered persona name in the profile to select its behavior signature.

```bash
trial=ml/runs/ppo-v3-blitz/trial.weights.js
npm run ppo:gate -- --weights "$trial" --name Trial
npm run behavior:profile -- --bots "Blitz=$trial" --control Conqueror
```

The example uses the shipped Conqueror. For a matched run use
`--control Conqueror=path/to/control.weights.js`. Record the measurements and
the dated outcome on the appropriate PERSONAS §10.8 bullet. See the
[built-in bot guide](../../docs/ai/DEVELOPER_GUIDE.md) for registration.

### 8d. Historical Batch-2B

The [original D-30 schedule and thresholds](https://github.com/bigintersmind/dicewarsjs/blob/5e5a70d8ff0fcb2234454b55b37c9b1025729488/scripts/shodan/RUNBOOK.md#L382-L459)
used the v2 warm start. For the rationale and outcomes see
[the pilot findings](../../docs/ml-bot/BATCH2_REPILOT_FINDINGS.md) and
[DECISIONS](../../docs/ml-bot/DECISIONS.md).

### 8e. Check capacity before concurrent runs

Test the proposed number of workers **on shodan**. The CPU-only probe compares
one arm against simultaneous arms. Three arms with 12 environments each start
36 Node servers on 16 cores.

```bash
npm run ppo:arm-throughput -- --arms=3 --envs-per-arm=12 --target-fps=175 --margin=1.3
```

Red (exit 2) means the environment alone cannot reach the target. Reduce workers
or concurrent arms and repeat. Yellow or green (exit 0) is an upper bound on
training throughput because this omits GPU inference and the wire. Exit 1 means
usage error. Repeat after changing the encoder or worker count.

### 8f. v3 persona recipe (D-31)

Use a checkout pinned for the whole campaign and check that the v3 warm start
exists under `ml/runs/ppo-v3-scratch/ppo.pt`. Choose `N_ENVS` using §8e. Use fresh
names for a new batch. Reusing one resumes its old state, including the old gamma.
See [PERSONAS](../../docs/ml-bot/PERSONAS.md) §10.2 and §10.7 for the slate and order.

Run this supervisor under Task Scheduler (§4b). Set `N_ENVS` in the supervisor.

```bash
cd /home/ilay/dicewarsjs && source ml/.venv/bin/activate || exit 1
export N_ENVS="${N_ENVS:?Set the per-arm worker count from the capacity probe}"
for spec in "conqueror ppo-v3-conq-ctl" "blitz ppo-v3-blitz" "survivor ppo-v3-survivor"; do
  set -- $spec
  PERSONA=$1 RUN_NAME=$2 \
    CHECKPOINT=runs/ppo-v3-scratch/ppo.pt EXPECTED_ENCODING_VERSION=3 \
    TIMESTEPS=3000000 LR=1e-4 ENT_COEF=0.01 RESERVE_BASELINES=3 EVAL_EVERY=500000 \
    bash scripts/shodan/ppo-train.sh > "ml/runs/$2.boot.log" 2>&1 &
done
wait
```

The presets select win with γ=0.999 for the control, win with γ=0.99 for Blitz
and placement with γ=0.999 for Survivor. Override the v2 checkpoint and run names.
The launcher checks JS encoding and the trainer checks the checkpoint. Neither
check enforces the intended budget, learning rate or evaluation interval.
Afterward use §8c and the calibrated §10.4 clock-hack criteria in PERSONAS.

---

## 9. Budget-extension resume of a FINISHED campaign (the [D-35] 20M→40M pattern)

A completed campaign can be extended: resume it with a **raised absolute `TIMESTEPS`** (§0's
"raise it deliberately" case). The [D-35] rules, in order — first executed 2026-07-09 for the
Conqueror 20M→40M run (`ppo-v3-scratch` → `ppo-v3-scratch-40m`):

1. **Extend at the campaign's pinned commit, not master.**
   `git checkout $(cat ml/runs/<run>/RUN_COMMIT)` on the box for the duration, back out to
   master after. Master may have changed the built-in opponents since the pin (e.g. the
   #128–#133 press-to-close/bounds behavior work, #151's seeded bot RNG) — resuming on a drifted
   HEAD swaps the training-opponent distribution mid-campaign and confounds the budget question.
   The RUN_COMMIT halt is the tripwire for exactly this: satisfy it, don't edit the pin. Run the
   §2 rl resume tier on the box at the pin before launching.
2. **Copy the run dir; never resume in the canonical one.**
   `cp -a ml/runs/<run> ml/runs/<run>-<ext>`. Continuing in place overwrites `ppo.pt` — the
   SHIPPED weights' provenance (`conqueror:export` pins it) — even if the extension never ships.
   The copy carries both resume halves (`state/`, league state) plus the RUN_COMMIT pin, and the
   extension's eval stream accrues in the copy.
3. **Relaunch = the original launch env with only `RUN_NAME` + `TIMESTEPS` changed.** Resume wins
   over `--from-scratch`/`--checkpoint` (both inert once `latest.json` is valid; `build_model`
   is skipped on resume). Verify BOTH halves in the logs before walking away: launcher
   `attempt #1 (resume step=<final step>)`, trainer `resumed from … at num_timesteps=<final
step>`, env-servers `resumed league … dropped 0 future`. A fresh-start line here means the
   state didn't travel — stop immediately.
4. **In-situ two-half smoke before leaving it unattended:** once the first NEW checkpoint lands
   (`<resume step> + CHECKPOINT_EVERY`), `schtasks /end` + `schtasks /run` once and confirm the
   relaunch resumes from the NEW step, not the original one.
5. **Curve-watcher transport caveat:** `ppo:curve --rsync-from` assumes an rsync-capable remote;
   shodan's ssh lands in PowerShell (no rsync server) and the `shodan-wsl` alias pins a
   RemoteCommand, so rsync cannot traverse either. Mirror the TEXT artifacts (`index.jsonl`,
   `*.weights.js`, `*.fixture.json`) to the mini via the §7 base64-over-ssh path — write
   `index.jsonl` LAST each round (the producer's ordering guarantee) — and point the watcher at
   the local mirror. Seeding the mirror from an existing local backup of the base run makes the
   walk re-grade the historical points first: a same-walk, same-machine reference for the
   early-stop comparison.
6. **Post-run:** §7 applies unchanged (gate → record → back up → **delete the schtasks task**),
   plus: check the box back out to master.
