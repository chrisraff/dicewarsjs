"""Verify ONNX output on different seat counts, edge counts and batch sizes."""

import importlib
import json
import os
import sys

import numpy as np
import pytest

# Optional locally. The ONNX CI job requires all three libraries.
require = importlib.import_module if os.environ.get("REQUIRE_ONNX") == "1" else pytest.importorskip
torch = require("torch")
onnx = require("onnx")
ort = require("onnxruntime")

from dicewars_bc.export_inputs import make_example  # noqa: E402
from dicewars_bc.export_onnx import (  # noqa: E402
    INPUT_NAMES,
    OUTPUT_NAMES,
    _assert_dynamic_axes,
    export,
)
from dicewars_bc.model import EdgePolicyNet, ModelConfig  # noqa: E402


@pytest.fixture(scope="module")
def checkpoint(tmp_path_factory):
    config = ModelConfig(
        max_areas=8, node_features=5, player_features=6, board_features=5, edge_features=4
    )
    model = EdgePolicyNet(config)
    ckpt = {
        "state_dict": model.state_dict(),
        "config": config.to_dict(),
        "encoding_version": 1,
        "feature_names": {"node": [], "player": [], "board": [], "edge": []},
        "teacher": "Lookahead",
    }
    ckpt_path = tmp_path_factory.mktemp("model") / "bc_model.pt"
    torch.save(ckpt, ckpt_path)
    return ckpt_path, model.eval()


@pytest.fixture(scope="module")
def graph(checkpoint):
    path, _ = checkpoint
    return export(path, path.with_suffix(".onnx"), require_parity=True)


def test_export_writes_model_and_sidecar(graph):
    meta = json.loads(graph.with_suffix(".onnx.json").read_text())
    assert meta["encodingVersion"] == 1
    assert meta["teacher"] == "Lookahead"
    assert [i["name"] for i in meta["io"]["inputs"]] == INPUT_NAMES
    assert [o["name"] for o in meta["io"]["outputs"]] == OUTPUT_NAMES
    assert meta["parityChecked"] is True
    assert meta["parity"]["checked"] is True
    assert meta["parity"]["maxLogitErr"] <= meta["parity"]["tol"]
    assert meta["parity"]["maxValueErr"] <= meta["parity"]["tol"]


def test_export_without_onnxruntime_marks_model_unverified(checkpoint, tmp_path, monkeypatch):
    monkeypatch.setitem(sys.modules, "onnxruntime", None)
    ckpt_path, _ = checkpoint
    onnx_path = tmp_path / "bc_policy.onnx"

    # Non-strict: export succeeds but stamps the model as unverified.
    export(ckpt_path, onnx_path)
    meta = json.loads(onnx_path.with_suffix(".onnx.json").read_text())
    assert meta["parityChecked"] is False
    assert meta["parity"]["checked"] is False
    assert meta["parity"]["reason"] == "onnxruntime-not-installed"

    # Strict: a parity gate that can't run is a hard failure.
    with pytest.raises(RuntimeError, match="require-parity"):
        export(ckpt_path, onnx_path, require_parity=True)


def test_nonfinite_outputs_cannot_replace_a_verified_pair(checkpoint, tmp_path):
    path, _ = checkpoint
    bad = torch.load(path, weights_only=True)
    for tensor in bad["state_dict"].values():
        tensor.fill_(float("nan"))
    torch.save(bad, tmp_path / "bad.pt")
    output = tmp_path / "previous.onnx"
    sidecar = output.with_suffix(".onnx.json")
    output.write_bytes(b"original")
    sidecar.write_text('{"parityChecked": true}')
    with pytest.raises(RuntimeError, match="parity FAILED"):
        export(tmp_path / "bad.pt", output, require_parity=True)
    assert output.read_bytes() == b"original"
    assert sidecar.read_text() == '{"parityChecked": true}'


def test_dynamic_edge_and_seat_counts_match_torch(graph, checkpoint):
    # The trace used 7 seats and 6 edges. Check actual scores, including a STOP-only
    # decision and a batch with different numbers of edges in its two games.
    _, model = checkpoint
    sess = ort.InferenceSession(str(graph), providers=["CPUExecutionProvider"])
    for seats, counts in [(7, [1]), (2, [3]), (4, [11]), (8, [4, 5])]:
        inputs = make_example(model.config, counts, n_seats=seats, seed=7)
        with torch.no_grad():
            logits, values = model(*inputs)
        feeds = {name: t.numpy() for name, t in zip(INPUT_NAMES, inputs, strict=True)}
        actual_logits, actual_values = sess.run(OUTPUT_NAMES, feeds)
        assert actual_logits.shape == (sum(counts),)
        assert actual_values.shape == (len(counts), 2)
        np.testing.assert_allclose(actual_logits, logits.numpy(), atol=1e-4)
        np.testing.assert_allclose(actual_values, values.numpy(), atol=1e-4)


def test_dynamic_axes_guard_rejects_a_frozen_or_missing_input(graph, tmp_path):
    inputs = {v.name: v for v in onnx.load(str(graph)).graph.input}
    for name, axis in (("nodes", 0), ("edge_feat", 0), ("players", 1)):
        assert inputs[name].type.tensor_type.shape.dim[axis].dim_param

    axes = {"nodes": {0: "batch"}, "edge_feat": {0: "edges"}}

    frozen = tmp_path / "frozen.onnx"
    m = onnx.load(str(graph))
    dim = next(v for v in m.graph.input if v.name == "edge_feat").type.tensor_type.shape.dim[0]
    dim.ClearField("dim_param")
    dim.dim_value = 6
    onnx.save(m, str(frozen))
    with pytest.raises(RuntimeError, match="froze input"):
        _assert_dynamic_axes(frozen, axes)

    renamed = tmp_path / "renamed.onnx"
    m = onnx.load(str(graph))
    next(v for v in m.graph.input if v.name == "edge_feat").name = "edge_feat_X"
    onnx.save(m, str(renamed))
    with pytest.raises(RuntimeError, match="missing expected input"):
        _assert_dynamic_axes(renamed, axes)
