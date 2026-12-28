import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ListChecks, Search, X } from "lucide-react";
import mapDataRaw from "./data/c109-map.json";
import { BoothEditor } from "./components/BoothEditor";
import { ChecklistPanel } from "./components/ChecklistPanel";
import { FloorMapCanvas, type PaintBrush } from "./components/FloorMapCanvas";
import { searchBooths } from "./lib/boothSearch";
import { calculateWalkableRoute } from "./lib/routePlanner";
import {
  exportStoreJson,
  importStoreJson,
  loadStore,
  saveStore,
} from "./lib/storage";
import {
  PRIORITY_META,
  type BoothEntry,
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
  const [day, setDay] = useState<DayNumber>(1);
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

  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [panelOpen, setPanelOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1024 : true,
  );
  const [toast, setToast] = useState<{
    message: string;
    undo?: () => void;
  } | null>(null);

  const prevPriorityRef = useRef<Record<string, PriorityColor>>({});
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((message: string, undo?: () => void) => {
    if (toastTimerRef.current !== null)
      window.clearTimeout(toastTimerRef.current);
    setToast({ message, undo });
    toastTimerRef.current = window.setTimeout(() => setToast(null), 5000);
  }, []);

  useEffect(() => {
    const res = saveStore(store);
    if (!res.ok && res.error) {
      showToast(res.error);
    }
  }, [store, showToast]);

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

  const calculatedRoute = useMemo(() => {
    if (!routeEnabled) return null;
    return calculateWalkableRoute(activePage, dayEntries, {
      filter: routeFilter,
      ordering: routeOrdering,
    });
  }, [routeEnabled, activePage, dayEntries, routeFilter, routeOrdering]);

  const searchResults = useMemo(
    () => searchBooths(searchQuery, ALL_BOOTHS, dayEntries, 20),
    [searchQuery, dayEntries],
  );

  const selectedBooth = selectedBoothId
    ? (BOOTH_BY_ID.get(selectedBoothId) ?? null)
    : null;

  const jumpToBooth = useCallback((booth: MapBooth) => {
    setActivePageId(booth.pageId);
    setSelectedBoothId(booth.id);
    setPanelOpen(true);
    setFocusRequest((prev) => ({
      boothId: booth.id,
      nonce: (prev?.nonce ?? 0) + 1,
    }));
    setSearchOpen(false);
  }, []);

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
        const saved = saveStore(imported);
        if (!saved.ok) {
          showToast(saved.error ?? "保存に失敗しました");
          return;
        }
        setStore(imported);
        setSelectedBoothId(null);
        showToast("バックアップJSONを読み込みました");
      } catch {
        showToast("JSONの形式が正しくありません");
      }
    },
    [showToast],
  );

  const totalDaySaved = useMemo(
    () =>
      Object.keys(dayEntries).filter((id) => VALID_BOOTH_IDS.has(id)).length,
    [dayEntries],
  );

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <h1 className="brand-title">C109 Map</h1>
          <span className="brand-sub">12/29–31 有明</span>
        </div>

        {/* Day Segmented Switcher */}
        <div className="segmented" role="tablist" aria-label="開催日">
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

        {/* Hall / Page Segmented Switcher */}
        <div className="segmented" role="tablist" aria-label="ホール切替">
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

        {/* Quick Booth / Circle Search */}
        <div
          className="search-wrap"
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
                jumpToBooth(searchResults[0]);
                setSearchQuery("");
              } else if (e.key === "Escape") {
                setSearchOpen(false);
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
                          jumpToBooth(b);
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

        {/* Checklist Panel Toggle */}
        <button
          type="button"
          className={`topbar-toggle ${panelOpen ? "is-open" : ""}`}
          onClick={() => setPanelOpen((v) => !v)}
        >
          <ListChecks size={16} />
          <span className="tabular">リスト ({totalDaySaved})</span>
        </button>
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
          onRouteStopClick={jumpToBooth}
          routeEnabled={routeEnabled}
          onRouteToggle={() => setRouteEnabled((v) => !v)}
          routeFilter={routeFilter}
          onRouteFilterChange={setRouteFilter}
          routeOrdering={routeOrdering}
          onRouteOrderingChange={setRouteOrdering}
          route={calculatedRoute}
          coloredCountOnPage={coloredCountOnPage}
        />

        {panelOpen && (
          <>
            <div
              className="panel-backdrop"
              onClick={() => setPanelOpen(false)}
              aria-hidden="true"
            />
            {selectedBooth ? (
              <BoothEditor
                booth={selectedBooth}
                day={day}
                existing={dayEntries[selectedBooth.id]}
                onSave={handleSaveEntry}
                onDelete={handleDeleteEntry}
                onBack={() => setSelectedBoothId(null)}
              />
            ) : (
              <ChecklistPanel
                day={day}
                activePageId={activePageId}
                activePageName={activePage.shortName}
                entries={dayEntries}
                boothById={BOOTH_BY_ID}
                selectedBoothId={selectedBoothId}
                onSelectBooth={jumpToBooth}
                onQuickStatus={handleQuickStatus}
                onDelete={handleDeleteEntry}
                onExportJson={handleExportJson}
                onImportJson={handleImportJson}
                onCloseMobile={() => setPanelOpen(false)}
              />
            )}
          </>
        )}
      </main>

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
