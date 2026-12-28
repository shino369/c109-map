"""
Extract exact C109 floor map booth geometry and architectural background from
C109Map_all_B4.pdf into compact JSON + visual verification overlays.
"""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path
from typing import Any

import pymupdf

PDF_PATH = Path("C109Map_all_B4.pdf")
OUT_JSON = Path(__file__).resolve().parent.parent / "src" / "data" / "c109-map.json"
VERIFY_DIR = Path(__file__).resolve().parent / "verify_out"


def r1(v: float) -> float:
    return round(float(v), 1)


def cluster_vals(vals: list[float], tol: float = 1.8) -> list[float]:
    if not vals:
        return []
    vals = sorted(vals)
    groups: list[list[float]] = [[vals[0]]]
    for v in vals[1:]:
        if v - groups[-1][-1] <= tol:
            groups[-1].append(v)
        else:
            groups.append([v])
    return [sum(g) / len(g) for g in groups]


def is_hollow_rect_frame(d: dict[str, Any]) -> bool:
    items = d["items"]
    kinds = {it[0] for it in items}
    if not (kinds <= {"l", "re", "qu"}):
        return False
    r = d["rect"]
    if r.width < 4 or r.height < 4:
        return False
    if d["type"] in ("s", "fs") and d.get("color") is not None:
        fill = d.get("fill")
        is_white_or_none = fill is None or (
            isinstance(fill, (list, tuple)) and all(c > 0.94 for c in fill)
        )
        if is_white_or_none and len(items) in (1, 2, 4, 5):
            return True
    if d["type"] in ("f", "fs"):
        if len(items) == 2 and all(it[0] == "re" for it in items):
            r0, r1_ = items[0][1], items[1][1]
            outer, inner = (r0, r1_) if r0.get_area() > r1_.get_area() else (r1_, r0)
            if (
                inner.x0 > outer.x0
                and inner.y0 > outer.y0
                and inner.x1 < outer.x1
                and inner.y1 < outer.y1
                and (inner.x0 - outer.x0) < 2.5
                and (outer.x1 - inner.x1) < 2.5
            ):
                return True
        if len(items) == 8 and all(it[0] == "l" for it in items):
            # Verify it is a thin hollow frame (two concentric rectangles)
            xs = sorted({round(p.x, 1) for it in items for p in (it[1], it[2])})
            ys = sorted({round(p.y, 1) for it in items for p in (it[1], it[2])})
            cx = cluster_vals(xs, 1.5)
            cy = cluster_vals(ys, 1.5)
            if len(cx) == 2 and len(cy) == 2:
                return True
    return False


def get_inner_dividers(
    drawings: list[dict[str, Any]], rect: pymupdf.Rect, margin: float = 1.2
) -> tuple[list[float], list[float]]:
    """Return sorted interior horizontal Y dividers and vertical X dividers inside rect."""
    hs: list[float] = []
    vs: list[float] = []
    for d in drawings:
        r2 = d["rect"]
        if (
            r2.x0 < rect.x0 - margin
            or r2.x1 > rect.x1 + margin
            or r2.y0 < rect.y0 - margin
            or r2.y1 > rect.y1 + margin
        ):
            continue
        items = d["items"]
        kinds = {it[0] for it in items}
        if not (kinds <= {"l", "re", "qu"}):
            continue
        # Real cell divider lines are 1-2 primitive thin lines/rects spanning >= 84% of frame span.
        # Outlined digits like '1' have >= 4 segments and shorter span (< 80%).
        if len(items) > 2:
            continue
        if r2.width > rect.width * 0.82 and r2.height < 2.5:
            ym = (r2.y0 + r2.y1) / 2
            if rect.y0 + 3.0 < ym < rect.y1 - 3.0:
                hs.append(ym)
        elif r2.height > rect.height * 0.82 and r2.width < 2.5:
            xm = (r2.x0 + r2.x1) / 2
            if rect.x0 + 3.0 < xm < rect.x1 - 3.0:
                vs.append(xm)
    return cluster_vals(hs, 2.0), cluster_vals(vs, 2.0)


def split_rect_cells(
    rect: pymupdf.Rect, hs: list[float], vs: list[float]
) -> list[list[pymupdf.Rect]]:
    """Return rows x cols grid of cell rects (top-to-bottom, left-to-right)."""
    ys = [rect.y0] + hs + [rect.y1]
    xs = [rect.x0] + vs + [rect.x1]
    grid: list[list[pymupdf.Rect]] = []
    for ri in range(len(ys) - 1):
        row = []
        for ci in range(len(xs) - 1):
            row.append(pymupdf.Rect(xs[ci], ys[ri], xs[ci + 1], ys[ri + 1]))
        grid.append(row)
    return grid


def collect_shaded_rects(drawings: list[dict[str, Any]]) -> list[pymupdf.Rect]:
    """Find grey/dark filled single-cell pillar indicator rectangles."""
    shaded: list[pymupdf.Rect] = []
    for d in drawings:
        fill = d.get("fill")
        if not fill or not isinstance(fill, (list, tuple)):
            continue
        # Medium-dark grey fills (not pure white, not pure black text/walls unless small cell-sized)
        avg = sum(fill) / len(fill)
        r = d["rect"]
        if 0.12 <= avg <= 0.72 and 5.0 <= r.width <= 16.0 and 5.0 <= r.height <= 16.0:
            shaded.append(r)
    return shaded


def is_cell_shaded(cell: pymupdf.Rect, shaded_rects: list[pymupdf.Rect]) -> bool:
    cx, cy = (cell.x0 + cell.x1) / 2, (cell.y0 + cell.y1) / 2
    for sr in shaded_rects:
        if sr.contains(pymupdf.Point(cx, cy)):
            return True
    return False


def dedupe_frames(frames: list[pymupdf.Rect], tol: float = 2.0) -> list[pymupdf.Rect]:
    out: list[pymupdf.Rect] = []
    for r in frames:
        dup = False
        for o in out:
            if (
                abs(r.x0 - o.x0) < tol
                and abs(r.y0 - o.y0) < tol
                and abs(r.x1 - o.x1) < tol
                and abs(r.y1 - o.y1) < tol
            ):
                dup = True
                break
        if not dup:
            out.append(r)
    return out


def build_island_booths(
    drawings: list[dict[str, Any]],
    shaded_rects: list[pymupdf.Rect],
    island_frames: list[pymupdf.Rect],
    block_names_right_to_left: list[str],
    hall_resolver,
    area: str,
    page_id: str,
    absent_days_by_block: dict[str, list[int]],
    x_cluster_tol: float = 8.0,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """
    Group island sub-frames into vertical columns (blocks), sort right-to-left,
    assign block names, and number booths U-turn counter-clockwise:
      right column bottom-to-top: 1 .. N
      left column top-to-bottom: N+1 .. 2N
    """
    # Cluster frames by center X
    frames_sorted = sorted(island_frames, key=lambda r: (r.x0 + r.x1) / 2, reverse=True)
    cols: list[list[pymupdf.Rect]] = []
    for r in frames_sorted:
        cx = (r.x0 + r.x1) / 2
        if not cols or abs(cx - sum((f.x0 + f.x1) / 2 for f in cols[-1]) / len(cols[-1])) > x_cluster_tol:
            cols.append([r])
        else:
            cols[-1].append(r)

    assert len(cols) == len(block_names_right_to_left), (
        f"{page_id}: found {len(cols)} island columns, expected {len(block_names_right_to_left)} "
        f"(xs={[round(sum((f.x0+f.x1)/2 for f in c)/len(c),1) for c in cols]})"
    )

    booths: list[dict[str, Any]] = []
    block_labels: list[dict[str, Any]] = []

    for col_frames, block in zip(cols, block_names_right_to_left):
        # Sort sub-islands top-to-bottom
        col_frames.sort(key=lambda r: r.y0)
        # Extract all rows top-to-bottom across sub-islands
        all_rows: list[tuple[pymupdf.Rect, pymupdf.Rect]] = []  # (left_cell, right_cell)
        for fr in col_frames:
            hs, vs = get_inner_dividers(drawings, fr)
            # Island frames always have 1 center vertical divider (2 columns)
            if len(vs) != 1:
                vs = [(fr.x0 + fr.x1) / 2]
            grid = split_rect_cells(fr, hs, vs)
            for row in grid:
                assert len(row) == 2, f"{page_id} block {block}: expected 2 cols, got {len(row)}"
                all_rows.append((row[0], row[1]))

        n_rows = len(all_rows)
        col_cx = sum((f.x0 + f.x1) / 2 for f in col_frames) / len(col_frames)
        hall = hall_resolver(block, col_cx, col_frames[0].y0)
        absent = absent_days_by_block.get(block, [])

        # Find best vertical gap between sub-islands for the block label
        if len(col_frames) >= 2:
            gaps = [
                (col_frames[i + 1].y0 - col_frames[i].y1, (col_frames[i].y1 + col_frames[i + 1].y0) / 2)
                for i in range(len(col_frames) - 1)
            ]
            label_y = max(gaps, key=lambda g: g[0])[1]
        else:
            label_y = col_frames[-1].y1 + 12.0

        block_labels.append({"text": block, "x": r1(col_cx), "y": r1(label_y - (7.0 if block in ("ハ", "ス") else 0.0)), "hall": hall})

        # Right column: bottom-to-top = 1 .. n_rows
        # Left column: top-to-bottom = n_rows+1 .. 2*n_rows
        for idx_from_top, (left_cell, right_cell) in enumerate(all_rows):
            right_num = n_rows - idx_from_top
            left_num = n_rows + 1 + idx_from_top
            for num, cell in ((right_num, right_cell), (left_num, left_cell)):
                booths.append(
                    {
                        "id": f"{area}{block}{num:02d}",
                        "displayId": f"{area}{block}{num}",
                        "pageId": page_id,
                        "area": area,
                        "hall": hall,
                        "block": block,
                        "number": num,
                        "isWall": False,
                        "shaded": is_cell_shaded(cell, shaded_rects),
                        "absentDays": absent,
                        "x": r1(cell.x0),
                        "y": r1(cell.y0),
                        "w": r1(cell.width),
                        "h": r1(cell.height),
                    }
                )

    return booths, block_labels


def split_wall_frame(
    drawings: list[dict[str, Any]], fr: pymupdf.Rect, unit_size: float
) -> list[pymupdf.Rect]:
    """Split an axis-aligned 1D wall cluster frame into individual booth cells."""
    hs, vs = get_inner_dividers(drawings, fr)
    horizontal = fr.width >= fr.height
    if horizontal:
        # Infer cell count if divider detection misses or is exact
        if not vs and fr.width > unit_size * 1.45:
            n = max(1, round(fr.width / unit_size))
            vs = [fr.x0 + fr.width * i / n for i in range(1, n)]
        grid = split_rect_cells(fr, [], vs)
        return grid[0]
    else:
        if not hs and fr.height > unit_size * 1.45:
            n = max(1, round(fr.height / unit_size))
            hs = [fr.y0 + fr.height * i / n for i in range(1, n)]
        grid = split_rect_cells(fr, hs, [])
        return [row[0] for row in grid]


def split_quad_wall_cells(
    quad: pymupdf.Quad, n_cells: int, reverse: bool = False
) -> list[list[tuple[float, float]]]:
    """
    Split a rotated quadrilateral (like East 7 diagonal wall A 1..18) along its long axis
    into n_cells equal sub-quads.
    """
    # Quad corners: ul, ur, lr, ll
    pts = [quad.ul, quad.ur, quad.lr, quad.ll]
    # Measure edge 0-1 vs edge 1-2 to identify long axis
    d01 = math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)
    d12 = math.hypot(pts[2].x - pts[1].x, pts[2].y - pts[1].y)
    if d01 >= d12:
        # Long edges are (0->1) and (3->2)
        a0, a1 = pts[0], pts[1]
        b0, b1 = pts[3], pts[2]
    else:
        # Long edges are (0->3) and (1->2)
        a0, a1 = pts[0], pts[3]
        b0, b1 = pts[1], pts[2]

    # Orient from bottom-left (higher y) to top-right (lower y) by default for East 7 diagonal
    if a0.y < a1.y:
        a0, a1 = a1, a0
        b0, b1 = b1, b0
    if reverse:
        a0, a1 = a1, a0
        b0, b1 = b1, b0

    polys: list[list[tuple[float, float]]] = []
    for i in range(n_cells):
        t0 = i / n_cells
        t1 = (i + 1) / n_cells
        p0 = (r1(a0.x + (a1.x - a0.x) * t0), r1(a0.y + (a1.y - a0.y) * t0))
        p1 = (r1(a0.x + (a1.x - a0.x) * t1), r1(a0.y + (a1.y - a0.y) * t1))
        p2 = (r1(b0.x + (b1.x - b0.x) * t1), r1(b0.y + (b1.y - b0.y) * t1))
        p3 = (r1(b0.x + (b1.x - b0.x) * t0), r1(b0.y + (b1.y - b0.y) * t0))
        polys.append([p0, p1, p2, p3])
    return polys


def extract_page1(page: pymupdf.Page) -> dict[str, Any]:
    """Page 1: 東1・東2・東3 (East 1, 2, 3)."""
    drawings = page.get_drawings()
    shaded = collect_shaded_rects(drawings)

    island_frames = []
    wall_frames = []
    for d in drawings:
        if not is_hollow_rect_frame(d):
            continue
        r = d["rect"]
        if r.y0 > 500 or r.y0 < 140:
            continue
        if 17.5 <= r.width <= 20.5 and 35 <= r.height <= 68:
            island_frames.append(r)
        elif (
            (5.5 <= r.width <= 8.5 and 22 <= r.height <= 50 and (r.x0 < 60 or r.x0 > 975))
            or (5.5 <= r.height <= 8.5 and 7.5 <= r.width <= 32 and r.y0 < 180)
        ):
            wall_frames.append(r)

    island_frames = dedupe_frames(island_frames)
    wall_frames = dedupe_frames(wall_frames)

    # Wait: check if any East 1/3 right/left wall frames were missed (e.g. shorter 2-3 booth clusters)
    for d in drawings:
        r = d["rect"]
        if r.y0 < 150 or r.y0 > 495:
            continue
        if (r.x0 < 60 or r.x0 > 975) and 5.5 <= r.width <= 8.5 and 14 <= r.height <= 50:
            if is_hollow_rect_frame(d):
                wall_frames.append(r)
    wall_frames = dedupe_frames(wall_frames)

    # 36 island blocks right-to-left:
    blocks_rtl = [
        # East 1
        "イ", "ウ", "エ", "オ", "カ", "キ", "ク",
        "ケ", "コ", "サ", "シ", "ス",
        # East 2
        "セ", "ソ", "タ", "チ", "ツ", "テ", "ト",
        "ナ", "ニ", "ヌ", "ネ", "ノ", "ハ",
        # East 3
        "ヒ", "フ", "ヘ", "ホ", "マ", "ミ", "ム",
        "メ", "モ", "ヤ", "ユ",
    ]

    def hall_p1(block: str, cx: float, _y: float) -> str:
        if cx > 685:
            return "東1"
        if cx > 372:
            return "東2"
        return "東3"

    booths, block_labels = build_island_booths(
        drawings,
        shaded,
        island_frames,
        blocks_rtl,
        hall_p1,
        area="東",
        page_id="east123",
        absent_days_by_block={"イ": [3]},
    )

    # Wall block ア: split into right wall (x > 970, bottom->top), top wall (y < 180, right->left), left wall (x < 65, top->bottom)
    right_w = sorted([f for f in wall_frames if f.x0 > 970], key=lambda r: r.y1, reverse=True)
    top_w = sorted([f for f in wall_frames if f.y0 < 180 and 65 <= f.x0 <= 970], key=lambda r: r.x1, reverse=True)
    left_w = sorted([f for f in wall_frames if f.x0 < 65], key=lambda r: r.y0)

    right_cells: list[pymupdf.Rect] = []
    for f in right_w:
        right_cells.extend(reversed(split_wall_frame(drawings, f, unit_size=9.5)))  # bottom -> top: 1..22
    top_cells: list[pymupdf.Rect] = []
    for f in top_w:
        top_cells.extend(reversed(split_wall_frame(drawings, f, unit_size=8.6)))  # right -> left: 23..73
    left_upper_cells: list[pymupdf.Rect] = []
    left_bottom_cells: list[pymupdf.Rect] = []
    for f in left_w:
        cells = split_wall_frame(drawings, f, unit_size=9.5)
        if f.y0 > 430:
            left_bottom_cells.extend(cells)  # 93..95 (89..92 absent on C109 map)
        else:
            left_upper_cells.extend(cells)  # 74..88

    assert len(right_cells) == 22, f"P1 right wall expected 22, got {len(right_cells)}"
    assert len(top_cells) == 51, f"P1 top wall expected 51, got {len(top_cells)}"
    assert len(left_upper_cells) == 15, f"P1 left upper expected 15, got {len(left_upper_cells)}"
    assert len(left_bottom_cells) == 3, f"P1 left bottom expected 3, got {len(left_bottom_cells)}"

    numbered_wall = (
        list(enumerate(right_cells + top_cells + left_upper_cells, 1))
        + list(enumerate(left_bottom_cells, 93))
    )
    print(f"Page 1 wall ア cells: right={len(right_cells)}, top={len(top_cells)}, left_upper={len(left_upper_cells)}, left_bottom={len(left_bottom_cells)} (93-95), total={len(numbered_wall)}")

    for num, cell in numbered_wall:
        cx = (cell.x0 + cell.x1) / 2
        hall = hall_p1("ア", cx, cell.y0)
        booths.append(
            {
                "id": f"東ア{num:02d}",
                "displayId": f"東ア{num}",
                "pageId": "east123",
                "area": "東",
                "hall": hall,
                "block": "ア",
                "number": num,
                "isWall": True,
                "shaded": is_cell_shaded(cell, shaded),
                "absentDays": [],
                "x": r1(cell.x0),
                "y": r1(cell.y0),
                "w": r1(cell.width),
                "h": r1(cell.height),
            }
        )

    block_labels.extend(
        [
            {"text": "ア", "x": 1005.0, "y": 333.0, "hall": "東1", "isWall": True},
            {"text": "ア", "x": 32.0, "y": 333.0, "hall": "東3", "isWall": True},
        ]
    )

    return {
        "id": "east123",
        "name": "東1・2・3ホール",
        "shortName": "東1-3",
        "viewBox": [10, 95, 1012, 470],
        "booths": booths,
        "blockLabels": block_labels,
        "hallLabels": [
            {"text": "東3", "sub": "East 3", "x": 85, "y": 122},
            {"text": "東2", "sub": "East 2", "x": 510, "y": 122},
            {"text": "東1", "sub": "East 1", "x": 940, "y": 122},
        ],
        "notices": [
            {"text": "「イ」ブロック 3日目はありません", "x": 973, "y": 195, "vertical": True, "absentDay": 3}
        ],
        "facilities": [
            {"type": "restroom", "label": "Restroom", "x": 115, "y": 149},
            {"type": "restroom", "label": "Restroom", "x": 432, "y": 149},
            {"type": "restroom", "label": "Restroom", "x": 745, "y": 149},
            {"type": "restroom", "label": "Restroom", "x": 324, "y": 524},
            {"type": "restroom", "label": "Restroom", "x": 635, "y": 524},
            {"type": "restroom", "label": "Restroom", "x": 942, "y": 524},
            {"type": "info", "label": "地区本部・インフォ", "x": 430, "y": 518},
            {"type": "medical", "label": "救護室", "x": 742, "y": 525},
            {"type": "counter", "label": "サークル窓口", "x": 119, "y": 491},
            {"type": "counter", "label": "サークル窓口", "x": 742, "y": 491},
        ],
        "usedRects": island_frames + wall_frames,
    }


def extract_page2(page: pymupdf.Page) -> dict[str, Any]:
    """Page 2: 東7 (East 7)."""
    drawings = page.get_drawings()
    shaded = collect_shaded_rects(drawings)

    # Island frames: width ~20.6, height 50..110, x < 600
    upper_islands = []
    lower_islands = []
    quad_walls: list[tuple[pymupdf.Quad, pymupdf.Rect]] = []

    for d in drawings:
        r = d["rect"]
        if r.x0 > 600 or r.y0 > 660:
            continue
        items = d["items"]
        if is_hollow_rect_frame(d) and 19 <= r.width <= 23 and 48 <= r.height <= 112:
            if r.y0 < 370:
                upper_islands.append(r)
            else:
                lower_islands.append(r)
        elif d["type"] == "s" and len(items) == 1 and items[0][0] == "qu":
            q = items[0][1]
            # Exclude tiny single-divider quads
            if max(r.width, r.height) >= 18:
                quad_walls.append((q, r))

    upper_islands = dedupe_frames(upper_islands)
    lower_islands = dedupe_frames(lower_islands)

    upper_blocks = ["B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M"]
    lower_blocks = ["N", "O", "P", "Q", "R", "S", "T", "U", "V", "W"]

    b_up, lbl_up = build_island_booths(
        drawings,
        shaded,
        upper_islands,
        upper_blocks,
        lambda *_a: "東7",
        area="東",
        page_id="east7",
        absent_days_by_block={},
    )
    b_lo, lbl_lo = build_island_booths(
        drawings,
        shaded,
        lower_islands,
        lower_blocks,
        lambda *_a: "東7",
        area="東",
        page_id="east7",
        absent_days_by_block={"N": [3], "O": [3]},
    )

    booths = b_up + b_lo
    block_labels = lbl_up + lbl_lo

    # Classify wall A quads:
    # 1) Diagonal right wall: x0 > 350 and y0 > 350 -> sort bottom-left to top-right (y1 desc)
    # 2) Top wall: y0 < 120 -> sort right-to-left (x1 desc)
    # 3) Left wall: x0 < 120 and y0 > 380 -> sort top-to-bottom (y0 asc)
    diag_q = sorted([qr for qr in quad_walls if qr[1].x0 > 350 and qr[1].y0 > 350], key=lambda qr: qr[1].y1, reverse=True)
    top_q = sorted([qr for qr in quad_walls if qr[1].y0 < 120], key=lambda qr: qr[1].x1, reverse=True)
    left_q = sorted([qr for qr in quad_walls if qr[1].x0 < 120 and qr[1].y0 > 380], key=lambda qr: qr[1].y0)

    # Also check if top-left A 35..38 quad wasn't a 'qu' (maybe 're' or 4 lines!)
    # Inspect left wall region x in [85, 110], y in [415, 480]
    has_35_38 = any(qr[1].y0 < 460 for qr in left_q)
    if not has_35_38:
        for d in drawings:
            r = d["rect"]
            if 85 <= r.x0 <= 105 and 420 <= r.y0 <= 440 and 6 <= r.width <= 12 and 40 <= r.height <= 55:
                q = pymupdf.Quad(r.tl, r.tr, r.bl, r.br)
                left_q.insert(0, (q, r))
                break

    wall_num = 1
    # Diagonal A 1..18 (each cell pitch along diagonal is ~11.7pt)
    diag_counts = []
    for q, r in diag_q:
        pts = [q.ul, q.ur, q.lr, q.ll]
        long_len = max(
            math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y),
            math.hypot(pts[2].x - pts[1].x, pts[2].y - pts[1].y),
        )
        n = max(1, round(long_len / 11.7))
        diag_counts.append(n)
        for poly in split_quad_wall_cells(q, n, reverse=False):
            xs = [p[0] for p in poly]
            ys = [p[1] for p in poly]
            booths.append(
                {
                    "id": f"東A{wall_num:02d}",
                    "displayId": f"東A{wall_num}",
                    "pageId": "east7",
                    "area": "東",
                    "hall": "東7",
                    "block": "A",
                    "number": wall_num,
                    "isWall": True,
                    "shaded": False,
                    "absentDays": [],
                    "x": r1(min(xs)),
                    "y": r1(min(ys)),
                    "w": r1(max(xs) - min(xs)),
                    "h": r1(max(ys) - min(ys)),
                    "poly": poly,
                }
            )
            wall_num += 1

    # Top wall A 19..34 (4 clusters of 4 = 16, right to left)
    top_counts = []
    for _q, r in top_q:
        cells = split_wall_frame(drawings, r, unit_size=13.1)
        top_counts.append(len(cells))
        for cell in reversed(cells):
            booths.append(
                {
                    "id": f"東A{wall_num:02d}",
                    "displayId": f"東A{wall_num}",
                    "pageId": "east7",
                    "area": "東",
                    "hall": "東7",
                    "block": "A",
                    "number": wall_num,
                    "isWall": True,
                    "shaded": False,
                    "absentDays": [],
                    "x": r1(cell.x0),
                    "y": r1(cell.y0),
                    "w": r1(cell.width),
                    "h": r1(cell.height),
                }
            )
            wall_num += 1

    # Left wall A 35..48 (top to bottom)
    left_counts = []
    for _q, r in left_q:
        cells = split_wall_frame(drawings, r, unit_size=11.8)
        left_counts.append(len(cells))
        for cell in cells:
            booths.append(
                {
                    "id": f"東A{wall_num:02d}",
                    "displayId": f"東A{wall_num}",
                    "pageId": "east7",
                    "area": "東",
                    "hall": "東7",
                    "block": "A",
                    "number": wall_num,
                    "isWall": True,
                    "shaded": False,
                    "absentDays": [],
                    "x": r1(cell.x0),
                    "y": r1(cell.y0),
                    "w": r1(cell.width),
                    "h": r1(cell.height),
                }
            )
            wall_num += 1

    print(f"Page 2 wall A counts: diag={diag_counts}, top={top_counts}, left={left_counts}, total={wall_num - 1}")

    block_labels.extend(
        [
            {"text": "A", "x": 302.0, "y": 100.0, "hall": "東7", "isWall": True},
            {"text": "A", "x": 106.0, "y": 565.0, "hall": "東7", "isWall": True},
            {"text": "A", "x": 389.0, "y": 567.0, "hall": "東7", "isWall": True},
        ]
    )

    return {
        "id": "east7",
        "name": "東7ホール",
        "shortName": "東7",
        "viewBox": [30, 15, 725, 680],
        "booths": booths,
        "blockLabels": block_labels,
        "hallLabels": [
            {"text": "東7", "sub": "East 7", "x": 82, "y": 46},
        ],
        "notices": [
            {"text": "「NO」ブロック 3日目はありません", "x": 456, "y": 388, "vertical": True, "absentDay": 3}
        ],
        "facilities": [
            {"type": "restroom", "label": "Restroom", "x": 61, "y": 195, "vertical": True},
            {"type": "info", "label": "地区本部", "x": 68, "y": 640},
            {"type": "info", "label": "インフォメーション", "x": 318, "y": 644},
        ],
        "usedRects": upper_islands + lower_islands + [r for _, r in quad_walls],
    }


def extract_page3(page: pymupdf.Page) -> dict[str, Any]:
    """Page 3: 西1・西2 (West 1, 2)."""
    drawings = page.get_drawings()
    shaded = collect_shaded_rects(drawings)

    upper_w2 = []
    lower_w2 = []
    upper_w1 = []
    lower_w1 = []
    wall_frames = []

    for d in drawings:
        if not is_hollow_rect_frame(d):
            continue
        r = d["rect"]
        # Exclude memo table in center-bottom
        if 345 < r.x0 < 500 and r.y0 > 380:
            continue
        if r.y0 > 685 or r.y0 < 60:
            continue
        if 23.5 <= r.width <= 26.5 and 40 <= r.height <= 102:
            if r.x0 > 515:
                if r.y0 < 368:
                    upper_w2.append(r)
                else:
                    lower_w2.append(r)
            else:
                if r.y0 < 368:
                    upper_w1.append(r)
                else:
                    lower_w1.append(r)
        elif (
            (6.5 <= r.width <= 10.5 and 10 <= r.height <= 55)
            or (6.5 <= r.height <= 10.5 and 10 <= r.width <= 185)
        ):
            wall_frames.append(r)

    upper_w2 = dedupe_frames(upper_w2)
    lower_w2 = dedupe_frames(lower_w2)
    upper_w1 = dedupe_frames(upper_w1)
    lower_w1 = dedupe_frames(lower_w1)
    wall_frames = dedupe_frames(wall_frames)

    b_w2_lo, l_w2_lo = build_island_booths(
        drawings, shaded, lower_w2, ["い", "う", "え", "お", "か"],
        lambda *_a: "西2", "西", "west12", {},
    )
    b_w2_up, l_w2_up = build_island_booths(
        drawings, shaded, upper_w2, ["き", "く", "け", "こ", "さ", "し", "す", "せ", "そ", "た", "ち"],
        lambda *_a: "西2", "西", "west12", {"き": [2]},
    )
    b_w1_up, l_w1_up = build_island_booths(
        drawings, shaded, upper_w1, ["つ", "て", "と", "な", "に", "ぬ", "ね", "の", "は", "ひ", "ふ"],
        lambda *_a: "西1", "西", "west12", {},
    )
    b_w1_lo, l_w1_lo = build_island_booths(
        drawings, shaded, lower_w1, ["へ", "ほ", "ま", "み", "む"],
        lambda *_a: "西1", "西", "west12", {},
    )

    booths = b_w2_lo + b_w2_up + b_w1_up + b_w1_lo
    block_labels = l_w2_lo + l_w2_up + l_w1_up + l_w1_lo

    # Wall あ (West 2, x > 515) and め (West 1, x < 515)
    w2_walls = [f for f in wall_frames if f.x0 > 515]
    w1_walls = [f for f in wall_frames if f.x0 < 515]

    def assign_west_wall(wlist: list[pymupdf.Rect], block: str, hall: str, mirror: bool):
        """
        West 2 (あ, mirror=False):
          bottom (y > 660): left->right = 1..15
          outer right (x > 945): bottom->top = 16..39
          top (y < 95): right->left = 40..57
          inner restroom wall (270 < y < 290): left->right = 58..61
          inner center wall (720 < x < 760, y > 490): top->bottom = 66..73
        West 1 (め, mirror=True): exact horizontal mirror!
        """
        bottom = [f for f in wlist if f.y0 > 660]
        outer = [f for f in wlist if (f.x0 < 95 if mirror else f.x0 > 945) and 95 <= f.y0 <= 655]
        top = [f for f in wlist if f.y0 < 95]
        inner_rest = [f for f in wlist if 265 < f.y0 < 295]
        inner_center = [f for f in wlist if (280 < f.x0 < 320 if mirror else 720 < f.x0 < 760) and f.y0 > 480]

        bottom.sort(key=lambda r: r.x1, reverse=mirror)
        outer.sort(key=lambda r: r.y1, reverse=True)
        top.sort(key=lambda r: r.x0 if mirror else -r.x1)
        inner_rest.sort(key=lambda r: r.x1, reverse=mirror)
        inner_center.sort(key=lambda r: r.y0)

        bottom_cells: list[pymupdf.Rect] = []
        for f in bottom:
            cells = split_wall_frame(drawings, f, 11.7)
            bottom_cells.extend(reversed(cells) if mirror else cells)
        outer_cells: list[pymupdf.Rect] = []
        for f in outer:
            cells = split_wall_frame(drawings, f, 11.8)
            outer_cells.extend(reversed(cells))
        top_cells: list[pymupdf.Rect] = []
        for f in top:
            cells = split_wall_frame(drawings, f, 11.8)
            top_cells.extend(cells if mirror else reversed(cells))
        inner_rest_cells: list[pymupdf.Rect] = []
        for f in inner_rest:
            cells = split_wall_frame(drawings, f, 11.7)
            inner_rest_cells.extend(reversed(cells) if mirror else cells)
        inner_center_cells: list[pymupdf.Rect] = []
        for f in inner_center:
            cells = split_wall_frame(drawings, f, 11.8)
            inner_center_cells.extend(cells)

        assert len(bottom_cells) == 15, f"{block} bottom expected 15, got {len(bottom_cells)}"
        assert len(top_cells) == 18, f"{block} top expected 18, got {len(top_cells)}"
        assert len(inner_rest_cells) == 4, f"{block} inner_rest expected 4, got {len(inner_rest_cells)}"
        assert len(inner_center_cells) == 8, f"{block} inner_center expected 8, got {len(inner_center_cells)}"

        if block == "あ":
            # West 2 skips 16..21 on outer right wall and 62..65
            assert len(outer_cells) == 18, f"あ outer expected 18 (22..39), got {len(outer_cells)}"
            numbered = (
                list(enumerate(bottom_cells, 1))
                + list(enumerate(outer_cells, 22))
                + list(enumerate(top_cells, 40))
                + list(enumerate(inner_rest_cells, 58))
                + list(enumerate(inner_center_cells, 66))
            )
        else:
            # West 1 (め) has 1..61 continuous, skips 62..65, then 66..73
            assert len(outer_cells) == 24, f"め outer expected 24 (16..39), got {len(outer_cells)}"
            numbered = (
                list(enumerate(bottom_cells + outer_cells + top_cells + inner_rest_cells, 1))
                + list(enumerate(inner_center_cells, 66))
            )

        print(f"Page 3 wall {block}: bottom={len(bottom_cells)}, outer={len(outer_cells)}, top={len(top_cells)}, rest={len(inner_rest_cells)}, center={len(inner_center_cells)}, total={len(numbered)}")
        for num, cell in numbered:
            booths.append(
                {
                    "id": f"西{block}{num:02d}",
                    "displayId": f"西{block}{num}",
                    "pageId": "west12",
                    "area": "西",
                    "hall": hall,
                    "block": block,
                    "number": num,
                    "isWall": True,
                    "shaded": is_cell_shaded(cell, shaded),
                    "absentDays": [],
                    "x": r1(cell.x0),
                    "y": r1(cell.y0),
                    "w": r1(cell.width),
                    "h": r1(cell.height),
                }
            )

    assign_west_wall(w2_walls, "あ", "西2", mirror=False)
    assign_west_wall(w1_walls, "め", "西1", mirror=True)

    block_labels.extend(
        [
            {"text": "あ", "x": 925.0, "y": 95.0, "hall": "西2", "isWall": True},
            {"text": "あ", "x": 647.0, "y": 280.0, "hall": "西2", "isWall": True},
            {"text": "あ", "x": 924.0, "y": 660.0, "hall": "西2", "isWall": True},
            {"text": "め", "x": 115.0, "y": 95.0, "hall": "西1", "isWall": True},
            {"text": "め", "x": 405.0, "y": 280.0, "hall": "西1", "isWall": True},
            {"text": "め", "x": 92.0, "y": 647.0, "hall": "西1", "isWall": True},
        ]
    )

    return {
        "id": "west12",
        "name": "西1・2ホール",
        "shortName": "西1-2",
        "viewBox": [30, 42, 975, 650],
        "booths": booths,
        "blockLabels": block_labels,
        "hallLabels": [
            {"text": "西1", "sub": "West 1", "x": 380, "y": 358},
            {"text": "西2", "sub": "West 2", "x": 648, "y": 358},
        ],
        "notices": [
            {"text": "「き」ブロック 2日目はありません", "x": 941, "y": 182, "vertical": True, "absentDay": 2}
        ],
        "facilities": [
            {"type": "restroom", "label": "Restroom", "x": 292, "y": 53},
            {"type": "restroom", "label": "Restroom", "x": 745, "y": 53},
            {"type": "restroom", "label": "Restroom", "x": 352, "y": 321},
            {"type": "restroom", "label": "Restroom", "x": 678, "y": 321},
            {"type": "restroom", "label": "Restroom", "x": 54, "y": 465, "vertical": True},
            {"type": "restroom", "label": "Restroom", "x": 985, "y": 465, "vertical": True},
            {"type": "info", "label": "地区本部・インフォ", "x": 458, "y": 325},
            {"type": "counter", "label": "サークル窓口", "x": 296, "y": 425, "vertical": True},
            {"type": "counter", "label": "サークル窓口", "x": 737, "y": 425, "vertical": True},
        ],
        "usedRects": upper_w2 + lower_w2 + upper_w1 + lower_w1 + wall_frames,
    }


def extract_page4(page: pymupdf.Page) -> dict[str, Any]:
    """Page 4: 南1・南2 (South 1, 2)."""
    drawings = page.get_drawings()
    shaded = collect_shaded_rects(drawings)

    island_frames = []
    wall_frames = []

    for d in drawings:
        if not is_hollow_rect_frame(d):
            continue
        r = d["rect"]
        if r.y0 > 550 or r.y0 < 95:
            continue
        if 24.5 <= r.width <= 27.5 and 55 <= r.height <= 116:
            island_frames.append(r)
        elif (
            (11.0 <= r.width <= 14.5 and 10.5 <= r.height <= 55)
            or (11.0 <= r.height <= 13.0 and 11.5 <= r.width <= 55)
        ):
            wall_frames.append(r)

    island_frames = dedupe_frames(island_frames)
    wall_frames = dedupe_frames(wall_frames)

    blocks_rtl = list("bcdefghijklmnopqrst")

    def hall_p4(_block: str, cx: float, _y: float) -> str:
        return "南2" if cx > 670 else "南1"

    booths, block_labels = build_island_booths(
        drawings,
        shaded,
        island_frames,
        blocks_rtl,
        hall_p4,
        area="南",
        page_id="south12",
        absent_days_by_block={},
    )

    # Wall a:
    # 1) bottom-right (y > 505, x > 850): left->right = 1..4
    # 2) right wall (x > 950): bottom->top = 5..20
    # 3) top wall (y < 140): right->left = 21..44
    # 4) left wall (x < 80, y > 350): top->bottom = 45..50
    # 5) bottom-center (y > 495, 400 < x < 500): left->right = 51..54
    br = sorted([f for f in wall_frames if f.y0 > 505 and f.x0 > 850], key=lambda r: r.x0)
    rw = sorted([f for f in wall_frames if f.x0 > 950], key=lambda r: r.y1, reverse=True)
    tw = sorted([f for f in wall_frames if f.y0 < 140 and f.x0 < 950], key=lambda r: r.x1, reverse=True)
    lw = sorted([f for f in wall_frames if f.x0 < 80 and f.y0 > 350], key=lambda r: r.y0)
    bc = sorted([f for f in wall_frames if f.y0 > 495 and 400 < f.x0 < 500], key=lambda r: r.x0)

    wall_cells: list[pymupdf.Rect] = []
    for f in br:
        wall_cells.extend(split_wall_frame(drawings, f, 12.7))
    for f in rw:
        wall_cells.extend(reversed(split_wall_frame(drawings, f, 12.2)))
    for f in tw:
        wall_cells.extend(reversed(split_wall_frame(drawings, f, 12.7)))
    for f in lw:
        wall_cells.extend(split_wall_frame(drawings, f, 12.3))
    for f in bc:
        wall_cells.extend(split_wall_frame(drawings, f, 12.8))

    print(
        f"Page 4 wall a: br={sum(len(split_wall_frame(drawings,f,12.7)) for f in br)}, "
        f"rw={sum(len(split_wall_frame(drawings,f,12.2)) for f in rw)}, "
        f"tw={sum(len(split_wall_frame(drawings,f,12.7)) for f in tw)}, "
        f"lw={sum(len(split_wall_frame(drawings,f,12.3)) for f in lw)}, "
        f"bc={sum(len(split_wall_frame(drawings,f,12.8)) for f in bc)}, total={len(wall_cells)}"
    )

    for num, cell in enumerate(wall_cells, 1):
        cx = (cell.x0 + cell.x1) / 2
        hall = hall_p4("a", cx, cell.y0)
        booths.append(
            {
                "id": f"南a{num:02d}",
                "displayId": f"南a{num}",
                "pageId": "south12",
                "area": "南",
                "hall": hall,
                "block": "a",
                "number": num,
                "isWall": True,
                "shaded": is_cell_shaded(cell, shaded),
                "absentDays": [],
                "x": r1(cell.x0),
                "y": r1(cell.y0),
                "w": r1(cell.width),
                "h": r1(cell.height),
            }
        )

    block_labels.extend(
        [
            {"text": "a", "x": 943.0, "y": 115.0, "hall": "南2", "isWall": True},
            {"text": "a", "x": 969.0, "y": 473.0, "hall": "南2", "isWall": True},
            {"text": "a", "x": 57.0, "y": 382.0, "hall": "南1", "isWall": True},
        ]
    )

    return {
        "id": "south12",
        "name": "南1・2ホール",
        "shortName": "南1-2",
        "viewBox": [12, 18, 1008, 565],
        "booths": booths,
        "blockLabels": block_labels,
        "hallLabels": [
            {"text": "南1", "sub": "South 1", "x": 275, "y": 45},
            {"text": "南2", "sub": "South 2", "x": 755, "y": 45},
        ],
        "notices": [],
        "facilities": [
            {"type": "restroom", "label": "Restroom", "x": 395, "y": 78},
            {"type": "restroom", "label": "Restroom", "x": 865, "y": 78},
            {"type": "info", "label": "地区本部", "x": 112, "y": 546},
            {"type": "info", "label": "インフォ・サークル窓口", "x": 582, "y": 516},
            {"type": "counter", "label": "画材・サークル窓口", "x": 56, "y": 250, "vertical": True},
            {"type": "ev", "label": "EV", "x": 401, "y": 556},
            {"type": "ev", "label": "EV", "x": 874, "y": 556},
        ],
        "usedRects": island_frames + wall_frames,
    }


def extract_arch_walls(
    page: pymupdf.Page, view_box: list[float], used_rects: list[pymupdf.Rect], page_id: str
) -> list[dict[str, Any]]:
    """
    Extract solid dark architectural wall polygons / pillars inside viewBox,
    excluding booth regions, outlined text glyphs, logos, and memo tables.
    """
    vx, vy, vw, vh = view_box
    vbox = pymupdf.Rect(vx, vy, vx + vw, vy + vh)
    walls: list[dict[str, Any]] = []

    for d in page.get_drawings():
        r = d["rect"]
        if not vbox.intersects(r):
            continue
        # Exclude right memo table on east7 and center memo table on west12
        if page_id == "east7" and r.x0 > 745:
            continue
        if page_id == "west12" and 340 < r.x0 < 510 and r.y0 > 375:
            continue
        # Exclude bottom mascot/logo area
        if page_id == "east123" and r.y0 > 555:
            continue
        if page_id == "east7" and r.x0 > 470 and r.y0 > 380:
            continue
        if page_id == "west12" and 510 < r.x0 < 725 and r.y0 > 380:
            continue
        if page_id == "south12" and r.y0 > 578:
            continue

        # Must be a dark-filled straight-line architectural shape (wall/pillar/structure)
        fill = d.get("fill")
        if not fill or not isinstance(fill, (list, tuple)):
            continue
        avg = sum(fill) / len(fill)
        if avg > 0.55:
            continue
        kinds = {it[0] for it in d["items"]}
        if not (kinds <= {"l", "re", "qu"}):
            continue

        # Skip tiny glyph-sized shapes except square pillars (~4x4..9x9)
        area = r.width * r.height
        is_pillar = 3.5 <= r.width <= 12 and 3.5 <= r.height <= 12 and len(d["items"]) <= 4
        is_wall_block = (r.width >= 10 or r.height >= 10) and area >= 35
        if not (is_pillar or is_wall_block):
            continue

        # Exclude booth frames & anything overlapping a booth frame
        if any(r.intersects(ur) and (r & ur).get_area() > min(r.get_area(), ur.get_area()) * 0.25 for ur in used_rects):
            continue
        # Exclude hall title text (東1/東2/東3/東7/西1/西2/南1/南2)
        if page_id == "east123" and r.y1 < 138:
            continue
        if page_id == "east7" and r.x1 < 120 and r.y1 < 68:
            continue
        if page_id == "west12" and 325 < r.y0 < 385 and (335 < r.x0 < 430 or 605 < r.x0 < 700):
            continue
        if page_id == "south12" and r.y1 < 62:
            continue

        # Build compact SVG path string from items
        cmds: list[str] = []
        for it in d["items"]:
            k = it[0]
            if k == "re":
                rr = it[1]
                cmds.append(
                    f"M{r1(rr.x0)},{r1(rr.y0)}H{r1(rr.x1)}V{r1(rr.y1)}H{r1(rr.x0)}Z"
                )
            elif k == "qu":
                q = it[1]
                cmds.append(
                    f"M{r1(q.ul.x)},{r1(q.ul.y)}L{r1(q.ur.x)},{r1(q.ur.y)}"
                    f"L{r1(q.lr.x)},{r1(q.lr.y)}L{r1(q.ll.x)},{r1(q.ll.y)}Z"
                )
            elif k == "l":
                p1, p2 = it[1], it[2]
                if not cmds or cmds[-1].endswith("Z"):
                    cmds.append(f"M{r1(p1.x)},{r1(p1.y)}L{r1(p2.x)},{r1(p2.y)}")
                else:
                    # Check continuity
                    cmds.append(f"L{r1(p1.x)},{r1(p1.y)}L{r1(p2.x)},{r1(p2.y)}")
        if cmds:
            path_str = "".join(cmds)
            if not path_str.endswith("Z"):
                path_str += "Z"
            walls.append(
                {
                    "d": path_str,
                    "tone": "dark" if avg < 0.18 else "mid",
                    "bbox": [r1(r.x0), r1(r.y0), r1(r.width), r1(r.height)],
                }
            )
    return walls


def render_verify_overlay(page: pymupdf.Page, pdata: dict[str, Any], out_path: Path) -> None:
    """Render original PDF page with extracted booth outlines & IDs overlaid for visual audit."""
    doc_tmp = pymupdf.open()
    p_copy = doc_tmp.new_page(width=page.rect.width, height=page.rect.height)
    p_copy.show_pdf_page(page.rect, page.parent, page.number)
    shape = p_copy.new_shape()

    for b in pdata["booths"]:
        color = (0.0, 0.45, 0.95) if b["isWall"] else (0.92, 0.15, 0.25)
        if "poly" in b:
            pts = [pymupdf.Point(px, py) for px, py in b["poly"]]
            shape.draw_polyline(pts + [pts[0]])
            shape.finish(color=color, width=0.55)
        else:
            rr = pymupdf.Rect(b["x"], b["y"], b["x"] + b["w"], b["y"] + b["h"])
            shape.draw_rect(rr)
            shape.finish(color=color, width=0.45)

    shape.commit()

    # Add tiny green number text at top-left of every 1st / last / wall booth to confirm alignment
    for b in pdata["booths"]:
        if b["isWall"] or b["number"] in (1, 12, 13, 24, 25, 26, 30, 31, 46, 48, 52, 60):
            cx = b["x"] + b["w"] / 2
            cy = b["y"] + b["h"] / 2
            p_copy.insert_text(
                pymupdf.Point(cx - 3.5, cy + 1.8),
                str(b["number"]),
                fontsize=4.2,
                color=(0.0, 0.62, 0.18),
            )

    mat = pymupdf.Matrix(2.2, 2.2)
    vx, vy, vw, vh = pdata["viewBox"]
    clip = pymupdf.Rect(vx, vy, vx + vw, vy + vh)
    pix = p_copy.get_pixmap(matrix=mat, clip=clip)
    pix.save(str(out_path))
    doc_tmp.close()


def main() -> None:
    parser = argparse.ArgumentParser(description="Extract C109 floor map JSON from PDF.")
    parser.add_argument("--pdf", type=Path, default=PDF_PATH, help="Path to C109Map_all_B4.pdf")
    parser.add_argument("--out", type=Path, default=OUT_JSON, help="Output JSON path")
    parser.add_argument("--verify-dir", type=Path, default=None, help="Optional overlay PNG directory")
    args = parser.parse_args()

    args.out.parent.mkdir(parents=True, exist_ok=True)
    if args.verify_dir:
        args.verify_dir.mkdir(parents=True, exist_ok=True)

    doc = pymupdf.open(str(args.pdf))
    extractors = [extract_page1, extract_page2, extract_page3, extract_page4]

    pages_out = []
    all_ids: set[str] = set()
    total_booths = 0

    for idx, fn in enumerate(extractors):
        page = doc[idx]
        pdata = fn(page)
        walls = extract_arch_walls(page, pdata["viewBox"], pdata["usedRects"], pdata["id"])
        pdata["walls"] = walls
        del pdata["usedRects"]

        # Verify unique IDs
        for b in pdata["booths"]:
            assert b["id"] not in all_ids, f"Duplicate booth ID: {b['id']}"
            all_ids.add(b["id"])
        total_booths += len(pdata["booths"])

        # Print per-block booth count summary
        by_block: dict[str, list[int]] = {}
        for b in pdata["booths"]:
            by_block.setdefault(b["block"], []).append(b["number"])
        summary = ", ".join(f"{k}:{min(v)}-{max(v)}({len(v)})" for k, v in by_block.items())
        print(f"==> {pdata['id']}: {len(pdata['booths'])} booths, {len(walls)} wall shapes | {summary}")

        if args.verify_dir:
            render_verify_overlay(page, pdata, args.verify_dir / f"verify_{pdata['id']}.png")
        pages_out.append(pdata)

    payload = {
        "event": "Comic Market 109 (C109)",
        "dates": [
            {"day": 1, "label": "1日目 (12/29 火)", "date": "2026-12-29"},
            {"day": 2, "label": "2日目 (12/30 水)", "date": "2026-12-30"},
            {"day": 3, "label": "3日目 (12/31 木)", "date": "2026-12-31"},
        ],
        "pages": pages_out,
    }

    args.out.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"\nWrote {args.out} ({args.out.stat().st_size / 1024:.1f} KB), total booths = {total_booths}")


if __name__ == "__main__":
    main()
