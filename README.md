# C109 Floor Map

Interactive Comic Market 109 (C109) floor map web application built for GitHub Pages. All 5,601 booth spaces across East 1–3, East 7, West 1–2, and South 1–2 are extracted directly from the vector geometry of `C109Map_all_B4.pdf` and rendered programmatically as interactive SVG.

## Features

- **Programmatic Vector Map (All 4 Hall Sheets)**: Crisp zoom/pan SVG map for 東1–3, 東7 (including diagonal wall booths `A1–18`), 西1–2, and 南1–2, with Day 1 / Day 2 / Day 3 tabs and absent-block indicators.
- **Booth Notes & Automatic SNS Thumbnails**: Click any booth (e.g. `東ア12`) to save circle name, space side (`a`/`b`/`ab`), memo, optional preview image (upload, clipboard paste `Ctrl+V`, or URL), and SNS URL. When no custom image is set, thumbnails are automatically fetched from X/Twitter お品書き posts (with multi-photo selector), Bluesky posts, or OpenGraph metadata.
- **Priority & Purchase Status Coloring**: Color booths directly in the editor or via one-click quick-paint mode:
  - Red: Must buy (`絶対買う`)
  - Yellow: Would buy (`買いたい`)
  - Blue: Interested (`気になる`)
  - Green: Success (`購入済`)
  - Grey: Failed to buy (`完売・断念`)
- **Floating Image Preview Cards**: Toggleable floating thumbnail cards pinned to booths on the map with global Show All / Hide All controls, per-booth show/hide toggles, and full-size お品書き lightbox zoom.
- **Quick Checklist & PC-to-Phone Transfer**: Filterable, priority-sorted checklist (`Red > Yellow > Blue > Green > Grey`) with one-tap status toggles, deletion with undo, local persistence (`localStorage`), QR code + compressed share URL transfer (with merge/replace import on mobile), and full JSON file / clipboard backup.
- **Walkable Aisle Shortest Route**: Computes the shortest open-path visiting order (exact Held-Karp DP for up to 13 booths, 2-opt TSP for larger sets) routed along actual walkable aisles via grid Dijkstra + line-of-sight smoothing, with pure shortest-distance and priority-tier modes.

## Development

```bash
pnpm install
pnpm dev
```

## Verification

```bash
pnpm check
```

## Re-extracting Map Geometry from PDF

```bash
uv run --python 3.12 --with pymupdf python scripts/extract_c109_map.py --pdf path/to/C109Map_all_B4.pdf
```

## Deploying to GitHub Pages

Push the `main` branch to GitHub and enable **Settings → Pages → Build and deployment → Source: GitHub Actions**. The included `.github/workflows/deploy.yml` runs `pnpm check` and deploys `dist/` automatically.
