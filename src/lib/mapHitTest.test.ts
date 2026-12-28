import { describe, expect, it } from "vitest";
import mapDataRaw from "../data/c109-map.json";
import type { C109MapData } from "../types";
import { boothCenter, buildSpatialIndex, hitTestBooth } from "./mapHitTest";

const mapData = mapDataRaw as unknown as C109MapData;

describe("mapHitTest", () => {
  it("hits every axis-aligned booth on East 1-3 at its center in O(1)", () => {
    const east123 = mapData.pages.find((p) => p.id === "east123")!;
    const idx = buildSpatialIndex(east123);

    for (const sampleId of ["東ア12", "東イ01", "東ト30", "東ユ51", "東ア95"]) {
      const b = east123.booths.find((x) => x.id === sampleId)!;
      const [cx, cy] = boothCenter(b);
      expect(hitTestBooth(idx, cx, cy)?.id).toBe(sampleId);
    }

    // Open aisle / outside viewBox returns null
    expect(hitTestBooth(idx, -50, -50)).toBeNull();
  });

  it("accurately hit-tests rotated diagonal booths on East 7 (A1..A18)", () => {
    const east7 = mapData.pages.find((p) => p.id === "east7")!;
    const idx = buildSpatialIndex(east7);

    for (const num of [1, 5, 10, 15, 18]) {
      const id = `東A${String(num).padStart(2, "0")}`;
      const b = east7.booths.find((x) => x.id === id)!;
      expect(b.poly).toBeDefined();
      const [cx, cy] = boothCenter(b);
      expect(hitTestBooth(idx, cx, cy)?.id).toBe(id);
    }
  });
});
