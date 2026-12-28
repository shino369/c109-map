import { beforeEach, describe, expect, it } from "vitest";
import {
  createEmptyStore,
  exportStoreJson,
  importStoreJson,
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
      customImage: "",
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
    expect(imported.days[2]).toEqual({});
  });

  it("rejects malformed import JSON cleanly", () => {
    expect(() => importStoreJson("not json")).toThrow();
    expect(() => importStoreJson('{"foo": 1}')).toThrow();
  });
});
