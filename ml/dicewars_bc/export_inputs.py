"""Seeded inputs shared by the ONNX trace and JS parity fixtures."""

from __future__ import annotations

import torch

from .model import EdgePolicyNet, ModelConfig


def make_example(
    config: ModelConfig,
    edge_counts: list[int],
    n_seats: int | None = None,
    *,
    seed: int = 0,
    generator: torch.Generator | None = None,
):
    """One batch, with the last edge of each decision reserved for STOP.

    Fixture generation advances a single private generator across all cases.
    Preserve the draw order so re-exporting a checkpoint reproduces its fixture.
    """
    g = generator if generator is not None else torch.Generator().manual_seed(seed)
    a = config.max_areas
    p = config.player_count if n_seats is None else n_seats
    b = len(edge_counts)

    nodes = torch.rand(b, a, config.node_features, generator=g)
    nodes[..., EdgePolicyNet.PRESENT_COL] = (torch.rand(b, a, generator=g) > 0.3).float()
    players = torch.rand(b, p, config.player_features, generator=g)
    board = torch.rand(b, config.board_features, generator=g)

    total = sum(edge_counts)
    edge_feat = torch.rand(total, config.edge_features, generator=g)
    edge_from = torch.randint(1, a, (total,), generator=g)
    edge_to = torch.randint(1, a, (total,), generator=g)
    # Mark each step's LAST edge as STOP (isStop=1, ids → sentinel node 0).
    ends = torch.tensor(edge_counts).cumsum(0).tolist()
    for end in ends:
        i = end - 1
        edge_feat[i] = 0.0  # zero all edge features ...
        edge_feat[i, 3] = 1.0  # ... except isStop (column 3; see EDGE_FEATURES, width-agnostic)
        edge_from[i] = 0
        edge_to[i] = 0
    edge_batch = (
        torch.zeros(total, dtype=torch.int64)
        if b == 1
        else torch.repeat_interleave(torch.arange(b), torch.tensor(edge_counts))
    )
    return (nodes, players, board, edge_feat, edge_from, edge_to, edge_batch)
