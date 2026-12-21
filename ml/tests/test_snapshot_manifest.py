"""Exercise snapshot recovery in the lean CI tier without torch or SB3."""

import pytest

from dicewars_ppo.snapshot_manifest import gc_partition, plan_resume, snapshot_entry_from_filename


@pytest.mark.parametrize("name", ["snap-5.weights.js", "snap-000000005.weights.js"])
def test_entry_keeps_disk_name_and_normalizes_id(name):
    assert snapshot_entry_from_filename(name) == {
        "id": "snap-000000005",
        "step": 5,
        "weights": name,
    }


@pytest.mark.parametrize(
    "name",
    ["snap-1.weights.js.tmp", "snap-.weights.js", "snap-x.weights.js", "x-snap-1.weights.js"],
)
def test_entry_ignores_torn_exports_and_unrelated_files(name):
    assert snapshot_entry_from_filename(name) is None


@pytest.mark.parametrize(
    "step,cap,grace,expected",
    [
        (0, 2, 1, ([], [], [], [3, 5, 1, 4, 2])),
        (2, 2, 1, ([1, 2], [1, 2], [], [3, 5, 4])),
        (4, 2, 1, ([3, 4], [2, 3, 4], [1], [5])),
        (5, 2, 0, ([4, 5], [4, 5], [1, 2, 3], [])),
    ],
)
def test_resume_tracks_grace_and_future_from_one_unsorted_scan(step, cap, grace, expected):
    scan = ({"step": s} for s in (3, 5, 1, 4, 2))
    groups = plan_resume(scan, step, cap, grace)
    assert tuple([s["step"] for s in group] for group in groups) == expected


@pytest.mark.parametrize("cap,grace,bad", [(0, 1, "pool_cap"), (1, -1, "gc_grace")])
def test_gc_rejects_invalid_limits(cap, grace, bad):
    with pytest.raises(ValueError, match=bad):
        gc_partition([], cap, grace)
