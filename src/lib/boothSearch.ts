import {
  PRIORITY_META,
  type BoothEntry,
  type DayEntries,
  type MapBooth,
} from "../types";

/** Convert full-width alphanumeric chars to half-width */
function toHalfWidth(input: string): string {
  return input.replace(/[Ａ-Ｚａ-ｚ０-９]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0xfee0),
  );
}

/**
 * Normalize user booth queries such as:
 *   "東ア１２a" -> "東ア12"
 *   "東7 A 05ab" -> "東A5"
 *   "西あ01" -> "西あ1"
 *   "南 b 09b" -> "南b9"
 */
export function normalizeBoothQuery(raw: string): string {
  let q = toHalfWidth(raw).trim();
  q = q.replace(/[\s\-‐‑–—ー・　]+/g, "");
  q = q.replace(/^([東西南])[1-8]/, "$1");
  q = q.replace(/(\d+)(?:ab|a|b)$/i, "$1");
  q = q.replace(/(\D)0+(\d+)$/, "$1$2");
  return q;
}

export function searchBooths(
  rawQuery: string,
  allBooths: MapBooth[],
  entries: DayEntries,
  limit = 30,
): MapBooth[] {
  const trimmed = rawQuery.trim();
  if (!trimmed) return [];

  const norm = normalizeBoothQuery(trimmed);
  const normLower = norm.toLowerCase();
  const lowerRaw = toHalfWidth(trimmed).toLowerCase();

  const exactCase: MapBooth[] = [];
  const exactInsensitive: MapBooth[] = [];
  const prefix: MapBooth[] = [];
  const entryMatches: MapBooth[] = [];

  for (const booth of allBooths) {
    const shortCode = `${booth.block}${booth.number}`;
    const fullCode = booth.displayId;
    const shortLower = shortCode.toLowerCase();
    const fullLower = fullCode.toLowerCase();

    if (fullCode === norm || shortCode === norm) {
      exactCase.push(booth);
      continue;
    }

    if (fullLower === normLower || shortLower === normLower) {
      exactInsensitive.push(booth);
      continue;
    }

    if (
      normLower.length >= 2 &&
      (fullLower.startsWith(normLower) || shortLower.startsWith(normLower))
    ) {
      prefix.push(booth);
      continue;
    }

    const entry = entries[booth.id];
    if (entry) {
      const hay =
        `${entry.circleName} ${entry.memo} ${entry.snsAuthor ?? ""} ${entry.snsUrl}`.toLowerCase();
      if (hay.includes(lowerRaw)) {
        entryMatches.push(booth);
      }
    }
  }

  entryMatches.sort((a, b) => {
    const ea = entries[a.id];
    const eb = entries[b.id];
    if (ea && eb) return compareEntriesByPriority(ea, eb);
    return a.id.localeCompare(b.id, "ja");
  });

  return [...exactCase, ...exactInsensitive, ...entryMatches, ...prefix].slice(
    0,
    limit,
  );
}

export function compareEntriesByPriority(a: BoothEntry, b: BoothEntry): number {
  const rankA = a.color ? PRIORITY_META[a.color].rank : 99;
  const rankB = b.color ? PRIORITY_META[b.color].rank : 99;
  if (rankA !== rankB) return rankA - rankB;
  return a.boothId.localeCompare(b.boothId, "ja");
}
