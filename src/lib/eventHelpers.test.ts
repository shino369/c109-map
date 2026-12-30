import { describe, expect, it } from "vitest";
import mapDataRaw from "../data/c109-map.json";
import type { C109MapData } from "../types";
import {
  getDefaultEventDay,
  getOrderedBlocksForPage,
  isPreviewEligibleColor,
  parseManualSpaceInput,
} from "./eventHelpers";

const mapData = mapDataRaw as unknown as C109MapData;

describe("getDefaultEventDay", () => {
  it("returns matching C109 day for Dec 29, 30, 31 in local time", () => {
    expect(
      getDefaultEventDay(mapData.dates, new Date(2026, 11, 29, 9, 0)),
    ).toBe(1);
    expect(
      getDefaultEventDay(mapData.dates, new Date(2026, 11, 30, 19, 47)),
    ).toBe(2);
    expect(
      getDefaultEventDay(mapData.dates, new Date(2026, 11, 31, 8, 30)),
    ).toBe(3);
  });

  it("falls back to Day 1 outside the event dates", () => {
    expect(
      getDefaultEventDay(mapData.dates, new Date(2026, 11, 28, 23, 0)),
    ).toBe(1);
    expect(getDefaultEventDay(mapData.dates, new Date(2027, 0, 1, 10, 0))).toBe(
      1,
    );
  });
});

describe("isPreviewEligibleColor", () => {
  it("allows only unbought/unvisited colors (red, yellow, blue)", () => {
    expect(isPreviewEligibleColor("red")).toBe(true);
    expect(isPreviewEligibleColor("yellow")).toBe(true);
    expect(isPreviewEligibleColor("blue")).toBe(true);
    expect(isPreviewEligibleColor("green")).toBe(false);
    expect(isPreviewEligibleColor("grey")).toBe(false);
    expect(isPreviewEligibleColor(null)).toBe(false);
  });
});

describe("parseManualSpaceInput", () => {
  it("parses full and shorthand booth inputs across all 4 halls", () => {
    const r1 = parseManualSpaceInput("東ア１２ａ", "east123", mapData.pages);
    expect(r1.booth?.id).toBe("東ア12");
    expect(r1.spaceSide).toBe("a");
    expect(r1.detectedPageId).toBe("east123");

    const r2 = parseManualSpaceInput("東3ユ51ab", "west12", mapData.pages);
    expect(r2.booth?.id).toBe("東ユ51");
    expect(r2.spaceSide).toBe("ab");
    expect(r2.detectedPageId).toBe("east123");

    const r3 = parseManualSpaceInput("東7 A-05b", "east123", mapData.pages);
    expect(r3.booth?.id).toBe("東A05");
    expect(r3.spaceSide).toBe("b");
    expect(r3.detectedPageId).toBe("east7");

    const r4 = parseManualSpaceInput("西あ10", "east123", mapData.pages);
    expect(r4.booth?.id).toBe("西あ10");
    expect(r4.spaceSide).toBe("");
    expect(r4.detectedPageId).toBe("west12");

    const r5 = parseManualSpaceInput("南a28b", "east123", mapData.pages);
    expect(r5.booth?.id).toBe("南a28");
    expect(r5.spaceSide).toBe("b");
    expect(r5.detectedPageId).toBe("south12");

    // Shorthand without area uses preferred hall / case-sensitive block match
    const r6 = parseManualSpaceInput("A05", "east7", mapData.pages);
    expect(r6.booth?.id).toBe("東A05");
    const r7 = parseManualSpaceInput("a05", "south12", mapData.pages);
    expect(r7.booth?.id).toBe("南a05");
  });

  it("returns null for non-existent C109 space numbers like skipped wall slots", () => {
    const skipped = parseManualSpaceInput("東ア89", "east123", mapData.pages);
    expect(skipped.booth).toBeNull();
  });

  it("orders wall blocks before island blocks for venue dropdowns", () => {
    const east123 = mapData.pages.find((p) => p.id === "east123")!;
    const blocks = getOrderedBlocksForPage(east123);
    expect(blocks[0]).toBe("ア");
    expect(blocks.length).toBe(37);
  });
});
