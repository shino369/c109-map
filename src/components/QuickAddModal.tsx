import { useCallback, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  ImagePlus,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  X,
} from "lucide-react";
import {
  getOrderedBlocksForPage,
  parseManualSpaceInput,
} from "../lib/eventHelpers";
import { isShutterMaeBooth } from "../lib/shutterBooths";
import {
  isSafeHttpUrl,
  resolveSnsThumbnail,
  type SnsThumbnailResult,
} from "../lib/snsThumbnail";
import { compressImageFile, isSafeImageSource } from "../lib/storage";
import {
  PRIORITY_LIST,
  PRIORITY_META,
  type BoothEntry,
  type BoothStatus,
  type DayNumber,
  type EventDate,
  type MapBooth,
  type MapPage,
  type PageId,
  type SavedStore,
  type SpaceSide,
} from "../types";

interface QuickAddModalProps {
  dates: readonly EventDate[];
  pages: readonly MapPage[];
  store: SavedStore;
  initialDay: DayNumber;
  initialPageId: PageId;
  onSaveEntry: (
    targetDay: DayNumber,
    entry: BoothEntry,
    booth: MapBooth,
    jumpToMap: boolean,
  ) => void;
  onClose: () => void;
}

const SPACE_SIDES: { value: SpaceSide; label: string }[] = [
  { value: "", label: "指定なし" },
  { value: "a", label: "a" },
  { value: "b", label: "b" },
  { value: "ab", label: "ab" },
];

export function QuickAddModal({
  dates,
  pages,
  store,
  initialDay,
  initialPageId,
  onSaveEntry,
  onClose,
}: QuickAddModalProps) {
  const [targetDay, setTargetDay] = useState<DayNumber>(initialDay);
  const [pageId, setPageId] = useState<PageId>(initialPageId);
  const [spaceInput, setSpaceInput] = useState("");
  const [selectedBlock, setSelectedBlock] = useState("");
  const [numberInput, setNumberInput] = useState("");
  const [spaceSide, setSpaceSide] = useState<SpaceSide>("");
  const [color, setColor] = useState<BoothStatus>("red");
  const [circleName, setCircleName] = useState("");
  const [snsUrl, setSnsUrl] = useState("");
  const [customImage, setCustomImage] = useState("");
  const [snsThumbnailUrl, setSnsThumbnailUrl] = useState("");
  const [snsMediaUrls, setSnsMediaUrls] = useState<string[]>([]);
  const [snsAuthor, setSnsAuthor] = useState<string | undefined>(undefined);
  const [memo, setMemo] = useState("");

  const [fetchingThumb, setFetchingThumb] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [formError, setFormError] = useState("");

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const fetchSeqRef = useRef(0);
  const lastFetchedUrlRef = useRef("");

  const activePage = useMemo(
    () => pages.find((p) => p.id === pageId) ?? pages[0],
    [pages, pageId],
  );

  const orderedBlocks = useMemo(
    () => getOrderedBlocksForPage(activePage),
    [activePage],
  );

  const resolvedBooth = useMemo<MapBooth | null>(() => {
    if (spaceInput.trim()) {
      return parseManualSpaceInput(spaceInput, pageId, pages).booth;
    }
    if (selectedBlock && numberInput.trim()) {
      const n = Number(numberInput.trim());
      if (!Number.isInteger(n) || n <= 0) return null;
      return (
        activePage.booths.find(
          (b) => b.block === selectedBlock && b.number === n,
        ) ?? null
      );
    }
    return null;
  }, [spaceInput, pageId, pages, selectedBlock, numberInput, activePage]);

  const existingEntry = resolvedBooth
    ? store.days[targetDay][resolvedBooth.id]
    : undefined;

  const isAbsentOnDay = resolvedBooth
    ? resolvedBooth.absentDays.includes(targetDay)
    : false;

  const handleSpaceTextChange = (next: string) => {
    setSpaceInput(next);
    setFormError("");
    const parsed = parseManualSpaceInput(next, pageId, pages);
    if (parsed.booth) {
      if (parsed.detectedPageId && parsed.detectedPageId !== pageId) {
        setPageId(parsed.detectedPageId);
      }
      setSelectedBlock(parsed.booth.block);
      setNumberInput(String(parsed.booth.number));
      if (parsed.spaceSide) {
        setSpaceSide(parsed.spaceSide);
      }
    }
  };

  const handleVenueChange = (nextPageId: PageId) => {
    setPageId(nextPageId);
    setSelectedBlock("");
    setNumberInput("");
    setSpaceInput("");
    setFormError("");
  };

  const handleBlockChange = (blk: string) => {
    setSelectedBlock(blk);
    setFormError("");
    if (blk && numberInput.trim()) {
      setSpaceInput(`${blk}${numberInput.trim()}${spaceSide}`);
    } else if (!blk) {
      setSpaceInput("");
    }
  };

  const handleNumberChange = (rawNum: string) => {
    const digitsOnly = rawNum.replace(/[^\d０-９]/g, "");
    const half = digitsOnly.replace(/[０-９]/g, (ch) =>
      String.fromCharCode(ch.charCodeAt(0) - 0xfee0),
    );
    setNumberInput(half);
    setFormError("");
    const blk = selectedBlock || orderedBlocks[0] || "";
    if (!selectedBlock && blk && half) {
      setSelectedBlock(blk);
    }
    if (blk && half) {
      setSpaceInput(`${blk}${half}${spaceSide}`);
    } else if (!half) {
      setSpaceInput("");
    }
  };

  const handleLoadExisting = () => {
    if (!existingEntry) return;
    setCircleName(existingEntry.circleName);
    setSpaceSide(existingEntry.spaceSide);
    setColor(existingEntry.color);
    setSnsUrl(existingEntry.snsUrl);
    setCustomImage(existingEntry.customImage);
    setSnsThumbnailUrl(existingEntry.snsThumbnailUrl);
    setSnsMediaUrls(existingEntry.snsMediaUrls ?? []);
    setSnsAuthor(existingEntry.snsAuthor);
    setMemo(existingEntry.memo);
    lastFetchedUrlRef.current =
      existingEntry.snsUrl && existingEntry.snsThumbnailUrl
        ? existingEntry.snsUrl
        : "";
    setStatusMessage("既存データを読み込みました");
  };

  const handleFetchThumbnail = useCallback(
    async (
      targetUrl: string,
      force = false,
    ): Promise<SnsThumbnailResult | null> => {
      const trimmed = targetUrl.trim();
      if (!trimmed) {
        setSnsThumbnailUrl("");
        setSnsMediaUrls([]);
        setSnsAuthor(undefined);
        lastFetchedUrlRef.current = "";
        setStatusMessage("");
        return null;
      }

      if (!isSafeHttpUrl(trimmed)) {
        setStatusMessage(
          "http:// または https:// から始まるURLを入力してください",
        );
        return null;
      }

      if (!force && trimmed === lastFetchedUrlRef.current && snsThumbnailUrl) {
        return {
          thumbnailUrl: snsThumbnailUrl,
          mediaUrls: snsMediaUrls,
          authorName: snsAuthor,
          source: "fxtwitter",
        };
      }

      const seq = ++fetchSeqRef.current;
      setFetchingThumb(true);
      setStatusMessage("");
      const res = await resolveSnsThumbnail(trimmed);
      if (seq !== fetchSeqRef.current) return null;
      setFetchingThumb(false);

      if (res.thumbnailUrl) {
        lastFetchedUrlRef.current = trimmed;
        setSnsThumbnailUrl(res.thumbnailUrl);
        setSnsMediaUrls(res.mediaUrls);
        if (res.authorName) {
          setSnsAuthor(res.authorName);
          setCircleName((prev) =>
            prev.trim() ? prev : (res.authorName ?? ""),
          );
        }
        setStatusMessage(
          res.mediaUrls.length > 1
            ? `お品書き画像を ${res.mediaUrls.length} 枚取得しました`
            : "SNSサムネイルを取得しました",
        );
      } else {
        lastFetchedUrlRef.current = "";
        setSnsThumbnailUrl("");
        setSnsMediaUrls([]);
        setSnsAuthor(undefined);
        setStatusMessage(
          "サムネイルを自動取得できませんでした（画像アップロードも可能です）",
        );
      }
      return res;
    },
    [snsThumbnailUrl, snsMediaUrls, snsAuthor],
  );

  const handleFileSelected = async (file: Blob) => {
    try {
      const dataUrl = await compressImageFile(file);
      setCustomImage(dataUrl);
      setStatusMessage("");
    } catch {
      setStatusMessage("画像の読み込みに失敗しました");
    }
  };

  const resetForNextEntry = () => {
    setSpaceInput("");
    setSelectedBlock("");
    setNumberInput("");
    setSpaceSide("");
    setCircleName("");
    setSnsUrl("");
    setCustomImage("");
    setSnsThumbnailUrl("");
    setSnsMediaUrls([]);
    setSnsAuthor(undefined);
    setMemo("");
    setStatusMessage("");
    setFormError("");
    lastFetchedUrlRef.current = "";
  };

  const submitForm = async (keepOpen: boolean) => {
    if (saving) return;
    if (!resolvedBooth) {
      setFormError(
        "有効なスペース番号を入力または選択してください（例: ア12 / A05 / あ10 / a28）",
      );
      return;
    }

    const cleanedUrl = snsUrl.trim();
    const safeSnsUrl =
      cleanedUrl && isSafeHttpUrl(cleanedUrl) ? cleanedUrl : "";
    const cleanedCustomImage =
      customImage.trim() && isSafeImageSource(customImage.trim())
        ? customImage.trim()
        : "";

    let finalCircleName = circleName.trim();
    let finalThumb = safeSnsUrl ? snsThumbnailUrl : "";
    let finalMedia = safeSnsUrl ? snsMediaUrls : [];
    let finalAuthor = safeSnsUrl ? snsAuthor : undefined;

    if (
      safeSnsUrl &&
      !cleanedCustomImage &&
      (!finalThumb || safeSnsUrl !== lastFetchedUrlRef.current)
    ) {
      setSaving(true);
      const res = await handleFetchThumbnail(safeSnsUrl, false);
      setSaving(false);
      if (res) {
        finalThumb = res.thumbnailUrl;
        finalMedia = res.mediaUrls;
        if (res.authorName) {
          finalAuthor = res.authorName;
          if (!finalCircleName) finalCircleName = res.authorName;
        }
      }
    }

    const entry: BoothEntry = {
      boothId: resolvedBooth.id,
      circleName: finalCircleName,
      spaceSide,
      color,
      snsUrl: safeSnsUrl,
      customImage: cleanedCustomImage,
      snsThumbnailUrl: finalThumb,
      snsMediaUrls: finalMedia.length > 0 ? finalMedia : undefined,
      snsAuthor: finalAuthor,
      memo: memo.trim(),
      updatedAt: Date.now(),
    };

    onSaveEntry(targetDay, entry, resolvedBooth, !keepOpen);
    if (keepOpen) {
      resetForNextEntry();
    } else {
      onClose();
    }
  };

  const activePreview = customImage || snsThumbnailUrl;

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="スペース番号を指定して登録"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        className="modal-card"
        onSubmit={(e) => {
          e.preventDefault();
          void submitForm(false);
        }}
      >
        <div className="panel-header">
          <div>
            <h2 className="panel-title">スペース番号でクイック登録</h2>
            <div className="panel-subtitle">
              マップをクリックせずに日程・会場・番号から直接登録できます
            </div>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="閉じる"
          >
            <X size={18} />
          </button>
        </div>

        <div className="modal-body quick-add-body">
          {/* Day */}
          <div className="field-group">
            <span className="field-label">開催日</span>
            <div
              className="segmented"
              role="radiogroup"
              aria-label="登録する開催日"
              style={{ width: "100%" }}
            >
              {dates.map((d) => (
                <button
                  key={d.day}
                  type="button"
                  role="radio"
                  aria-checked={targetDay === d.day}
                  className={`segmented-item ${targetDay === d.day ? "is-active" : ""}`}
                  style={{ flex: 1, justifyContent: "center" }}
                  onClick={() => setTargetDay(d.day)}
                >
                  {d.day}日目
                </button>
              ))}
            </div>
          </div>

          {/* Venue */}
          <div className="field-group">
            <span className="field-label">会場（ホール）</span>
            <div
              className="segmented"
              role="radiogroup"
              aria-label="会場選択"
              style={{ width: "100%" }}
            >
              {pages.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={pageId === p.id}
                  className={`segmented-item ${pageId === p.id ? "is-active" : ""}`}
                  style={{ flex: 1, justifyContent: "center" }}
                  onClick={() => handleVenueChange(p.id)}
                >
                  {p.shortName}
                </button>
              ))}
            </div>
          </div>

          {/* Space Number (Direct text OR Block + Number dropdowns) */}
          <div className="field-group">
            <label className="field-label" htmlFor="quick-space-input">
              <span>スペース番号</span>
              <span className="preview-source-note">
                入力でもブロック選択でもOK
              </span>
            </label>

            <input
              id="quick-space-input"
              type="text"
              className="text-input"
              placeholder="例: 東ア12a / ユ51 / 東7 A05 / 西あ10 / 南a28"
              value={spaceInput}
              onChange={(e) => handleSpaceTextChange(e.target.value)}
            />

            <div className="quick-space-picker-row">
              <select
                aria-label="ブロック選択"
                className="select-input"
                value={selectedBlock}
                onChange={(e) => handleBlockChange(e.target.value)}
              >
                <option value="">ブロック選択</option>
                {orderedBlocks.map((blk) => (
                  <option key={blk} value={blk}>
                    {blk} ブロック
                  </option>
                ))}
              </select>

              <input
                type="text"
                inputMode="numeric"
                aria-label="配置番号"
                className="text-input quick-num-input"
                placeholder="番号 (例: 12)"
                value={numberInput}
                onChange={(e) => handleNumberChange(e.target.value)}
              />

              <div className="segmented" aria-label="スペース細分">
                {SPACE_SIDES.map((opt) => (
                  <button
                    key={opt.value || "none"}
                    type="button"
                    className={`segmented-item ${spaceSide === opt.value ? "is-active" : ""}`}
                    onClick={() => {
                      setSpaceSide(opt.value);
                      if (selectedBlock && numberInput.trim()) {
                        setSpaceInput(
                          `${selectedBlock}${numberInput.trim()}${opt.value}`,
                        );
                      }
                    }}
                  >
                    {opt.value === "" ? "-" : opt.label}
                  </button>
                ))}
              </div>
            </div>

            {resolvedBooth ? (
              <div className="quick-match-pill">
                <CheckCircle2 size={15} />
                <span className="tabular" style={{ fontWeight: 700 }}>
                  {resolvedBooth.displayId}
                  {spaceSide}
                </span>
                <span>
                  （{resolvedBooth.hall}
                  {isShutterMaeBooth(resolvedBooth)
                    ? " · シャッター前"
                    : resolvedBooth.isWall
                      ? " · 壁"
                      : ""}
                  ）
                </span>
                {existingEntry && (
                  <button
                    type="button"
                    className="quick-load-existing-btn"
                    onClick={handleLoadExisting}
                  >
                    既存データを読込
                  </button>
                )}
              </div>
            ) : (
              (spaceInput.trim() || numberInput.trim()) && (
                <div className="transfer-error">
                  該当するスペースがC109マップに見つかりません
                </div>
              )
            )}

            {existingEntry && (
              <div className="transfer-warn">
                {targetDay}日目の {resolvedBooth?.displayId} は既に登録済です
                {existingEntry.circleName
                  ? `（${existingEntry.circleName}）`
                  : ""}
                。保存すると上書き更新されます。
              </div>
            )}

            {isAbsentOnDay && resolvedBooth && (
              <div className="absent-alert">
                「{resolvedBooth.block}」ブロックは{targetDay}
                日目の配置がありません。開催日を確認してください。
              </div>
            )}

            {formError && <p className="transfer-error">{formError}</p>}
          </div>

          {/* Priority Color */}
          <div className="field-group">
            <span className="field-label">優先度・購入ステータス</span>
            <div
              className="priority-grid"
              role="radiogroup"
              aria-label="優先度カラー"
            >
              {PRIORITY_LIST.map((key) => {
                const meta = PRIORITY_META[key];
                const active = color === key;
                return (
                  <button
                    key={key}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`priority-option ${active ? "is-active" : ""}`}
                    style={
                      active
                        ? {
                            borderColor: meta.stroke,
                            backgroundColor: meta.softBg,
                            color: meta.softText,
                          }
                        : undefined
                    }
                    onClick={() => setColor(key)}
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
                aria-checked={color === null}
                className={`priority-option ${color === null ? "is-active" : ""}`}
                style={
                  color === null
                    ? {
                        borderColor: "#475569",
                        backgroundColor: "#f1f5f9",
                        color: "#0f172a",
                      }
                    : undefined
                }
                onClick={() => setColor(null)}
              >
                色なし
              </button>
            </div>
          </div>

          {/* Circle Name */}
          <div className="field-group">
            <label className="field-label" htmlFor="quick-circle-name">
              サークル名
            </label>
            <input
              id="quick-circle-name"
              type="text"
              className="text-input"
              placeholder="例: サークル名・作家名"
              value={circleName}
              onChange={(e) => setCircleName(e.target.value)}
            />
          </div>

          {/* SNS URL + Thumbnail Preview */}
          <div className="field-group">
            <label className="field-label" htmlFor="quick-sns-url">
              SNS URL (お品書きポストなど)
            </label>
            <div className="url-row">
              <input
                id="quick-sns-url"
                type="url"
                className="text-input"
                placeholder="https://x.com/.../status/..."
                value={snsUrl}
                onChange={(e) => {
                  const next = e.target.value;
                  setSnsUrl(next);
                  if (!next.trim()) {
                    fetchSeqRef.current++;
                    lastFetchedUrlRef.current = "";
                    setSnsThumbnailUrl("");
                    setSnsMediaUrls([]);
                    setSnsAuthor(undefined);
                    setStatusMessage("");
                  }
                }}
                onBlur={() => {
                  if (
                    snsUrl.trim() &&
                    snsUrl.trim() !== lastFetchedUrlRef.current
                  ) {
                    void handleFetchThumbnail(snsUrl);
                  }
                }}
              />
              <button
                type="button"
                className="subtle-btn"
                disabled={!snsUrl.trim() || fetchingThumb}
                onClick={() => void handleFetchThumbnail(snsUrl, true)}
              >
                {fetchingThumb ? (
                  <Loader2 size={14} className="spin" />
                ) : (
                  <RefreshCw size={14} />
                )}
                取得
              </button>
            </div>

            {statusMessage && (
              <div className="preview-source-note">{statusMessage}</div>
            )}

            <div className="image-controls">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                style={{ display: "none" }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleFileSelected(f);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                className="subtle-btn"
                onClick={() => fileInputRef.current?.click()}
              >
                <ImagePlus size={14} />
                画像アップロード (任意)
              </button>
              {activePreview && (
                <button
                  type="button"
                  className="subtle-btn"
                  onClick={() => {
                    setCustomImage("");
                    setSnsThumbnailUrl("");
                    setSnsMediaUrls([]);
                  }}
                >
                  画像を解除
                </button>
              )}
            </div>

            {activePreview && (
              <div className="preview-box" style={{ maxHeight: 170 }}>
                <img
                  src={activePreview}
                  alt={circleName || resolvedBooth?.displayId || "プレビュー"}
                  className="preview-img"
                />
              </div>
            )}

            {!customImage && snsMediaUrls.length > 1 && (
              <div className="media-strip" aria-label="SNSポスト内の画像選択">
                {snsMediaUrls.map((url, idx) => (
                  <button
                    key={url}
                    type="button"
                    className={`media-thumb-btn ${snsThumbnailUrl === url ? "is-active" : ""}`}
                    onClick={() => setSnsThumbnailUrl(url)}
                    title={`画像 ${idx + 1} を選択`}
                  >
                    <img src={url} alt={`お品書き ${idx + 1}`} />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Memo */}
          <div className="field-group">
            <label className="field-label" htmlFor="quick-memo">
              メモ (任意)
            </label>
            <textarea
              id="quick-memo"
              className="text-area"
              rows={2}
              placeholder="例: 新刊セット 1,500円 / アクスタ"
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
            />
          </div>
        </div>

        <div className="editor-footer quick-add-footer">
          <button
            type="button"
            className="subtle-btn"
            disabled={!resolvedBooth || saving}
            onClick={() => void submitForm(true)}
          >
            <Plus size={15} />
            保存して続ける
          </button>
          <button
            type="submit"
            className="primary-btn"
            disabled={!resolvedBooth || saving}
          >
            {saving ? (
              <Loader2 size={15} className="spin" />
            ) : (
              <Save size={15} />
            )}
            {saving ? "取得・保存中..." : "保存して地図へ"}
          </button>
        </div>
      </form>
    </div>
  );
}
