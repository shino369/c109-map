import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, Download, Link2, QrCode, Upload, X } from "lucide-react";
import { encode } from "uqr";
import {
  buildShareUrl,
  countStoreEntries,
  decodeSharePayload,
  encodeSharePayload,
  extractShareParamFromHash,
  QR_MAX_URL_LENGTH,
} from "../lib/shareSync";
import { importStoreJson } from "../lib/storage";
import type { SavedStore } from "../types";

interface TransferModalProps {
  store: SavedStore;
  validBoothIds: ReadonlySet<string>;
  onExportJson: () => void;
  onApplyImportedStore: (
    incoming: SavedStore,
    mode: "replace" | "merge",
  ) => void;
  onClose: () => void;
}

function QrSvg({ value }: { value: string }) {
  const qr = useMemo(() => encode(value, { ecc: "L", border: 2 }), [value]);
  const pathD = useMemo(() => {
    const parts: string[] = [];
    for (let y = 0; y < qr.size; y++) {
      const row = qr.data[y];
      for (let x = 0; x < qr.size; x++) {
        if (row[x]) {
          parts.push(`M${x},${y}h1v1h-1z`);
        }
      }
    }
    return parts.join("");
  }, [qr]);

  return (
    <svg
      className="qr-svg"
      viewBox={`0 0 ${qr.size} ${qr.size}`}
      shapeRendering="crispEdges"
      role="img"
      aria-label="スマホ転送用QRコード"
    >
      <rect width={qr.size} height={qr.size} fill="#ffffff" />
      <path d={pathD} fill="#0f172a" />
    </svg>
  );
}

export function TransferModal({
  store,
  validBoothIds,
  onExportJson,
  onApplyImportedStore,
  onClose,
}: TransferModalProps) {
  const [shareUrl, setShareUrl] = useState("");
  const [omittedLocalImages, setOmittedLocalImages] = useState(0);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [pasteInput, setPasteInput] = useState("");
  const [pasteError, setPasteError] = useState("");
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const counts = useMemo(() => countStoreEntries(store), [store]);

  useEffect(() => {
    let active = true;
    const baseUrl =
      typeof window !== "undefined"
        ? `${window.location.origin}${window.location.pathname}`
        : "https://shino369.github.io/c109-map/";

    void encodeSharePayload(store).then((res) => {
      if (!active) return;
      setShareUrl(
        res.totalEntries > 0 ? buildShareUrl(baseUrl, res.encoded) : "",
      );
      setOmittedLocalImages(res.omittedLocalImages);
    });

    return () => {
      active = false;
    };
  }, [store]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const handleCopyUrl = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      setPasteError(
        "クリップボードへのコピーに失敗しました。下のURLを手動でコピーしてください。",
      );
    }
  };

  const handleImportText = async (mode: "replace" | "merge") => {
    const raw = pasteInput.trim();
    if (!raw) return;
    setPasteError("");
    setImporting(true);
    try {
      let decoded: SavedStore;
      if (raw.startsWith("{")) {
        decoded = importStoreJson(raw, validBoothIds);
      } else {
        let param: string | null = null;
        if (raw.includes("#")) {
          param = extractShareParamFromHash(raw.slice(raw.indexOf("#")));
        } else if (raw.startsWith("data=")) {
          param = raw.slice(5).trim();
        } else {
          param = raw;
        }
        if (!param) throw new Error("Invalid share URL");
        decoded = await decodeSharePayload(param, validBoothIds);
      }
      onApplyImportedStore(decoded, mode);
      onClose();
    } catch {
      setPasteError("共有URLまたはJSONの形式を読み取れませんでした。");
    } finally {
      setImporting(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const decoded = importStoreJson(
          String(reader.result ?? ""),
          validBoothIds,
        );
        onApplyImportedStore(decoded, "replace");
        onClose();
      } catch {
        setPasteError("JSONファイルの形式が正しくありません。");
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  const qrFits = shareUrl.length > 0 && shareUrl.length <= QR_MAX_URL_LENGTH;

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="PC・スマホ間のデータ共有とエクスポート"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">共有・スマホ転送・バックアップ</h2>
            <div className="panel-subtitle tabular">
              保存中: 合計 {counts.total}件（1日目 {counts.byDay[1]} / 2日目{" "}
              {counts.byDay[2]} / 3日目 {counts.byDay[3]}）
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

        <div className="modal-body">
          {/* Section 1: QR & Share Link for PC -> Phone */}
          <section className="transfer-section">
            <h3 className="transfer-heading">
              <QrCode size={16} />
              スマホでそのまま開く（QRコード / 共有URL）
            </h3>
            {counts.total === 0 ? (
              <p className="transfer-note">
                まだ保存されたブースがありません。マップ上でサークルを登録すると、スマホ転送用のQRコードと共有URLが自動生成されます。
              </p>
            ) : (
              <>
                <p className="transfer-note">
                  PCで入力したサークル・優先度色・SNSお品書きサムネをURLに圧縮してスマホへ転送できます（サーバー保存なし）。
                </p>

                {qrFits ? (
                  <div className="qr-box">
                    <QrSvg value={shareUrl} />
                    <span className="transfer-note">
                      スマホのカメラで読み取ると取り込み画面が開きます
                    </span>
                  </div>
                ) : (
                  <p className="transfer-warn">
                    登録件数が多くQRコード上限を超えたため、下の「共有URLをコピー」（LINE・Discord等でスマホへ送信）またはJSON書き出しをご利用ください。
                  </p>
                )}

                {omittedLocalImages > 0 && (
                  <p className="transfer-warn">
                    手動アップロード画像 {omittedLocalImages}
                    件はURL共有に含まれません（SNS自動サムネと画像URLは含まれます）。手動画像ごと移す場合は下のJSON書出を使ってください。
                  </p>
                )}

                <div className="url-row">
                  <input
                    type="text"
                    className="text-input tabular"
                    value={shareUrl}
                    readOnly
                    onFocus={(e) => e.currentTarget.select()}
                    aria-label="共有URL"
                  />
                  <button
                    type="button"
                    className="primary-btn"
                    onClick={() => void handleCopyUrl()}
                  >
                    {copiedUrl ? <Check size={15} /> : <Copy size={15} />}
                    {copiedUrl ? "コピー済" : "URLコピー"}
                  </button>
                </div>
              </>
            )}
          </section>

          {/* Section 2: Full JSON File Export / Import */}
          <section className="transfer-section">
            <h3 className="transfer-heading">
              <Download size={16} />
              JSONファイルで完全書き出し / 読み込み
            </h3>
            <p className="transfer-note">
              手動アップロード画像も含め全データを `.json`
              ファイルとして保存・復元できます。
            </p>
            <div className="transfer-btn-row">
              <button
                type="button"
                className="subtle-btn"
                disabled={counts.total === 0}
                onClick={onExportJson}
              >
                <Download size={14} />
                JSONファイル書き出し
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                style={{ display: "none" }}
                onChange={handleFileChange}
              />
              <button
                type="button"
                className="subtle-btn"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={14} />
                JSONファイル読み込み
              </button>
            </div>
          </section>

          {/* Section 3: Paste Share URL or JSON directly */}
          <section className="transfer-section">
            <h3 className="transfer-heading">
              <Link2 size={16} />
              共有URL / JSONテキストを貼り付けて取り込む
            </h3>
            <textarea
              className="text-area"
              rows={2}
              placeholder="共有URL（https://...#data=...）またはJSONテキストを貼り付け"
              value={pasteInput}
              onChange={(e) => {
                setPasteInput(e.target.value);
                setPasteError("");
              }}
            />
            {pasteError && <p className="transfer-error">{pasteError}</p>}
            <div className="transfer-btn-row">
              <button
                type="button"
                className="subtle-btn"
                disabled={!pasteInput.trim() || importing}
                onClick={() => void handleImportText("merge")}
              >
                既存データと統合
              </button>
              <button
                type="button"
                className="subtle-btn"
                disabled={!pasteInput.trim() || importing}
                onClick={() => void handleImportText("replace")}
              >
                上書きして取り込む
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

interface IncomingShareModalProps {
  incoming: SavedStore;
  existingTotal: number;
  onConfirm: (mode: "merge" | "replace") => void;
  onCancel: () => void;
}

export function IncomingShareModal({
  incoming,
  existingTotal,
  onConfirm,
  onCancel,
}: IncomingShareModalProps) {
  const counts = useMemo(() => countStoreEntries(incoming), [incoming]);

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="共有データの取り込み"
    >
      <div className="modal-card modal-card-sm">
        <div className="panel-header">
          <h2 className="panel-title">共有データを受信しました</h2>
          <button
            type="button"
            className="icon-btn"
            onClick={onCancel}
            aria-label="閉じる"
          >
            <X size={18} />
          </button>
        </div>
        <div className="modal-body">
          <p
            className="transfer-note tabular"
            style={{ fontSize: "0.9rem", color: "#0f172a" }}
          >
            合計 <strong>{counts.total}件</strong> のブースデータ（1日目{" "}
            {counts.byDay[1]}件 / 2日目 {counts.byDay[2]}件 / 3日目{" "}
            {counts.byDay[3]}件）を受け取りました。
          </p>
          {existingTotal > 0 ? (
            <p className="transfer-note">
              この端末には現在 {existingTotal}
              件保存されています。既存データと統合するか、上書きするか選んでください。
            </p>
          ) : (
            <p className="transfer-note">
              この端末のマップに保存して表示しますか？
            </p>
          )}
          <div
            className="transfer-btn-row"
            style={{ justifyContent: "flex-end", marginTop: 6 }}
          >
            <button type="button" className="subtle-btn" onClick={onCancel}>
              キャンセル
            </button>
            {existingTotal > 0 ? (
              <>
                <button
                  type="button"
                  className="subtle-btn"
                  onClick={() => onConfirm("replace")}
                >
                  上書き
                </button>
                <button
                  type="button"
                  className="primary-btn"
                  onClick={() => onConfirm("merge")}
                >
                  統合して取り込む
                </button>
              </>
            ) : (
              <button
                type="button"
                className="primary-btn"
                onClick={() => onConfirm("replace")}
              >
                取り込む
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
