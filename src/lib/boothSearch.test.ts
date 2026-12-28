import { describe, expect, it } from "vitest";
import mapDataRaw from "../data/c109-map.json";
import type { C109MapData, DayEntries } from "../types";
import {
  compareEntriesByPriority,
  normalizeBoothQuery,
  searchBooths,
} from "./boothSearch";

const mapData = mapDataRaw as unknown as C109MapData;
const allBooths = mapData.pages.flatMap((p) => p.booths);

describe("boothSearch", () => {
  it("normalizes full-width digits, spaces, and space side suffixes", () => {
    expect(normalizeBoothQuery("東ア１２a")).toBe("東ア12");
    expect(normalizeBoothQuery("東7 A 05ab")).toBe("東A5");
    expect(normalizeBoothQuery("西あ01")).toBe("西あ1");
    expect(normalizeBoothQuery("  南 b 09b  ")).toBe("南b9");
  });

  it("finds exact booth matches across all 4 pages including case-insensitive Latin blocks", () => {
    const emptyEntries: DayEntries = {};
    expect(searchBooths("東ア12", allBooths, emptyEntries)[0]?.id).toBe(
      "東ア12",
    );
    expect(searchBooths("ア12", allBooths, emptyEntries)[0]?.id).toBe("東ア12");
    expect(searchBooths("東7 A1", allBooths, emptyEntries)[0]?.id).toBe(
      "東A01",
    );
    expect(searchBooths("東7 a1", allBooths, emptyEntries)[0]?.id).toBe(
      "東A01",
    );
    expect(searchBooths("東a12", allBooths, emptyEntries)[0]?.id).toBe("東A12");
    expect(searchBooths("西め73", allBooths, emptyEntries)[0]?.id).toBe(
      "西め73",
    );
    expect(searchBooths("南f31", allBooths, emptyEntries)[0]?.id).toBe("南f31");
    expect(searchBooths("南F31", allBooths, emptyEntries)[0]?.id).toBe("南f31");
    expect(searchBooths("南2 B12", allBooths, emptyEntries)[0]?.id).toBe(
      "南b12",
    );
    // Exact case still ranks first when ambiguous without area prefix
    expect(searchBooths("A12", allBooths, emptyEntries)[0]?.id).toBe("東A12");
    expect(searchBooths("a12", allBooths, emptyEntries)[0]?.id).toBe("南a12");
  });

  it("matches saved circle names and memos", () => {
    const entries: DayEntries = {
      東ア12: {
        boothId: "東ア12",
        circleName: "ほげほげ堂",
        spaceSide: "a",
        color: "red",
        snsUrl: "",
        customImage: "",
        snsThumbnailUrl: "",
        memo: "新刊セット",
        updatedAt: 100,
      },
    };
    const hits = searchBooths("ほげほげ", allBooths, entries);
    expect(hits.map((b) => b.id)).toContain("東ア12");
    const memoHits = searchBooths("新刊セット", allBooths, entries);
    expect(memoHits.map((b) => b.id)).toContain("東ア12");
  });

  it("orders entries by priority red > yellow > blue > green > grey > uncolored", () => {
    const make = (boothId: string, color: DayEntries[string]["color"]) => ({
      boothId,
      circleName: "",
      spaceSide: "" as const,
      color,
      snsUrl: "",
      customImage: "",
      snsThumbnailUrl: "",
      memo: "",
      updatedAt: 1,
    });
    const list = [
      make("東ア05", "grey"),
      make("東ア04", "blue"),
      make("東ア03", null),
      make("東ア02", "green"),
      make("東ア01", "red"),
      make("東ア06", "yellow"),
    ];
    list.sort(compareEntriesByPriority);
    expect(list.map((e) => e.color)).toEqual([
      "red",
      "yellow",
      "blue",
      "green",
      "grey",
      null,
    ]);
  });
});
