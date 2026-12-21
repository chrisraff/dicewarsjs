"""File publication shared by league snapshots, evaluations and resume pointers."""

from __future__ import annotations

import os
from pathlib import Path

import torch

from dicewars_bc.export_weights import export


def fsync_file(path: Path) -> None:
    with path.open("rb") as file:
        os.fsync(file.fileno())


def write_text_atomic(path: Path, text: str) -> None:
    """Replace an index only after the files it lists have been published."""
    temp = path.with_name(path.name + ".tmp")
    temp.write_text(text)
    fsync_file(temp)
    os.replace(temp, path)


def publish_weights(directory: Path, entry: dict, checkpoint: dict) -> None:
    """Publish an unpacked JS module, keeping the checkpoint and fixture for eval.

    Resume scans discover completed exports by their weights filename. Stage
    everything beside its destination, then rename the weights **last**. A
    failed export must never leave discoverable weights with missing siblings.
    Unlike resume pointers, these rebuildable indexes do not fsync the directory.
    """
    directory.mkdir(parents=True, exist_ok=True)
    keys = ("fixture", "pt", "weights") if "pt" in entry else ("weights",)
    temp = {key: directory / (entry[key] + ".tmp") for key in keys}
    try:
        if "pt" in temp:
            # The evaluator must grade the exact checkpoint we can later ship.
            torch.save(checkpoint, temp["pt"])
        # League snapshots use the in-memory state directly. Neither location
        # has the browser's sibling unpackPolicyWeights.js decoder.
        export(
            temp.get("pt", checkpoint),
            temp["weights"],
            fixture_path=temp.get("fixture"),
            packed=False,
        )
        for path in temp.values():
            fsync_file(path)
        for key, path in temp.items():
            os.replace(path, directory / entry[key])
    finally:
        for path in temp.values():
            path.unlink(missing_ok=True)
