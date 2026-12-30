import React, { useMemo, useRef, useState } from "react";
import {
  Ban,
  Check,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Plus,
  Share2,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { compareEntriesByPriority } from "../lib/boothSearch";
import { isPreviewEligibleColor } from "../lib/eventHelpers";
import { isSafeHttpUrl } from "../lib/snsThumbnail";
import {
  PRIORITY_LIST,
  PRIORITY_META,
  type BoothEntry,
  type DayEntries,
  type DayNumber,
  type MapBooth,
  type PageId,
  type PriorityColor,
} from "../types";

interface ChecklistPanelProps {
  day: DayNumber;
  activePageId: PageId;
  activePageName: string;
  entries: DayEntries;
  boothById: Map<string, MapBooth>;
  selectedBoothId: string | null;
  isPreviewVisible: (boothId: string) => boolean;
  onToggleBoothPreview: (boothId: string) => void;
  onSelectBooth: (booth: MapBooth) => void;
  onQuickStatus: (boothId: string, target: "green" | "grey") => void;
  onDelete: (boothId: string) => void;
  onOpenQuickAdd: () => void;
  onOpenTransfer: () => void;
  onExportJson: () => void;
  onImportJson: (raw: string) => void;
  onClosePanel: () => void;
}

type ScopeFilter = "all" | "page";
type StatusFilter = "all" | "unbought" | PriorityColor;
type SortBy = "priority" | "booth";

export function ChecklistPanel({
  day,
  activePageId,
  activePageName,
  entries,
  boothById,
  selectedBoothId,
  isPreviewVisible,
  onToggleBoothPreview,
  onSelectBooth,
  onQuickStatus,
  onDelete,
  onOpenQuickAdd,
  onOpenTransfer,
  onExportJson,
  onImportJson,
  onClosePanel,
}: ChecklistPanelProps) {
  const [scope, setScope] = useState<ScopeFilter>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [sortBy, setSortBy] = useState<SortBy>("priority");
  const importRef = useRef<HTMLInputElement | null>(null);

  const allEntries = useMemo(() => Object.values(entries), [entries]);

  const counts = useMemo(() => {
    const map: Record<PriorityColor, number> = {
      red: 0,
      yellow: 0,
      blue: 0,
      green: 0,
      grey: 0,
    };
    for (const e of allEntries) {
      if (scope === "page") {
        const b = boothById.get(e.boothId);
        if (!b || b.pageId !== activePageId) continue;
      }
      if (e.color) map[e.color]++;
    }
    return map;
  }, [allEntries, scope, boothById, activePageId]);

  const filtered = useMemo(() => {
    const list: { entry: BoothEntry; booth: MapBooth }[] = [];
    for (const entry of allEntries) {
      const booth = boothById.get(entry.boothId);
      if (!booth) continue;
      if (scope === "page" && booth.pageId !== activePageId) continue;

      if (statusFilter === "unbought") {
        if (
          entry.color !== "red" &&
          entry.color !== "yellow" &&
          entry.color !== "blue"
        ) {
          continue;
        }
      } else if (statusFilter !== "all") {
        if (entry.color !== statusFilter) continue;
      }
      list.push({ entry, booth });
    }

    list.sort((a, b) => {
      if (sortBy === "priority") {
        return compareEntriesByPriority(a.entry, b.entry);
      }
      return a.booth.id.localeCompare(b.booth.id, "ja");
    });

    return list;
  }, [allEntries, boothById, scope, activePageId, statusFilter, sortBy]);

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      onImportJson(String(reader.result ?? ""));
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  return (
    <aside className="side-panel" aria-label="チェックリスト">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">
            <span>チェックリスト</span>
            <span className="panel-subtitle tabular">
              {day}日目 · {filtered.length}件
            </span>
          </h2>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <button
            type="button"
            className="subtle-btn checklist-add-btn"
            onClick={onOpenQuickAdd}
            title="スペース番号を指定して追加"
          >
            <Plus size={14} />
            追加
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={onClosePanel}
            aria-label="パネルを閉じる"
          >
            <X size={17} />
          </button>
        </div>
      </div>

      <div className="checklist-stats" aria-label="優先度別件数">
        {PRIORITY_LIST.map((color) => (
          <span
            key={color}
            className="stat-pair"
            title={PRIORITY_META[color].label}
          >
            <span
              className="color-dot"
              style={{ background: PRIORITY_META[color].fill }}
            />
            <span>{counts[color]}</span>
          </span>
        ))}
      </div>

      <div className="checklist-filters">
        <div className="segmented" style={{ width: "100%" }}>
          <button
            type="button"
            className={`segmented-item ${scope === "all" ? "is-active" : ""}`}
            style={{ flex: 1, justifyContent: "center" }}
            onClick={() => setScope("all")}
          >
            全ホール
          </button>
          <button
            type="button"
            className={`segmented-item ${scope === "page" ? "is-active" : ""}`}
            style={{ flex: 1, justifyContent: "center" }}
            onClick={() => setScope("page")}
          >
            {activePageName}のみ
          </button>
        </div>

        <div className="filter-row">
          <select
            aria-label="ステータス絞り込み"
            className="select-input"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
          >
            <option value="all">すべて表示</option>
            <option value="unbought">未購入のみ (赤・黄・青)</option>
            {PRIORITY_LIST.map((c) => (
              <option key={c} value={c}>
                {PRIORITY_META[c].label}
              </option>
            ))}
          </select>

          <select
            aria-label="並び替え"
            className="select-input"
            style={{ maxWidth: 122 }}
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortBy)}
          >
            <option value="priority">優先度順</option>
            <option value="booth">配置番号順</option>
          </select>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="checklist-empty">
          {allEntries.length === 0 ? (
            <>
              マップ上のブース（例: 東ア12）をクリックして、サークル名・SNS
              URL・優先度を登録できます。
            </>
          ) : (
            <>現在の絞り込み条件に一致するブースがありません。</>
          )}
        </div>
      ) : (
        <ul className="checklist-list">
          {filtered.map(({ entry, booth }) => {
            const meta = entry.color ? PRIORITY_META[entry.color] : null;
            const thumb = entry.customImage || entry.snsThumbnailUrl;
            const safeUrl =
              entry.snsUrl && isSafeHttpUrl(entry.snsUrl) ? entry.snsUrl : "";
            const isSelected = selectedBoothId === booth.id;
            const shown = isPreviewVisible(booth.id);

            return (
              <li
                key={booth.id}
                className={`checklist-row ${isSelected ? "is-selected" : ""}`}
                style={{ borderLeftColor: meta?.fill ?? "#cbd5e1" }}
                onClick={() => onSelectBooth(booth)}
              >
                {thumb ? (
                  <img
                    src={thumb}
                    alt={entry.circleName || booth.displayId}
                    className="checklist-thumb"
                    loading="lazy"
                  />
                ) : (
                  <div className="checklist-thumb-placeholder tabular">
                    {booth.block}
                    {booth.number}
                  </div>
                )}

                <div className="checklist-main">
                  <div className="checklist-top">
                    <span className="checklist-code">
                      {booth.displayId}
                      {entry.spaceSide}
                    </span>
                    <span className="checklist-hall">{booth.hall}</span>
                    {safeUrl && (
                      <a
                        href={safeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="external-link"
                        title="SNS / お品書きを開く"
                        onClick={(e) => e.stopPropagation()}
                        style={{ marginLeft: "auto" }}
                      >
                        <ExternalLink size={13} />
                      </a>
                    )}
                  </div>
                  <div className="checklist-circle">
                    {entry.circleName || (
                      <span style={{ color: "#64748b" }}>
                        {meta ? meta.label : "サークル名未入力"}
                      </span>
                    )}
                  </div>
                  {entry.memo && (
                    <div className="checklist-memo">{entry.memo}</div>
                  )}
                </div>

                <div
                  className="checklist-actions"
                  onClick={(e) => e.stopPropagation()}
                >
                  {thumb && isPreviewEligibleColor(entry.color) && (
                    <button
                      type="button"
                      className={`quick-status-btn ${shown ? "is-accent" : ""}`}
                      title={
                        shown
                          ? "マップ上の画像窓を非表示"
                          : "マップ上に画像窓を表示"
                      }
                      aria-label={`${booth.displayId} のマップ画像窓を切替`}
                      onClick={() => onToggleBoothPreview(booth.id)}
                    >
                      {shown ? <Eye size={14} /> : <EyeOff size={14} />}
                    </button>
                  )}
                  <button
                    type="button"
                    className={`quick-status-btn ${entry.color === "green" ? "is-green" : ""}`}
                    title="購入済 (緑) に切替"
                    aria-label={`${booth.displayId} を購入済にする`}
                    onClick={() => onQuickStatus(booth.id, "green")}
                  >
                    <Check size={15} />
                  </button>
                  <button
                    type="button"
                    className={`quick-status-btn ${entry.color === "grey" ? "is-grey" : ""}`}
                    title="完売・断念 (灰) に切替"
                    aria-label={`${booth.displayId} を完売・断念にする`}
                    onClick={() => onQuickStatus(booth.id, "grey")}
                  >
                    <Ban size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn is-danger"
                    title="削除"
                    aria-label={`${booth.displayId} を削除`}
                    onClick={() => onDelete(booth.id)}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <div className="panel-footer">
        <button
          type="button"
          className="footer-link-btn"
          onClick={onOpenTransfer}
        >
          <Share2 size={14} />
          スマホ転送
        </button>
        <div style={{ display: "flex", gap: 6 }}>
          <button
            type="button"
            className="footer-link-btn"
            onClick={onExportJson}
          >
            <Download size={14} />
            書出
          </button>
          <input
            ref={importRef}
            type="file"
            accept="application/json,.json"
            style={{ display: "none" }}
            onChange={handleImportFile}
          />
          <button
            type="button"
            className="footer-link-btn"
            onClick={() => importRef.current?.click()}
          >
            <Upload size={14} />
            読込
          </button>
        </div>
      </div>
    </aside>
  );
}
