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
  if (!raw || typeof raw !== "object") return null;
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
  const snsUrl = typeof r.snsUrl === "string" ? r.snsUrl.slice(0, 500) : "";
  const customImage = typeof r.customImage === "string" ? r.customImage : "";
  const snsThumbnailUrl =
    typeof r.snsThumbnailUrl === "string"
      ? r.snsThumbnailUrl.slice(0, 1000)
      : "";
  const snsAuthor =
    typeof r.snsAuthor === "string" ? r.snsAuthor.slice(0, 120) : undefined;
  const snsMediaUrls = Array.isArray(r.snsMediaUrls)
    ? r.snsMediaUrls
        .filter((u): u is string => typeof u === "string")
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

function sanitizeDayEntries(raw: unknown): DayEntries {
  if (!raw || typeof raw !== "object") return {};
  const out: DayEntries = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    const entry = sanitizeEntry(key, val);
    if (entry) out[key] = entry;
  }
  return out;
}

export function loadStore(): SavedStore {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createEmptyStore();
    return importStoreJson(raw);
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

export function importStoreJson(raw: string): SavedStore {
  const parsed = JSON.parse(raw) as unknown;
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Invalid JSON structure");
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.version !== 1 || !obj.days || typeof obj.days !== "object") {
    throw new Error("Invalid C109 map backup format");
  }
  const daysObj = obj.days as Record<string, unknown>;
  const result = createEmptyStore();
  for (const d of [1, 2, 3] as DayNumber[]) {
    result.days[d] = sanitizeDayEntries(daysObj[String(d)]);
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
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("Failed to read image file"));
    reader.readAsDataURL(file);
  });

  if (typeof Image === "undefined" || typeof document === "undefined") {
    return dataUrl;
  }

  return await new Promise<string>((resolve) => {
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
        resolve(dataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      const webp = canvas.toDataURL("image/webp", quality);
      if (webp.startsWith("data:image/webp")) {
        resolve(webp);
      } else {
        resolve(canvas.toDataURL("image/jpeg", quality));
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}
