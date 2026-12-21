"""Torch-free bookkeeping for the PPO league's shared opponent pool."""

from __future__ import annotations

import re
from collections.abc import Iterable, Sequence


def snapshot_entry_from_filename(name: str) -> dict | None:
    """Recognize only completed exports. Never adopt a torn .weights.js.tmp file."""
    match = re.fullmatch(r"snap-(\d+)\.weights\.js", name)
    if match is None:
        return None
    step = int(match.group(1))
    return {"id": f"snap-{step:09d}", "step": step, "weights": name}


def gc_partition(
    snapshots: Sequence[dict], pool_cap: int, gc_grace: int
) -> tuple[list[dict], list[dict], list[dict]]:
    """Return (listed in manifest, retained on disk, safe to delete), oldest first.

    Keep gc_grace extra files on disk for workers still importing weights
    from the previous manifest. Only the snapshot producer deletes files.
    """
    if not isinstance(pool_cap, int) or pool_cap <= 0:
        raise ValueError(f"pool_cap must be a positive int, got {pool_cap!r}")
    if not isinstance(gc_grace, int) or gc_grace < 0:
        raise ValueError(f"gc_grace must be a non-negative int, got {gc_grace!r}")

    ordered = sorted(snapshots, key=lambda s: int(s["step"]))
    keep_disk = pool_cap + gc_grace
    return ordered[-pool_cap:], ordered[-keep_disk:], ordered[:-keep_disk]


def plan_resume(
    on_disk: Iterable[dict], resumed_step: int, pool_cap: int, gc_grace: int
) -> tuple[list[dict], list[dict], list[dict], list[dict]]:
    """Rebuild all three GC groups and identify stale future exports.

    Scan the full directory once. Starting from the truncated manifest loses
    track of the grace files on every restart. Weights after the restored step
    must disappear before training can publish different models under those IDs.
    """
    kept, future = [], []
    cutoff = int(resumed_step)
    for entry in on_disk:
        if int(entry["step"]) > cutoff:
            future.append(entry)
        else:
            kept.append(entry)
    return (*gc_partition(kept, pool_cap, gc_grace), future)
