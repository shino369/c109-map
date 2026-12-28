import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Eye,
  EyeOff,
  ExternalLink,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
  Route as RouteIcon,
  X,
} from "lucide-react";
import { isSafeHttpUrl } from "../lib/snsThumbnail";
import {
  PRIORITY_LIST,
  PRIORITY_META,
  type BoothEntry,
  type BoothStatus,
  type CalculatedRoute,
  type DayEntries,
  type DayNumber,
  type MapBooth,
  type MapPage,
  type RouteFilter,
  type RouteOrdering,
} from "../types";

export type PaintBrush = "select" | "clear" | keyof typeof PRIORITY_META;

interface FloorMapCanvasProps {
  page: MapPage;
  day: DayNumber;
  entries: DayEntries;
  selectedBoothId: string | null;
  focusRequest: { boothId: string; nonce: number } | null;
  paintBrush: PaintBrush;
  onPaintBrushChange: (brush: PaintBrush) => void;
  onBoothClick: (booth: MapBooth) => void;
  onRouteStopClick: (booth: MapBooth) => void;
  routeEnabled: boolean;
  onRouteToggle: () => void;
  routeFilter: RouteFilter;
  onRouteFilterChange: (f: RouteFilter) => void;
  routeOrdering: RouteOrdering;
  onRouteOrderingChange: (o: RouteOrdering) => void;
  route: CalculatedRoute | null;
  coloredCountOnPage: number;
  isPreviewVisible: (boothId: string) => boolean;
  onToggleBoothPreview: (boothId: string) => void;
  onShowAllPreviews: () => void;
  onHideAllPreviews: () => void;
}

interface Viewport {
  x: number;
  y: number;
  scale: number;
}

function boothPolygonPoints(b: MapBooth): string {
  return b.poly!.map(([x, y]) => `${x},${y}`).join(" ");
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

function boothFontSize(b: MapBooth): number {
  const minDim = b.poly ? 6.8 : Math.min(b.w, b.h);
  const digits = b.number >= 10 ? 2 : 1;
  return Math.max(3.6, Math.min(minDim * (digits === 2 ? 0.62 : 0.72), 6.2));
}

const StaticArchitectureLayer = React.memo(function StaticArchitectureLayer({
  page,
  day,
}: {
  page: MapPage;
  day: DayNumber;
}) {
  const [vx, vy, vw, vh] = page.viewBox;
  return (
    <g className="arch-layer">
      <rect x={vx} y={vy} width={vw} height={vh} fill="#ffffff" />

      <g>
        {page.walls.map((w, idx) => (
          <path
            key={idx}
            d={w.d}
            fill={w.tone === "dark" ? "#1e293b" : "#cbd5e1"}
            fillRule="evenodd"
          />
        ))}
      </g>

      {page.hallLabels.map((hl, i) => (
        <g key={`hl-${i}`}>
          <text x={hl.x} y={hl.y} fontSize={26} className="hall-label">
            {hl.text}
          </text>
          <text x={hl.x} y={hl.y + 12} fontSize={8.5} className="hall-sub">
            {hl.sub}
          </text>
        </g>
      ))}

      {page.blockLabels.map((bl, i) => (
        <text
          key={`bl-${i}`}
          x={bl.x}
          y={bl.y}
          fontSize={bl.isWall ? 12 : 10.5}
          className="block-label"
        >
          {bl.text}
        </text>
      ))}

      {page.facilities.map((fc, i) => (
        <text
          key={`fc-${i}`}
          x={fc.x}
          y={fc.y}
          fontSize={fc.type === "ev" ? 7.5 : 8}
          className="facility-label"
          transform={fc.vertical ? `rotate(-90 ${fc.x} ${fc.y})` : undefined}
        >
          {fc.label}
        </text>
      ))}

      {page.notices.map((n, i) => {
        const active = n.absentDay === day;
        return (
          <text
            key={`nt-${i}`}
            x={n.x}
            y={n.y}
            fontSize={6.8}
            className={`map-notice ${active ? "is-active-day" : ""}`}
            style={n.vertical ? { writingMode: "vertical-rl" } : undefined}
          >
            {n.text}
          </text>
        );
      })}
    </g>
  );
});

const BoothsLayer = React.memo(function BoothsLayer({
  page,
  day,
  entries,
  selectedBoothId,
}: {
  page: MapPage;
  day: DayNumber;
  entries: DayEntries;
  selectedBoothId: string | null;
}) {
  // Layer 1: plain unsaved booths; Layer 2: colored/saved booths on top; Layer 3: selection border on very top
  const { plainBooths, highlightedBooths, selectedBooth } = useMemo(() => {
    const plain: MapBooth[] = [];
    const highlighted: MapBooth[] = [];
    let selected: MapBooth | null = null;

    for (const b of page.booths) {
      if (b.id === selectedBoothId) selected = b;
      const entry = entries[b.id];
      const hasHighlight = Boolean(
        entry &&
        (entry.color ||
          entry.circleName ||
          entry.snsUrl ||
          entry.customImage ||
          entry.memo),
      );
      if (hasHighlight || b.id === selectedBoothId) {
        highlighted.push(b);
      } else {
        plain.push(b);
      }
    }
    return {
      plainBooths: plain,
      highlightedBooths: highlighted,
      selectedBooth: selected,
    };
  }, [page.booths, entries, selectedBoothId]);

  const renderBooth = (b: MapBooth) => {
    const entry = entries[b.id];
    const color: BoothStatus = entry?.color ?? null;
    const isAbsent = b.absentDays.includes(day);
    const isSelected = b.id === selectedBoothId;
    const hasInfo = Boolean(
      entry &&
      (entry.circleName || entry.snsUrl || entry.customImage || entry.memo),
    );

    let fill = b.shaded ? "#e2e8f0" : "#ffffff";
    let stroke = b.isWall ? "#64748b" : "#94a3b8";
    let textFill = "#334155";
    let strokeWidth = b.isWall ? 0.65 : 0.45;

    if (color) {
      const meta = PRIORITY_META[color];
      fill = meta.fill;
      stroke = meta.stroke;
      textFill = meta.textOnFill;
      strokeWidth = 0.85;
    } else if (hasInfo) {
      fill = "#e0e7ff";
      stroke = "#4f46e5";
      textFill = "#1e1b4b";
      strokeWidth = 0.75;
    }

    if (isSelected) {
      stroke = "#0f172a";
      strokeWidth = 1.1;
    }

    const [cx, cy] = boothCenter(b);
    const fsize = boothFontSize(b);

    return (
      <g
        key={b.id}
        data-booth-id={b.id}
        opacity={isAbsent && !entry ? 0.35 : 1}
      >
        {b.poly ? (
          <polygon
            points={boothPolygonPoints(b)}
            fill={fill}
            stroke={stroke}
            strokeWidth={strokeWidth}
            className="booth-shape"
          />
        ) : (
          <rect
            x={b.x}
            y={b.y}
            width={b.w}
            height={b.h}
            fill={fill}
            stroke={stroke}
            strokeWidth={strokeWidth}
            className="booth-shape"
          />
        )}

        <text
          x={cx}
          y={cy + 0.2}
          fontSize={fsize}
          fill={textFill}
          className="booth-num"
        >
          {b.number}
        </text>

        {hasInfo && !b.poly && (
          <circle
            cx={b.x + b.w - 1.7}
            cy={b.y + 1.7}
            r={1.15}
            fill={color ? "#ffffff" : "#4f46e5"}
            pointerEvents="none"
          />
        )}
      </g>
    );
  };

  return (
    <g className="booths-layer">
      <g className="booths-plain">{plainBooths.map(renderBooth)}</g>
      <g className="booths-highlighted">{highlightedBooths.map(renderBooth)}</g>
      {selectedBooth && (
        <g className="selection-layer" pointerEvents="none">
          {selectedBooth.poly ? (
            <polygon
              points={boothPolygonPoints(selectedBooth)}
              fill="none"
              stroke="#1d4ed8"
              strokeWidth={2.2}
              strokeLinejoin="round"
            />
          ) : (
            <rect
              x={selectedBooth.x - 1.4}
              y={selectedBooth.y - 1.4}
              width={selectedBooth.w + 2.8}
              height={selectedBooth.h + 2.8}
              rx={1.5}
              fill="none"
              stroke="#1d4ed8"
              strokeWidth={1.7}
            />
          )}
        </g>
      )}
    </g>
  );
});

const RouteOverlayLayer = React.memo(function RouteOverlayLayer({
  route,
}: {
  route: CalculatedRoute;
}) {
  const pathStrings = useMemo(
    () =>
      route.segments.map((seg) =>
        seg
          .map(
            ([x, y], i) =>
              `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`,
          )
          .join(" "),
      ),
    [route.segments],
  );

  return (
    <g className="route-layer" pointerEvents="none">
      {pathStrings.map((d, i) => (
        <path
          key={`bg-${i}`}
          d={d}
          fill="none"
          stroke="rgba(255,255,255,0.92)"
          strokeWidth={4.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}

      {pathStrings.map((d, i) => (
        <path
          key={`fg-${i}`}
          d={d}
          fill="none"
          stroke="#1d4ed8"
          strokeWidth={2.2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}

      {pathStrings.map((d, i) => (
        <path
          key={`flow-${i}`}
          d={d}
          fill="none"
          stroke="#93c5fd"
          strokeWidth={1.2}
          strokeDasharray="4 8"
          strokeLinecap="round"
          className="route-path-flow"
        />
      ))}

      {route.stops.map((stop) => {
        const meta = stop.entry.color ? PRIORITY_META[stop.entry.color] : null;
        const fill = meta?.fill ?? "#1d4ed8";
        const textFill = meta?.textOnFill ?? "#ffffff";
        const [ax, ay] = stop.anchor;
        return (
          <g key={stop.booth.id} transform={`translate(${ax}, ${ay - 6.5})`}>
            <circle
              cx={0}
              cy={0}
              r={5.4}
              fill={fill}
              stroke="#ffffff"
              strokeWidth={1.5}
            />
            <text
              x={0}
              y={0.3}
              fontSize={5.8}
              fontWeight={700}
              fill={textFill}
              textAnchor="middle"
              dominantBaseline="central"
              style={{ fontVariantNumeric: "tabular-nums" }}
            >
              {stop.order}
            </text>
          </g>
        );
      })}
    </g>
  );
});

const CARD_W = 94;
const CARD_H = 114;

export function FloorMapCanvas({
  page,
  day,
  entries,
  selectedBoothId,
  focusRequest,
  paintBrush,
  onPaintBrushChange,
  onBoothClick,
  onRouteStopClick,
  routeEnabled,
  onRouteToggle,
  routeFilter,
  onRouteFilterChange,
  routeOrdering,
  onRouteOrderingChange,
  route,
  coloredCountOnPage,
  isPreviewVisible,
  onToggleBoothPreview,
  onShowAllPreviews,
  onHideAllPreviews,
}: FloorMapCanvasProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [vx, vy, vw, vh] = page.viewBox;

  const [viewport, setViewport] = useState<Viewport>({
    x: 16,
    y: 16,
    scale: 1,
  });
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({
    w: 1000,
    h: 700,
  });
  const [isPanning, setIsPanning] = useState(false);
  const [hovered, setHovered] = useState<{
    booth: MapBooth;
    clientX: number;
    clientY: number;
  } | null>(null);
  const [lightboxItem, setLightboxItem] = useState<{
    booth: MapBooth;
    entry: BoothEntry;
    imageUrl: string;
  } | null>(null);

  const boothById = useMemo(() => {
    const map = new Map<string, MapBooth>();
    for (const b of page.booths) map.set(b.id, b);
    return map;
  }, [page.booths]);

  const computeFitViewport = useCallback((): Viewport => {
    const el = stageRef.current;
    if (!el) return { x: 16, y: 16, scale: 1 };
    const rect = el.getBoundingClientRect();
    setStageSize({ w: rect.width, h: rect.height });
    const padX = 24;
    const padTop = 64;
    const padBottom = 52;
    const availW = Math.max(120, rect.width - padX * 2);
    const availH = Math.max(120, rect.height - padTop - padBottom);
    const scale = Math.min(availW / vw, availH / vh);
    const x = (rect.width - vw * scale) / 2;
    const y = padTop + (availH - vh * scale) / 2;
    return { x, y, scale };
  }, [vw, vh]);

  useEffect(() => {
    setViewport(computeFitViewport());
  }, [page.id, computeFitViewport]);

  useEffect(() => {
    const onResize = () => {
      const el = stageRef.current;
      if (el) {
        const rect = el.getBoundingClientRect();
        setStageSize({ w: rect.width, h: rect.height });
      }
      setViewport((prev) => {
        const fit = computeFitViewport();
        return prev.scale <= fit.scale * 1.05 ? fit : prev;
      });
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [computeFitViewport]);

  const lastHandledFocusNonceRef = useRef<number>(-1);

  useEffect(() => {
    if (!focusRequest) return;
    if (focusRequest.nonce === lastHandledFocusNonceRef.current) return;
    const b = boothById.get(focusRequest.boothId);
    const el = stageRef.current;
    if (!b || !el) return;
    lastHandledFocusNonceRef.current = focusRequest.nonce;
    const rect = el.getBoundingClientRect();
    const [cx, cy] = boothCenter(b);
    const targetScale = Math.max(
      viewport.scale,
      Math.min(3.6, Math.max(2.2, (rect.width / vw) * 2.5)),
    );
    const localX = cx - vx;
    const localY = cy - vy;
    setViewport({
      scale: targetScale,
      x: rect.width / 2 - localX * targetScale,
      y: rect.height / 2 - localY * targetScale,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest?.nonce, focusRequest?.boothId, boothById, vx, vy, vw]);

  // Close lightbox on Escape
  useEffect(() => {
    if (!lightboxItem) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightboxItem(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightboxItem]);

  const dragRef = useRef<{
    active: boolean;
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  }>({
    active: false,
    pointerId: -1,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
    moved: false,
  });

  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{
    dist: number;
    scale: number;
    midX: number;
    midY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const zoomAt = useCallback(
    (clientX: number, clientY: number, factor: number) => {
      const el = stageRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const px = clientX - rect.left;
      const py = clientY - rect.top;
      setViewport((prev) => {
        const nextScale = Math.max(0.35, Math.min(8, prev.scale * factor));
        const ratio = nextScale / prev.scale;
        return {
          scale: nextScale,
          x: px - (px - prev.x) * ratio,
          y: py - (py - prev.y) * ratio,
        };
      });
    },
    [],
  );

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
      zoomAt(e.clientX, e.clientY, factor);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  useEffect(() => {
    const releasePointer = (e: PointerEvent) => {
      if (pointersRef.current.has(e.pointerId)) {
        pointersRef.current.delete(e.pointerId);
        if (pointersRef.current.size < 2) {
          pinchRef.current = null;
        }
      }
      if (dragRef.current.active && dragRef.current.pointerId === e.pointerId) {
        dragRef.current.active = false;
        setIsPanning(false);
      }
    };
    window.addEventListener("pointerup", releasePointer);
    window.addEventListener("pointercancel", releasePointer);
    return () => {
      window.removeEventListener("pointerup", releasePointer);
      window.removeEventListener("pointercancel", releasePointer);
    };
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if (
      (e.target as HTMLElement).closest(
        ".map-float-top, .map-float-bottom, .floating-preview-card, .lightbox-overlay",
      )
    ) {
      return;
    }

    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2) {
      const pts = [...pointersRef.current.values()];
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const rect = stageRef.current!.getBoundingClientRect();
      pinchRef.current = {
        dist: Math.max(1, dist),
        scale: viewport.scale,
        midX: (pts[0].x + pts[1].x) / 2 - rect.left,
        midY: (pts[0].y + pts[1].y) / 2 - rect.top,
        origX: viewport.x,
        origY: viewport.y,
      };
      dragRef.current.active = false;
      return;
    }

    dragRef.current = {
      active: true,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: viewport.x,
      origY: viewport.y,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (pointersRef.current.size === 2 && pinchRef.current) {
      const pts = [...pointersRef.current.values()];
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const pinch = pinchRef.current;
      const nextScale = Math.max(
        0.35,
        Math.min(8, pinch.scale * (dist / pinch.dist)),
      );
      const ratio = nextScale / pinch.scale;
      setViewport({
        scale: nextScale,
        x: pinch.midX - (pinch.midX - pinch.origX) * ratio,
        y: pinch.midY - (pinch.midY - pinch.origY) * ratio,
      });
      return;
    }

    if (dragRef.current.active && dragRef.current.pointerId === e.pointerId) {
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      if (Math.hypot(dx, dy) > 4) {
        dragRef.current.moved = true;
        setIsPanning(true);
        setHovered(null);
      }
      if (dragRef.current.moved) {
        setViewport((prev) => ({
          ...prev,
          x: dragRef.current.origX + dx,
          y: dragRef.current.origY + dy,
        }));
      }
      return;
    }

    if (e.pointerType === "mouse") {
      const target = (e.target as Element | null)?.closest?.("[data-booth-id]");
      const id = target?.getAttribute("data-booth-id");
      if (id) {
        const b = boothById.get(id);
        if (b) {
          setHovered({ booth: b, clientX: e.clientX, clientY: e.clientY });
          return;
        }
      }
      if (hovered) setHovered(null);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) {
      pinchRef.current = null;
    }

    if (dragRef.current.active && dragRef.current.pointerId === e.pointerId) {
      const wasDrag = dragRef.current.moved;
      dragRef.current.active = false;
      setIsPanning(false);

      if (!wasDrag) {
        const target = (e.target as Element | null)?.closest?.(
          "[data-booth-id]",
        );
        const id = target?.getAttribute("data-booth-id");
        if (id) {
          const b = boothById.get(id);
          if (b) onBoothClick(b);
        }
      }
    }
  };

  // Floating image previews on this hall sheet
  const pageImageItems = useMemo(() => {
    const items: {
      booth: MapBooth;
      entry: BoothEntry;
      imageUrl: string;
      center: [number, number];
    }[] = [];
    for (const entry of Object.values(entries)) {
      const imageUrl = entry.customImage || entry.snsThumbnailUrl;
      if (!imageUrl) continue;
      const booth = boothById.get(entry.boothId);
      if (!booth) continue;
      items.push({ booth, entry, imageUrl, center: boothCenter(booth) });
    }
    return items;
  }, [entries, boothById]);

  const visibleFloatingCards = useMemo(() => {
    const placed: {
      booth: MapBooth;
      entry: BoothEntry;
      imageUrl: string;
      anchorX: number;
      anchorY: number;
      cardX: number;
      cardY: number;
    }[] = [];

    const padMargin = 8;
    const overlaps = (x: number, y: number) =>
      placed.some(
        (p) =>
          Math.abs(p.cardX - x) < CARD_W + 6 &&
          Math.abs(p.cardY - y) < CARD_H + 6,
      );

    for (const item of pageImageItems) {
      if (!isPreviewVisible(item.booth.id)) continue;
      const anchorX = viewport.x + (item.center[0] - vx) * viewport.scale;
      const anchorY = viewport.y + (item.center[1] - vy) * viewport.scale;

      // Skip cards completely far off-screen for smooth panning performance
      if (
        anchorX < -160 ||
        anchorX > stageSize.w + 160 ||
        anchorY < -160 ||
        anchorY > stageSize.h + 160
      ) {
        continue;
      }

      // Candidate offsets around the booth (above-right, above-left, below-right, below-left, further out)
      const candidates: [number, number][] = [
        [anchorX + 16, anchorY - CARD_H - 14],
        [anchorX - CARD_W - 16, anchorY - CARD_H - 14],
        [anchorX + 16, anchorY + 14],
        [anchorX - CARD_W - 16, anchorY + 14],
        [anchorX - CARD_W / 2, anchorY - CARD_H - 22],
        [anchorX + CARD_W + 24, anchorY - CARD_H / 2],
        [anchorX - CARD_W * 2 - 24, anchorY - CARD_H / 2],
      ];

      let chosenX = candidates[0][0];
      let chosenY = candidates[0][1];
      for (const [cx, cy] of candidates) {
        const clampedX = Math.max(
          padMargin,
          Math.min(stageSize.w - CARD_W - padMargin, cx),
        );
        const clampedY = Math.max(58, Math.min(stageSize.h - CARD_H - 48, cy));
        if (!overlaps(clampedX, clampedY)) {
          chosenX = clampedX;
          chosenY = clampedY;
          break;
        }
      }

      placed.push({
        booth: item.booth,
        entry: item.entry,
        imageUrl: item.imageUrl,
        anchorX,
        anchorY,
        cardX: Math.max(
          padMargin,
          Math.min(stageSize.w - CARD_W - padMargin, chosenX),
        ),
        cardY: Math.max(58, Math.min(stageSize.h - CARD_H - 48, chosenY)),
      });
    }
    return placed;
  }, [pageImageItems, isPreviewVisible, viewport, vx, vy, stageSize]);

  const visibleCount = pageImageItems.filter((it) =>
    isPreviewVisible(it.booth.id),
  ).length;
  const hoveredEntry = hovered ? entries[hovered.booth.id] : undefined;
  const hoveredThumb =
    hoveredEntry?.customImage || hoveredEntry?.snsThumbnailUrl || "";

  const stageRect = stageRef.current?.getBoundingClientRect();
  const tooltipLeft =
    hovered && stageRect
      ? Math.min(
          stageRect.width - 252,
          Math.max(12, hovered.clientX - stageRect.left + 14),
        )
      : 0;
  const tooltipTop =
    hovered && stageRect
      ? Math.min(
          stageRect.height - 96,
          Math.max(12, hovered.clientY - stageRect.top + 14),
        )
      : 0;

  return (
    <div
      ref={stageRef}
      className={`map-stage ${isPanning ? "is-panning" : ""} ${paintBrush !== "select" ? "is-painting" : ""}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onPointerLeave={(e) => {
        setHovered(null);
        pointersRef.current.delete(e.pointerId);
        if (pointersRef.current.size < 2) {
          pinchRef.current = null;
        }
        if (dragRef.current.pointerId === e.pointerId) {
          dragRef.current.active = false;
          setIsPanning(false);
        }
      }}
    >
      {/* Top Floating Controls */}
      <div className="map-float-top">
        <div className="map-float-group">
          <div
            className="tool-bar"
            role="radiogroup"
            aria-label="クリック動作モード"
          >
            <button
              type="button"
              className={`paint-btn ${paintBrush === "select" ? "is-active" : ""}`}
              onClick={() => onPaintBrushChange("select")}
              title="クリックして詳細編集"
            >
              編集
            </button>
            {PRIORITY_LIST.map((color) => {
              const meta = PRIORITY_META[color];
              return (
                <button
                  key={color}
                  type="button"
                  className={`paint-btn ${paintBrush === color ? "is-active" : ""}`}
                  onClick={() => onPaintBrushChange(color)}
                  title={`ワンクリックで「${meta.label}」に塗る`}
                >
                  <span
                    className="color-dot"
                    style={{ background: meta.fill }}
                  />
                  {meta.shortLabel}
                </button>
              );
            })}
            <button
              type="button"
              className={`paint-btn ${paintBrush === "clear" ? "is-active" : ""}`}
              onClick={() => onPaintBrushChange("clear")}
              title="ワンクリックで色を消す"
            >
              消す
            </button>
          </div>
        </div>

        <div className="map-float-group">
          {/* Floating Image Previews Show All / Hide All Control */}
          <div
            className="tool-bar"
            role="group"
            aria-label="画像プレビュー窓表示"
          >
            <button
              type="button"
              className={`paint-btn ${visibleCount > 0 && visibleCount === pageImageItems.length ? "is-active" : ""}`}
              onClick={onShowAllPreviews}
              title="このホールの画像プレビューをすべて表示"
            >
              <Eye size={14} />
              <span>画像 全表示</span>
              {pageImageItems.length > 0 && (
                <span className="tabular">
                  ({visibleCount}/{pageImageItems.length})
                </span>
              )}
            </button>
            <button
              type="button"
              className={`paint-btn ${visibleCount === 0 && pageImageItems.length > 0 ? "is-active" : ""}`}
              onClick={onHideAllPreviews}
              title="画像プレビューをすべて非表示"
            >
              <EyeOff size={14} />
              <span>全非表示</span>
            </button>
          </div>

          {/* Walkable Shortest Route Control */}
          <div className="route-bar">
            <div className="route-bar-row">
              <button
                type="button"
                className={`route-toggle-btn ${routeEnabled ? "is-active" : ""}`}
                onClick={onRouteToggle}
              >
                <RouteIcon size={15} />
                最短ルート
              </button>

              {routeEnabled && (
                <>
                  <div
                    className="segmented"
                    role="group"
                    aria-label="ルート対象"
                  >
                    <button
                      type="button"
                      className={`segmented-item ${routeFilter === "unbought" ? "is-active" : ""}`}
                      onClick={() => onRouteFilterChange("unbought")}
                    >
                      未購入
                    </button>
                    <button
                      type="button"
                      className={`segmented-item ${routeFilter === "all_colored" ? "is-active" : ""}`}
                      onClick={() => onRouteFilterChange("all_colored")}
                    >
                      全色
                    </button>
                  </div>

                  <div className="segmented" role="group" aria-label="巡回順序">
                    <button
                      type="button"
                      className={`segmented-item ${routeOrdering === "shortest" ? "is-active" : ""}`}
                      onClick={() => onRouteOrderingChange("shortest")}
                    >
                      最短距離
                    </button>
                    <button
                      type="button"
                      className={`segmented-item ${routeOrdering === "priority" ? "is-active" : ""}`}
                      onClick={() => onRouteOrderingChange("priority")}
                    >
                      優先度順
                    </button>
                  </div>
                </>
              )}
            </div>

            {routeEnabled &&
              (route ? (
                <>
                  <div className="route-summary">
                    {route.stops.length}件を通路沿いに接続 · 目安 約
                    {route.metersEstimate}m
                  </div>
                  <div className="route-stops-strip">
                    {route.stops.map((s) => {
                      const meta = s.entry.color
                        ? PRIORITY_META[s.entry.color]
                        : null;
                      return (
                        <button
                          key={s.booth.id}
                          type="button"
                          className="route-stop-chip"
                          onClick={() => onRouteStopClick(s.booth)}
                          title={s.entry.circleName || s.booth.displayId}
                        >
                          <span
                            className="color-dot"
                            style={{ background: meta?.fill ?? "#1d4ed8" }}
                          />
                          <span className="tabular">{s.order}.</span>
                          <span>{s.booth.displayId}</span>
                        </button>
                      );
                    })}
                  </div>
                </>
              ) : (
                <div className="route-summary">
                  {coloredCountOnPage < 2
                    ? "このホールで2つ以上のブースに色を付けると最短ルートを表示します"
                    : "未購入（赤・黄・青）のブースが2件以上必要です"}
                </div>
              ))}
          </div>
        </div>
      </div>

      {/* True-vector SVG Floor Map (crisp at every zoom level up to 800%) */}
      <svg
        className="map-sheet-canvas"
        width="100%"
        height="100%"
        role="img"
        aria-label={`C109 ${page.name} フロアマップ`}
      >
        <g
          transform={`translate(${viewport.x - vx * viewport.scale}, ${viewport.y - vy * viewport.scale}) scale(${viewport.scale})`}
        >
          <rect
            x={vx}
            y={vy}
            width={vw}
            height={vh}
            rx={4}
            fill="#ffffff"
            stroke="#cbd5e1"
            strokeWidth={0.8}
          />
          <StaticArchitectureLayer page={page} day={day} />
          <BoothsLayer
            page={page}
            day={day}
            entries={entries}
            selectedBoothId={selectedBoothId}
          />
          {routeEnabled && route && <RouteOverlayLayer route={route} />}
        </g>
      </svg>

      {/* Screen-Space Floating Image Preview Cards & Leader Lines */}
      {visibleFloatingCards.length > 0 && (
        <div
          className="floating-previews-layer"
          aria-label="ブース画像プレビュー一覧"
        >
          <svg
            className="floating-leaders-svg"
            width={stageSize.w}
            height={stageSize.h}
          >
            {visibleFloatingCards.map((c) => {
              const borderCol = c.entry.color
                ? PRIORITY_META[c.entry.color].fill
                : "#4f46e5";
              const cardCx = c.cardX + CARD_W / 2;
              const cardCy = c.cardY + CARD_H / 2;
              return (
                <g key={`lead-${c.booth.id}`}>
                  <line
                    x1={c.anchorX}
                    y1={c.anchorY}
                    x2={cardCx}
                    y2={cardCy}
                    stroke="#ffffff"
                    strokeWidth={3.2}
                  />
                  <line
                    x1={c.anchorX}
                    y1={c.anchorY}
                    x2={cardCx}
                    y2={cardCy}
                    stroke={borderCol}
                    strokeWidth={1.6}
                  />
                  <circle
                    cx={c.anchorX}
                    cy={c.anchorY}
                    r={3.5}
                    fill={borderCol}
                    stroke="#ffffff"
                    strokeWidth={1.2}
                  />
                </g>
              );
            })}
          </svg>

          {visibleFloatingCards.map((c) => {
            const borderCol = c.entry.color
              ? PRIORITY_META[c.entry.color].fill
              : "#4f46e5";
            return (
              <div
                key={`card-${c.booth.id}`}
                className={`floating-preview-card ${selectedBoothId === c.booth.id ? "is-selected" : ""}`}
                style={{
                  left: c.cardX,
                  top: c.cardY,
                  borderTopColor: borderCol,
                }}
              >
                <div className="floating-preview-head">
                  <button
                    type="button"
                    className="floating-preview-code"
                    onClick={() => onRouteStopClick(c.booth)}
                    title={`${c.booth.displayId} を編集`}
                  >
                    {c.booth.displayId}
                    {c.entry.spaceSide}
                  </button>
                  <button
                    type="button"
                    className="floating-preview-icon"
                    aria-label={`${c.booth.displayId} の画像を拡大`}
                    title="画像を拡大表示"
                    onClick={() =>
                      setLightboxItem({
                        booth: c.booth,
                        entry: c.entry,
                        imageUrl: c.imageUrl,
                      })
                    }
                  >
                    <Maximize2 size={11} />
                  </button>
                  <button
                    type="button"
                    className="floating-preview-icon"
                    aria-label={`${c.booth.displayId} のプレビュー窓を隠す`}
                    title="この窓を非表示"
                    onClick={() => onToggleBoothPreview(c.booth.id)}
                  >
                    <X size={12} />
                  </button>
                </div>
                <button
                  type="button"
                  className="floating-preview-img-btn"
                  onClick={() => onRouteStopClick(c.booth)}
                  title={c.entry.circleName || c.booth.displayId}
                >
                  <img
                    src={c.imageUrl}
                    alt={c.entry.circleName || c.booth.displayId}
                    className="floating-preview-img"
                    loading="lazy"
                  />
                </button>
                <div className="floating-preview-name">
                  {c.entry.circleName || c.booth.hall}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Hover Preview Popover (hidden when booth already shows a floating card) */}
      {hovered && !(hoveredThumb && isPreviewVisible(hovered.booth.id)) && (
        <div
          className="map-tooltip"
          style={{ left: tooltipLeft, top: tooltipTop }}
        >
          {hoveredThumb && (
            <img src={hoveredThumb} alt="" className="map-tooltip-thumb" />
          )}
          <div className="map-tooltip-body">
            <div className="map-tooltip-title">
              {hoveredEntry?.color && (
                <span
                  className="color-dot"
                  style={{ background: PRIORITY_META[hoveredEntry.color].fill }}
                />
              )}
              <span className="tabular">
                {hovered.booth.displayId}
                {hoveredEntry?.spaceSide ?? ""}
              </span>
              <span
                style={{
                  fontSize: "0.75rem",
                  color: "#94a3b8",
                  fontWeight: 500,
                }}
              >
                {hovered.booth.hall}
                {hovered.booth.isWall ? " 壁" : ""}
              </span>
            </div>
            <div className="map-tooltip-circle">
              {hoveredEntry?.circleName ||
                (hoveredEntry?.color
                  ? PRIORITY_META[hoveredEntry.color].label
                  : "クリックして登録")}
            </div>
          </div>
        </div>
      )}

      {/* Full-size Image Lightbox */}
      {lightboxItem && (
        <div
          className="lightbox-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="お品書き画像拡大表示"
          onClick={(e) => {
            if (e.target === e.currentTarget) setLightboxItem(null);
          }}
        >
          <div className="lightbox-card">
            <div className="panel-header">
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  minWidth: 0,
                }}
              >
                {lightboxItem.entry.color && (
                  <span
                    className="color-dot"
                    style={{
                      background: PRIORITY_META[lightboxItem.entry.color].fill,
                    }}
                  />
                )}
                <h2 className="panel-title">
                  <span className="tabular">
                    {lightboxItem.booth.displayId}
                    {lightboxItem.entry.spaceSide}
                  </span>
                  <span className="panel-subtitle">
                    {lightboxItem.entry.circleName || lightboxItem.booth.hall}
                  </span>
                </h2>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                {lightboxItem.entry.snsUrl &&
                  isSafeHttpUrl(lightboxItem.entry.snsUrl) && (
                    <a
                      href={lightboxItem.entry.snsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="subtle-btn"
                      style={{ textDecoration: "none" }}
                    >
                      <ExternalLink size={14} />
                      SNS
                    </a>
                  )}
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setLightboxItem(null)}
                  aria-label="閉じる"
                >
                  <X size={18} />
                </button>
              </div>
            </div>
            <div className="lightbox-img-wrap">
              <img
                src={lightboxItem.imageUrl}
                alt={
                  lightboxItem.entry.circleName || lightboxItem.booth.displayId
                }
                className="lightbox-img"
              />
            </div>
            {lightboxItem.entry.memo && (
              <div className="lightbox-memo">{lightboxItem.entry.memo}</div>
            )}
          </div>
        </div>
      )}

      {/* Bottom Floating Legend & Zoom */}
      <div className="map-float-bottom">
        <div className="legend-strip" aria-label="優先度カラー凡例">
          {PRIORITY_LIST.map((color) => {
            const meta = PRIORITY_META[color];
            return (
              <span key={color} className="legend-item">
                <span className="color-dot" style={{ background: meta.fill }} />
                {meta.label}
              </span>
            );
          })}
        </div>

        <div className="zoom-controls">
          <button
            type="button"
            className="zoom-btn"
            aria-label="縮小"
            onClick={() => {
              const rect = stageRef.current?.getBoundingClientRect();
              if (rect)
                zoomAt(
                  rect.left + rect.width / 2,
                  rect.top + rect.height / 2,
                  1 / 1.25,
                );
            }}
          >
            <Minus size={15} />
          </button>
          <button
            type="button"
            className="zoom-btn"
            aria-label="全体表示にリセット"
            onClick={() => setViewport(computeFitViewport())}
            title="全体表示に戻す"
          >
            <RotateCcw size={13} style={{ marginRight: 4 }} />
            {Math.round(viewport.scale * 100)}%
          </button>
          <button
            type="button"
            className="zoom-btn"
            aria-label="拡大"
            onClick={() => {
              const rect = stageRef.current?.getBoundingClientRect();
              if (rect)
                zoomAt(
                  rect.left + rect.width / 2,
                  rect.top + rect.height / 2,
                  1.25,
                );
            }}
          >
            <Plus size={15} />
          </button>
        </div>
      </div>
    </div>
  );
}
