import {
  boothCenter,
  buildSpatialIndex,
  type SpatialIndex,
} from "./mapHitTest";
import {
  PRIORITY_META,
  type BoothStatus,
  type CalculatedRoute,
  type DayEntries,
  type DayNumber,
  type MapBooth,
  type MapPage,
} from "../types";

export interface PageCanvasCache {
  darkWalls: Path2D | null;
  midWalls: Path2D | null;
  spatialIndex: SpatialIndex;
  cx: Float32Array;
  cy: Float32Array;
  fontSize: Float32Array;
  numStr: string[];
  boothById: Map<string, MapBooth>;
  indexById: Map<string, number>;
  staticSheets: Map<DayNumber, HTMLCanvasElement>;
}

const pageCacheMap = new WeakMap<MapPage, PageCanvasCache>();
const BAKE_SCALE = 3;
const STATIC_BLIT_MAX_SCALE = 2.4;

function computeBoothFontSize(b: MapBooth): number {
  const minDim = b.poly ? 6.8 : Math.min(b.w, b.h);
  const digits = b.number >= 10 ? 2 : 1;
  return Math.max(3.6, Math.min(minDim * (digits === 2 ? 0.62 : 0.72), 6.2));
}

export function getPageCache(page: MapPage): PageCanvasCache {
  const existing = pageCacheMap.get(page);
  if (existing) return existing;

  let darkWalls: Path2D | null = null;
  let midWalls: Path2D | null = null;
  if (typeof Path2D !== "undefined") {
    darkWalls = new Path2D();
    midWalls = new Path2D();
    for (const w of page.walls) {
      const target = w.tone === "dark" ? darkWalls : midWalls;
      target.addPath(new Path2D(w.d));
    }
  }

  const n = page.booths.length;
  const cx = new Float32Array(n);
  const cy = new Float32Array(n);
  const fontSize = new Float32Array(n);
  const numStr: string[] = new Array(n);
  const boothById = new Map<string, MapBooth>();
  const indexById = new Map<string, number>();

  for (let i = 0; i < n; i++) {
    const b = page.booths[i];
    const [bx, by] = boothCenter(b);
    cx[i] = bx;
    cy[i] = by;
    fontSize[i] = computeBoothFontSize(b);
    numStr[i] = String(b.number);
    boothById.set(b.id, b);
    indexById.set(b.id, i);
  }

  const cache: PageCanvasCache = {
    darkWalls,
    midWalls,
    spatialIndex: buildSpatialIndex(page),
    cx,
    cy,
    fontSize,
    numStr,
    boothById,
    indexById,
    staticSheets: new Map(),
  };
  pageCacheMap.set(page, cache);
  return cache;
}

export function clearStaticSheetCaches(page: MapPage): void {
  pageCacheMap.get(page)?.staticSheets.clear();
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawPolygonPath(
  ctx: CanvasRenderingContext2D,
  poly: [number, number][],
) {
  ctx.beginPath();
  ctx.moveTo(poly[0][0], poly[0][1]);
  for (let i = 1; i < poly.length; i++) {
    ctx.lineTo(poly[i][0], poly[i][1]);
  }
  ctx.closePath();
}

function drawStaticBaseVector(
  ctx: CanvasRenderingContext2D,
  p: MapPage,
  cache: PageCanvasCache,
  day: DayNumber,
  visMinX: number,
  visMinY: number,
  visMaxX: number,
  visMaxY: number,
  drawNumbers: boolean,
) {
  const [pvx, pvy, pvw, pvh] = p.viewBox;

  // White architectural floor sheet
  drawRoundedRectPath(ctx, pvx, pvy, pvw, pvh, 4);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.strokeStyle = "#cbd5e1";
  ctx.lineWidth = 0.8;
  ctx.stroke();

  // Structural walls (2 batched native Path2D fills)
  if (cache.darkWalls) {
    ctx.fillStyle = "#1e293b";
    ctx.fill(cache.darkWalls, "evenodd");
  }
  if (cache.midWalls) {
    ctx.fillStyle = "#cbd5e1";
    ctx.fill(cache.midWalls, "evenodd");
  }

  // Labels
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";

  for (const hl of p.hallLabels) {
    if (
      hl.x < visMinX - 40 ||
      hl.x > visMaxX + 40 ||
      hl.y < visMinY - 40 ||
      hl.y > visMaxY + 40
    ) {
      continue;
    }
    ctx.font = '700 26px "Noto Sans JP", "Inter", sans-serif';
    ctx.fillStyle = "#0f172a";
    ctx.fillText(hl.text, hl.x, hl.y - 8);
    ctx.font = '600 8.5px "Inter", sans-serif';
    ctx.fillStyle = "#64748b";
    ctx.fillText(hl.sub, hl.x, hl.y + 8);
  }

  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 2.5;
  for (const bl of p.blockLabels) {
    if (bl.x < visMinX || bl.x > visMaxX || bl.y < visMinY || bl.y > visMaxY)
      continue;
    ctx.font = bl.isWall
      ? '700 12px "Noto Sans JP", "Inter", sans-serif'
      : '700 10.5px "Noto Sans JP", "Inter", sans-serif';
    ctx.strokeText(bl.text, bl.x, bl.y);
    ctx.fillStyle = "#0f172a";
    ctx.fillText(bl.text, bl.x, bl.y);
  }

  for (const fc of p.facilities) {
    if (
      fc.x < visMinX - 40 ||
      fc.x > visMaxX + 40 ||
      fc.y < visMinY - 40 ||
      fc.y > visMaxY + 40
    ) {
      continue;
    }
    ctx.font = `600 ${fc.type === "ev" ? 7.5 : 8}px "Noto Sans JP", "Inter", sans-serif`;
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 2.5;
    ctx.fillStyle = "#334155";
    if (fc.vertical) {
      ctx.save();
      ctx.translate(fc.x, fc.y);
      ctx.rotate(-Math.PI / 2);
      ctx.strokeText(fc.label, 0, 0);
      ctx.fillText(fc.label, 0, 0);
      ctx.restore();
    } else {
      ctx.strokeText(fc.label, fc.x, fc.y);
      ctx.fillText(fc.label, fc.x, fc.y);
    }
  }

  for (const n of p.notices) {
    const active = n.absentDay === day;
    ctx.font = '600 6.8px "Noto Sans JP", sans-serif';
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 2.2;
    ctx.fillStyle = active ? "#b91c1c" : "#475569";
    if (n.vertical) {
      const chars = Array.from(n.text);
      const step = 6.4;
      for (let ci = 0; ci < chars.length; ci++) {
        const ch = chars[ci];
        const cy = n.y + ci * step;
        if (cy < visMinY || cy > visMaxY) continue;
        if (ch === "「" || ch === "」") {
          ctx.save();
          ctx.translate(n.x, cy);
          ctx.rotate(Math.PI / 2);
          ctx.strokeText(ch, 0, 0);
          ctx.fillText(ch, 0, 0);
          ctx.restore();
        } else {
          ctx.strokeText(ch, n.x, cy);
          ctx.fillText(ch, n.x, cy);
        }
      }
    } else {
      ctx.strokeText(n.text, n.x, n.y);
      ctx.fillText(n.text, n.x, n.y);
    }
  }

  // Batched plain booth fills & strokes
  const booths = p.booths;
  const { cx: cxs, cy: cys, fontSize: fSizes, numStr: nums } = cache;
  const textIndices: number[] = [];
  const absentIndices: number[] = [];
  const polyIndices: number[] = [];

  ctx.beginPath();
  let hasWhite = false;
  for (let i = 0; i < booths.length; i++) {
    const b = booths[i];
    if (
      b.x + b.w < visMinX ||
      b.x > visMaxX ||
      b.y + b.h < visMinY ||
      b.y > visMaxY
    )
      continue;
    if (b.absentDays.length > 0 && b.absentDays.includes(day)) {
      absentIndices.push(i);
      continue;
    }
    if (b.poly) {
      polyIndices.push(i);
      continue;
    }
    if (!b.shaded) {
      ctx.rect(b.x, b.y, b.w, b.h);
      hasWhite = true;
    }
    if (drawNumbers) textIndices.push(i);
  }
  if (hasWhite) {
    ctx.fillStyle = "#ffffff";
    ctx.fill();
  }

  ctx.beginPath();
  let hasShaded = false;
  for (let i = 0; i < booths.length; i++) {
    const b = booths[i];
    if (!b.shaded || b.poly) continue;
    if (
      b.x + b.w < visMinX ||
      b.x > visMaxX ||
      b.y + b.h < visMinY ||
      b.y > visMaxY
    )
      continue;
    if (b.absentDays.length > 0 && b.absentDays.includes(day)) continue;
    ctx.rect(b.x, b.y, b.w, b.h);
    hasShaded = true;
  }
  if (hasShaded) {
    ctx.fillStyle = "#e2e8f0";
    ctx.fill();
  }

  ctx.beginPath();
  let hasIsland = false;
  for (let i = 0; i < booths.length; i++) {
    const b = booths[i];
    if (b.isWall || b.poly) continue;
    if (
      b.x + b.w < visMinX ||
      b.x > visMaxX ||
      b.y + b.h < visMinY ||
      b.y > visMaxY
    )
      continue;
    if (b.absentDays.length > 0 && b.absentDays.includes(day)) continue;
    ctx.rect(b.x, b.y, b.w, b.h);
    hasIsland = true;
  }
  if (hasIsland) {
    ctx.strokeStyle = "#94a3b8";
    ctx.lineWidth = 0.45;
    ctx.stroke();
  }

  ctx.beginPath();
  let hasWall = false;
  for (let i = 0; i < booths.length; i++) {
    const b = booths[i];
    if (!b.isWall || b.poly) continue;
    if (
      b.x + b.w < visMinX ||
      b.x > visMaxX ||
      b.y + b.h < visMinY ||
      b.y > visMaxY
    )
      continue;
    if (b.absentDays.length > 0 && b.absentDays.includes(day)) continue;
    ctx.rect(b.x, b.y, b.w, b.h);
    hasWall = true;
  }
  if (hasWall) {
    ctx.strokeStyle = "#64748b";
    ctx.lineWidth = 0.65;
    ctx.stroke();
  }

  for (const i of polyIndices) {
    const b = booths[i];
    drawPolygonPath(ctx, b.poly!);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.strokeStyle = "#64748b";
    ctx.lineWidth = 0.65;
    ctx.stroke();
    if (drawNumbers) textIndices.push(i);
  }

  if (absentIndices.length > 0) {
    ctx.save();
    ctx.globalAlpha = 0.35;
    for (const i of absentIndices) {
      const b = booths[i];
      ctx.fillStyle = b.shaded ? "#e2e8f0" : "#ffffff";
      ctx.fillRect(b.x, b.y, b.w, b.h);
      ctx.strokeStyle = "#94a3b8";
      ctx.lineWidth = 0.45;
      ctx.strokeRect(b.x, b.y, b.w, b.h);
    }
    if (drawNumbers) {
      ctx.fillStyle = "#334155";
      let lastFont = -1;
      for (const i of absentIndices) {
        const fs = fSizes[i];
        if (fs !== lastFont) {
          ctx.font = `600 ${fs}px "Inter", sans-serif`;
          lastFont = fs;
        }
        ctx.fillText(nums[i], cxs[i], cys[i] + 0.2);
      }
    }
    ctx.restore();
  }

  if (textIndices.length > 0) {
    ctx.fillStyle = "#334155";
    let lastFont = -1;
    for (let k = 0; k < textIndices.length; k++) {
      const i = textIndices[k];
      const fs = fSizes[i];
      if (fs !== lastFont) {
        ctx.font = `600 ${fs}px "Inter", sans-serif`;
        lastFont = fs;
      }
      ctx.fillText(nums[i], cxs[i], cys[i] + 0.2);
    }
  }
}

function getStaticBaseSheet(
  page: MapPage,
  cache: PageCanvasCache,
  day: DayNumber,
): HTMLCanvasElement | null {
  const cached = cache.staticSheets.get(day);
  if (cached) return cached;
  if (typeof document === "undefined") return null;

  const [pvx, pvy, pvw, pvh] = page.viewBox;
  const off = document.createElement("canvas");
  off.width = Math.ceil(pvw * BAKE_SCALE);
  off.height = Math.ceil(pvh * BAKE_SCALE);
  const octx = off.getContext("2d");
  if (!octx) return null;

  octx.setTransform(
    BAKE_SCALE,
    0,
    0,
    BAKE_SCALE,
    -pvx * BAKE_SCALE,
    -pvy * BAKE_SCALE,
  );
  drawStaticBaseVector(
    octx,
    page,
    cache,
    day,
    pvx - 10,
    pvy - 10,
    pvx + pvw + 10,
    pvy + pvh + 10,
    true,
  );

  cache.staticSheets.set(day, off);
  return off;
}

export interface DrawFloorMapParams {
  canvas: HTMLCanvasElement;
  stageW: number;
  stageH: number;
  page: MapPage;
  cache: PageCanvasCache;
  day: DayNumber;
  entries: DayEntries;
  selectedBoothId: string | null;
  hoveredBoothId: string | null;
  viewportX: number;
  viewportY: number;
  scale: number;
  routeEnabled: boolean;
  route: CalculatedRoute | null;
}

/**
 * Hybrid HiDPI Canvas renderer:
 * - For scale <= 2.4: blits pre-baked 3x supersampled static sheet in 1 drawImage() call (<0.5ms)
 * - For scale > 2.4: frustum-culled direct true-vector draw of only visible booths (<0.8ms, crisp at 800%)
 * - Dynamic colored/saved booths, hover highlight, top selection border, and walkable route always draw on top.
 */
export function drawFloorMap(params: DrawFloorMapParams): void {
  const {
    canvas,
    stageW,
    stageH,
    page,
    cache,
    day,
    entries,
    selectedBoothId,
    hoveredBoothId,
    viewportX,
    viewportY,
    scale,
    routeEnabled,
    route,
  } = params;

  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
  const targetW = Math.max(1, Math.round(stageW * dpr));
  const targetH = Math.max(1, Math.round(stageH * dpr));
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  const [pvx, pvy, pvw, pvh] = page.viewBox;
  const tx = viewportX - pvx * scale;
  const ty = viewportY - pvy * scale;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = "#eef2f6";
  ctx.fillRect(0, 0, stageW, stageH);

  ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * tx, dpr * ty);

  const pad = 16;
  const visMinX = (0 - tx) / scale - pad;
  const visMinY = (0 - ty) / scale - pad;
  const visMaxX = (stageW - tx) / scale + pad;
  const visMaxY = (stageH - ty) / scale + pad;

  // Base static layer (fast 3x supersampled blit for <=240%, frustum-culled vector for >240%)
  const useStaticBlit =
    scale * dpr <= BAKE_SCALE * 1.05 && scale <= STATIC_BLIT_MAX_SCALE;
  const staticSheet = useStaticBlit
    ? getStaticBaseSheet(page, cache, day)
    : null;

  if (staticSheet) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "medium";
    ctx.drawImage(staticSheet, pvx, pvy, pvw, pvh);
  } else {
    drawStaticBaseVector(
      ctx,
      page,
      cache,
      day,
      visMinX,
      visMinY,
      visMaxX,
      visMaxY,
      scale >= 0.55,
    );
  }

  // Dynamic Pass 2: Colored & Saved booths ON TOP (never occluded by plain neighbors)
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const { cx: cxs, cy: cys, fontSize: fSizes, numStr: nums } = cache;

  for (const entry of Object.values(entries)) {
    const hasHighlight = Boolean(
      entry.color ||
      entry.circleName ||
      entry.snsUrl ||
      entry.customImage ||
      entry.memo,
    );
    if (!hasHighlight) continue;
    const idx = cache.indexById.get(entry.boothId);
    if (idx === undefined) continue;
    const b = page.booths[idx];
    if (
      b.x + b.w < visMinX ||
      b.x > visMaxX ||
      b.y + b.h < visMinY ||
      b.y > visMaxY
    )
      continue;

    const color: BoothStatus = entry.color ?? null;
    const isSelected = b.id === selectedBoothId;
    const hasInfo = Boolean(
      entry.circleName || entry.snsUrl || entry.customImage || entry.memo,
    );

    let fill = "#e0e7ff";
    let stroke = "#4f46e5";
    let textFill = "#1e1b4b";
    let strokeWidth = 0.75;

    if (color) {
      const meta = PRIORITY_META[color];
      fill = meta.fill;
      stroke = meta.stroke;
      textFill = meta.textOnFill;
      strokeWidth = 0.85;
    }

    if (isSelected) {
      stroke = "#0f172a";
      strokeWidth = 1.1;
    }

    if (b.poly) {
      drawPolygonPath(ctx, b.poly);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = strokeWidth;
      ctx.stroke();
    } else {
      ctx.fillStyle = fill;
      ctx.fillRect(b.x, b.y, b.w, b.h);
      ctx.strokeStyle = stroke;
      ctx.lineWidth = strokeWidth;
      ctx.strokeRect(b.x, b.y, b.w, b.h);
    }

    ctx.font = `600 ${fSizes[idx]}px "Inter", sans-serif`;
    ctx.fillStyle = textFill;
    ctx.fillText(nums[idx], cxs[idx], cys[idx] + 0.2);

    if (hasInfo && !b.poly) {
      ctx.beginPath();
      ctx.arc(b.x + b.w - 1.7, b.y + 1.7, 1.15, 0, Math.PI * 2);
      ctx.fillStyle = color ? "#ffffff" : "#4f46e5";
      ctx.fill();
    }
  }

  // Dynamic Pass 3: Hovered booth crisp outline
  if (hoveredBoothId && hoveredBoothId !== selectedBoothId) {
    const hb = cache.boothById.get(hoveredBoothId);
    if (hb) {
      if (hb.poly) {
        drawPolygonPath(ctx, hb.poly);
        ctx.fillStyle = "rgba(29, 78, 216, 0.14)";
        ctx.fill();
        ctx.strokeStyle = "#1d4ed8";
        ctx.lineWidth = 1.1;
        ctx.stroke();
      } else {
        ctx.fillStyle = "rgba(29, 78, 216, 0.12)";
        ctx.fillRect(hb.x, hb.y, hb.w, hb.h);
        ctx.strokeStyle = "#1d4ed8";
        ctx.lineWidth = 1.0;
        ctx.strokeRect(hb.x, hb.y, hb.w, hb.h);
      }
    }
  }

  // Dynamic Pass 4: Selected booth cobalt focus halo ON VERY TOP
  if (selectedBoothId) {
    const sb = cache.boothById.get(selectedBoothId);
    if (sb) {
      ctx.strokeStyle = "#1d4ed8";
      ctx.lineJoin = "round";
      if (sb.poly) {
        drawPolygonPath(ctx, sb.poly);
        ctx.lineWidth = 2.2;
        ctx.stroke();
      } else {
        drawRoundedRectPath(
          ctx,
          sb.x - 1.4,
          sb.y - 1.4,
          sb.w + 2.8,
          sb.h + 2.8,
          1.5,
        );
        ctx.lineWidth = 1.7;
        ctx.stroke();
      }
    }
  }

  // Dynamic Pass 5: Walkable shortest route overlay
  if (routeEnabled && route) {
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    const traceSegments = () => {
      ctx.beginPath();
      for (const seg of route.segments) {
        if (seg.length < 2) continue;
        ctx.moveTo(seg[0][0], seg[0][1]);
        for (let k = 1; k < seg.length; k++) {
          ctx.lineTo(seg[k][0], seg[k][1]);
        }
      }
    };

    traceSegments();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.92)";
    ctx.lineWidth = 4.6;
    ctx.stroke();

    traceSegments();
    ctx.strokeStyle = "#1d4ed8";
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Crisp static directional arrowheads along each segment (zero idle CPU/battery drain)
    ctx.fillStyle = "#1d4ed8";
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1.0;
    const arrowSpacing = 46;
    for (const seg of route.segments) {
      let accum = arrowSpacing * 0.5;
      for (let k = 1; k < seg.length; k++) {
        const [x0, y0] = seg[k - 1];
        const [x1, y1] = seg[k];
        const segLen = Math.hypot(x1 - x0, y1 - y0);
        if (segLen < 12) continue;
        const angle = Math.atan2(y1 - y0, x1 - x0);
        let dist = accum;
        while (dist < segLen - 8) {
          const t = dist / segLen;
          const px = x0 + (x1 - x0) * t;
          const py = y0 + (y1 - y0) * t;
          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(angle);
          ctx.beginPath();
          ctx.moveTo(3.4, 0);
          ctx.lineTo(-2.4, -2.5);
          ctx.lineTo(-1.2, 0);
          ctx.lineTo(-2.4, 2.5);
          ctx.closePath();
          ctx.stroke();
          ctx.fill();
          ctx.restore();
          dist += arrowSpacing;
        }
        accum = Math.max(8, dist - segLen);
      }
    }

    ctx.font = '700 5.8px "Inter", sans-serif';
    for (const stop of route.stops) {
      const meta = stop.entry.color ? PRIORITY_META[stop.entry.color] : null;
      const [ax, ay] = stop.anchor;
      ctx.beginPath();
      ctx.arc(ax, ay - 6.5, 5.4, 0, Math.PI * 2);
      ctx.fillStyle = meta?.fill ?? "#1d4ed8";
      ctx.fill();
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = meta?.textOnFill ?? "#ffffff";
      ctx.fillText(String(stop.order), ax, ay - 6.2);
    }
  }
}
