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
  Maximize2,
  Minimize,
  Minus,
  Paintbrush,
  Plus,
  RotateCcw,
  Route as RouteIcon,
  X,
} from "lucide-react";
import { isPreviewEligibleColor } from "../lib/eventHelpers";
import {
  clearStaticSheetCaches,
  drawFloorMap,
  getPageCache,
} from "../lib/mapCanvasRenderer";
import { hitTestBooth } from "../lib/mapHitTest";
import { isShutterMaeBooth } from "../lib/shutterBooths";
import {
  PRIORITY_LIST,
  PRIORITY_META,
  type BoothEntry,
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
  onOpenDetail: (booth: MapBooth) => void;
  onRouteStopClick: (booth: MapBooth) => void;
  onEditBooth: (booth: MapBooth) => void;
  onOpenLightbox: (item: {
    booth: MapBooth;
    entry: BoothEntry;
    imageUrl: string;
  }) => void;
  onOpenQuickAdd: () => void;
  isFullscreen: boolean;
  onExitFullscreen: () => void;
  routeEnabled: boolean;
  onRouteToggle: () => void;
  routeFilter: RouteFilter;
  onRouteFilterChange: (f: RouteFilter) => void;
  routeOrdering: RouteOrdering;
  onRouteOrderingChange: (o: RouteOrdering) => void;
  excludeShutterMae: boolean;
  onExcludeShutterMaeToggle: () => void;
  excludedShutterOnPage: number;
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

const LONG_PRESS_MS = 420;

function getFloatingCardMetrics(isFullscreen: boolean) {
  const winW = typeof window !== "undefined" ? window.innerWidth : 1280;
  if (winW < 768) {
    return {
      w: 156,
      h: 196,
      topSafe: isFullscreen ? 54 : 10,
      bottomSafe: isFullscreen ? 12 : 72,
      padMargin: 8,
    };
  }
  if (winW < 1024) {
    return {
      w: 144,
      h: 180,
      topSafe: isFullscreen ? 54 : 10,
      bottomSafe: isFullscreen ? 12 : 72,
      padMargin: 10,
    };
  }
  return {
    w: 136,
    h: 168,
    topSafe: isFullscreen ? 54 : 60,
    bottomSafe: isFullscreen ? 50 : 52,
    padMargin: 10,
  };
}

export function FloorMapCanvas({
  page,
  day,
  entries,
  selectedBoothId,
  focusRequest,
  paintBrush,
  onPaintBrushChange,
  onBoothClick,
  onOpenDetail,
  onRouteStopClick,
  onEditBooth,
  onOpenLightbox,
  onOpenQuickAdd,
  isFullscreen,
  onExitFullscreen,
  routeEnabled,
  onRouteToggle,
  routeFilter,
  onRouteFilterChange,
  routeOrdering,
  onRouteOrderingChange,
  excludeShutterMae,
  onExcludeShutterMaeToggle,
  excludedShutterOnPage,
  route,
  coloredCountOnPage,
  isPreviewVisible,
  onToggleBoothPreview,
  onShowAllPreviews,
  onHideAllPreviews,
}: FloorMapCanvasProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const zoomTextRef = useRef<HTMLSpanElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);

  const cardElsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const leaderBgElsRef = useRef<Map<string, SVGLineElement>>(new Map());
  const leaderFgElsRef = useRef<Map<string, SVGLineElement>>(new Map());
  const leaderDotElsRef = useRef<Map<string, SVGCircleElement>>(new Map());
  const leadersSvgRef = useRef<SVGSVGElement | null>(null);

  const [vx, vy, vw, vh] = page.viewBox;
  const pageCache = useMemo(() => getPageCache(page), [page]);

  const viewportRef = useRef<Viewport>({ x: 16, y: 16, scale: 1 });
  const stageSizeRef = useRef<{ w: number; h: number }>({ w: 1000, h: 700 });
  const hoveredBoothIdRef = useRef<string | null>(null);
  const lastTooltipPosRef = useRef<{ x: number; y: number }>({ x: 16, y: 16 });
  const rafIdRef = useRef<number | null>(null);

  const [isPanning, setIsPanning] = useState(false);
  const [mobilePaintOpen, setMobilePaintOpen] = useState(false);
  const [frontPreviewId, setFrontPreviewId] = useState<string | null>(null);
  const [hoveredBooth, setHoveredBooth] = useState<MapBooth | null>(null);

  const pageImageItems = useMemo(() => {
    const items: {
      booth: MapBooth;
      entry: BoothEntry;
      imageUrl: string;
      cx: number;
      cy: number;
    }[] = [];
    for (const entry of Object.values(entries)) {
      if (!isPreviewEligibleColor(entry.color)) continue;
      const imageUrl = entry.customImage || entry.snsThumbnailUrl;
      if (!imageUrl) continue;
      const idx = pageCache.indexById.get(entry.boothId);
      if (idx === undefined) continue;
      items.push({
        booth: page.booths[idx],
        entry,
        imageUrl,
        cx: pageCache.cx[idx],
        cy: pageCache.cy[idx],
      });
    }
    return items;
  }, [entries, pageCache, page.booths]);

  const visiblePreviewItems = useMemo(
    () => pageImageItems.filter((it) => isPreviewVisible(it.booth.id)),
    [pageImageItems, isPreviewVisible],
  );

  const renderStateRef = useRef({
    page,
    pageCache,
    day,
    entries,
    selectedBoothId,
    isFullscreen,
    routeEnabled,
    route,
    visiblePreviewItems,
  });
  renderStateRef.current = {
    page,
    pageCache,
    day,
    entries,
    selectedBoothId,
    isFullscreen,
    routeEnabled,
    route,
    visiblePreviewItems,
  };

  /** Reposition floating preview cards & leader lines directly via DOM transforms (0 React renders) */
  const syncFloatingCardsDom = useCallback(() => {
    const { visiblePreviewItems: items, page: p } = renderStateRef.current;
    const [pvx, pvy] = p.viewBox;
    const vp = viewportRef.current;
    const { w: stageW, h: stageH } = stageSizeRef.current;

    if (leadersSvgRef.current) {
      leadersSvgRef.current.setAttribute("width", String(stageW));
      leadersSvgRef.current.setAttribute("height", String(stageH));
    }

    if (items.length === 0) return;

    const {
      w: cardW,
      h: cardH,
      topSafe,
      bottomSafe,
      padMargin,
    } = getFloatingCardMetrics(renderStateRef.current.isFullscreen);
    const placed: { x: number; y: number }[] = [];
    const maxY = Math.max(topSafe, stageH - cardH - bottomSafe);
    const maxX = Math.max(padMargin, stageW - cardW - padMargin);
    const overlaps = (x: number, y: number) =>
      placed.some(
        (q) => Math.abs(q.x - x) < cardW + 8 && Math.abs(q.y - y) < cardH + 8,
      );

    for (const item of items) {
      const id = item.booth.id;
      const cardEl = cardElsRef.current.get(id);
      const bgLine = leaderBgElsRef.current.get(id);
      const fgLine = leaderFgElsRef.current.get(id);
      const dotEl = leaderDotElsRef.current.get(id);
      if (!cardEl) continue;

      const anchorX = vp.x + (item.cx - pvx) * vp.scale;
      const anchorY = vp.y + (item.cy - pvy) * vp.scale;

      if (
        anchorX < -200 ||
        anchorX > stageW + 200 ||
        anchorY < -200 ||
        anchorY > stageH + 200
      ) {
        cardEl.style.display = "none";
        if (bgLine) bgLine.style.display = "none";
        if (fgLine) fgLine.style.display = "none";
        if (dotEl) dotEl.style.display = "none";
        continue;
      }

      const candidates: [number, number][] = [
        [anchorX + 16, anchorY - cardH - 14],
        [anchorX - cardW - 16, anchorY - cardH - 14],
        [anchorX + 16, anchorY + 14],
        [anchorX - cardW - 16, anchorY + 14],
        [anchorX - cardW / 2, anchorY - cardH - 22],
        [anchorX + cardW + 24, anchorY - cardH / 2],
        [anchorX - cardW * 2 - 24, anchorY - cardH / 2],
      ];

      let chosenX = candidates[0][0];
      let chosenY = candidates[0][1];
      for (const [cx, cy] of candidates) {
        const clampedX = Math.max(padMargin, Math.min(maxX, cx));
        const clampedY = Math.max(topSafe, Math.min(maxY, cy));
        if (!overlaps(clampedX, clampedY)) {
          chosenX = clampedX;
          chosenY = clampedY;
          break;
        }
      }

      const finalX = Math.max(padMargin, Math.min(maxX, chosenX));
      const finalY = Math.max(topSafe, Math.min(maxY, chosenY));
      placed.push({ x: finalX, y: finalY });

      cardEl.style.display = "";
      cardEl.style.transform = `translate3d(${finalX}px, ${finalY}px, 0)`;

      const cardCx = finalX + cardW / 2;
      const cardCy = finalY + cardH / 2;
      if (bgLine) {
        bgLine.style.display = "";
        bgLine.setAttribute("x1", String(anchorX));
        bgLine.setAttribute("y1", String(anchorY));
        bgLine.setAttribute("x2", String(cardCx));
        bgLine.setAttribute("y2", String(cardCy));
      }
      if (fgLine) {
        fgLine.style.display = "";
        fgLine.setAttribute("x1", String(anchorX));
        fgLine.setAttribute("y1", String(anchorY));
        fgLine.setAttribute("x2", String(cardCx));
        fgLine.setAttribute("y2", String(cardCy));
      }
      if (dotEl) {
        dotEl.style.display = "";
        dotEl.setAttribute("cx", String(anchorX));
        dotEl.setAttribute("cy", String(anchorY));
      }
    }
  }, []);

  const drawNow = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const { w: stageW, h: stageH } = stageSizeRef.current;
    const {
      page: p,
      pageCache: cache,
      day: curDay,
      entries: curEntries,
      selectedBoothId: curSelected,
      routeEnabled: isRouteOn,
      route: curRoute,
    } = renderStateRef.current;
    const vp = viewportRef.current;

    if (zoomTextRef.current) {
      zoomTextRef.current.textContent = `${Math.round(vp.scale * 100)}%`;
    }

    drawFloorMap({
      canvas,
      stageW,
      stageH,
      page: p,
      cache,
      day: curDay,
      entries: curEntries,
      selectedBoothId: curSelected,
      hoveredBoothId: hoveredBoothIdRef.current,
      viewportX: vp.x,
      viewportY: vp.y,
      scale: vp.scale,
      routeEnabled: isRouteOn,
      route: curRoute,
    });

    syncFloatingCardsDom();
  }, [syncFloatingCardsDom]);

  const scheduleDraw = useCallback(() => {
    if (rafIdRef.current !== null) return;
    rafIdRef.current = window.requestAnimationFrame(() => {
      rafIdRef.current = null;
      drawNow();
    });
  }, [drawNow]);

  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null)
        window.cancelAnimationFrame(rafIdRef.current);
    };
  }, []);

  // Re-bake static canvas once web fonts finish loading so Noto Sans JP & Inter render crisply
  useEffect(() => {
    if (typeof document === "undefined" || !document.fonts?.ready) return;
    let active = true;
    void document.fonts.ready.then(() => {
      if (!active) return;
      clearStaticSheetCaches(renderStateRef.current.page);
      scheduleDraw();
    });
    return () => {
      active = false;
    };
  }, [page, scheduleDraw]);

  const computeFitViewport = useCallback((): Viewport => {
    const el = stageRef.current;
    if (!el) return { x: 16, y: 16, scale: 1 };
    const rect = el.getBoundingClientRect();
    stageSizeRef.current = { w: rect.width, h: rect.height };
    const fs = renderStateRef.current.isFullscreen;
    const isCompact = typeof window !== "undefined" && window.innerWidth < 1024;
    const padX = fs || isCompact ? 10 : 24;
    const padTop = fs ? 12 : isCompact ? 10 : 64;
    const padBottom = fs ? 14 : isCompact ? 68 : 52;
    const availW = Math.max(120, rect.width - padX * 2);
    const availH = Math.max(120, rect.height - padTop - padBottom);
    const scale = Math.min(availW / vw, availH / vh);
    const x = (rect.width - vw * scale) / 2;
    const y = padTop + (availH - vh * scale) / 2;
    return { x, y, scale };
  }, [vw, vh]);

  useEffect(() => {
    viewportRef.current = computeFitViewport();
    hoveredBoothIdRef.current = null;
    setHoveredBooth(null);
    scheduleDraw();
  }, [page.id, computeFitViewport, scheduleDraw]);

  useEffect(() => {
    scheduleDraw();
  }, [
    page,
    day,
    entries,
    selectedBoothId,
    isFullscreen,
    routeEnabled,
    route,
    visiblePreviewItems,
    scheduleDraw,
  ]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const handleResize = () => {
      const rect = el.getBoundingClientRect();
      const prevFit = Math.min(
        Math.max(120, stageSizeRef.current.w) / vw,
        Math.max(120, stageSizeRef.current.h) / vh,
      );
      stageSizeRef.current = { w: rect.width, h: rect.height };
      if (viewportRef.current.scale <= prevFit * 1.06) {
        viewportRef.current = computeFitViewport();
      }
      scheduleDraw();
    };

    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(handleResize);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [computeFitViewport, scheduleDraw, vw, vh]);

  const lastHandledFocusNonceRef = useRef<number>(-1);
  useEffect(() => {
    if (!focusRequest) return;
    if (focusRequest.nonce === lastHandledFocusNonceRef.current) return;
    const idx = pageCache.indexById.get(focusRequest.boothId);
    const el = stageRef.current;
    if (idx === undefined || !el) return;
    lastHandledFocusNonceRef.current = focusRequest.nonce;
    const rect = el.getBoundingClientRect();
    stageSizeRef.current = { w: rect.width, h: rect.height };
    const targetScale = Math.max(
      viewportRef.current.scale,
      Math.min(3.6, Math.max(2.2, (rect.width / vw) * 2.5)),
    );
    const localX = pageCache.cx[idx] - vx;
    const localY = pageCache.cy[idx] - vy;
    const isCompact = typeof window !== "undefined" && window.innerWidth < 1024;
    viewportRef.current = {
      scale: targetScale,
      x: rect.width / 2 - localX * targetScale,
      y: (rect.height - (isCompact ? 56 : 0)) / 2 - localY * targetScale,
    };
    scheduleDraw();
  }, [focusRequest, pageCache, vx, vy, vw, scheduleDraw]);

  const dragRef = useRef<{
    active: boolean;
    pointerId: number;
    pointerType: string;
    startTime: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
    longPressed: boolean;
  }>({
    active: false,
    pointerId: -1,
    pointerType: "mouse",
    startTime: 0,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
    moved: false,
    longPressed: false,
  });

  const longPressTimerRef = useRef<number | null>(null);
  const clearLongPress = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearLongPress, [clearLongPress, page.id]);

  // Prevent trailing browser click events after canvas pointerup / long-press from
  // hitting newly mounted overlays (e.g. BoothEditor's preview button on touchscreens)
  const ghostClickCleanupRef = useRef<(() => void) | null>(null);
  const suppressNextGhostClick = useCallback(() => {
    ghostClickCleanupRef.current?.();
    const blockClick = (ev: MouseEvent) => {
      ev.preventDefault();
      ev.stopPropagation();
      cleanup();
    };
    const cancelOnNextPointer = () => cleanup();
    const timer = window.setTimeout(() => cleanup(), 450);
    const cleanup = () => {
      window.clearTimeout(timer);
      window.removeEventListener("click", blockClick, true);
      window.removeEventListener("pointerdown", cancelOnNextPointer, true);
      if (ghostClickCleanupRef.current === cleanup) {
        ghostClickCleanupRef.current = null;
      }
    };
    window.addEventListener("click", blockClick, true);
    window.addEventListener("pointerdown", cancelOnNextPointer, true);
    ghostClickCleanupRef.current = cleanup;
  }, []);

  useEffect(() => () => ghostClickCleanupRef.current?.(), []);

  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{
    dist: number;
    scale: number;
    midX: number;
    midY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const clientToWorld = useCallback(
    (clientX: number, clientY: number): [number, number] => {
      const el = stageRef.current;
      if (!el) return [0, 0];
      const rect = el.getBoundingClientRect();
      const vp = viewportRef.current;
      return [
        (clientX - rect.left - vp.x) / vp.scale + vx,
        (clientY - rect.top - vp.y) / vp.scale + vy,
      ];
    },
    [vx, vy],
  );

  const zoomAt = useCallback(
    (clientX: number, clientY: number, factor: number) => {
      const el = stageRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const px = clientX - rect.left;
      const py = clientY - rect.top;
      const prev = viewportRef.current;
      const nextScale = Math.max(0.35, Math.min(8, prev.scale * factor));
      const ratio = nextScale / prev.scale;
      viewportRef.current = {
        scale: nextScale,
        x: px - (px - prev.x) * ratio,
        y: py - (py - prev.y) * ratio,
      };
      scheduleDraw();
    },
    [scheduleDraw],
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
      if (dragRef.current.pointerId === e.pointerId) {
        clearLongPress();
        if (dragRef.current.active) {
          dragRef.current.active = false;
          setIsPanning(false);
        }
      }
    };
    window.addEventListener("pointerup", releasePointer);
    window.addEventListener("pointercancel", releasePointer);
    return () => {
      window.removeEventListener("pointerup", releasePointer);
      window.removeEventListener("pointercancel", releasePointer);
    };
  }, [clearLongPress]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if (
      (e.target as HTMLElement).closest(
        ".map-float-top, .map-float-bottom, .mobile-bottom-dock, .mobile-paint-pill, .fullscreen-hud, .floating-preview-card, .lightbox-overlay",
      )
    ) {
      return;
    }

    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2) {
      clearLongPress();
      const pts = [...pointersRef.current.values()];
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const rect = stageRef.current!.getBoundingClientRect();
      const vp = viewportRef.current;
      pinchRef.current = {
        dist: Math.max(1, dist),
        scale: vp.scale,
        midX: (pts[0].x + pts[1].x) / 2 - rect.left,
        midY: (pts[0].y + pts[1].y) / 2 - rect.top,
        origX: vp.x,
        origY: vp.y,
      };
      dragRef.current.active = false;
      return;
    }

    clearLongPress();
    const vp = viewportRef.current;
    dragRef.current = {
      active: true,
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      startTime: performance.now(),
      startX: e.clientX,
      startY: e.clientY,
      origX: vp.x,
      origY: vp.y,
      moved: false,
      longPressed: false,
    };

    // Long-press on an already-filled booth opens the detail/input editor
    const [wx, wy] = clientToWorld(e.clientX, e.clientY);
    const hit = hitTestBooth(pageCache.spatialIndex, wx, wy);
    if (hit) {
      const entry = renderStateRef.current.entries[hit.id];
      if (entry) {
        const pointerId = e.pointerId;
        longPressTimerRef.current = window.setTimeout(() => {
          longPressTimerRef.current = null;
          if (
            !dragRef.current.active ||
            dragRef.current.pointerId !== pointerId ||
            dragRef.current.moved
          ) {
            return;
          }
          const latestEntry = renderStateRef.current.entries[hit.id];
          if (!latestEntry) return;
          dragRef.current.longPressed = true;
          dragRef.current.active = false;
          setIsPanning(false);
          if (typeof navigator !== "undefined" && navigator.vibrate) {
            navigator.vibrate(12);
          }
          suppressNextGhostClick();
          onOpenDetail(hit);
        }, LONG_PRESS_MS);
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (pointersRef.current.size === 2 && pinchRef.current) {
      clearLongPress();
      const pts = [...pointersRef.current.values()];
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const pinch = pinchRef.current;
      const nextScale = Math.max(
        0.35,
        Math.min(8, pinch.scale * (dist / pinch.dist)),
      );
      const ratio = nextScale / pinch.scale;
      viewportRef.current = {
        scale: nextScale,
        x: pinch.midX - (pinch.midX - pinch.origX) * ratio,
        y: pinch.midY - (pinch.midY - pinch.origY) * ratio,
      };
      scheduleDraw();
      return;
    }

    if (dragRef.current.active && dragRef.current.pointerId === e.pointerId) {
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      const moveThreshold = dragRef.current.pointerType === "touch" ? 8 : 5;
      if (!dragRef.current.moved && Math.hypot(dx, dy) > moveThreshold) {
        clearLongPress();
        dragRef.current.moved = true;
        setIsPanning(true);
        if (hoveredBoothIdRef.current !== null) {
          hoveredBoothIdRef.current = null;
          setHoveredBooth(null);
        }
      }
      if (dragRef.current.moved) {
        viewportRef.current = {
          scale: viewportRef.current.scale,
          x: dragRef.current.origX + dx,
          y: dragRef.current.origY + dy,
        };
        scheduleDraw();
      }
      return;
    }

    if (e.pointerType === "mouse") {
      const [wx, wy] = clientToWorld(e.clientX, e.clientY);
      const hit = hitTestBooth(pageCache.spatialIndex, wx, wy);
      const nextId = hit?.id ?? null;

      if (hit && stageRef.current) {
        const rect = stageRef.current.getBoundingClientRect();
        const tx = Math.min(
          rect.width - 252,
          Math.max(12, e.clientX - rect.left + 14),
        );
        const ty = Math.min(
          rect.height - 96,
          Math.max(12, e.clientY - rect.top + 14),
        );
        lastTooltipPosRef.current = { x: tx, y: ty };
        if (tooltipRef.current) {
          tooltipRef.current.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
        }
      }

      if (nextId !== hoveredBoothIdRef.current) {
        hoveredBoothIdRef.current = nextId;
        setHoveredBooth(hit);
        scheduleDraw();
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) {
      pinchRef.current = null;
    }

    if (dragRef.current.pointerId === e.pointerId) {
      clearLongPress();
      const wasLongPress = dragRef.current.longPressed;
      dragRef.current.longPressed = false;
      if (wasLongPress) {
        suppressNextGhostClick();
      }
      if (dragRef.current.active) {
        const wasDrag = dragRef.current.moved;
        const heldMs = performance.now() - dragRef.current.startTime;
        dragRef.current.active = false;
        setIsPanning(false);

        if (!wasDrag && !wasLongPress && heldMs < LONG_PRESS_MS) {
          const [wx, wy] = clientToWorld(e.clientX, e.clientY);
          const hit = hitTestBooth(pageCache.spatialIndex, wx, wy);
          if (hit) {
            suppressNextGhostClick();
            const existingEntry = renderStateRef.current.entries[hit.id];
            if (paintBrush === "select" && existingEntry) {
              // Short press on an already-filled booth opens the preview modal
              onOpenLightbox({
                booth: hit,
                entry: existingEntry,
                imageUrl:
                  existingEntry.customImage ||
                  existingEntry.snsThumbnailUrl ||
                  "",
              });
            } else {
              onBoothClick(hit);
            }
          }
        }
      }
    }
  };

  const hoveredEntry = hoveredBooth ? entries[hoveredBooth.id] : undefined;
  const hoveredThumb =
    hoveredEntry?.customImage || hoveredEntry?.snsThumbnailUrl || "";
  const showTooltip = Boolean(
    hoveredBooth &&
    !(
      hoveredThumb &&
      isPreviewEligibleColor(hoveredEntry?.color ?? null) &&
      isPreviewVisible(hoveredBooth.id)
    ),
  );

  return (
    <div
      ref={stageRef}
      className={`map-stage ${isPanning ? "is-panning" : ""} ${paintBrush !== "select" ? "is-painting" : ""}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onContextMenu={(e) => e.preventDefault()}
      onPointerLeave={(e) => {
        clearLongPress();
        if (hoveredBoothIdRef.current !== null) {
          hoveredBoothIdRef.current = null;
          setHoveredBooth(null);
          scheduleDraw();
        }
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
      {/* Minimal Corner HUD in Fullscreen Mode */}
      {isFullscreen && (
        <div className="fullscreen-hud" role="toolbar" aria-label="全画面操作">
          {pageImageItems.length > 0 && (
            <button
              type="button"
              className={`fullscreen-hud-btn ${visiblePreviewItems.length > 0 ? "is-active" : ""}`}
              onClick={() => {
                if (visiblePreviewItems.length > 0) onHideAllPreviews();
                else onShowAllPreviews();
              }}
              title="画像プレビュー表示切替"
              aria-label="画像プレビュー表示切替"
            >
              {visiblePreviewItems.length > 0 ? (
                <Eye size={15} />
              ) : (
                <EyeOff size={15} />
              )}
              <span className="tabular">
                {visiblePreviewItems.length}/{pageImageItems.length}
              </span>
            </button>
          )}
          <button
            type="button"
            className="fullscreen-hud-btn"
            onClick={() => {
              viewportRef.current = computeFitViewport();
              scheduleDraw();
            }}
            title="全体表示に戻す"
            aria-label="全体表示にリセット"
          >
            <RotateCcw size={15} />
            <span>全体</span>
          </button>
          <button
            type="button"
            className="fullscreen-hud-btn is-exit"
            onClick={onExitFullscreen}
            title="全画面モードを終了 (Esc)"
            aria-label="全画面モードを終了"
          >
            <Minimize size={15} />
            <span>終了</span>
          </button>
        </div>
      )}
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
          <div
            className="tool-bar"
            role="group"
            aria-label="画像プレビュー窓表示"
          >
            <button
              type="button"
              className={`paint-btn ${visiblePreviewItems.length > 0 && visiblePreviewItems.length === pageImageItems.length ? "is-active" : ""}`}
              onClick={onShowAllPreviews}
              title="このホールの画像プレビューをすべて表示"
            >
              <Eye size={14} />
              <span>画像 全表示</span>
              {pageImageItems.length > 0 && (
                <span className="tabular">
                  ({visiblePreviewItems.length}/{pageImageItems.length})
                </span>
              )}
            </button>
            <button
              type="button"
              className={`paint-btn ${visiblePreviewItems.length === 0 && pageImageItems.length > 0 ? "is-active" : ""}`}
              onClick={onHideAllPreviews}
              title="画像プレビューをすべて非表示"
            >
              <EyeOff size={14} />
              <span>全非表示</span>
            </button>
          </div>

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

                  <button
                    type="button"
                    className={`route-shutter-btn ${excludeShutterMae ? "is-active" : ""}`}
                    aria-pressed={excludeShutterMae}
                    onClick={onExcludeShutterMaeToggle}
                    title="屋外待機となる大型搬入シャッター前サークルをルート計算から除外します"
                  >
                    シャッター前除外
                  </button>
                </>
              )}
            </div>

            {routeEnabled &&
              (route ? (
                <>
                  <div className="route-summary">
                    {route.stops.length}件を通路沿いに接続 · 目安 約
                    {route.metersEstimate}m
                    {route.excludedShutterCount > 0 &&
                      `（シャッター前 ${route.excludedShutterCount}件除外）`}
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
                    : excludeShutterMae && excludedShutterOnPage > 0
                      ? `シャッター前（${excludedShutterOnPage}件）を除外中のため、屋内対象が2件未満です`
                      : "未購入（赤・黄・青）のブースが2件以上必要です"}
                </div>
              ))}
          </div>
        </div>
      </div>

      {/* Mobile Active Paint-Mode Banner (1-tap exit when tray is collapsed) */}
      {paintBrush !== "select" && !mobilePaintOpen && (
        <div className="mobile-paint-pill" role="status">
          {paintBrush !== "clear" ? (
            <span
              className="color-dot"
              style={{ background: PRIORITY_META[paintBrush].fill }}
            />
          ) : (
            <Paintbrush size={13} />
          )}
          <span>
            {paintBrush === "clear"
              ? "色消しモード中"
              : `${PRIORITY_META[paintBrush].shortLabel} 塗りモード中`}
          </span>
          <button
            type="button"
            className="mobile-paint-pill-exit"
            onClick={() => onPaintBrushChange("select")}
          >
            解除
          </button>
        </div>
      )}

      {/* Hybrid HiDPI 2D Canvas Floor Map */}
      <canvas
        ref={canvasRef}
        className="map-sheet-canvas"
        role="img"
        aria-label={`C109 ${page.name} フロアマップ`}
      />

      {/* Screen-Space Floating Image Preview Cards */}
      {visiblePreviewItems.length > 0 && (
        <div
          className="floating-previews-layer"
          aria-label="ブース画像プレビュー一覧"
        >
          <svg ref={leadersSvgRef} className="floating-leaders-svg">
            {visiblePreviewItems.map((item) => {
              const id = item.booth.id;
              const borderCol = item.entry.color
                ? PRIORITY_META[item.entry.color].fill
                : "#4f46e5";
              return (
                <g key={`lead-${id}`}>
                  <line
                    ref={(el) => {
                      if (el) leaderBgElsRef.current.set(id, el);
                      else leaderBgElsRef.current.delete(id);
                    }}
                    stroke="#ffffff"
                    strokeWidth={3.2}
                  />
                  <line
                    ref={(el) => {
                      if (el) leaderFgElsRef.current.set(id, el);
                      else leaderFgElsRef.current.delete(id);
                    }}
                    stroke={borderCol}
                    strokeWidth={1.6}
                  />
                  <circle
                    ref={(el) => {
                      if (el) leaderDotElsRef.current.set(id, el);
                      else leaderDotElsRef.current.delete(id);
                    }}
                    r={3.5}
                    fill={borderCol}
                    stroke="#ffffff"
                    strokeWidth={1.2}
                  />
                </g>
              );
            })}
          </svg>

          {visiblePreviewItems.map((item) => {
            const id = item.booth.id;
            const borderCol = item.entry.color
              ? PRIORITY_META[item.entry.color].fill
              : "#4f46e5";
            return (
              <div
                key={`card-${id}`}
                ref={(el) => {
                  if (el) cardElsRef.current.set(id, el);
                  else cardElsRef.current.delete(id);
                }}
                className={`floating-preview-card ${selectedBoothId === id ? "is-selected" : ""} ${frontPreviewId === id ? "is-front" : ""}`}
                style={{ borderTopColor: borderCol }}
                onPointerDown={() => setFrontPreviewId(id)}
              >
                <div className="floating-preview-head">
                  <button
                    type="button"
                    className="floating-preview-code"
                    onClick={() => onEditBooth(item.booth)}
                    title={`${item.booth.displayId} を編集`}
                  >
                    {item.booth.displayId}
                    {item.entry.spaceSide}
                  </button>
                  <button
                    type="button"
                    className="floating-preview-icon"
                    aria-label={`${item.booth.displayId} の画像を拡大`}
                    title="画像を拡大表示"
                    onClick={() =>
                      onOpenLightbox({
                        booth: item.booth,
                        entry: item.entry,
                        imageUrl: item.imageUrl,
                      })
                    }
                  >
                    <Maximize2 size={15} />
                  </button>
                  <button
                    type="button"
                    className="floating-preview-icon"
                    aria-label={`${item.booth.displayId} のプレビュー窓を隠す`}
                    title="この窓を非表示"
                    onClick={() => onToggleBoothPreview(id)}
                  >
                    <X size={16} />
                  </button>
                </div>
                <button
                  type="button"
                  className="floating-preview-img-btn"
                  onClick={() =>
                    onOpenLightbox({
                      booth: item.booth,
                      entry: item.entry,
                      imageUrl: item.imageUrl,
                    })
                  }
                  title="タップして画像を拡大表示"
                >
                  <img
                    src={item.imageUrl}
                    alt={item.entry.circleName || item.booth.displayId}
                    className="floating-preview-img"
                    loading="lazy"
                  />
                </button>
                <button
                  type="button"
                  className="floating-preview-name"
                  onClick={() => onEditBooth(item.booth)}
                  title={`${item.booth.displayId} を編集`}
                >
                  {item.entry.circleName || item.booth.hall}
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Hover Tooltip */}
      {showTooltip && hoveredBooth && (
        <div
          ref={tooltipRef}
          className="map-tooltip"
          style={{
            transform: `translate3d(${lastTooltipPosRef.current.x}px, ${lastTooltipPosRef.current.y}px, 0)`,
          }}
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
                {hoveredBooth.displayId}
                {hoveredEntry?.spaceSide ?? ""}
              </span>
              <span
                style={{
                  fontSize: "0.75rem",
                  color: "#94a3b8",
                  fontWeight: 500,
                }}
              >
                {hoveredBooth.hall}
                {isShutterMaeBooth(hoveredBooth)
                  ? " シャッター前"
                  : hoveredBooth.isWall
                    ? " 壁"
                    : ""}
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
            onClick={() => {
              viewportRef.current = computeFitViewport();
              scheduleDraw();
            }}
            title="全体表示に戻す"
          >
            <RotateCcw size={13} style={{ marginRight: 4 }} />
            <span ref={zoomTextRef} className="tabular">
              100%
            </span>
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

      {/* Mobile Bottom Dock & Expandable Tool Trays (< 1024px) */}
      <div className="mobile-bottom-dock">
        {mobilePaintOpen && (
          <div
            className="mobile-dock-tray"
            role="radiogroup"
            aria-label="塗りモード選択"
          >
            <div className="mobile-dock-tray-head">
              <div className="mobile-dock-tray-row">
                <button
                  type="button"
                  className={`paint-btn ${paintBrush === "select" ? "is-active" : ""}`}
                  onClick={() => {
                    onPaintBrushChange("select");
                    setMobilePaintOpen(false);
                  }}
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
                >
                  消す
                </button>
              </div>
              <button
                type="button"
                className="mobile-tray-close"
                aria-label="塗りバーを閉じる"
                onClick={() => setMobilePaintOpen(false)}
              >
                <X size={16} />
              </button>
            </div>
          </div>
        )}

        {routeEnabled && !mobilePaintOpen && (
          <div className="mobile-dock-tray" aria-label="最短ルート設定">
            <div className="mobile-dock-tray-head">
              <div className="mobile-dock-tray-row">
                <div className="segmented" role="group" aria-label="ルート対象">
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
                    最短
                  </button>
                  <button
                    type="button"
                    className={`segmented-item ${routeOrdering === "priority" ? "is-active" : ""}`}
                    onClick={() => onRouteOrderingChange("priority")}
                  >
                    優先順
                  </button>
                </div>
                <button
                  type="button"
                  className={`route-shutter-btn ${excludeShutterMae ? "is-active" : ""}`}
                  aria-pressed={excludeShutterMae}
                  onClick={onExcludeShutterMaeToggle}
                >
                  シャッター除外
                </button>
              </div>
              <button
                type="button"
                className="mobile-tray-close"
                aria-label="最短ルートを閉じる"
                onClick={onRouteToggle}
              >
                <X size={16} />
              </button>
            </div>

            {route ? (
              <>
                <div className="route-summary">
                  {route.stops.length}件・約{route.metersEstimate}m
                  {route.excludedShutterCount > 0 &&
                    `（シャッター前 ${route.excludedShutterCount}件除外）`}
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
                  ? "2つ以上のブースに色を付けると最短ルートを表示"
                  : excludeShutterMae && excludedShutterOnPage > 0
                    ? `シャッター前(${excludedShutterOnPage}件)除外中のため対象2件未満`
                    : "未購入（赤・黄・青）が2件以上必要です"}
              </div>
            )}
          </div>
        )}

        <div className="mobile-dock-bar">
          <button
            type="button"
            className="dock-btn"
            onClick={onOpenQuickAdd}
            aria-label="スペース番号で登録"
          >
            <Plus size={17} />
            <span>登録</span>
          </button>

          <button
            type="button"
            className={`dock-btn ${mobilePaintOpen || paintBrush !== "select" ? "is-active" : ""}`}
            onClick={() => setMobilePaintOpen((v) => !v)}
            aria-expanded={mobilePaintOpen}
          >
            {paintBrush !== "select" && paintBrush !== "clear" ? (
              <span
                className="color-dot"
                style={{ background: PRIORITY_META[paintBrush].fill }}
              />
            ) : (
              <Paintbrush size={16} />
            )}
            <span>
              {paintBrush === "select"
                ? "塗り"
                : paintBrush === "clear"
                  ? "消す"
                  : PRIORITY_META[paintBrush].shortLabel}
            </span>
          </button>

          <button
            type="button"
            className={`dock-btn ${visiblePreviewItems.length > 0 ? "is-active" : ""}`}
            onClick={() => {
              if (visiblePreviewItems.length > 0) onHideAllPreviews();
              else onShowAllPreviews();
            }}
            aria-label="マップ上の画像プレビュー表示切替"
          >
            {visiblePreviewItems.length > 0 ? (
              <Eye size={16} />
            ) : (
              <EyeOff size={16} />
            )}
            <span className="tabular">
              画像
              {pageImageItems.length > 0
                ? ` ${visiblePreviewItems.length}/${pageImageItems.length}`
                : ""}
            </span>
          </button>

          <button
            type="button"
            className={`dock-btn ${routeEnabled ? "is-active" : ""}`}
            onClick={() => {
              setMobilePaintOpen(false);
              onRouteToggle();
            }}
          >
            <RouteIcon size={16} />
            <span>ルート</span>
          </button>

          <button
            type="button"
            className="dock-btn"
            aria-label="全体表示にリセット"
            onClick={() => {
              viewportRef.current = computeFitViewport();
              scheduleDraw();
            }}
          >
            <RotateCcw size={16} />
            <span>全体</span>
          </button>
        </div>
      </div>
    </div>
  );
}
