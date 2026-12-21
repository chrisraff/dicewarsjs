"""Preserve every fixtured checkpoint for out-of-band strength scoring.

Unlike league snapshots these exports keep the parity fixture the JS gate
requires and the exact .pt the game can ship. Only stale future checkpoints
from a rolled-back run are removed.
"""

from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from pathlib import Path

from stable_baselines3.common.callbacks import BaseCallback

from .checkpoint_io import publish_weights, write_text_atomic
from .policy import repack_to_bc_checkpoint


class EvalCheckpointCallback(BaseCallback):
    def __init__(
        self,
        eval_dir: str | Path,
        eval_every: int,
        *,
        teacher: str = "ppo-eval",
        verbose: int = 0,
    ) -> None:
        super().__init__(verbose)
        if int(eval_every) <= 0:
            raise ValueError(f"eval_every must be a positive int, got {eval_every!r}")
        self.eval_dir = Path(eval_dir)
        self.eval_every = int(eval_every)
        self.teacher = teacher
        self._last_eval_step = 0
        self._entries: list[dict] = []

    def _on_training_start(self) -> None:
        self.eval_dir.mkdir(parents=True, exist_ok=True)
        # SB3 syncs the callback counter later. Anchor cadence and recovery
        # to the actual restored model step.
        resumed_step = self._last_eval_step = int(self.model.num_timesteps)
        entries = []
        future = 0
        for path in self.eval_dir.glob("eval-*.weights.js"):
            match = re.search(r"eval-(\d+)\.weights\.js$", path.name)
            if match is None:
                continue
            step = int(match.group(1))
            try:
                created = datetime.fromtimestamp(path.stat().st_mtime, timezone.utc)
            except OSError:
                created = datetime.now(timezone.utc)  # Step, not mtime, identifies the model.
            entry = self._entry(step, created.isoformat())
            if step <= resumed_step:
                entries.append(entry)
            else:
                # The resumed rollout can diverge. Never grade an abandoned branch.
                future += 1
                for key in ("weights", "fixture", "pt"):
                    try:
                        (self.eval_dir / entry[key]).unlink(missing_ok=True)
                    except OSError as err:
                        print(
                            f"[eval] could not unlink stale {entry[key]} ({err}); leaving on disk"
                        )
        if entries or future:
            self._entries = entries
            self._write_index_atomic()
        if future:
            print(
                f"[eval] resumed at step {resumed_step}: kept {len(entries)}, "
                f"dropped {future} future checkpoint(s) ahead of the resume point"
            )

    def _on_step(self) -> bool:
        if self.num_timesteps - self._last_eval_step >= self.eval_every:
            self._last_eval_step = self.num_timesteps
            self._emit(self.num_timesteps)
        return True

    def _on_training_end(self) -> None:
        # Include the final policy even if learning ended between scheduled checkpoints.
        final = int(self.model.num_timesteps)
        if final > self._last_eval_step:
            self._last_eval_step = final
            self._emit(final)

    def _entry(self, step: int, created_at: str) -> dict:
        eval_id = f"eval-{int(step):09d}"
        return {
            "id": eval_id,
            "step": int(step),
            "weights": f"{eval_id}.weights.js",
            "fixture": f"{eval_id}.fixture.json",
            "pt": f"{eval_id}.pt",
            "createdAt": created_at,
            "teacher": self.teacher,
        }

    def _emit(self, step: int) -> None:
        checkpoint = repack_to_bc_checkpoint(
            self.model.policy, extra={"teacher": self.teacher, "ppo_step": int(step)}
        )
        entry = self._entry(step, "")
        publish_weights(self.eval_dir, entry, checkpoint)
        entry["createdAt"] = datetime.now(timezone.utc).isoformat()
        self._entries.append(entry)
        self._write_index_atomic()
        if self.verbose:
            print(f"[eval] wrote {entry['id']} → {self.eval_dir / entry['weights']}")

    def _write_index_atomic(self) -> None:
        self._entries.sort(key=lambda e: e["step"])
        body = "".join(json.dumps(entry, separators=(",", ":")) + "\n" for entry in self._entries)
        write_text_atomic(self.eval_dir / "index.jsonl", body)
