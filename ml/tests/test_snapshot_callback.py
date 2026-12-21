"""The Node league discovers real, self-contained JS opponents through the manifest."""

import json
from pathlib import Path

import pytest
from _fixtures import callback_model

pytest.importorskip("sb3_contrib")

from dicewars_ppo.snapshot_callback import SnapshotCallback  # noqa: E402


def _start(directory, step=0, **opts):
    cb = SnapshotCallback(directory, snapshot_every=100, **opts)
    cb.model = callback_model(step)
    cb._on_training_start()
    return cb


def _check_pool(directory, listed, retained):
    manifest = json.loads((directory / "manifest.json").read_text())
    assert manifest["encodingVersion"] == 3
    assert manifest["latestStep"] == listed[-1]
    assert [s["step"] for s in manifest["snapshots"]] == listed
    for entry in manifest["snapshots"]:
        assert set(entry) == {"id", "step", "weights", "createdAt"}
        assert entry["createdAt"] and entry["id"] == f"snap-{entry['step']:09d}"
        assert entry["weights"] == entry["id"] + ".weights.js"
        assert "export const BC_POLICY = {" in (directory / entry["weights"]).read_text()
    assert {p.name for p in directory.iterdir()} == {"manifest.json"} | {
        f"snap-{step:09d}.weights.js" for step in retained
    }


def test_snapshot_every_must_be_positive(tmp_path):
    with pytest.raises(ValueError, match="snapshot_every"):
        SnapshotCallback(tmp_path, 0)


def test_resume_drops_abandoned_branch_and_restarts_cadence(tmp_path):
    cb = _start(tmp_path)
    for step in (100, 200, 300):
        cb._publish(step)

    cb = _start(tmp_path, 250)
    _check_pool(tmp_path, [100, 200], [100, 200])
    for step in (300, 349, 350, 399, 455):
        cb.num_timesteps = step
        assert cb._on_step()
    _check_pool(tmp_path, [100, 200, 350, 455], [100, 200, 350, 455])


def test_resume_tracks_unlisted_grace_files_for_later_retirement(tmp_path):
    cb = _start(tmp_path, pool_cap=2, gc_grace=1)
    for step in (100, 200, 300, 400, 500):
        cb._publish(step)
    _check_pool(tmp_path, [400, 500], [300, 400, 500])

    cb = _start(tmp_path, 500, pool_cap=2, gc_grace=1)
    cb._publish(600)
    _check_pool(tmp_path, [500, 600], [400, 500, 600])


def test_gc_failure_leaves_old_file_out_of_manifest(tmp_path, monkeypatch):
    cb = _start(tmp_path, pool_cap=1, gc_grace=0)
    cb._publish(100)
    unlink = Path.unlink

    def fail_old(path, **kwargs):
        if path.name == "snap-000000100.weights.js":
            _check_pool(tmp_path, [200], [100, 200])
            raise OSError("aged-out file busy")
        return unlink(path, **kwargs)

    monkeypatch.setattr(Path, "unlink", fail_old)
    cb._publish(200)
    _check_pool(tmp_path, [200], [100, 200])
