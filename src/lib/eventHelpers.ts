import type {
  BoothStatus,
  DayNumber,
  EventDate,
  MapBooth,
  MapPage,
  PageId,
  SpaceSide,
} from "../types";

/** Convert full-width alphanumeric characters to half-width */
function toHalfWidth(input: string): string {
  return input.replace(/[Ａ-Ｚａ-ｚ０-９]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0xfee0),
  );
}

/**
 * Pick the default event day matching the user's current local calendar date.
 * - 2026-12-29 -> Day 1
 * - 2026-12-30 -> Day 2
 * - 2026-12-31 -> Day 3
 * Falls back to Day 1 outside the event dates.
 */
export function getDefaultEventDay(
  dates: readonly EventDate[],
  now: Date = new Date(),
): DayNumber {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  const today = `${y}-${m}-${d}`;
  const matched = dates.find((ev) => ev.date === today);
  return matched ? matched.day : 1;
}

/**
 * Floating preview windows on the map are shown only for booths that have not
 * been visited/bought yet (red / yellow / blue). Green (bought), grey (failed),
 * and uncolored booths are excluded.
 */
export function isPreviewEligibleColor(color: BoothStatus): boolean {
  return color === "red" || color === "yellow" || color === "blue";
}

export interface ParsedManualSpace {
  booth: MapBooth | null;
  spaceSide: SpaceSide;
  detectedPageId: PageId | null;
}

/**
 * Parse a manually entered space identifier (e.g. "東ア12a", "東3ユ51ab",
 * "東7 A05", "西あ10", "南a28b", "ア12", "A05") into a concrete C109 MapBooth
 * and optional spaceSide ("a" | "b" | "ab").
 */
export function parseManualSpaceInput(
  raw: string,
  preferredPageId: PageId,
  pages: readonly MapPage[],
): ParsedManualSpace {
  const cleaned = toHalfWidth(raw)
    .trim()
    .replace(/[\s\-‐‑–—ー・　]+/g, "");
  if (!cleaned) {
    return { booth: null, spaceSide: "", detectedPageId: null };
  }

  let candidatePages: MapPage[];
  let body = cleaned;

  const areaMatch = cleaned.match(/^([東西南])([1-8])?(.*)$/);
  if (areaMatch) {
    const [, area, hallDigit, rest] = areaMatch;
    body = rest;
    if (area === "東") {
      if (hallDigit === "7") {
        candidatePages = pages.filter((p) => p.id === "east7");
      } else if (hallDigit === "1" || hallDigit === "2" || hallDigit === "3") {
        candidatePages = pages.filter((p) => p.id === "east123");
      } else {
        candidatePages = pages.filter(
          (p) => p.id === "east123" || p.id === "east7",
        );
      }
    } else if (area === "西") {
      candidatePages = pages.filter((p) => p.id === "west12");
    } else {
      candidatePages = pages.filter((p) => p.id === "south12");
    }
  } else {
    // Prioritize the currently selected hall first, then all other halls
    candidatePages = [
      ...pages.filter((p) => p.id === preferredPageId),
      ...pages.filter((p) => p.id !== preferredPageId),
    ];
  }

  const m = body.match(/^([^\d]+?)0*(\d+)(ab|a|b)?$/i);
  if (!m) {
    return { booth: null, spaceSide: "", detectedPageId: null };
  }

  const blockRaw = m[1];
  const number = Number(m[2]);
  const sideRaw = (m[3] ?? "").toLowerCase();
  const spaceSide: SpaceSide =
    sideRaw === "ab" || sideRaw === "a" || sideRaw === "b" ? sideRaw : "";

  if (!Number.isInteger(number) || number <= 0) {
    return { booth: null, spaceSide, detectedPageId: null };
  }

  // Pass 1: exact block case match (distinguishes East 7 "A" vs South 1-2 "a")
  for (const p of candidatePages) {
    const found = p.booths.find(
      (b) => b.block === blockRaw && b.number === number,
    );
    if (found) {
      return { booth: found, spaceSide, detectedPageId: found.pageId };
    }
  }

  // Pass 2: case-insensitive block match (e.g. user typed "a05" while East 7 is selected)
  const blockLower = blockRaw.toLowerCase();
  for (const p of candidatePages) {
    const found = p.booths.find(
      (b) => b.block.toLowerCase() === blockLower && b.number === number,
    );
    if (found) {
      return { booth: found, spaceSide, detectedPageId: found.pageId };
    }
  }

  return { booth: null, spaceSide, detectedPageId: null };
}

/** Return sorted unique block names for a hall page (wall blocks first, then island blocks) */
export function getOrderedBlocksForPage(page: MapPage): string[] {
  const wallBlocks: string[] = [];
  const islandBlocks: string[] = [];
  const seen = new Set<string>();
  for (const b of page.booths) {
    if (seen.has(b.block)) continue;
    seen.add(b.block);
    if (b.isWall) wallBlocks.push(b.block);
    else islandBlocks.push(b.block);
  }
  return [...wallBlocks, ...islandBlocks];
}
