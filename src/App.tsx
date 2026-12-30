import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ExternalLink,
  ListChecks,
  Maximize,
  Pencil,
  Plus,
  Search,
  Share2,
  X,
} from "lucide-react";
import mapDataRaw from "./data/c109-map.json";
import { BoothEditor } from "./components/BoothEditor";
import { ChecklistPanel } from "./components/ChecklistPanel";
import { FloorMapCanvas, type PaintBrush } from "./components/FloorMapCanvas";
import { QuickAddModal } from "./components/QuickAddModal";
import { IncomingShareModal, TransferModal } from "./components/TransferModal";
import { searchBooths } from "./lib/boothSearch";
import { getDefaultEventDay } from "./lib/eventHelpers";
import { calculateWalkableRoute } from "./lib/routePlanner";
import { isShutterMaeBooth } from "./lib/shutterBooths";
import { isSafeHttpUrl } from "./lib/snsThumbnail";
import {
  countStoreEntries,
  decodeSharePayload,
  extractShareParamFromHash,
  mergeStores,
} from "./lib/shareSync";
import {
  exportStoreJson,
  importStoreJson,
  loadStore,
  saveStore,
} from "./lib/storage";
import {
  PRIORITY_LIST,
  PRIORITY_META,
  type BoothEntry,
  type BoothStatus,
  type C109MapData,
  type DayNumber,
  type MapBooth,
  type PageId,
  type PriorityColor,
  type RouteFilter,
  type RouteOrdering,
  type SavedStore,
} from "./types";

const MAP_DATA = mapDataRaw as unknown as C109MapData;
const ALL_BOOTHS = MAP_DATA.pages.flatMap((p) => p.booths);
const BOOTH_BY_ID = new Map<string, MapBooth>(ALL_BOOTHS.map((b) => [b.id, b]));
const VALID_BOOTH_IDS = new Set<string>(BOOTH_BY_ID.keys());

export function App() {
  const [store, setStore] = useState<SavedStore>(() =>
    loadStore(VALID_BOOTH_IDS),
  );
  const [day, setDay] = useState<DayNumber>(() =>
    getDefaultEventDay(MAP_DATA.dates),
  );
  const [activePageId, setActivePageId] = useState<PageId>("east123");
  const [selectedBoothId, setSelectedBoothId] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<{
    boothId: string;
    nonce: number;
  } | null>(null);
  const [paintBrush, setPaintBrush] = useState<PaintBrush>("select");

  const [routeEnabled, setRouteEnabled] = useState(false);
  const [routeFilter, setRouteFilter] = useState<RouteFilter>("unbought");
  const [routeOrdering, setRouteOrdering] = useState<RouteOrdering>("shortest");
  const [excludeShutterMae, setExcludeShutterMae] = useState(true);

  // Floating map image preview visibility state (global show/hide all + per-booth overrides)
  const [showAllPreviews, setShowAllPreviews] = useState(true);
  const [previewOverrideIds, setPreviewOverrideIds] = useState<Set<string>>(
    () => new Set(),
  );

  const [transferOpen, setTransferOpen] = useState(false);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [incomingShare, setIncomingShare] = useState<SavedStore | null>(null);
  const [lightboxItem, setLightboxItem] = useState<{
    booth: MapBooth;
    entry: BoothEntry;
    imageUrl: string;
  } | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [panelOpen, setPanelOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1024 : true,
  );
  const [toast, setToast] = useState<{
    message: string;
    undo?: () => void;
  } | null>(null);

  const prevPriorityRef = useRef<Record<string, PriorityColor>>({});
  const toastTimerRef = useRef<number | null>(null);
  const enteredNativeFullscreenRef = useRef(false);

  const showToast = useCallback((message: string, undo?: () => void) => {
    if (toastTimerRef.current !== null)
      window.clearTimeout(toastTimerRef.current);
    setToast({ message, undo });
    toastTimerRef.current = window.setTimeout(() => setToast(null), 5000);
  }, []);

  const isFirstMountRef = useRef(true);
  const hasPendingSaveRef = useRef(false);
  const latestStoreRef = useRef(store);
  latestStoreRef.current = store;

  // Debounced localStorage persistence (skips redundant initial mount rewrite, flushes only if dirty)
  useEffect(() => {
    if (isFirstMountRef.current) {
      isFirstMountRef.current = false;
      return;
    }
    hasPendingSaveRef.current = true;
    const timer = window.setTimeout(() => {
      hasPendingSaveRef.current = false;
      const res = saveStore(latestStoreRef.current);
      if (!res.ok && res.error) {
        showToast(res.error);
      }
    }, 120);
    return () => window.clearTimeout(timer);
  }, [store, showToast]);

  useEffect(() => {
    const flush = () => {
      if (!hasPendingSaveRef.current) return;
      hasPendingSaveRef.current = false;
      saveStore(latestStoreRef.current);
    };
    window.addEventListener("pagehide", flush);
    return () => window.removeEventListener("pagehide", flush);
  }, []);

  // Detect incoming PC->phone shared payload in URL hash (#data=...)
  useEffect(() => {
    const param = extractShareParamFromHash(window.location.hash);
    if (!param) return;
    let active = true;
    void decodeSharePayload(param, VALID_BOOTH_IDS)
      .then((decoded) => {
        if (!active) return;
        const { total } = countStoreEntries(decoded);
        if (total > 0) {
          setIncomingShare(decoded);
        }
        window.history.replaceState(
          null,
          "",
          `${window.location.pathname}${window.location.search}`,
        );
      })
      .catch(() => {
        if (!active) return;
        showToast("共有URLのデータを読み込めませんでした");
      });
    return () => {
      active = false;
    };
  }, [showToast]);

  const isPreviewVisible = useCallback(
    (boothId: string) =>
      showAllPreviews
        ? !previewOverrideIds.has(boothId)
        : previewOverrideIds.has(boothId),
    [showAllPreviews, previewOverrideIds],
  );

  const handleToggleBoothPreview = useCallback((boothId: string) => {
    setPreviewOverrideIds((prev) => {
      const next = new Set(prev);
      if (next.has(boothId)) next.delete(boothId);
      else next.add(boothId);
      return next;
    });
  }, []);

  const handleShowAllPreviews = useCallback(() => {
    setShowAllPreviews(true);
    setPreviewOverrideIds(new Set());
  }, []);

  const handleHideAllPreviews = useCallback(() => {
    setShowAllPreviews(false);
    setPreviewOverrideIds(new Set());
  }, []);

  const activePage = useMemo(
    () =>
      MAP_DATA.pages.find((p) => p.id === activePageId) ?? MAP_DATA.pages[0],
    [activePageId],
  );

  const dayEntries = store.days[day];

  const pageCounts = useMemo(() => {
    const counts: Record<PageId, number> = {
      east123: 0,
      east7: 0,
      west12: 0,
      south12: 0,
    };
    for (const entry of Object.values(dayEntries)) {
      const b = BOOTH_BY_ID.get(entry.boothId);
      if (b) counts[b.pageId]++;
    }
    return counts;
  }, [dayEntries]);

  const coloredCountOnPage = useMemo(() => {
    let n = 0;
    for (const entry of Object.values(dayEntries)) {
      if (!entry.color) continue;
      const b = BOOTH_BY_ID.get(entry.boothId);
      if (b && b.pageId === activePageId) n++;
    }
    return n;
  }, [dayEntries, activePageId]);

  const excludedShutterOnPage = useMemo(() => {
    if (!excludeShutterMae) return 0;
    let n = 0;
    for (const entry of Object.values(dayEntries)) {
      if (!entry.color) continue;
      if (
        routeFilter === "unbought" &&
        (entry.color === "green" || entry.color === "grey")
      ) {
        continue;
      }
      const b = BOOTH_BY_ID.get(entry.boothId);
      if (b && b.pageId === activePageId && isShutterMaeBooth(b)) n++;
    }
    return n;
  }, [dayEntries, activePageId, routeFilter, excludeShutterMae]);

  const calculatedRoute = useMemo(() => {
    if (!routeEnabled) return null;
    return calculateWalkableRoute(activePage, dayEntries, {
      filter: routeFilter,
      ordering: routeOrdering,
      excludeShutterMae,
    });
  }, [
    routeEnabled,
    activePage,
    dayEntries,
    routeFilter,
    routeOrdering,
    excludeShutterMae,
  ]);

  const searchResults = useMemo(
    () => searchBooths(searchQuery, ALL_BOOTHS, dayEntries, 20),
    [searchQuery, dayEntries],
  );

  const selectedBooth = selectedBoothId
    ? (BOOTH_BY_ID.get(selectedBoothId) ?? null)
    : null;

  const openBoothDetailInPlace = useCallback((booth: MapBooth) => {
    setSelectedBoothId(booth.id);
    setPanelOpen(true);
  }, []);

  const openBoothEditor = useCallback((booth: MapBooth) => {
    setActivePageId(booth.pageId);
    setSelectedBoothId(booth.id);
    setPanelOpen(true);
    setFocusRequest((prev) => ({
      boothId: booth.id,
      nonce: (prev?.nonce ?? 0) + 1,
    }));
    setSearchOpen(false);
    setMobileSearchOpen(false);
  }, []);

  const focusBoothOnMap = useCallback((booth: MapBooth) => {
    const isMobile = typeof window !== "undefined" && window.innerWidth < 1024;
    setActivePageId(booth.pageId);
    setSelectedBoothId(booth.id);
    setPanelOpen(!isMobile);
    setFocusRequest((prev) => ({
      boothId: booth.id,
      nonce: (prev?.nonce ?? 0) + 1,
    }));
    setSearchOpen(false);
    setMobileSearchOpen(false);
  }, []);

  const handleCloseSidePanel = useCallback(() => {
    setSelectedBoothId(null);
    setPanelOpen(false);
  }, []);

  const enterFullscreen = useCallback(() => {
    setIsFullscreen(true);
    setPanelOpen(false);
    setMobileSearchOpen(false);
    setSearchOpen(false);
    if (
      typeof document !== "undefined" &&
      !document.fullscreenElement &&
      typeof document.documentElement.requestFullscreen === "function"
    ) {
      void document.documentElement
        .requestFullscreen()
        .then(() => {
          enteredNativeFullscreenRef.current = true;
        })
        .catch(() => {
          enteredNativeFullscreenRef.current = false;
        });
    }
  }, []);

  const exitFullscreen = useCallback(() => {
    setIsFullscreen(false);
    if (
      typeof document !== "undefined" &&
      document.fullscreenElement &&
      typeof document.exitFullscreen === "function"
    ) {
      enteredNativeFullscreenRef.current = false;
      void document.exitFullscreen().catch(() => {});
    }
  }, []);

  useEffect(() => {
    const onFullscreenChange = () => {
      if (document.fullscreenElement) {
        enteredNativeFullscreenRef.current = true;
        setIsFullscreen(true);
      } else if (enteredNativeFullscreenRef.current) {
        enteredNativeFullscreenRef.current = false;
        setIsFullscreen(false);
      }
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () =>
      document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, []);

  // Centralized Escape key handling: closes only the topmost active layer
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (lightboxItem) {
        setLightboxItem(null);
      } else if (quickAddOpen) {
        setQuickAddOpen(false);
      } else if (incomingShare) {
        setIncomingShare(null);
      } else if (transferOpen) {
        setTransferOpen(false);
      } else if (mobileSearchOpen) {
        setMobileSearchOpen(false);
        setSearchOpen(false);
      } else if (panelOpen) {
        handleCloseSidePanel();
      } else if (isFullscreen) {
        exitFullscreen();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    lightboxItem,
    quickAddOpen,
    incomingShare,
    transferOpen,
    mobileSearchOpen,
    panelOpen,
    isFullscreen,
    handleCloseSidePanel,
    exitFullscreen,
  ]);

  const handleQuickAddSave = useCallback(
    (
      targetDay: DayNumber,
      entry: BoothEntry,
      booth: MapBooth,
      jumpToMap: boolean,
    ) => {
      setStore((prev) => ({
        ...prev,
        days: {
          ...prev.days,
          [targetDay]: {
            ...prev.days[targetDay],
            [entry.boothId]: entry,
          },
        },
      }));
      if (jumpToMap) {
        const isMobile =
          typeof window !== "undefined" && window.innerWidth < 1024;
        setDay(targetDay);
        setActivePageId(booth.pageId);
        setSelectedBoothId(booth.id);
        setPanelOpen(!isMobile);
        setFocusRequest((prev) => ({
          boothId: booth.id,
          nonce: (prev?.nonce ?? 0) + 1,
        }));
      }
      showToast(`${targetDay}日目 ${booth.displayId} を保存しました`);
    },
    [showToast],
  );

  const handleLightboxStatusChange = useCallback(
    (booth: MapBooth, fallbackEntry: BoothEntry, nextColor: BoothStatus) => {
      const existing = dayEntries[booth.id] ?? fallbackEntry;
      const updated: BoothEntry = {
        ...existing,
        boothId: booth.id,
        color: nextColor,
        updatedAt: Date.now(),
      };
      setStore((prev) => ({
        ...prev,
        days: {
          ...prev.days,
          [day]: {
            ...prev.days[day],
            [booth.id]: updated,
          },
        },
      }));
      setLightboxItem((prev) =>
        prev && prev.booth.id === booth.id ? { ...prev, entry: updated } : prev,
      );
      showToast(
        nextColor
          ? `${booth.displayId} を「${PRIORITY_META[nextColor].shortLabel}」に変更しました`
          : `${booth.displayId} の色を解除しました`,
      );
    },
    [day, dayEntries, showToast],
  );

  const handleSaveEntry = useCallback(
    (entry: BoothEntry) => {
      setStore((prev) => ({
        ...prev,
        days: {
          ...prev.days,
          [day]: {
            ...prev.days[day],
            [entry.boothId]: entry,
          },
        },
      }));
      if (typeof window !== "undefined" && window.innerWidth < 1024) {
        setPanelOpen(false);
      }
      const b = BOOTH_BY_ID.get(entry.boothId);
      showToast(`${b?.displayId ?? entry.boothId} を保存しました`);
    },
    [day, showToast],
  );

  const handleDeleteEntry = useCallback(
    (boothId: string) => {
      const removed = store.days[day][boothId];
      if (!removed) return;
      const snapshotDay = day;
      setStore((prev) => {
        const nextDay = { ...prev.days[snapshotDay] };
        delete nextDay[boothId];
        return {
          ...prev,
          days: {
            ...prev.days,
            [snapshotDay]: nextDay,
          },
        };
      });
      if (selectedBoothId === boothId) setSelectedBoothId(null);

      const b = BOOTH_BY_ID.get(boothId);
      showToast(`${b?.displayId ?? boothId} を削除しました`, () => {
        setStore((prev) => ({
          ...prev,
          days: {
            ...prev.days,
            [snapshotDay]: {
              ...prev.days[snapshotDay],
              [boothId]: removed,
            },
          },
        }));
      });
    },
    [store.days, day, selectedBoothId, showToast],
  );

  const handleBoothClick = useCallback(
    (booth: MapBooth) => {
      if (paintBrush === "select") {
        setSelectedBoothId(booth.id);
        setPanelOpen(true);
        return;
      }

      if (paintBrush === "clear") {
        const existing = dayEntries[booth.id];
        if (!existing) return;
        const hasDetails = Boolean(
          existing.circleName ||
          existing.snsUrl ||
          existing.customImage ||
          existing.memo,
        );
        if (hasDetails) {
          handleSaveEntry({ ...existing, color: null, updatedAt: Date.now() });
        } else {
          handleDeleteEntry(booth.id);
        }
        return;
      }

      const existing = dayEntries[booth.id];
      const nextEntry: BoothEntry = existing
        ? { ...existing, color: paintBrush, updatedAt: Date.now() }
        : {
            boothId: booth.id,
            circleName: "",
            spaceSide: "",
            color: paintBrush,
            snsUrl: "",
            customImage: "",
            snsThumbnailUrl: "",
            memo: "",
            updatedAt: Date.now(),
          };
      setStore((prev) => ({
        ...prev,
        days: {
          ...prev.days,
          [day]: {
            ...prev.days[day],
            [booth.id]: nextEntry,
          },
        },
      }));
    },
    [paintBrush, dayEntries, day, handleSaveEntry, handleDeleteEntry],
  );

  const handleQuickStatus = useCallback(
    (boothId: string, target: "green" | "grey") => {
      const existing = dayEntries[boothId];
      if (!existing) return;
      const key = `${day}:${boothId}`;

      let nextColor: PriorityColor;
      if (existing.color === target) {
        nextColor = prevPriorityRef.current[key] ?? "red";
      } else {
        if (
          existing.color === "red" ||
          existing.color === "yellow" ||
          existing.color === "blue"
        ) {
          prevPriorityRef.current[key] = existing.color;
        }
        nextColor = target;
      }

      setStore((prev) => ({
        ...prev,
        days: {
          ...prev.days,
          [day]: {
            ...prev.days[day],
            [boothId]: { ...existing, color: nextColor, updatedAt: Date.now() },
          },
        },
      }));
    },
    [dayEntries, day],
  );

  const handleApplyImportedStore = useCallback(
    (incoming: SavedStore, mode: "replace" | "merge") => {
      const nextStore =
        mode === "merge" ? mergeStores(store, incoming) : incoming;
      const saved = saveStore(nextStore);
      if (!saved.ok) {
        showToast(saved.error ?? "保存に失敗しました");
        return;
      }
      setStore(nextStore);
      setSelectedBoothId(null);

      // Jump to the first day & hall that has entries so user sees their imported booths right away
      for (const d of [1, 2, 3] as DayNumber[]) {
        const ids = Object.keys(incoming.days[d]);
        if (ids.length > 0) {
          setDay(d);
          const firstBooth = BOOTH_BY_ID.get(ids[0]);
          if (firstBooth) setActivePageId(firstBooth.pageId);
          break;
        }
      }

      const { total } = countStoreEntries(incoming);
      showToast(
        mode === "merge"
          ? `${total}件のデータを統合して取り込みました`
          : `${total}件のデータを読み込みました`,
      );
    },
    [store, showToast],
  );

  const handleExportJson = useCallback(() => {
    const json = exportStoreJson(store);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `c109-map-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast("バックアップJSONを書き出しました");
  }, [store, showToast]);

  const handleImportJson = useCallback(
    (raw: string) => {
      try {
        const imported = importStoreJson(raw, VALID_BOOTH_IDS);
        handleApplyImportedStore(imported, "replace");
      } catch {
        showToast("JSONの形式が正しくありません");
      }
    },
    [handleApplyImportedStore, showToast],
  );

  const totalDaySaved = useMemo(
    () =>
      Object.keys(dayEntries).filter((id) => VALID_BOOTH_IDS.has(id)).length,
    [dayEntries],
  );
  const totalAllSaved = useMemo(() => countStoreEntries(store).total, [store]);

  return (
    <div className={`app-shell ${isFullscreen ? "is-fullscreen" : ""}`}>
      <header className="topbar">
        <div className="brand">
          <h1 className="brand-title">C109 Map</h1>
          <span className="brand-sub">12/29–31 有明</span>
        </div>

        {/* Desktop Day Segmented Switcher */}
        <div
          className="segmented desktop-day-tabs"
          role="tablist"
          aria-label="開催日"
        >
          {MAP_DATA.dates.map((d) => (
            <button
              key={d.day}
              type="button"
              role="tab"
              aria-selected={day === d.day}
              className={`segmented-item ${day === d.day ? "is-active" : ""}`}
              onClick={() => {
                setDay(d.day);
                setSelectedBoothId(null);
                setFocusRequest(null);
              }}
            >
              {d.day}日目
            </button>
          ))}
        </div>

        {/* Mobile Compact Day Select */}
        <select
          className="mobile-day-select"
          aria-label="開催日"
          value={day}
          onChange={(e) => {
            setDay(Number(e.target.value) as DayNumber);
            setSelectedBoothId(null);
            setFocusRequest(null);
          }}
        >
          {MAP_DATA.dates.map((d) => (
            <option key={d.day} value={d.day}>
              {d.day}日目
            </option>
          ))}
        </select>

        {/* Hall / Page Segmented Switcher */}
        <div
          className="segmented hall-tabs"
          role="tablist"
          aria-label="ホール切替"
        >
          {MAP_DATA.pages.map((p) => (
            <button
              key={p.id}
              type="button"
              role="tab"
              aria-selected={activePageId === p.id}
              className={`segmented-item ${activePageId === p.id ? "is-active" : ""}`}
              onClick={() => {
                setActivePageId(p.id);
                setSelectedBoothId(null);
                setFocusRequest(null);
              }}
            >
              <span>{p.shortName}</span>
              {pageCounts[p.id] > 0 && (
                <span className="segmented-count">{pageCounts[p.id]}</span>
              )}
            </button>
          ))}
        </div>

        {/* Quick Booth / Circle Search (always shown on desktop, expandable on mobile) */}
        <div
          className={`search-wrap ${mobileSearchOpen ? "is-mobile-open" : ""}`}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setSearchOpen(false);
            }
          }}
        >
          <Search size={15} className="search-icon" />
          <input
            type="text"
            className="search-input"
            placeholder="東ア12・サークル名で検索..."
            value={searchQuery}
            onFocus={() => setSearchOpen(true)}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setSearchOpen(true);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && searchResults.length > 0) {
                e.preventDefault();
                focusBoothOnMap(searchResults[0]);
                setSearchQuery("");
              } else if (e.key === "Escape") {
                setSearchOpen(false);
                setMobileSearchOpen(false);
              }
            }}
          />
          {searchQuery && (
            <button
              type="button"
              className="search-clear"
              aria-label="検索をクリア"
              onClick={() => setSearchQuery("")}
            >
              <X size={14} />
            </button>
          )}

          {searchOpen && searchQuery.trim() && (
            <ul className="search-results">
              {searchResults.length === 0 ? (
                <li
                  style={{
                    padding: "10px 12px",
                    fontSize: "0.8125rem",
                    color: "#64748b",
                  }}
                >
                  該当するスペースまたはサークルが見つかりません
                </li>
              ) : (
                searchResults.map((b) => {
                  const entry = dayEntries[b.id];
                  const meta = entry?.color ? PRIORITY_META[entry.color] : null;
                  return (
                    <li key={b.id}>
                      <button
                        type="button"
                        className="search-result-btn"
                        onClick={() => {
                          focusBoothOnMap(b);
                          setSearchQuery("");
                        }}
                      >
                        {meta && (
                          <span
                            className="color-dot"
                            style={{ background: meta.fill }}
                          />
                        )}
                        <span className="search-result-code">
                          {b.displayId}
                          {entry?.spaceSide ?? ""}
                        </span>
                        <span className="search-result-meta">
                          {entry?.circleName ||
                            `${b.hall}${b.isWall ? " 壁" : ""}`}
                        </span>
                      </button>
                    </li>
                  );
                })
              )}
            </ul>
          )}
        </div>

        {/* Right Action Buttons */}
        <div className="topbar-actions">
          <button
            type="button"
            className="topbar-toggle topbar-add-btn"
            onClick={() => setQuickAddOpen(true)}
            title="スペース番号・サークル名から直接登録"
            aria-label="スペース番号で登録"
          >
            <Plus size={15} />
            <span className="topbar-btn-label">登録</span>
          </button>

          <button
            type="button"
            className={`topbar-toggle mobile-search-btn ${mobileSearchOpen ? "is-open" : ""}`}
            aria-label="スペース検索を開く"
            onClick={() => setMobileSearchOpen((v) => !v)}
          >
            <Search size={16} />
          </button>

          <button
            type="button"
            className="topbar-toggle topbar-icon-compact"
            onClick={enterFullscreen}
            title="全画面モードでマップを表示"
            aria-label="全画面モード"
          >
            <Maximize size={15} />
            <span className="topbar-btn-label">全画面</span>
          </button>

          <button
            type="button"
            className="topbar-toggle topbar-icon-compact"
            onClick={() => setTransferOpen(true)}
            title="PCからスマホへ転送・QRコード・JSON書き出し"
            aria-label="共有・転送"
          >
            <Share2 size={15} />
            <span className="topbar-btn-label">共有・転送</span>
          </button>

          <button
            type="button"
            className={`topbar-toggle ${panelOpen && !selectedBoothId ? "is-open" : ""}`}
            onClick={() => {
              if (panelOpen && !selectedBoothId) {
                setPanelOpen(false);
              } else {
                setSelectedBoothId(null);
                setPanelOpen(true);
              }
            }}
          >
            <ListChecks size={16} />
            <span className="tabular">
              <span className="topbar-btn-label">リスト </span>({totalDaySaved})
            </span>
          </button>
        </div>
      </header>

      <main className="workspace">
        <FloorMapCanvas
          page={activePage}
          day={day}
          entries={dayEntries}
          selectedBoothId={selectedBoothId}
          focusRequest={focusRequest}
          paintBrush={paintBrush}
          onPaintBrushChange={setPaintBrush}
          onBoothClick={handleBoothClick}
          onOpenDetail={openBoothDetailInPlace}
          onRouteStopClick={focusBoothOnMap}
          onEditBooth={openBoothEditor}
          onOpenLightbox={setLightboxItem}
          onOpenQuickAdd={() => setQuickAddOpen(true)}
          isFullscreen={isFullscreen}
          onExitFullscreen={exitFullscreen}
          routeEnabled={routeEnabled}
          onRouteToggle={() => setRouteEnabled((v) => !v)}
          routeFilter={routeFilter}
          onRouteFilterChange={setRouteFilter}
          routeOrdering={routeOrdering}
          onRouteOrderingChange={setRouteOrdering}
          excludeShutterMae={excludeShutterMae}
          onExcludeShutterMaeToggle={() => setExcludeShutterMae((v) => !v)}
          excludedShutterOnPage={excludedShutterOnPage}
          route={calculatedRoute}
          coloredCountOnPage={coloredCountOnPage}
          isPreviewVisible={isPreviewVisible}
          onToggleBoothPreview={handleToggleBoothPreview}
          onShowAllPreviews={handleShowAllPreviews}
          onHideAllPreviews={handleHideAllPreviews}
        />

        {panelOpen && (
          <>
            <div
              className="panel-backdrop"
              onClick={handleCloseSidePanel}
              aria-hidden="true"
            />
            {selectedBooth ? (
              <BoothEditor
                booth={selectedBooth}
                day={day}
                existing={dayEntries[selectedBooth.id]}
                previewVisible={isPreviewVisible(selectedBooth.id)}
                onTogglePreviewVisible={handleToggleBoothPreview}
                onFocusMap={focusBoothOnMap}
                onOpenLightbox={setLightboxItem}
                onSave={handleSaveEntry}
                onDelete={handleDeleteEntry}
                onBackToList={() => setSelectedBoothId(null)}
                onClosePanel={handleCloseSidePanel}
              />
            ) : (
              <ChecklistPanel
                day={day}
                activePageId={activePageId}
                activePageName={activePage.shortName}
                entries={dayEntries}
                boothById={BOOTH_BY_ID}
                selectedBoothId={selectedBoothId}
                isPreviewVisible={isPreviewVisible}
                onToggleBoothPreview={handleToggleBoothPreview}
                onSelectBooth={openBoothEditor}
                onQuickStatus={handleQuickStatus}
                onDelete={handleDeleteEntry}
                onOpenQuickAdd={() => setQuickAddOpen(true)}
                onOpenTransfer={() => setTransferOpen(true)}
                onExportJson={handleExportJson}
                onImportJson={handleImportJson}
                onClosePanel={handleCloseSidePanel}
              />
            )}
          </>
        )}
      </main>

      {lightboxItem &&
        (() => {
          const liveEntry =
            dayEntries[lightboxItem.booth.id] ?? lightboxItem.entry;
          const liveImage =
            lightboxItem.imageUrl ||
            liveEntry.customImage ||
            liveEntry.snsThumbnailUrl;
          return (
            <div
              className="lightbox-overlay"
              role="dialog"
              aria-modal="true"
              aria-label="ブースプレビュー"
              onClick={(e) => {
                if (e.target === e.currentTarget) setLightboxItem(null);
              }}
            >
              <div className="lightbox-card">
                <div className="panel-header lightbox-header">
                  <div className="lightbox-title-wrap">
                    {liveEntry.color && (
                      <span
                        className="color-dot"
                        style={{
                          background: PRIORITY_META[liveEntry.color].fill,
                        }}
                      />
                    )}
                    <div className="lightbox-title-text">
                      <h2 className="panel-title">
                        <span className="tabular">
                          {lightboxItem.booth.displayId}
                          {liveEntry.spaceSide}
                        </span>
                      </h2>
                      <span className="panel-subtitle lightbox-subtitle">
                        {liveEntry.circleName || lightboxItem.booth.hall}
                      </span>
                    </div>
                  </div>
                  <div className="lightbox-actions">
                    <button
                      type="button"
                      className="subtle-btn"
                      onClick={() => {
                        const targetBooth = lightboxItem.booth;
                        setLightboxItem(null);
                        openBoothEditor(targetBooth);
                      }}
                    >
                      <Pencil size={14} />
                      編集
                    </button>
                    {liveEntry.snsUrl && isSafeHttpUrl(liveEntry.snsUrl) && (
                      <a
                        href={liveEntry.snsUrl}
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
                      <X size={20} />
                    </button>
                  </div>
                </div>
                {liveImage ? (
                  <>
                    <div className="lightbox-img-wrap">
                      <img
                        src={liveImage}
                        alt={
                          liveEntry.circleName || lightboxItem.booth.displayId
                        }
                        className="lightbox-img"
                      />
                    </div>
                    {liveEntry.memo && (
                      <div className="lightbox-memo">{liveEntry.memo}</div>
                    )}
                  </>
                ) : (
                  <div className="lightbox-text-preview">
                    <div className="lightbox-text-meta">
                      {liveEntry.color ? (
                        <span
                          className="lightbox-priority-pill"
                          style={{
                            backgroundColor:
                              PRIORITY_META[liveEntry.color].softBg,
                            color: PRIORITY_META[liveEntry.color].softText,
                            borderColor: PRIORITY_META[liveEntry.color].stroke,
                          }}
                        >
                          <span
                            className="color-dot"
                            style={{
                              background: PRIORITY_META[liveEntry.color].fill,
                            }}
                          />
                          {PRIORITY_META[liveEntry.color].label}
                        </span>
                      ) : (
                        <span className="lightbox-priority-pill">色なし</span>
                      )}
                      <span className="panel-subtitle">
                        {lightboxItem.booth.hall}
                        {isShutterMaeBooth(lightboxItem.booth)
                          ? " · シャッター前"
                          : lightboxItem.booth.isWall
                            ? " · 壁"
                            : ""}
                      </span>
                    </div>
                    <div className="lightbox-circle-heading">
                      {liveEntry.circleName || "サークル名未入力"}
                    </div>
                    {liveEntry.memo && (
                      <div className="lightbox-text-memo">{liveEntry.memo}</div>
                    )}
                    <div className="preview-source-note">
                      プレビュー画像は未設定です（「編集」から追加できます）
                    </div>
                  </div>
                )}

                {/* Quick Status / Color Switcher inside Preview Modal */}
                <div
                  className="lightbox-status-bar"
                  role="radiogroup"
                  aria-label="ステータスをすぐ変更"
                >
                  {PRIORITY_LIST.map((key) => {
                    const meta = PRIORITY_META[key];
                    const active = liveEntry.color === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className={`lightbox-status-pill ${active ? "is-active" : ""}`}
                        style={
                          active
                            ? {
                                borderColor: meta.stroke,
                                backgroundColor: meta.softBg,
                                color: meta.softText,
                              }
                            : undefined
                        }
                        onClick={() =>
                          handleLightboxStatusChange(
                            lightboxItem.booth,
                            liveEntry,
                            key,
                          )
                        }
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
                    role="radio"
                    aria-checked={liveEntry.color === null}
                    className={`lightbox-status-pill ${liveEntry.color === null ? "is-active" : ""}`}
                    style={
                      liveEntry.color === null
                        ? {
                            borderColor: "#475569",
                            backgroundColor: "#f1f5f9",
                            color: "#0f172a",
                          }
                        : undefined
                    }
                    onClick={() =>
                      handleLightboxStatusChange(
                        lightboxItem.booth,
                        liveEntry,
                        null,
                      )
                    }
                  >
                    色なし
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

      {quickAddOpen && (
        <QuickAddModal
          dates={MAP_DATA.dates}
          pages={MAP_DATA.pages}
          store={store}
          initialDay={day}
          initialPageId={activePageId}
          onSaveEntry={handleQuickAddSave}
          onClose={() => setQuickAddOpen(false)}
        />
      )}

      {transferOpen && (
        <TransferModal
          store={store}
          validBoothIds={VALID_BOOTH_IDS}
          onExportJson={handleExportJson}
          onApplyImportedStore={handleApplyImportedStore}
          onClose={() => setTransferOpen(false)}
        />
      )}

      {incomingShare && (
        <IncomingShareModal
          incoming={incomingShare}
          existingTotal={totalAllSaved}
          onConfirm={(mode) => {
            handleApplyImportedStore(incomingShare, mode);
            setIncomingShare(null);
          }}
          onCancel={() => setIncomingShare(null)}
        />
      )}

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          <span>{toast.message}</span>
          {toast.undo && (
            <button
              type="button"
              className="toast-action"
              onClick={() => {
                toast.undo?.();
                setToast(null);
              }}
            >
              元に戻す
            </button>
          )}
        </div>
      )}
    </div>
  );
}
