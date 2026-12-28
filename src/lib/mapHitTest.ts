import type { MapBooth, MapPage } from "../types";

const BUCKET_SIZE = 24;

export interface SpatialIndex {
  vx: number;
  vy: number;
  cols: number;
  rows: number;
  buckets: MapBooth[][];
}

export function boothCenter(b: MapBooth): [number, number] {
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

export function pointInPolygon(
  x: number,
  y: number,
  poly: [number, number][],
): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    const intersect =
      yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function buildSpatialIndex(page: MapPage): SpatialIndex {
  const [vx, vy, vw, vh] = page.viewBox;
  const cols = Math.max(1, Math.ceil(vw / BUCKET_SIZE));
  const rows = Math.max(1, Math.ceil(vh / BUCKET_SIZE));
  const buckets: MapBooth[][] = Array.from({ length: cols * rows }, () => []);

  for (const b of page.booths) {
    const c0 = Math.max(0, Math.floor((b.x - vx) / BUCKET_SIZE));
    const c1 = Math.min(cols - 1, Math.floor((b.x + b.w - vx) / BUCKET_SIZE));
    const r0 = Math.max(0, Math.floor((b.y - vy) / BUCKET_SIZE));
    const r1 = Math.min(rows - 1, Math.floor((b.y + b.h - vy) / BUCKET_SIZE));
    for (let r = r0; r <= r1; r++) {
      const off = r * cols;
      for (let c = c0; c <= c1; c++) {
        buckets[off + c].push(b);
      }
    }
  }

  return { vx, vy, cols, rows, buckets };
}

export function hitTestBooth(
  index: SpatialIndex,
  x: number,
  y: number,
): MapBooth | null {
  const c = Math.floor((x - index.vx) / BUCKET_SIZE);
  const r = Math.floor((y - index.vy) / BUCKET_SIZE);
  if (c < 0 || c >= index.cols || r < 0 || r >= index.rows) return null;

  const list = index.buckets[r * index.cols + c];
  for (let i = list.length - 1; i >= 0; i--) {
    const b = list[i];
    if (x < b.x || x > b.x + b.w || y < b.y || y > b.y + b.h) continue;
    if (b.poly) {
      if (pointInPolygon(x, y, b.poly)) return b;
    } else {
      return b;
    }
  }
  return null;
}
