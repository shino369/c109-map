import { describe, expect, it, vi } from "vitest";
import {
  isSafeHttpUrl,
  parseSnsUrl,
  resolveSnsThumbnail,
} from "./snsThumbnail";

describe("snsThumbnail", () => {
  it("validates only http/https URLs", () => {
    expect(isSafeHttpUrl("https://x.com/user/status/123")).toBe(true);
    expect(isSafeHttpUrl("http://example.com/a")).toBe(true);
    expect(isSafeHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeHttpUrl("data:text/html,hi")).toBe(false);
    expect(isSafeHttpUrl("not a url")).toBe(false);
  });

  it("parses X/Twitter status (including /i/web/status/), X profile, Bluesky post, and generic URLs", () => {
    expect(
      parseSnsUrl("https://x.com/circle_san/status/18723456789?s=20"),
    ).toEqual({
      kind: "x-status",
      handle: "circle_san",
      statusId: "18723456789",
    });
    expect(parseSnsUrl("https://x.com/i/web/status/18723456789")).toEqual({
      kind: "x-status",
      handle: "i",
      statusId: "18723456789",
    });
    expect(parseSnsUrl("https://twitter.com/foo/status/999/photo/1")).toEqual({
      kind: "x-status",
      handle: "foo",
      statusId: "999",
    });
    expect(parseSnsUrl("https://x.com/circle_san/")).toEqual({
      kind: "x-profile",
      handle: "circle_san",
    });
    expect(
      parseSnsUrl("https://bsky.app/profile/alice.bsky.social/post/3kabc"),
    ).toEqual({
      kind: "bsky-post",
      actor: "alice.bsky.social",
      rkey: "3kabc",
    });
    expect(parseSnsUrl("https://www.pixiv.net/artworks/12345")).toEqual({
      kind: "generic",
      url: "https://www.pixiv.net/artworks/12345",
    });
  });

  it("extracts multi-photo menu thumbnails from fxtwitter and passes an AbortSignal", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        tweet: {
          author: {
            name: "サークル名テスト",
            screen_name: "circle_san",
            avatar_url: "https://pbs.twimg.com/avatar.jpg",
          },
          media: {
            photos: [
              { url: "https://pbs.twimg.com/media/oshinagaki1.jpg" },
              { url: "https://pbs.twimg.com/media/oshinagaki2.jpg" },
            ],
          },
        },
      }),
    });

    const result = await resolveSnsThumbnail(
      "https://x.com/circle_san/status/12345",
      mockFetch as unknown as typeof fetch,
    );
    expect(result.thumbnailUrl).toBe(
      "https://pbs.twimg.com/media/oshinagaki1.jpg",
    );
    expect(result.mediaUrls).toEqual([
      "https://pbs.twimg.com/media/oshinagaki1.jpg",
      "https://pbs.twimg.com/media/oshinagaki2.jpg",
    ]);
    expect(result.authorName).toBe("サークル名テスト");
    expect(mockFetch.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it("falls back to vxtwitter if fxtwitter fails", async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 500 })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          user_name: "Fallback Circle",
          mediaURLs: ["https://pbs.twimg.com/media/fallback.jpg"],
          user_profile_image_url: "https://pbs.twimg.com/av.jpg",
        }),
      });

    const result = await resolveSnsThumbnail(
      "https://x.com/test/status/555",
      mockFetch as unknown as typeof fetch,
    );
    expect(result.thumbnailUrl).toBe(
      "https://pbs.twimg.com/media/fallback.jpg",
    );
    expect(result.authorName).toBe("Fallback Circle");
  });

  it("resolves generic OpenGraph thumbnails via microlink", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        status: "success",
        data: {
          title: "BOOTH お品書き",
          image: { url: "https://booth.pximg.net/sample.jpg" },
        },
      }),
    });

    const result = await resolveSnsThumbnail(
      "https://example.booth.pm/items/123",
      mockFetch as unknown as typeof fetch,
    );
    expect(result.thumbnailUrl).toBe("https://booth.pximg.net/sample.jpg");
    expect(result.authorName).toBe("BOOTH お品書き");
  });
});
