import { isSafeHttpUrl } from "./snsThumbnail";
import type {
  BoothEntry,
  BoothStatus,
  DayEntries,
  DayNumber,
  SavedStore,
  SpaceSide,
} from "../types";

export const STORAGE_KEY = "c109-floor-map:v1";

const VALID_COLORS = new Set<string>([
  "red",
  "yellow",
  "blue",
  "green",
  "grey",
]);
const VALID_SIDES = new Set<string>(["", "a", "b", "ab"]);
const FORBIDDEN_KEYS = new Set<string>([
  "__proto__",
  "constructor",
  "prototype",
]);
const MAX_IMAGE_DATA_URL_LEN = 500_000;
const SAFE_DATA_IMAGE_RE =
  /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;

export function isSafeImageSource(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (isSafeHttpUrl(trimmed)) return trimmed.length <= 2000;
  if (
    trimmed.length <= MAX_IMAGE_DATA_URL_LEN &&
    SAFE_DATA_IMAGE_RE.test(trimmed)
  ) {
    return true;
  }
  return false;
}

export function createEmptyStore(): SavedStore {
  return {
    version: 1,
    days: {
      1: {},
      2: {},
      3: {},
    },
  };
}

function sanitizeEntry(boothId: string, raw: unknown): BoothEntry | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const color: BoothStatus =
    typeof r.color === "string" && VALID_COLORS.has(r.color)
      ? (r.color as BoothStatus)
      : null;
  const spaceSide: SpaceSide =
    typeof r.spaceSide === "string" && VALID_SIDES.has(r.spaceSide)
      ? (r.spaceSide as SpaceSide)
      : "";
  const circleName =
    typeof r.circleName === "string" ? r.circleName.slice(0, 120) : "";
  const rawSnsUrl =
    typeof r.snsUrl === "string" ? r.snsUrl.trim().slice(0, 500) : "";
  const snsUrl = rawSnsUrl && isSafeHttpUrl(rawSnsUrl) ? rawSnsUrl : "";
  const rawCustomImage =
    typeof r.customImage === "string" ? r.customImage.trim() : "";
  const customImage =
    rawCustomImage && isSafeImageSource(rawCustomImage) ? rawCustomImage : "";
  const rawThumb =
    typeof r.snsThumbnailUrl === "string"
      ? r.snsThumbnailUrl.trim().slice(0, 1000)
      : "";
  const snsThumbnailUrl = rawThumb && isSafeHttpUrl(rawThumb) ? rawThumb : "";
  const snsAuthor =
    typeof r.snsAuthor === "string" ? r.snsAuthor.slice(0, 120) : undefined;
  const snsMediaUrls = Array.isArray(r.snsMediaUrls)
    ? r.snsMediaUrls
        .filter((u): u is string => typeof u === "string" && isSafeHttpUrl(u))
        .slice(0, 8)
    : undefined;
  const memo = typeof r.memo === "string" ? r.memo.slice(0, 500) : "";
  const updatedAt =
    typeof r.updatedAt === "number" && Number.isFinite(r.updatedAt)
      ? r.updatedAt
      : Date.now();

  return {
    boothId,
    circleName,
    spaceSide,
    color,
    snsUrl,
    customImage,
    snsThumbnailUrl,
    snsMediaUrls,
    snsAuthor,
    memo,
    updatedAt,
  };
}

function sanitizeDayEntries(
  raw: unknown,
  validBoothIds?: ReadonlySet<string>,
): DayEntries {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: DayEntries = Object.create(null);
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    if (validBoothIds && !validBoothIds.has(key)) continue;
    const entry = sanitizeEntry(key, val);
    if (entry) {
      Object.defineProperty(out, key, {
        value: entry,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }
  return out;
}

export function loadStore(validBoothIds?: ReadonlySet<string>): SavedStore {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createEmptyStore();
    return importStoreJson(raw, validBoothIds);
  } catch {
    return createEmptyStore();
  }
}

export function saveStore(store: SavedStore): { ok: boolean; error?: string } {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `保存容量の上限に達しました (${err.message})。画像サイズを小さくするか不要なデータを削除してください。`
          : "ローカル保存に失敗しました。",
    };
  }
}

export function exportStoreJson(store: SavedStore): string {
  return JSON.stringify(store, null, 2);
}

export function importStoreJson(
  raw: string,
  validBoothIds?: ReadonlySet<string>,
): SavedStore {
  const parsed = JSON.parse(raw) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Invalid JSON structure");
  }
  const obj = parsed as Record<string, unknown>;
  if (
    obj.version !== 1 ||
    !obj.days ||
    typeof obj.days !== "object" ||
    Array.isArray(obj.days)
  ) {
    throw new Error("Invalid C109 map backup format");
  }
  const daysObj = obj.days as Record<string, unknown>;
  const result = createEmptyStore();
  for (const d of [1, 2, 3] as DayNumber[]) {
    result.days[d] = sanitizeDayEntries(daysObj[String(d)], validBoothIds);
  }
  return result;
}

/**
 * Resize and compress a user-selected or pasted image into a compact data URL
 * suitable for localStorage persistence and offline viewing at Big Sight.
 */
export async function compressImageFile(
  file: Blob,
  maxDim = 640,
  quality = 0.82,
): Promise<string> {
  if (
    file.type &&
    (!file.type.startsWith("image/") || file.type === "image/svg+xml")
  ) {
    throw new Error("Unsupported image format");
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("Failed to read image file"));
    reader.readAsDataURL(file);
  });

  if (typeof Image === "undefined" || typeof document === "undefined") {
    if (!isSafeImageSource(dataUrl)) {
      throw new Error("Unsupported image data");
    }
    return dataUrl;
  }

  return await new Promise<string>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("Canvas context unavailable"));
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      const webp = canvas.toDataURL("image/webp", quality);
      const encoded = webp.startsWith("data:image/webp")
        ? webp
        : canvas.toDataURL("image/jpeg", quality);
      if (!isSafeImageSource(encoded)) {
        reject(new Error("Encoded image exceeds safe size limit"));
        return;
      }
      resolve(encoded);
    };
    img.onerror = () => reject(new Error("Failed to decode image file"));
    img.src = dataUrl;
  });
}
