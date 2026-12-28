import { describe, expect, it } from "vitest";
import mapDataRaw from "../data/c109-map.json";
import type { C109MapData } from "../types";
import { isShutterMaeBooth } from "./shutterBooths";

const mapData = mapDataRaw as unknown as C109MapData;

describe("isShutterMaeBooth", () => {
  it("matches exact recessed shutter-bay booths in East 1-3", () => {
    const east123 = mapData.pages.find((p) => p.id === "east123")!;
    const shutterIds = east123.booths
      .filter((b) => isShutterMaeBooth(b))
      .map((b) => b.id);

    expect(shutterIds).toHaveLength(21);
    for (const id of [
      "東ア04",
      "東ア07",
      "東ア16",
      "東ア19",
      "東ア30",
      "東ア32",
      "東ア47",
      "東ア48",
      "東ア49",
      "東ア64",
      "東ア65",
      "東ア66",
      "東ア77",
      "東ア80",
    ]) {
      expect(shutterIds).toContain(id);
    }

    // Adjacent indoor wall booths and island booths are not shutter-mae
    for (const nonShutter of [
      "東ア03",
      "東ア08",
      "東ア29",
      "東ア33",
      "東ア46",
      "東ア50",
      "東ア63",
      "東ア67",
      "東ナ28",
      "東ナ26",
    ]) {
      expect(shutterIds).not.toContain(nonShutter);
    }
  });

  it("matches West 1-2 and South 1-2 shutter bays and excludes East 7", () => {
    const byPage = Object.fromEntries(
      mapData.pages.map((p) => [
        p.id,
        p.booths.filter((b) => isShutterMaeBooth(b)).map((b) => b.id),
      ]),
    );

    expect(byPage.west12).toHaveLength(21);
    expect(byPage.west12).toContain("西あ43");
    expect(byPage.west12).toContain("西め52");
    expect(byPage.west12).not.toContain("西あ42");
    expect(byPage.west12).not.toContain("西め01");

    expect(byPage.south12).toHaveLength(6);
    expect(byPage.south12).toContain("南a28");
    expect(byPage.south12).toContain("南a40");
    expect(byPage.south12).not.toContain("南a26");

    expect(byPage.east7).toHaveLength(0);
  });
});
