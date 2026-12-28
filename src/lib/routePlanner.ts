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
  startBoothId?: string | null;
}

/** Approximate real-world meters per SVG unit per Tokyo Big Sight hall sheet */
const METERS_PER_SVG_UNIT: Record<PageId, number> = {
  east123: 0.29,
  east7: 0.16,
  west12: 0.2,
  south12: 0.19,
};

const CELL_SIZE = 4.5;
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

function boothCenter(b: MapBooth): [number, number] {
  if (b.poly && b.poly.length > 0) {
    let sx = 0;
    let sy = 0;
    for (const [px, py] of b.poly) {
      sx += px;
      sy += py;
    }
    return [sx / b.poly.length, sy / b.poly.length];
  }
  return [b.x + b.w / 2, b.y + b.h / 2];
}

function buildNavGrid(page: MapPage): NavGrid {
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

  // Mark all booth cells as obstacles (slight inset preserves narrow aisles cleanly)
  for (const b of page.booths) {
    markRect(b.x, b.y, b.x + b.w, b.y + b.h, 0.7);
  }

  // Mark structural walls (skip thin tiny pillars <= 8x8 that don't block pedestrian flow)
  for (const w of page.walls) {
    const [wx, wy, ww, wh] = w.bbox;
    if (ww > 10 || wh > 10) {
      markRect(wx, wy, wx + ww, wy + wh, 1.0);
    }
  }

  return { vx, vy, cols, rows, blocked };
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

  for (let radius = 1; radius <= 18; radius++) {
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

/** Check line-of-sight on the nav grid so string-pulled segments stay strictly in walkable aisles */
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
    // Greedy furthest line-of-sight jump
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

/** Binary min-heap specialized for Dijkstra (node index + Float64 cost) */
class MinHeap {
  private nodes: number[] = [];
  private costs: number[] = [];

  get size(): number {
    return this.nodes.length;
  }

  push(node: number, cost: number): void {
    this.nodes.push(node);
    this.costs.push(cost);
    this.siftUp(this.nodes.length - 1);
  }

  pop(): [number, number] {
    const topNode = this.nodes[0];
    const topCost = this.costs[0];
    const lastNode = this.nodes.pop()!;
    const lastCost = this.costs.pop()!;
    if (this.nodes.length > 0) {
      this.nodes[0] = lastNode;
      this.costs[0] = lastCost;
      this.siftDown(0);
    }
    return [topNode, topCost];
  }

  private siftUp(i: number): void {
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.costs[p] <= this.costs[i]) break;
      [this.nodes[p], this.nodes[i]] = [this.nodes[i], this.nodes[p]];
      [this.costs[p], this.costs[i]] = [this.costs[i], this.costs[p]];
      i = p;
    }
  }

  private siftDown(i: number): void {
    const n = this.nodes.length;
    while (true) {
      let smallest = i;
      const l = i * 2 + 1;
      const r = l + 1;
      if (l < n && this.costs[l] < this.costs[smallest]) smallest = l;
      if (r < n && this.costs[r] < this.costs[smallest]) smallest = r;
      if (smallest === i) break;
      [this.nodes[smallest], this.nodes[i]] = [
        this.nodes[i],
        this.nodes[smallest],
      ];
      [this.costs[smallest], this.costs[i]] = [
        this.costs[i],
        this.costs[smallest],
      ];
      i = smallest;
    }
  }
}

interface DijkstraResult {
  dist: Float64Array;
  prev: Int32Array;
}

function runDijkstraFrom(
  grid: NavGrid,
  startCell: number,
  targetSet: Set<number>,
): DijkstraResult {
  const total = grid.cols * grid.rows;
  const dist = new Float64Array(total);
  dist.fill(Infinity);
  const prev = new Int32Array(total);
  prev.fill(-1);

  dist[startCell] = 0;
  const heap = new MinHeap();
  heap.push(startCell, 0);

  let remainingTargets = targetSet.size;
  const seenTargets = new Set<number>();

  while (heap.size > 0) {
    const [cur, d] = heap.pop();
    if (d > dist[cur]) continue;

    if (targetSet.has(cur) && !seenTargets.has(cur)) {
      seenTargets.add(cur);
      remainingTargets--;
      if (remainingTargets === 0) break;
    }

    const cc = cur % grid.cols;
    const cr = Math.floor(cur / grid.cols);

    for (const [dc, dr, stepCost] of DIRS) {
      const nc = cc + dc;
      const nr = cr + dr;
      if (nc < 0 || nc >= grid.cols || nr < 0 || nr >= grid.rows) continue;
      const next = nr * grid.cols + nc;
      if (grid.blocked[next]) continue;
      // Prevent corner cutting across diagonal obstacles
      if (dc !== 0 && dr !== 0) {
        if (
          grid.blocked[cr * grid.cols + nc] ||
          grid.blocked[nr * grid.cols + cc]
        )
          continue;
      }
      const nd = d + stepCost;
      if (nd < dist[next]) {
        dist[next] = nd;
        prev[next] = cur;
        heap.push(next, nd);
      }
    }
  }

  return { dist, prev };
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

/** Exact Held-Karp open-path TSP for n <= 13 */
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

/** Multi-start Nearest Neighbor + 2-opt open-path TSP for n > 13 */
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
    let improved = true;
    const minI = lockFirst ? 1 : 0;
    while (improved) {
      improved = false;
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

export function calculateWalkableRoute(
  page: MapPage,
  entries: DayEntries,
  options: RouteOptions,
): CalculatedRoute | null {
  const boothMap = new Map<string, MapBooth>();
  for (const b of page.booths) boothMap.set(b.id, b);

  // Gather eligible colored targets on this page
  const targets: {
    booth: MapBooth;
    entry: BoothEntry;
    center: [number, number];
  }[] = [];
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
    targets.push({ booth, entry, center: boothCenter(booth) });
  }

  if (targets.length < 2) return null;

  const grid = buildNavGrid(page);
  const accessCells = targets.map((t) =>
    findNearestWalkableCell(grid, t.center[0], t.center[1]),
  );
  const targetCellSet = new Set<number>(accessCells);

  const n = targets.length;
  const distMatrix: number[][] = Array.from({ length: n }, () =>
    new Array<number>(n).fill(Infinity),
  );
  const pathMatrix: ([number, number][] | null)[][] = Array.from(
    { length: n },
    () => new Array<[number, number][] | null>(n).fill(null),
  );

  for (let i = 0; i < n; i++) {
    const { prev } = runDijkstraFrom(grid, accessCells[i], targetCellSet);
    distMatrix[i][i] = 0;
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const pts = reconstructPath(grid, prev, accessCells[i], accessCells[j]);
      if (pts) {
        pathMatrix[i][j] = pts;
        distMatrix[i][j] = polylineLength(pts);
      } else {
        // Fallback straight segment if a booth is completely enclosed
        const fallback: [number, number][] = [
          targets[i].center,
          targets[j].center,
        ];
        pathMatrix[i][j] = fallback;
        distMatrix[i][j] =
          Math.hypot(
            targets[i].center[0] - targets[j].center[0],
            targets[i].center[1] - targets[j].center[1],
          ) * 1.5;
      }
    }
  }

  const startIdx = options.startBoothId
    ? targets.findIndex((t) => t.booth.id === options.startBoothId)
    : -1;

  let order: number[];
  if (options.ordering === "priority") {
    // Partition by priority rank (red -> yellow -> blue -> green -> grey)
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
        // Start this priority tier at whichever booth is closest to the previous tier's final booth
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
    // Connect smoothly from booth A center -> aislePath -> booth B center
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
  };
}
