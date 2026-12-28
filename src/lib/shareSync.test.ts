import { describe, expect, it } from "vitest";
import { createEmptyStore } from "./storage";
import {
  buildShareUrl,
  decodeSharePayload,
  encodeSharePayload,
  extractShareParamFromHash,
  mergeStores,
} from "./shareSync";

describe("shareSync", () => {
  it("round-trips multi-day entries through compact share encoding and URL hash", async () => {
    const store = createEmptyStore();
    store.days[1]["東ア12"] = {
      boothId: "東ア12",
      circleName: "えーちゃん本舗",
      spaceSide: "a",
      color: "red",
      snsUrl: "https://x.com/test/status/12345",
      customImage:
        "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=",
      snsThumbnailUrl: "https://pbs.twimg.com/media/sample.jpg",
      memo: "新刊セット 1500円",
      updatedAt: 1000,
    };
    store.days[2]["西あ01"] = {
      boothId: "西あ01",
      circleName: "テスト堂",
      spaceSide: "",
      color: "yellow",
      snsUrl: "https://x.com/foo/status/999",
      customImage: "https://example.com/custom.png",
      snsThumbnailUrl: "",
      memo: "",
      updatedAt: 2000,
    };

    const { encoded, omittedLocalImages, totalEntries } =
      await encodeSharePayload(store);
    expect(totalEntries).toBe(2);
    expect(omittedLocalImages).toBe(1); // local base64 image omitted; https customImage preserved

    const url = buildShareUrl("https://shino369.github.io/c109-map/", encoded);
    const hash = new URL(url).hash;
    const extracted = extractShareParamFromHash(hash);
    expect(extracted).toBe(encoded);

    const decoded = await decodeSharePayload(
      extracted!,
      new Set(["東ア12", "西あ01"]),
    );
    expect(decoded.days[1]["東ア12"]?.circleName).toBe("えーちゃん本舗");
    expect(decoded.days[1]["東ア12"]?.color).toBe("red");
    expect(decoded.days[1]["東ア12"]?.snsThumbnailUrl).toBe(
      "https://pbs.twimg.com/media/sample.jpg",
    );
    expect(decoded.days[1]["東ア12"]?.customImage).toBe("");
    expect(decoded.days[2]["西あ01"]?.customImage).toBe(
      "https://example.com/custom.png",
    );
    expect(decoded.days[2]["西あ01"]?.color).toBe("yellow");
  });

  it("sanitizes unknown booth IDs and unsafe URLs when decoding share payloads", async () => {
    const store = createEmptyStore();
    store.days[1]["東ア12"] = {
      boothId: "東ア12",
      circleName: "Safe",
      spaceSide: "",
      color: "blue",
      snsUrl: "javascript:alert(1)",
      customImage: "javascript:alert(2)",
      snsThumbnailUrl: "https://pbs.twimg.com/media/ok.jpg",
      memo: "",
      updatedAt: 1,
    };
    store.days[1]["ghost"] = {
      boothId: "ghost",
      circleName: "Ghost",
      spaceSide: "",
      color: "red",
      snsUrl: "",
      customImage: "",
      snsThumbnailUrl: "",
      memo: "",
      updatedAt: 1,
    };

    const { encoded } = await encodeSharePayload(store);
    const decoded = await decodeSharePayload(encoded, new Set(["東ア12"]));
    expect(Object.keys(decoded.days[1])).toEqual(["東ア12"]);
    expect(decoded.days[1]["東ア12"]?.snsUrl).toBe("");
    expect(decoded.days[1]["東ア12"]?.customImage).toBe("");
    expect(decoded.days[1]["東ア12"]?.snsThumbnailUrl).toBe(
      "https://pbs.twimg.com/media/ok.jpg",
    );
  });

  it("merges incoming store entries into existing store without losing unrelated days or booths", () => {
    const base = createEmptyStore();
    base.days[1]["東ア01"] = {
      boothId: "東ア01",
      circleName: "Existing",
      spaceSide: "",
      color: "green",
      snsUrl: "",
      customImage: "",
      snsThumbnailUrl: "",
      memo: "",
      updatedAt: 100,
    };

    const incoming = createEmptyStore();
    incoming.days[1]["東ア12"] = {
      boothId: "東ア12",
      circleName: "Incoming",
      spaceSide: "a",
      color: "red",
      snsUrl: "",
      customImage: "",
      snsThumbnailUrl: "",
      memo: "",
      updatedAt: 200,
    };

    const merged = mergeStores(base, incoming);
    expect(Object.keys(merged.days[1]).sort()).toEqual(["東ア01", "東ア12"]);
    expect(merged.days[1]["東ア01"]?.color).toBe("green");
    expect(merged.days[1]["東ア12"]?.circleName).toBe("Incoming");
  });
});
