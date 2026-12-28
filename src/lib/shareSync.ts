import { isSafeHttpUrl } from "./snsThumbnail";
import { createEmptyStore } from "./storage";
import type {
  BoothEntry,
  BoothStatus,
  DayEntries,
  DayNumber,
  PriorityColor,
  SavedStore,
  SpaceSide,
} from "../types";

export const SHARE_HASH_KEY = "data=";
export const QR_MAX_URL_LENGTH = 1800;

const COLOR_TO_CODE: Record<PriorityColor, string> = {
  red: "r",
  yellow: "y",
  blue: "b",
  green: "g",
  grey: "k",
};

const CODE_TO_COLOR: Record<string, PriorityColor> = {
  r: "red",
  y: "yellow",
  b: "blue",
  g: "green",
  k: "grey",
};

const VALID_SIDES = new Set<string>(["", "a", "b", "ab"]);
const FORBIDDEN_KEYS = new Set<string>([
  "__proto__",
  "constructor",
  "prototype",
]);

/** Compact tuple: [boothId, circleName, spaceSide, colorCode, snsUrl, snsThumbnailUrl, customHttpImg, memo] */
type CompactEntry = [
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
];

interface CompactWirePayload {
  v: 1;
  d: Partial<Record<"1" | "2" | "3", CompactEntry[]>>;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function base64UrlToBytes(b64: string): Uint8Array {
  const padded =
    b64.replace(/-/g, "+").replace(/_/g, "/") +
    "===".slice((b64.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function compressDeflateRaw(
  input: Uint8Array,
): Promise<Uint8Array | null> {
  if (typeof CompressionStream === "undefined") return null;
  try {
    const stream = new Blob([new Uint8Array(input)])
      .stream()
      .pipeThrough(new CompressionStream("deflate-raw"));
    const buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  } catch {
    return null;
  }
}

async function decompressDeflateRaw(input: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("DecompressionStream unavailable in this browser");
  }
  const stream = new Blob([new Uint8Array(input)])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"));
  const buf = await new Response(stream).arrayBuffer();
  return new Uint8Array(buf);
}

export interface EncodedShareResult {
  encoded: string;
  omittedLocalImages: number;
  totalEntries: number;
}

export async function encodeSharePayload(
  store: SavedStore,
): Promise<EncodedShareResult> {
  const wire: CompactWirePayload = { v: 1, d: {} };
  let omittedLocalImages = 0;
  let totalEntries = 0;

  for (const day of [1, 2, 3] as DayNumber[]) {
    const entries = Object.values(store.days[day]);
    if (entries.length === 0) continue;

    const list: CompactEntry[] = [];
    for (const e of entries) {
      totalEntries++;
      let customHttpImg = "";
      if (e.customImage) {
        if (isSafeHttpUrl(e.customImage)) {
          customHttpImg = e.customImage.trim();
        } else if (e.customImage.startsWith("data:")) {
          omittedLocalImages++;
        }
      }
      const snsUrl = e.snsUrl && isSafeHttpUrl(e.snsUrl) ? e.snsUrl.trim() : "";
      const thumb =
        e.snsThumbnailUrl && isSafeHttpUrl(e.snsThumbnailUrl)
          ? e.snsThumbnailUrl.trim()
          : "";
      const colorCode = e.color ? COLOR_TO_CODE[e.color] : "";

      list.push([
        e.boothId,
        e.circleName.slice(0, 120),
        e.spaceSide,
        colorCode,
        snsUrl.slice(0, 500),
        thumb.slice(0, 1000),
        customHttpImg.slice(0, 1000),
        e.memo.slice(0, 500),
      ]);
    }
    wire.d[String(day) as "1" | "2" | "3"] = list;
  }

  const rawBytes = new TextEncoder().encode(JSON.stringify(wire));
  const compressed = await compressDeflateRaw(rawBytes);

  if (compressed && compressed.length < rawBytes.length) {
    return {
      encoded: `z1.${bytesToBase64Url(compressed)}`,
      omittedLocalImages,
      totalEntries,
    };
  }

  return {
    encoded: `p1.${bytesToBase64Url(rawBytes)}`,
    omittedLocalImages,
    totalEntries,
  };
}

export async function decodeSharePayload(
  encoded: string,
  validBoothIds?: ReadonlySet<string>,
): Promise<SavedStore> {
  const trimmed = encoded.trim();
  let jsonBytes: Uint8Array;

  if (trimmed.startsWith("z1.")) {
    const compressed = base64UrlToBytes(trimmed.slice(3));
    jsonBytes = await decompressDeflateRaw(compressed);
  } else if (trimmed.startsWith("p1.")) {
    jsonBytes = base64UrlToBytes(trimmed.slice(3));
  } else {
    throw new Error("Unknown share payload version");
  }

  const parsed = JSON.parse(new TextDecoder().decode(jsonBytes)) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Invalid share payload object");
  }
  const obj = parsed as Record<string, unknown>;
  if (
    obj.v !== 1 ||
    !obj.d ||
    typeof obj.d !== "object" ||
    Array.isArray(obj.d)
  ) {
    throw new Error("Invalid share payload format");
  }

  const daysObj = obj.d as Record<string, unknown>;
  const store = createEmptyStore();
  const now = Date.now();

  for (const day of [1, 2, 3] as DayNumber[]) {
    const rawList = daysObj[String(day)];
    if (!Array.isArray(rawList)) continue;
    const dayMap: DayEntries = Object.create(null);

    for (const item of rawList) {
      if (!Array.isArray(item) || item.length < 4) continue;
      const boothId = typeof item[0] === "string" ? item[0] : "";
      if (!boothId || FORBIDDEN_KEYS.has(boothId)) continue;
      if (validBoothIds && !validBoothIds.has(boothId)) continue;

      const circleName =
        typeof item[1] === "string" ? item[1].slice(0, 120) : "";
      const rawSide = typeof item[2] === "string" ? item[2] : "";
      const spaceSide: SpaceSide = VALID_SIDES.has(rawSide)
        ? (rawSide as SpaceSide)
        : "";
      const rawColor = typeof item[3] === "string" ? item[3] : "";
      const color: BoothStatus = CODE_TO_COLOR[rawColor] ?? null;
      const rawSns =
        typeof item[4] === "string" ? item[4].trim().slice(0, 500) : "";
      const snsUrl = rawSns && isSafeHttpUrl(rawSns) ? rawSns : "";
      const rawThumb =
        typeof item[5] === "string" ? item[5].trim().slice(0, 1000) : "";
      const snsThumbnailUrl =
        rawThumb && isSafeHttpUrl(rawThumb) ? rawThumb : "";
      const rawImg =
        typeof item[6] === "string" ? item[6].trim().slice(0, 1000) : "";
      const customImage = rawImg && isSafeHttpUrl(rawImg) ? rawImg : "";
      const memo = typeof item[7] === "string" ? item[7].slice(0, 500) : "";

      const entry: BoothEntry = {
        boothId,
        circleName,
        spaceSide,
        color,
        snsUrl,
        customImage,
        snsThumbnailUrl,
        memo,
        updatedAt: now,
      };

      Object.defineProperty(dayMap, boothId, {
        value: entry,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }

    store.days[day] = dayMap;
  }

  return store;
}

export function buildShareUrl(baseUrl: string, encoded: string): string {
  const cleanBase = baseUrl.split("#")[0];
  return `${cleanBase}#${SHARE_HASH_KEY}${encoded}`;
}

export function extractShareParamFromHash(hash: string): string | null {
  const clean = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!clean.startsWith(SHARE_HASH_KEY)) return null;
  const val = clean.slice(SHARE_HASH_KEY.length).trim();
  return val.length > 0 ? val : null;
}

export function countStoreEntries(store: SavedStore): {
  total: number;
  byDay: Record<DayNumber, number>;
} {
  const byDay: Record<DayNumber, number> = {
    1: Object.keys(store.days[1]).length,
    2: Object.keys(store.days[2]).length,
    3: Object.keys(store.days[3]).length,
  };
  return { total: byDay[1] + byDay[2] + byDay[3], byDay };
}

export function mergeStores(
  base: SavedStore,
  incoming: SavedStore,
): SavedStore {
  const merged = createEmptyStore();
  for (const day of [1, 2, 3] as DayNumber[]) {
    const out: DayEntries = Object.create(null);
    for (const [id, entry] of Object.entries(base.days[day])) {
      if (FORBIDDEN_KEYS.has(id)) continue;
      Object.defineProperty(out, id, {
        value: entry,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    for (const [id, entry] of Object.entries(incoming.days[day])) {
      if (FORBIDDEN_KEYS.has(id)) continue;
      Object.defineProperty(out, id, {
        value: entry,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    merged.days[day] = out;
  }
  return merged;
}
