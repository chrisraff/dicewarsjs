"""Publish and retire the PPO league's shared pool of JS opponents (D-22).

Node workers poll manifest.json between episodes. Only this producer deletes
files. It tracks a grace window beyond the manifest for in-flight imports.
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

from stable_baselines3.common.callbacks import BaseCallback

from dicewars_bc.manifest import EXPECTED_ENCODING_VERSION

from .checkpoint_io import publish_weights, write_text_atomic
from .policy import repack_to_bc_checkpoint
from .snapshot_manifest import gc_partition, plan_resume, snapshot_entry_from_filename


class SnapshotCallback(BaseCallback):
    def __init__(
        self,
        snapshot_dir: str | Path,
        snapshot_every: int,
        *,
        pool_cap: int = 40,
        gc_grace: int = 10,
        teacher: str = "ppo-snapshot",
        verbose: int = 0,
    ) -> None:
        super().__init__(verbose)
        if int(snapshot_every) <= 0:
            raise ValueError(f"snapshot_every must be a positive int, got {snapshot_every!r}")
        if int(pool_cap) <= 0:
            raise ValueError(f"pool_cap must be a positive int, got {pool_cap!r}")
        if int(gc_grace) < 0:
            raise ValueError(f"gc_grace must be a non-negative int, got {gc_grace!r}")
        self.snapshot_dir = Path(snapshot_dir)
        self.snapshot_every = int(snapshot_every)
        self._pool_cap = int(pool_cap)
        self._gc_grace = int(gc_grace)
        self.teacher = teacher
        self._last_snapshot_step = 0
        self._snapshots: list[dict] = []

    def _on_training_start(self) -> None:
        self.snapshot_dir.mkdir(parents=True, exist_ok=True)
        # Only the model has SB3's restored step at this point. Scan the full
        # directory so grace files stay tracked even across repeated restarts.
        step = self._last_snapshot_step = int(self.model.num_timesteps)
        on_disk = []
        for path in self.snapshot_dir.glob("snap-*.weights.js"):
            entry = snapshot_entry_from_filename(path.name)
            if entry is None:
                continue
            try:
                created = datetime.fromtimestamp(path.stat().st_mtime, timezone.utc)
            except FileNotFoundError:
                continue
            except OSError as err:
                print(f"[snapshot] resume scan: stat {path.name} failed ({err}); adopting")
                created = datetime.now(timezone.utc)
            entry["createdAt"] = created.isoformat()
            on_disk.append(entry)
        if not on_disk:
            return
        listed, retained, aged, future = plan_resume(on_disk, step, self._pool_cap, self._gc_grace)
        self._remove(future + aged)
        self._snapshots = retained
        self._write_manifest_atomic(listed)
        print(
            f"[snapshot] resumed: {len(retained)} on disk, {len(listed)} in manifest "
            f"(step <= {step}); dropped {len(future)} future, GC'd {len(aged)} aged"
        )

    def _remove(self, entries: list[dict]) -> None:
        # A transient failure leaves the file for the next resume scan.
        for entry in entries:
            name = entry["weights"]
            try:
                (self.snapshot_dir / name).unlink(missing_ok=True)
            except OSError as err:
                print(f"[snapshot] GC: could not unlink aged-out {name} ({err}); leaving on disk")

    def _on_step(self) -> bool:
        # Vectorized steps can cross the threshold without hitting it exactly.
        if self.num_timesteps - self._last_snapshot_step >= self.snapshot_every:
            self._last_snapshot_step = self.num_timesteps
            self._publish(self.num_timesteps)
        return True

    def _publish(self, step: int) -> None:
        snap_id = f"snap-{int(step):09d}"
        entry = {"id": snap_id, "step": int(step), "weights": f"{snap_id}.weights.js"}
        checkpoint = repack_to_bc_checkpoint(
            self.model.policy, extra={"teacher": self.teacher, "ppo_step": int(step)}
        )
        publish_weights(self.snapshot_dir, entry, checkpoint)
        entry["createdAt"] = datetime.now(timezone.utc).isoformat()

        listed, retained, aged = gc_partition(
            [*self._snapshots, entry], self._pool_cap, self._gc_grace
        )
        # Publish the shorter list before unlinking anything an old reader could still load.
        self._write_manifest_atomic(listed)
        self._remove(aged)
        self._snapshots = retained
        if self.verbose:
            print(
                f"[snapshot] published {snap_id} ({len(listed)} in manifest, "
                f"{len(aged)} GC'd) → {self.snapshot_dir / entry['weights']}"
            )

    def _write_manifest_atomic(self, entries: list[dict]) -> None:
        manifest = {
            "encodingVersion": EXPECTED_ENCODING_VERSION,
            "snapshots": entries,
            "latestStep": entries[-1]["step"] if entries else 0,
        }
        write_text_atomic(
            self.snapshot_dir / "manifest.json", json.dumps(manifest, indent=2) + "\n"
        )
