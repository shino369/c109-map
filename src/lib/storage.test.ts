import { beforeEach, describe, expect, it } from "vitest";
import {
  createEmptyStore,
  exportStoreJson,
  importStoreJson,
  isSafeImageSource,
  loadStore,
  saveStore,
} from "./storage";

describe("storage", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("round-trips saved store through localStorage and JSON export/import", () => {
    const store = createEmptyStore();
    store.days[1]["東ア12"] = {
      boothId: "東ア12",
      circleName: "テストサークル",
      spaceSide: "ab",
      color: "red",
      snsUrl: "https://x.com/test/status/1",
      customImage:
        "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=",
      snsThumbnailUrl: "https://pbs.twimg.com/media/1.jpg",
      memo: "新刊",
      updatedAt: 12345,
    };

    saveStore(store);
    const loaded = loadStore();
    expect(loaded.days[1]["東ア12"]?.circleName).toBe("テストサークル");

    const json = exportStoreJson(loaded);
    const imported = importStoreJson(json);
    expect(imported.days[1]["東ア12"]?.color).toBe("red");
    expect(imported.days[1]["東ア12"]?.customImage).toMatch(
      /^data:image\/webp;base64,/,
    );
    expect(imported.days[2]).toEqual({});
  });

  it("blocks prototype pollution, unknown booth IDs, arrays, and unsafe URI schemes on import", () => {
    const validIds = new Set(["東ア12"]);
    const malicious = JSON.stringify({
      version: 1,
      days: {
        1: {
          ["__proto__"]: { color: "red", circleName: "pwn" },
          ghost99: { color: "red", circleName: "Ghost" },
          東ア12: {
            color: "red",
            circleName: "Safe",
            snsUrl: "javascript:alert(1)",
            customImage: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
            snsThumbnailUrl: "javascript:alert(2)",
            snsMediaUrls: [
              "https://pbs.twimg.com/media/ok.jpg",
              "javascript:bad()",
            ],
          },
        },
        2: [{ color: "red" }],
        3: {},
      },
    });

    const imported = importStoreJson(malicious, validIds);
    expect(Object.getPrototypeOf(imported.days[1])).toBeNull();
    expect(Object.keys(imported.days[1])).toEqual(["東ア12"]);
    expect(imported.days[1]["東ア12"]?.snsUrl).toBe("");
    expect(imported.days[1]["東ア12"]?.customImage).toBe("");
    expect(imported.days[1]["東ア12"]?.snsThumbnailUrl).toBe("");
    expect(imported.days[1]["東ア12"]?.snsMediaUrls).toEqual([
      "https://pbs.twimg.com/media/ok.jpg",
    ]);
    expect(Object.keys(imported.days[2])).toEqual([]);

    expect(isSafeImageSource("data:image/svg+xml;base64,abc")).toBe(false);
    expect(isSafeImageSource("javascript:alert(1)")).toBe(false);
    expect(isSafeImageSource("https://example.com/menu.png")).toBe(true);
  });

  it("rejects malformed import JSON cleanly", () => {
    expect(() => importStoreJson("not json")).toThrow();
    expect(() => importStoreJson('{"foo": 1}')).toThrow();
    expect(() => importStoreJson("[]")).toThrow();
  });
});
