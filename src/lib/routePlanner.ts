import { boothCenter } from "./mapHitTest";
import { isShutterMaeBooth } from "./shutterBooths";
import {
  PRIORITY_META,
  type BoothEntry,
  type CalculatedRoute,
  type DayEntries,
  type MapBooth,
  type MapPage,
  type PageId,
  type RouteFilter,
  type RouteOrdering,
  type RouteStop,
} from "../types";

export interface RouteOptions {
  filter: RouteFilter;
  ordering: RouteOrdering;
  excludeShutterMae?: boolean;
  startBoothId?: string | null;
}

/** Approximate real-world meters per SVG unit per Tokyo Big Sight hall sheet */
const METERS_PER_SVG_UNIT: Record<PageId, number> = {
  east123: 0.29,
  east7: 0.16,
  west12: 0.2,
  south12: 0.19,
};

const CELL_SIZE = 2.2;
const SQRT2 = Math.SQRT2;
const DIRS: [number, number, number][] = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, SQRT2],
  [1, -1, SQRT2],
  [-1, 1, SQRT2],
  [-1, -1, SQRT2],
];

interface NavGrid {
  vx: number;
  vy: number;
  cols: number;
  rows: number;
  blocked: Uint8Array;
}

interface CachedPairPath {
  pts: [number, number][];
  len: number;
}

// Persistent per-page obstacle grid & pairwise aisle path caches (steady-state reuse)
const navGridCache = new Map<PageId, NavGrid>();
const pairPathCache = new Map<string, CachedPairPath>();
const MAX_PAIR_CACHE = 4096;

function getNavGrid(page: MapPage): NavGrid {
  const existing = navGridCache.get(page.id);
  if (existing) return existing;

  const [vx, vy, vw, vh] = page.viewBox;
  const cols = Math.ceil(vw / CELL_SIZE);
  const rows = Math.ceil(vh / CELL_SIZE);
  const blocked = new Uint8Array(cols * rows);

  const markRect = (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    inset: number,
  ) => {
    const ix0 = x0 + inset;
    const iy0 = y0 + inset;
    const ix1 = x1 - inset;
    const iy1 = y1 - inset;
    if (ix1 <= ix0 || iy1 <= iy0) return;

    const c0 = Math.max(0, Math.floor((ix0 - vx) / CELL_SIZE));
    const c1 = Math.min(cols - 1, Math.floor((ix1 - vx) / CELL_SIZE));
    const r0 = Math.max(0, Math.floor((iy0 - vy) / CELL_SIZE));
    const r1 = Math.min(rows - 1, Math.floor((iy1 - vy) / CELL_SIZE));
    for (let r = r0; r <= r1; r++) {
      const rowOff = r * cols;
      for (let c = c0; c <= c1; c++) {
        blocked[rowOff + c] = 1;
      }
    }
  };

  for (const b of page.booths) {
    markRect(b.x, b.y, b.x + b.w, b.y + b.h, 0.55);
  }

  for (const w of page.walls) {
    const [wx, wy, ww, wh] = w.bbox;
    if (ww > 10 || wh > 10) {
      markRect(wx, wy, wx + ww, wy + wh, 0.8);
    }
  }

  const grid: NavGrid = { vx, vy, cols, rows, blocked };
  navGridCache.set(page.id, grid);
  return grid;
}

function toGrid(grid: NavGrid, x: number, y: number): [number, number] {
  const c = Math.max(
    0,
    Math.min(grid.cols - 1, Math.floor((x - grid.vx) / CELL_SIZE)),
  );
  const r = Math.max(
    0,
    Math.min(grid.rows - 1, Math.floor((y - grid.vy) / CELL_SIZE)),
  );
  return [c, r];
}

function toWorld(grid: NavGrid, c: number, r: number): [number, number] {
  return [
    Math.round((grid.vx + (c + 0.5) * CELL_SIZE) * 10) / 10,
    Math.round((grid.vy + (r + 0.5) * CELL_SIZE) * 10) / 10,
  ];
}

function findNearestWalkableCell(grid: NavGrid, x: number, y: number): number {
  const [sc, sr] = toGrid(grid, x, y);
  const startIdx = sr * grid.cols + sc;
  if (!grid.blocked[startIdx]) return startIdx;

  let bestIdx = startIdx;
  let bestDist = Infinity;

  for (let radius = 1; radius <= 24; radius++) {
    for (let dr = -radius; dr <= radius; dr++) {
      for (let dc = -radius; dc <= radius; dc++) {
        if (Math.abs(dr) !== radius && Math.abs(dc) !== radius) continue;
        const c = sc + dc;
        const r = sr + dr;
        if (c < 0 || c >= grid.cols || r < 0 || r >= grid.rows) continue;
        const idx = r * grid.cols + c;
        if (!grid.blocked[idx]) {
          const [wx, wy] = toWorld(grid, c, r);
          const d = Math.hypot(wx - x, wy - y);
          if (d < bestDist) {
            bestDist = d;
            bestIdx = idx;
          }
        }
      }
    }
    if (bestDist < Infinity) return bestIdx;
  }
  return startIdx;
}

function hasLineOfSight(grid: NavGrid, idxA: number, idxB: number): boolean {
  const c0 = idxA % grid.cols;
  const r0 = Math.floor(idxA / grid.cols);
  const c1 = idxB % grid.cols;
  const r1 = Math.floor(idxB / grid.cols);

  const steps = Math.max(Math.abs(c1 - c0), Math.abs(r1 - r0)) * 2;
  if (steps === 0) return true;

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const c = Math.round(c0 + (c1 - c0) * t);
    const r = Math.round(r0 + (r1 - r0) * t);
    if (c < 0 || c >= grid.cols || r < 0 || r >= grid.rows) return false;
    if (grid.blocked[r * grid.cols + c]) return false;
  }
  return true;
}

function smoothCellPath(grid: NavGrid, cells: number[]): [number, number][] {
  if (cells.length <= 2) {
    return cells.map((idx) =>
      toWorld(grid, idx % grid.cols, Math.floor(idx / grid.cols)),
    );
  }

  const kept: number[] = [cells[0]];
  let anchor = 0;
  while (anchor < cells.length - 1) {
    let next = anchor + 1;
    for (let probe = cells.length - 1; probe > anchor + 1; probe--) {
      if (hasLineOfSight(grid, cells[anchor], cells[probe])) {
        next = probe;
        break;
      }
    }
    kept.push(cells[next]);
    anchor = next;
  }
  return kept.map((idx) =>
    toWorld(grid, idx % grid.cols, Math.floor(idx / grid.cols)),
  );
}

/** Allocation-free binary min-heap for fast grid Dijkstra */
class MinHeap {
  private nodes: number[] = [];
  private costs: number[] = [];
  poppedCost = 0;

  get size(): number {
    return this.nodes.length;
  }

  push(node: number, cost: number): void {
    this.nodes.push(node);
    this.costs.push(cost);
    this.siftUp(this.nodes.length - 1);
  }

  pop(): number {
    const topNode = this.nodes[0];
    this.poppedCost = this.costs[0];
    const lastNode = this.nodes.pop()!;
    const lastCost = this.costs.pop()!;
    if (this.nodes.length > 0) {
      this.nodes[0] = lastNode;
      this.costs[0] = lastCost;
      this.siftDown(0);
    }
    return topNode;
  }

  private siftUp(i: number): void {
    const nodes = this.nodes;
    const costs = this.costs;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (costs[p] <= costs[i]) break;
      const tn = nodes[p];
      nodes[p] = nodes[i];
      nodes[i] = tn;
      const tc = costs[p];
      costs[p] = costs[i];
      costs[i] = tc;
      i = p;
    }
  }

  private siftDown(i: number): void {
    const nodes = this.nodes;
    const costs = this.costs;
    const n = nodes.length;
    while (true) {
      let smallest = i;
      const l = (i << 1) + 1;
      const r = l + 1;
      if (l < n && costs[l] < costs[smallest]) smallest = l;
      if (r < n && costs[r] < costs[smallest]) smallest = r;
      if (smallest === i) break;
      const tn = nodes[smallest];
      nodes[smallest] = nodes[i];
      nodes[i] = tn;
      const tc = costs[smallest];
      costs[smallest] = costs[i];
      costs[i] = tc;
      i = smallest;
    }
  }
}

// Reusable scratch buffers sized to the largest grid
let scratchDist = new Float64Array(0);
let scratchPrev = new Int32Array(0);

function runDijkstraFrom(
  grid: NavGrid,
  startCell: number,
  targetSet: Set<number>,
): Int32Array {
  const total = grid.cols * grid.rows;
  if (scratchDist.length < total) {
    scratchDist = new Float64Array(total);
    scratchPrev = new Int32Array(total);
  }
  const dist = scratchDist;
  const prev = scratchPrev;
  dist.fill(Infinity, 0, total);
  prev.fill(-1, 0, total);

  dist[startCell] = 0;
  const heap = new MinHeap();
  heap.push(startCell, 0);

  let remainingTargets = targetSet.size;
  const seenTargets = new Set<number>();
  const { cols, rows, blocked } = grid;

  while (heap.size > 0) {
    const cur = heap.pop();
    const d = heap.poppedCost;
    if (d > dist[cur]) continue;

    if (targetSet.has(cur) && !seenTargets.has(cur)) {
      seenTargets.add(cur);
      remainingTargets--;
      if (remainingTargets === 0) break;
    }

    const cc = cur % cols;
    const cr = (cur - cc) / cols;

    for (let k = 0; k < 8; k++) {
      const [dc, dr, stepCost] = DIRS[k];
      const nc = cc + dc;
      const nr = cr + dr;
      if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) continue;
      const next = nr * cols + nc;
      if (blocked[next]) continue;
      if (dc !== 0 && dr !== 0) {
        if (blocked[cr * cols + nc] || blocked[nr * cols + cc]) continue;
      }
      const nd = d + stepCost;
      if (nd < dist[next]) {
        dist[next] = nd;
        prev[next] = cur;
        heap.push(next, nd);
      }
    }
  }

  return prev;
}

function reconstructPath(
  grid: NavGrid,
  prev: Int32Array,
  startCell: number,
  endCell: number,
): [number, number][] | null {
  if (startCell === endCell) {
    return [
      toWorld(grid, startCell % grid.cols, Math.floor(startCell / grid.cols)),
    ];
  }
  if (prev[endCell] === -1) return null;
  const cells: number[] = [];
  let cur = endCell;
  while (cur !== -1) {
    cells.push(cur);
    if (cur === startCell) break;
    cur = prev[cur];
  }
  cells.reverse();
  return smoothCellPath(grid, cells);
}

function polylineLength(pts: [number, number][]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  }
  return len;
}

function solveHeldKarp(dist: number[][], fixedStart: number | null): number[] {
  const n = dist.length;
  if (n <= 1) return n === 1 ? [0] : [];

  const totalMasks = 1 << n;
  const dp = new Float64Array(totalMasks * n);
  dp.fill(Infinity);
  const parent = new Int8Array(totalMasks * n);
  parent.fill(-1);

  if (fixedStart !== null) {
    dp[(1 << fixedStart) * n + fixedStart] = 0;
  } else {
    for (let i = 0; i < n; i++) {
      dp[(1 << i) * n + i] = 0;
    }
  }

  for (let mask = 1; mask < totalMasks; mask++) {
    for (let u = 0; u < n; u++) {
      if (!(mask & (1 << u))) continue;
      const curCost = dp[mask * n + u];
      if (!Number.isFinite(curCost)) continue;

      for (let v = 0; v < n; v++) {
        if (mask & (1 << v)) continue;
        const nextMask = mask | (1 << v);
        const cand = curCost + dist[u][v];
        const idx = nextMask * n + v;
        if (cand < dp[idx]) {
          dp[idx] = cand;
          parent[idx] = u;
        }
      }
    }
  }

  const fullMask = totalMasks - 1;
  let bestEnd = 0;
  let bestCost = Infinity;
  for (let u = 0; u < n; u++) {
    const c = dp[fullMask * n + u];
    if (c < bestCost) {
      bestCost = c;
      bestEnd = u;
    }
  }

  const order: number[] = [];
  let mask = fullMask;
  let cur = bestEnd;
  while (cur !== -1) {
    order.push(cur);
    const p = parent[mask * n + cur];
    mask ^= 1 << cur;
    cur = p;
  }
  order.reverse();
  return order;
}

function solveHeuristicTsp(
  dist: number[][],
  fixedStart: number | null,
): number[] {
  const n = dist.length;
  const pathCost = (ord: number[]) => {
    let sum = 0;
    for (let i = 1; i < ord.length; i++) sum += dist[ord[i - 1]][ord[i]];
    return sum;
  };

  const twoOpt = (ord: number[], lockFirst: boolean): number[] => {
    const best = [...ord];
    const minI = lockFirst ? 1 : 0;
    const maxPasses = 200;

    for (let pass = 0; pass < maxPasses; pass++) {
      let improved = false;
      for (let i = minI; i < best.length - 1; i++) {
        for (let k = i + 1; k < best.length; k++) {
          const prevI = i > 0 ? dist[best[i - 1]][best[i]] : 0;
          const nextK = k + 1 < best.length ? dist[best[k]][best[k + 1]] : 0;
          const newPrev = i > 0 ? dist[best[i - 1]][best[k]] : 0;
          const newNext = k + 1 < best.length ? dist[best[i]][best[k + 1]] : 0;
          if (newPrev + newNext + 1e-6 < prevI + nextK) {
            let l = i;
            let r = k;
            while (l < r) {
              [best[l], best[r]] = [best[r], best[l]];
              l++;
              r--;
            }
            improved = true;
          }
        }
      }
      if (!improved) break;
    }
    return best;
  };

  const starts =
    fixedStart !== null ? [fixedStart] : Array.from({ length: n }, (_, i) => i);
  let bestOrder: number[] = [];
  let bestCost = Infinity;

  for (const s of starts) {
    const visited = new Uint8Array(n);
    const ord = [s];
    visited[s] = 1;
    while (ord.length < n) {
      const last = ord[ord.length - 1];
      let bestNext = -1;
      let bestD = Infinity;
      for (let j = 0; j < n; j++) {
        if (!visited[j] && dist[last][j] < bestD) {
          bestD = dist[last][j];
          bestNext = j;
        }
      }
      if (bestNext === -1) break;
      visited[bestNext] = 1;
      ord.push(bestNext);
    }
    const refined = twoOpt(ord, fixedStart !== null);
    const c = pathCost(refined);
    if (c < bestCost) {
      bestCost = c;
      bestOrder = refined;
    }
  }
  return bestOrder;
}

function solveSubOrder(
  indices: number[],
  fullDist: number[][],
  fixedFirstGlobalIdx: number | null,
): number[] {
  const m = indices.length;
  if (m <= 1) return [...indices];
  const subDist: number[][] = Array.from({ length: m }, (_, i) =>
    Array.from({ length: m }, (_, j) => fullDist[indices[i]][indices[j]]),
  );
  const localStart =
    fixedFirstGlobalIdx !== null ? indices.indexOf(fixedFirstGlobalIdx) : -1;
  const fixedLocal = localStart >= 0 ? localStart : null;
  const localOrder =
    m <= 13
      ? solveHeldKarp(subDist, fixedLocal)
      : solveHeuristicTsp(subDist, fixedLocal);
  return localOrder.map((li) => indices[li]);
}

function pairCacheKey(pageId: PageId, cellA: number, cellB: number): string {
  return cellA <= cellB
    ? `${pageId}:${cellA}:${cellB}`
    : `${pageId}:${cellB}:${cellA}`;
}

export function calculateWalkableRoute(
  page: MapPage,
  entries: DayEntries,
  options: RouteOptions,
): CalculatedRoute | null {
  const boothMap = new Map<string, MapBooth>();
  for (const b of page.booths) boothMap.set(b.id, b);

  const targets: {
    booth: MapBooth;
    entry: BoothEntry;
    center: [number, number];
  }[] = [];
  let excludedShutterCount = 0;

  for (const entry of Object.values(entries)) {
    if (!entry.color) continue;
    if (
      options.filter === "unbought" &&
      (entry.color === "green" || entry.color === "grey")
    ) {
      continue;
    }
    const booth = boothMap.get(entry.boothId);
    if (!booth) continue;
    if (options.excludeShutterMae && isShutterMaeBooth(booth)) {
      excludedShutterCount++;
      continue;
    }
    targets.push({ booth, entry, center: boothCenter(booth) });
  }

  if (targets.length < 2) return null;

  const grid = getNavGrid(page);
  const accessCells = targets.map((t) =>
    findNearestWalkableCell(grid, t.center[0], t.center[1]),
  );

  const n = targets.length;
  const distMatrix: number[][] = Array.from({ length: n }, () =>
    new Array<number>(n).fill(Infinity),
  );
  const pathMatrix: ([number, number][] | null)[][] = Array.from(
    { length: n },
    () => new Array<[number, number][] | null>(n).fill(null),
  );

  // Fill symmetric pairwise paths using cached results first; only run Dijkstra for cache misses
  for (let i = 0; i < n; i++) {
    distMatrix[i][i] = 0;
    if (i === n - 1) break;

    const uncachedIndices: number[] = [];
    const remainingTargets = new Set<number>();

    for (let j = i + 1; j < n; j++) {
      const ca = accessCells[i];
      const cb = accessCells[j];
      const key = pairCacheKey(page.id, ca, cb);
      const cached = pairPathCache.get(key);
      if (cached) {
        const forward = ca <= cb ? cached.pts : [...cached.pts].reverse();
        const backward = ca <= cb ? [...cached.pts].reverse() : cached.pts;
        pathMatrix[i][j] = forward;
        pathMatrix[j][i] = backward;
        distMatrix[i][j] = cached.len;
        distMatrix[j][i] = cached.len;
      } else {
        uncachedIndices.push(j);
        remainingTargets.add(cb);
      }
    }

    if (uncachedIndices.length === 0) continue;

    const prev = runDijkstraFrom(grid, accessCells[i], remainingTargets);

    for (const j of uncachedIndices) {
      const ca = accessCells[i];
      const cb = accessCells[j];
      const pts = reconstructPath(grid, prev, ca, cb);
      if (pts) {
        const len = polylineLength(pts);
        pathMatrix[i][j] = pts;
        pathMatrix[j][i] = [...pts].reverse();
        distMatrix[i][j] = len;
        distMatrix[j][i] = len;

        if (pairPathCache.size >= MAX_PAIR_CACHE) {
          pairPathCache.clear();
        }
        const canonical = ca <= cb ? pts : [...pts].reverse();
        pairPathCache.set(pairCacheKey(page.id, ca, cb), {
          pts: canonical,
          len,
        });
      } else {
        const fallback: [number, number][] = [
          targets[i].center,
          targets[j].center,
        ];
        const fallbackDist =
          Math.hypot(
            targets[i].center[0] - targets[j].center[0],
            targets[i].center[1] - targets[j].center[1],
          ) * 1.5;
        pathMatrix[i][j] = fallback;
        pathMatrix[j][i] = [targets[j].center, targets[i].center];
        distMatrix[i][j] = fallbackDist;
        distMatrix[j][i] = fallbackDist;
      }
    }
  }

  const startIdx = options.startBoothId
    ? targets.findIndex((t) => t.booth.id === options.startBoothId)
    : -1;

  let order: number[];
  if (options.ordering === "priority") {
    const groups = new Map<number, number[]>();
    targets.forEach((t, idx) => {
      const rank = t.entry.color ? PRIORITY_META[t.entry.color].rank : 99;
      const arr = groups.get(rank) ?? [];
      arr.push(idx);
      groups.set(rank, arr);
    });
    const sortedRanks = [...groups.keys()].sort((a, b) => a - b);
    order = [];
    let prevTail: number | null = null;

    for (const rank of sortedRanks) {
      const groupIndices = groups.get(rank)!;
      let fixedStart: number | null = null;
      if (
        prevTail === null &&
        startIdx >= 0 &&
        groupIndices.includes(startIdx)
      ) {
        fixedStart = startIdx;
      } else if (prevTail !== null) {
        let bestCand = groupIndices[0];
        let bestD = Infinity;
        for (const gi of groupIndices) {
          if (distMatrix[prevTail][gi] < bestD) {
            bestD = distMatrix[prevTail][gi];
            bestCand = gi;
          }
        }
        fixedStart = bestCand;
      }
      const sub = solveSubOrder(groupIndices, distMatrix, fixedStart);
      order.push(...sub);
      prevTail = sub[sub.length - 1];
    }
  } else {
    order = solveSubOrder(
      Array.from({ length: n }, (_, i) => i),
      distMatrix,
      startIdx >= 0 ? startIdx : null,
    );
  }

  const stops: RouteStop[] = order.map((idx, pos) => ({
    booth: targets[idx].booth,
    entry: targets[idx].entry,
    order: pos + 1,
    anchor: targets[idx].center,
  }));

  const segments: [number, number][][] = [];
  let totalSvgDist = 0;

  for (let i = 0; i < order.length - 1; i++) {
    const a = order[i];
    const b = order[i + 1];
    const aislePath = pathMatrix[a][b] ?? [
      targets[a].center,
      targets[b].center,
    ];
    const fullSeg: [number, number][] = [
      targets[a].center,
      ...aislePath,
      targets[b].center,
    ];
    segments.push(fullSeg);
    totalSvgDist += polylineLength(fullSeg);
  }

  const metersEstimate = Math.round(
    totalSvgDist * METERS_PER_SVG_UNIT[page.id],
  );

  return {
    stops,
    segments,
    svgDistance: Math.round(totalSvgDist),
    metersEstimate,
    excludedShutterCount,
  };
}
