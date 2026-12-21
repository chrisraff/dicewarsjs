"""Byte and tensor parity with the committed JS observation-frame fixtures."""

import json
import struct
from pathlib import Path

import numpy as np
import pytest

from dicewars_ppo.constants import ENCODING_VERSION, OBS_FRAME_MAGIC
from dicewars_ppo.wire import parse_frame, serialize_frame

BASE = Path(__file__).parent / "fixtures" / "obs_frame_v3"


@pytest.mark.parametrize("shaped", [False, True])
def test_wire_matches_javascript_and_round_trips(shaped):
    path = BASE.with_name("obs_frame_v3_shaped") if shaped else BASE
    body = path.with_suffix(".bin").read_bytes()
    expected = json.loads(path.with_suffix(".json").read_text())
    frame = parse_frame(body, shaped=shaped)
    assert serialize_frame(frame, shaped=shaped) == body
    assert OBS_FRAME_MAGIC == expected["magic"] == int.from_bytes(b"DWOB", "big")
    assert frame.encoding_version == expected["encodingVersion"] == ENCODING_VERSION
    assert frame.max_areas == expected["maxAreas"]
    assert frame.player_count == expected["playerCount"]
    assert frame.num_edges == expected["numEdges"]
    assert frame.active_player_id == expected["activePlayerId"]
    assert frame.turn_number == expected["turnNumber"]
    assert frame.terminal == expected["terminal"]
    assert frame.winner == expected["winner"]
    assert frame.won == expected["won"]
    assert frame.truncated == expected["truncated"]
    assert frame.placement == pytest.approx(expected["placement"])
    assert frame.delta_territory == pytest.approx(expected.get("deltaTerritory", 0.0))
    assert frame.elims_by_learner == expected.get("elimsByLearner", 0)
    for key, data in (
        ("nodes", frame.nodes),
        ("players", frame.players),
        ("board", frame.board),
        ("edges", frame.edges),
        ("edgeIndex", frame.edge_index),
    ):
        dtype = np.int32 if key == "edgeIndex" else np.float32
        assert data.flags.writeable and data.dtype == dtype
        np.testing.assert_array_equal(data, np.array(expected[key], dtype=dtype))
    assert frame.edges[-1, 3] == 1.0  # STOP
    with pytest.raises(ValueError, match="bytes"):
        parse_frame(body, shaped=not shaped)


@pytest.mark.parametrize("offset,error", [(0, "bad magic"), (4, "encodingVersion")])
def test_invalid_header(offset, error):
    body = bytearray(BASE.with_suffix(".bin").read_bytes())
    struct.pack_into("<i", body, offset, -1)
    with pytest.raises(ValueError, match=error):
        parse_frame(body)


def test_truncated_payload():
    with pytest.raises(ValueError, match="bytes"):
        parse_frame(BASE.with_suffix(".bin").read_bytes()[:-8])
