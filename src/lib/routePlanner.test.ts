import { describe, expect, it } from "vitest";
import mapDataRaw from "../data/c109-map.json";
import type { BoothEntry, C109MapData } from "../types";
import { calculateWalkableRoute } from "./routePlanner";

const mapData = mapDataRaw as unknown as C109MapData;

function makeEntry(boothId: string, color: BoothEntry["color"]): BoothEntry {
  return {
    boothId,
    circleName: `Circle ${boothId}`,
    spaceSide: "",
    color,
    snsUrl: "",
    customImage: "",
    snsThumbnailUrl: "",
    memo: "",
    updatedAt: 1,
  };
}

describe("routePlanner", () => {
  it("computes a connected walkable aisle route across booths on East 1-3", () => {
    const east123 = mapData.pages.find((p) => p.id === "east123")!;
    const ids = ["東ア12", "東イ01", "東ウ30", "東ト15", "東ユ52"];
    const entries = Object.fromEntries(
      ids.map((id, i) => [id, makeEntry(id, i < 2 ? "red" : "blue")]),
    );

    const route = calculateWalkableRoute(east123, entries, {
      filter: "unbought",
      ordering: "shortest",
    });

    expect(route).not.toBeNull();
    expect(route!.stops).toHaveLength(5);
    expect(route!.segments).toHaveLength(4);
    expect(route!.svgDistance).toBeGreaterThan(200);
    expect(route!.metersEstimate).toBeGreaterThan(50);
    // Every segment should have at least 2 points and stay within page viewBox
    const [vx, vy, vw, vh] = east123.viewBox;
    for (const seg of route!.segments) {
      expect(seg.length).toBeGreaterThanOrEqual(2);
      for (const [x, y] of seg) {
        expect(x).toBeGreaterThanOrEqual(vx - 5);
        expect(x).toBeLessThanOrEqual(vx + vw + 5);
        expect(y).toBeGreaterThanOrEqual(vy - 5);
        expect(y).toBeLessThanOrEqual(vy + vh + 5);
      }
    }
  });

  it("respects priority_groups ordering (red before yellow before blue)", () => {
    const east7 = mapData.pages.find((p) => p.id === "east7")!;
    const entries: Record<string, BoothEntry> = {
      東A01: makeEntry("東A01", "blue"),
      東M48: makeEntry("東M48", "red"),
      東B01: makeEntry("東B01", "yellow"),
      東A20: makeEntry("東A20", "red"),
      東W01: makeEntry("東W01", "green"),
    };

    const route = calculateWalkableRoute(east7, entries, {
      filter: "unbought",
      ordering: "priority",
    });

    expect(route).not.toBeNull();
    // Green excluded under unbought filter
    expect(route!.stops.map((s) => s.entry.color)).toEqual([
      "red",
      "red",
      "yellow",
      "blue",
    ]);
  });

  it("handles diagonal East 7 wall booths and returns null when fewer than 2 targets", () => {
    const east7 = mapData.pages.find((p) => p.id === "east7")!;
    const single = { 東A05: makeEntry("東A05", "red") };
    expect(
      calculateWalkableRoute(east7, single, {
        filter: "unbought",
        ordering: "shortest",
      }),
    ).toBeNull();

    const pair = {
      東A05: makeEntry("東A05", "red"),
      東A18: makeEntry("東A18", "yellow"),
    };
    const route = calculateWalkableRoute(east7, pair, {
      filter: "unbought",
      ordering: "shortest",
    });
    expect(route).not.toBeNull();
    expect(route!.stops).toHaveLength(2);
  });
});
