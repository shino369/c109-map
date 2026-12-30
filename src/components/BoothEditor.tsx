import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ExternalLink,
  Eye,
  EyeOff,
  ImagePlus,
  Loader2,
  MapPin,
  Maximize2,
  RefreshCw,
  Save,
  Trash2,
  X,
} from "lucide-react";
import { isPreviewEligibleColor } from "../lib/eventHelpers";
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
  type MapBooth,
  type SpaceSide,
} from "../types";

interface BoothEditorProps {
  booth: MapBooth;
  day: DayNumber;
  existing?: BoothEntry;
  previewVisible: boolean;
  onTogglePreviewVisible: (boothId: string) => void;
  onFocusMap: (booth: MapBooth) => void;
  onOpenLightbox: (item: {
    booth: MapBooth;
    entry: BoothEntry;
    imageUrl: string;
  }) => void;
  onSave: (entry: BoothEntry) => void;
  onDelete: (boothId: string) => void;
  onBackToList: () => void;
  onClosePanel: () => void;
}

const SPACE_SIDES: { value: SpaceSide; label: string }[] = [
  { value: "", label: "指定なし" },
  { value: "a", label: "a" },
  { value: "b", label: "b" },
  { value: "ab", label: "ab" },
];

export function BoothEditor({
  booth,
  day,
  existing,
  previewVisible,
  onTogglePreviewVisible,
  onFocusMap,
  onOpenLightbox,
  onSave,
  onDelete,
  onBackToList,
  onClosePanel,
}: BoothEditorProps) {
  const [circleName, setCircleName] = useState(existing?.circleName ?? "");
  const [spaceSide, setSpaceSide] = useState<SpaceSide>(
    existing?.spaceSide ?? "",
  );
  const [color, setColor] = useState<BoothStatus>(existing?.color ?? "red");
  const [snsUrl, setSnsUrl] = useState(existing?.snsUrl ?? "");
  const [customImage, setCustomImage] = useState(existing?.customImage ?? "");
  const [customImageUrlInput, setCustomImageUrlInput] = useState(
    existing?.customImage && !existing.customImage.startsWith("data:")
      ? existing.customImage
      : "",
  );
  const [snsThumbnailUrl, setSnsThumbnailUrl] = useState(
    existing?.snsThumbnailUrl ?? "",
  );
  const [snsMediaUrls, setSnsMediaUrls] = useState<string[]>(
    existing?.snsMediaUrls ?? [],
  );
  const [snsAuthor, setSnsAuthor] = useState<string | undefined>(
    existing?.snsAuthor,
  );
  const [memo, setMemo] = useState(existing?.memo ?? "");
  const [fetchingThumb, setFetchingThumb] = useState(false);
  const [saving, setSaving] = useState(false);
  const [thumbMessage, setThumbMessage] = useState<string>("");
  const [showImageUrlBox, setShowImageUrlBox] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeBoothIdRef = useRef<string>(booth.id);
  const fetchSeqRef = useRef<number>(0);
  const lastFetchedUrlRef = useRef<string>(
    existing?.snsUrl && existing.snsThumbnailUrl ? existing.snsUrl : "",
  );
  const inFlightRef = useRef<{
    boothId: string;
    url: string;
    promise: Promise<SnsThumbnailResult>;
  } | null>(null);

  useEffect(() => {
    activeBoothIdRef.current = booth.id;
    fetchSeqRef.current++;
    inFlightRef.current = null;
    setFetchingThumb(false);
    setSaving(false);

    setCircleName(existing?.circleName ?? "");
    setSpaceSide(existing?.spaceSide ?? "");
    setColor(existing?.color ?? (existing ? null : "red"));
    setSnsUrl(existing?.snsUrl ?? "");
    setCustomImage(existing?.customImage ?? "");
    setCustomImageUrlInput(
      existing?.customImage && !existing.customImage.startsWith("data:")
        ? existing.customImage
        : "",
    );
    setSnsThumbnailUrl(existing?.snsThumbnailUrl ?? "");
    setSnsMediaUrls(existing?.snsMediaUrls ?? []);
    setSnsAuthor(existing?.snsAuthor);
    setMemo(existing?.memo ?? "");
    setThumbMessage("");
    setShowImageUrlBox(false);
    lastFetchedUrlRef.current =
      existing?.snsUrl && existing.snsThumbnailUrl ? existing.snsUrl : "";
  }, [booth.id, existing]);

  const handleFetchThumbnail = useCallback(
    async (
      targetUrl: string,
      force = false,
    ): Promise<SnsThumbnailResult | null> => {
      const trimmed = targetUrl.trim();
      const reqBoothId = booth.id;

      if (!trimmed) {
        setSnsThumbnailUrl("");
        setSnsMediaUrls([]);
        setSnsAuthor(undefined);
        lastFetchedUrlRef.current = "";
        setThumbMessage("");
        return null;
      }

      if (!isSafeHttpUrl(trimmed)) {
        setThumbMessage(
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

      // Reuse matching in-flight request for the same booth and URL
      if (
        !force &&
        inFlightRef.current &&
        inFlightRef.current.boothId === reqBoothId &&
        inFlightRef.current.url === trimmed
      ) {
        return await inFlightRef.current.promise;
      }

      const seq = ++fetchSeqRef.current;
      setFetchingThumb(true);
      setThumbMessage("");

      const promise = resolveSnsThumbnail(trimmed);
      inFlightRef.current = { boothId: reqBoothId, url: trimmed, promise };
      const res = await promise;

      if (inFlightRef.current?.promise === promise) {
        inFlightRef.current = null;
      }

      // Ignore stale responses if user switched to a different booth or started a newer fetch
      if (
        seq !== fetchSeqRef.current ||
        activeBoothIdRef.current !== reqBoothId
      ) {
        return null;
      }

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
        setThumbMessage(
          res.mediaUrls.length > 1
            ? `お品書き画像を ${res.mediaUrls.length} 枚取得しました`
            : "SNSサムネイルを取得しました",
        );
      } else {
        // Clear any stale thumbnail from a previously saved URL
        lastFetchedUrlRef.current = "";
        setSnsThumbnailUrl("");
        setSnsMediaUrls([]);
        setSnsAuthor(undefined);
        setThumbMessage(
          "サムネイルを自動取得できませんでした（画像を直接アップロードできます）",
        );
      }

      return res;
    },
    [booth.id, snsThumbnailUrl, snsMediaUrls, snsAuthor],
  );

  const handleFileSelected = useCallback(
    async (file: Blob) => {
      const reqBoothId = booth.id;
      try {
        const dataUrl = await compressImageFile(file);
        if (activeBoothIdRef.current !== reqBoothId) return;
        setCustomImage(dataUrl);
        setCustomImageUrlInput("");
        setThumbMessage("");
      } catch {
        if (activeBoothIdRef.current !== reqBoothId) return;
        setThumbMessage("対応していない画像形式、または読み込みに失敗しました");
      }
    },
    [booth.id],
  );

  // Support Ctrl+V image paste directly into the editor
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith("image/")) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            void handleFileSelected(blob);
            break;
          }
        }
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [handleFileSelected]);

  const handleSnsUrlChange = (nextUrl: string) => {
    setSnsUrl(nextUrl);
    if (!nextUrl.trim()) {
      // Clear stale SNS thumbnail immediately when URL is cleared
      fetchSeqRef.current++;
      inFlightRef.current = null;
      lastFetchedUrlRef.current = "";
      setFetchingThumb(false);
      setSnsThumbnailUrl("");
      setSnsMediaUrls([]);
      setSnsAuthor(undefined);
      setThumbMessage("");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;

    const submitBoothId = booth.id;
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

    // Auto-resolve SNS thumbnail on immediate Enter/Save only when the user entered a new URL
    // and has not uploaded a custom image (avoids blocking offline/venue saves for unchanged URLs)
    const urlChangedFromSaved = safeSnsUrl !== (existing?.snsUrl ?? "").trim();
    if (
      safeSnsUrl &&
      !cleanedCustomImage &&
      urlChangedFromSaved &&
      (!finalThumb || safeSnsUrl !== lastFetchedUrlRef.current)
    ) {
      setSaving(true);
      const res = await handleFetchThumbnail(safeSnsUrl, false);
      if (activeBoothIdRef.current !== submitBoothId) return;
      setSaving(false);
      if (res) {
        finalThumb = res.thumbnailUrl;
        finalMedia = res.mediaUrls;
        if (res.authorName) {
          finalAuthor = res.authorName;
          if (!finalCircleName) finalCircleName = res.authorName;
        }
      } else {
        finalThumb = "";
        finalMedia = [];
        finalAuthor = undefined;
      }
    }

    onSave({
      boothId: submitBoothId,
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
    });
  };

  const activePreview = customImage || snsThumbnailUrl;
  const isAbsentToday = booth.absentDays.includes(day);
  const safeExternalUrl =
    snsUrl.trim() && isSafeHttpUrl(snsUrl.trim()) ? snsUrl.trim() : "";
  const isDirty = existing
    ? circleName !== (existing.circleName ?? "") ||
      spaceSide !== (existing.spaceSide ?? "") ||
      color !== (existing.color ?? null) ||
      snsUrl !== (existing.snsUrl ?? "") ||
      customImage !== (existing.customImage ?? "") ||
      snsThumbnailUrl !== (existing.snsThumbnailUrl ?? "") ||
      memo !== (existing.memo ?? "")
    : Boolean(
        circleName.trim() ||
        snsUrl.trim() ||
        customImage ||
        snsThumbnailUrl ||
        memo.trim(),
      );

  const openEditorLightbox = () => {
    if (!activePreview) return;
    onOpenLightbox({
      booth,
      entry: {
        boothId: booth.id,
        circleName: circleName.trim(),
        spaceSide,
        color,
        snsUrl: safeExternalUrl,
        customImage,
        snsThumbnailUrl,
        memo: memo.trim(),
        updatedAt: existing?.updatedAt ?? Date.now(),
      },
      imageUrl: activePreview,
    });
  };

  return (
    <form className="side-panel" onSubmit={(e) => void handleSubmit(e)}>
      <div className="panel-header">
        <div
          style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}
        >
          <button
            type="button"
            className="icon-btn"
            onClick={onBackToList}
            aria-label="チェックリストに戻る"
            title="チェックリストに戻る"
          >
            <ArrowLeft size={17} />
          </button>
          <div>
            <h2 className="panel-title">
              <span className="tabular">
                {booth.displayId}
                {spaceSide}
              </span>
              <span className="panel-subtitle">
                {booth.hall}
                {isShutterMaeBooth(booth)
                  ? " · シャッター前"
                  : booth.isWall
                    ? " · 壁"
                    : ""}
              </span>
            </h2>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 2 }}>
          <button
            type="button"
            className="icon-btn"
            onClick={() => onFocusMap(booth)}
            aria-label="マップ上で場所を表示"
            title="マップ上で場所を表示"
          >
            <MapPin size={16} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={onClosePanel}
            aria-label="パネルを閉じる"
            title="閉じる (Esc)"
          >
            <X size={17} />
          </button>
        </div>
      </div>

      <div className="editor-body">
        {isAbsentToday && (
          <div className="absent-alert">
            「{booth.block}」ブロックは{day}
            日目の配置がありません（別の日程タブを確認してください）。
          </div>
        )}

        {/* Priority / Status Color */}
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

        {/* Circle Name & Space Side */}
        <div className="field-group">
          <label className="field-label" htmlFor="circle-name-input">
            サークル名
          </label>
          <input
            id="circle-name-input"
            type="text"
            className="text-input"
            placeholder="例: サークル名・作家名"
            value={circleName}
            onChange={(e) => setCircleName(e.target.value)}
          />
        </div>

        <div className="field-group">
          <span className="field-label">スペース細分 (任意)</span>
          <div className="segmented" style={{ width: "fit-content" }}>
            {SPACE_SIDES.map((opt) => (
              <button
                key={opt.value || "none"}
                type="button"
                className={`segmented-item ${spaceSide === opt.value ? "is-active" : ""}`}
                onClick={() => setSpaceSide(opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* SNS URL (Twitter/X, Bluesky, Pixiv, Booth) */}
        <div className="field-group">
          <label className="field-label" htmlFor="sns-url-input">
            <span>SNS URL (お品書きポストなど)</span>
          </label>
          <div className="url-row">
            <input
              id="sns-url-input"
              type="url"
              className="text-input"
              placeholder="https://x.com/.../status/..."
              value={snsUrl}
              onChange={(e) => handleSnsUrlChange(e.target.value)}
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
              title="SNS URLからサムネイルを取得"
            >
              {fetchingThumb ? (
                <Loader2 size={14} className="spin" />
              ) : (
                <RefreshCw size={14} />
              )}
              取得
            </button>
          </div>

          <div className="sns-link-row">
            {safeExternalUrl ? (
              <a
                href={safeExternalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="external-link"
              >
                <ExternalLink size={13} />
                SNSページを開く
              </a>
            ) : (
              <span className="preview-source-note">
                X(Twitter)のお品書きURLなら画像を自動取得します
              </span>
            )}
          </div>
          {thumbMessage && (
            <div className="preview-source-note">{thumbMessage}</div>
          )}
        </div>

        {/* Preview Image (Optional: Custom overrides SNS Thumbnail) */}
        <div className="field-group">
          <div className="field-label">
            <span>プレビュー画像 (任意)</span>
            <span className="preview-source-note">
              {customImage
                ? "手動画像を表示中"
                : snsThumbnailUrl
                  ? "SNSサムネを自動使用中"
                  : "未設定"}
            </span>
          </div>

          <div className="preview-box">
            {activePreview ? (
              <button
                type="button"
                className="preview-box-btn"
                onClick={openEditorLightbox}
                aria-label="お品書き画像を拡大表示"
                title="クリックして画像を拡大表示"
              >
                <img
                  src={activePreview}
                  alt={circleName || booth.displayId}
                  className="preview-img"
                />
                <span className="preview-zoom-badge">
                  <Maximize2 size={13} />
                  拡大
                </span>
              </button>
            ) : (
              <div className="preview-empty">
                画像なしの場合はSNS URLのサムネイルを使用します。
                <br />
                ファイル選択（PCは Ctrl+V 貼付も可）で追加できます。
              </div>
            )}
          </div>

          {/* Multi-image picker for tweets with multiple お品書き photos */}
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
              画像アップロード
            </button>
            <button
              type="button"
              className="subtle-btn"
              onClick={() => setShowImageUrlBox((v) => !v)}
            >
              画像URL指定
            </button>
            {customImage && (
              <button
                type="button"
                className="subtle-btn"
                onClick={() => {
                  setCustomImage("");
                  setCustomImageUrlInput("");
                }}
              >
                手動画像を解除
              </button>
            )}
            {!customImage && snsThumbnailUrl && (
              <button
                type="button"
                className="subtle-btn"
                onClick={() => {
                  setSnsThumbnailUrl("");
                  setSnsMediaUrls([]);
                }}
              >
                サムネ解除
              </button>
            )}
            {activePreview && isPreviewEligibleColor(color) && (
              <button
                type="button"
                className="subtle-btn"
                onClick={() => onTogglePreviewVisible(booth.id)}
                title="マップ上の小さな画像プレビュー窓を切替"
              >
                {previewVisible ? <Eye size={14} /> : <EyeOff size={14} />}
                {previewVisible ? "マップ窓: 表示" : "マップ窓: 非表示"}
              </button>
            )}
          </div>

          {showImageUrlBox && (
            <div className="url-row">
              <input
                type="url"
                className="text-input"
                placeholder="https://... (直リンク画像URL)"
                value={customImageUrlInput}
                onChange={(e) => setCustomImageUrlInput(e.target.value)}
              />
              <button
                type="button"
                className="subtle-btn"
                onClick={() => {
                  const u = customImageUrlInput.trim();
                  if (!u || isSafeHttpUrl(u)) {
                    setCustomImage(u);
                    setShowImageUrlBox(false);
                  } else {
                    setThumbMessage(
                      "http:// または https:// の画像URLを指定してください",
                    );
                  }
                }}
              >
                適用
              </button>
            </div>
          )}
        </div>

        {/* Memo */}
        <div className="field-group">
          <label className="field-label" htmlFor="memo-input">
            メモ (新刊・頒布物・金額など)
          </label>
          <textarea
            id="memo-input"
            className="text-area"
            placeholder="例: 新刊セット 1,500円 / アクスタ"
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
          />
        </div>
      </div>

      <div className="editor-footer">
        {existing ? (
          <button
            type="button"
            className="danger-btn"
            onClick={() => onDelete(booth.id)}
          >
            <Trash2 size={14} />
            削除
          </button>
        ) : (
          <span />
        )}
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {isDirty && <span className="unsaved-badge">未保存</span>}
          <button type="submit" className="primary-btn" disabled={saving}>
            {saving ? (
              <Loader2 size={15} className="spin" />
            ) : (
              <Save size={15} />
            )}
            {saving ? "取得・保存中..." : "保存する"}
          </button>
        </div>
      </div>
    </form>
  );
}
