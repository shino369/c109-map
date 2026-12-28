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
  // Remove whitespace and common separators
  q = q.replace(/[\s\-‐‑–—ー・　]+/g, "");
  // Collapse hall digits directly after area prefix (e.g. 東7A12 -> 東A12, 西2あ1 -> 西あ1)
  q = q.replace(/^([東西南])[1-8]/, "$1");
  // Strip optional trailing Comiket space side (a, b, ab) when following digits
  q = q.replace(/(\d+)(?:ab|a|b)$/i, "$1");
  // Strip leading zeros in booth number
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
  const lowerRaw = toHalfWidth(trimmed).toLowerCase();

  const exact: MapBooth[] = [];
  const prefix: MapBooth[] = [];
  const entryMatches: MapBooth[] = [];
  const seen = new Set<string>();

  for (const booth of allBooths) {
    const shortCode = `${booth.block}${booth.number}`;
    const fullCode = booth.displayId; // e.g. 東ア12, 東A1

    if (fullCode === norm || shortCode === norm) {
      exact.push(booth);
      seen.add(booth.id);
      continue;
    }

    if (
      norm.length >= 2 &&
      (fullCode.startsWith(norm) || shortCode.startsWith(norm))
    ) {
      prefix.push(booth);
      seen.add(booth.id);
      continue;
    }

    const entry = entries[booth.id];
    if (entry) {
      const hay =
        `${entry.circleName} ${entry.memo} ${entry.snsAuthor ?? ""} ${entry.snsUrl}`.toLowerCase();
      if (hay.includes(lowerRaw)) {
        entryMatches.push(booth);
        seen.add(booth.id);
      }
    }
  }

  // Sort exact & prefix by hall/number, entryMatches by priority
  entryMatches.sort((a, b) => {
    const ea = entries[a.id];
    const eb = entries[b.id];
    if (ea && eb) return compareEntriesByPriority(ea, eb);
    return a.id.localeCompare(b.id, "ja");
  });

  return [...exact, ...entryMatches, ...prefix].slice(0, limit);
}

export function compareEntriesByPriority(a: BoothEntry, b: BoothEntry): number {
  const rankA = a.color ? PRIORITY_META[a.color].rank : 99;
  const rankB = b.color ? PRIORITY_META[b.color].rank : 99;
  if (rankA !== rankB) return rankA - rankB;
  return a.boothId.localeCompare(b.boothId, "ja");
}
