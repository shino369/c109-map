export type ParsedSnsUrl =
  | { kind: "x-status"; handle: string; statusId: string }
  | { kind: "x-profile"; handle: string }
  | { kind: "bsky-post"; actor: string; rkey: string }
  | { kind: "generic"; url: string };

export interface SnsThumbnailResult {
  thumbnailUrl: string;
  mediaUrls: string[];
  authorName?: string;
  source: "fxtwitter" | "vxtwitter" | "bluesky" | "microlink" | "none";
}

const X_HOSTS = new Set([
  "x.com",
  "www.x.com",
  "mobile.x.com",
  "twitter.com",
  "www.twitter.com",
  "mobile.twitter.com",
  "fxtwitter.com",
  "vxtwitter.com",
  "fixupx.com",
  "fixvx.com",
]);

const X_RESERVED_PATHS = new Set([
  "home",
  "explore",
  "notifications",
  "messages",
  "i",
  "search",
  "settings",
  "compose",
  "intent",
  "hashtag",
  "login",
  "signup",
]);

const FETCH_TIMEOUT_MS = 8000;

export function isSafeHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

export function parseSnsUrl(raw: string): ParsedSnsUrl | null {
  if (!isSafeHttpUrl(raw)) return null;
  const u = new URL(raw.trim());
  const host = u.hostname.toLowerCase();
  const segments = u.pathname.split("/").filter(Boolean);

  if (X_HOSTS.has(host)) {
    // e.g. /i/web/status/{id}
    if (
      segments.length >= 4 &&
      segments[0].toLowerCase() === "i" &&
      segments[1].toLowerCase() === "web" &&
      segments[2].toLowerCase() === "status" &&
      /^\d+$/.test(segments[3])
    ) {
      return {
        kind: "x-status",
        handle: "i",
        statusId: segments[3],
      };
    }
    // e.g. /{handle}/status/{id}
    if (
      segments.length >= 3 &&
      segments[1].toLowerCase() === "status" &&
      /^\d+$/.test(segments[2])
    ) {
      return {
        kind: "x-status",
        handle: segments[0],
        statusId: segments[2],
      };
    }
    // e.g. /{handle}
    if (
      segments.length === 1 &&
      !X_RESERVED_PATHS.has(segments[0].toLowerCase())
    ) {
      return {
        kind: "x-profile",
        handle: segments[0].replace(/^@/, ""),
      };
    }
  }

  if (host === "bsky.app" || host === "www.bsky.app") {
    if (
      segments.length >= 4 &&
      segments[0] === "profile" &&
      segments[2] === "post"
    ) {
      return {
        kind: "bsky-post",
        actor: segments[1],
        rkey: segments[3],
      };
    }
  }

  return { kind: "generic", url: u.toString() };
}

function uniqueSafeUrls(urls: (string | undefined | null)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of urls) {
    if (!item || typeof item !== "string") continue;
    const trimmed = item.trim();
    if (isSafeHttpUrl(trimmed) && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

async function fetchJsonSafe(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs = FETCH_TIMEOUT_MS,
): Promise<unknown | null> {
  const controller =
    typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => controller.abort(), timeoutMs)
    : null;
  try {
    const res = await fetchImpl(url, {
      headers: { Accept: "application/json" },
      signal: controller?.signal,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

export async function resolveSnsThumbnail(
  rawUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SnsThumbnailResult> {
  const parsed = parseSnsUrl(rawUrl);
  if (!parsed) {
    return { thumbnailUrl: "", mediaUrls: [], source: "none" };
  }

  if (parsed.kind === "x-status") {
    const fxData = (await fetchJsonSafe(
      `https://api.fxtwitter.com/${encodeURIComponent(parsed.handle)}/status/${encodeURIComponent(parsed.statusId)}`,
      fetchImpl,
    )) as {
      tweet?: {
        author?: { name?: string; screen_name?: string; avatar_url?: string };
        media?: {
          photos?: { url?: string }[];
          videos?: { thumbnail_url?: string }[];
        };
      };
    } | null;

    if (fxData?.tweet) {
      const photos = (fxData.tweet.media?.photos ?? []).map((p) => p.url);
      const videos = (fxData.tweet.media?.videos ?? []).map(
        (v) => v.thumbnail_url,
      );
      const mediaUrls = uniqueSafeUrls([...photos, ...videos]);
      const avatar = fxData.tweet.author?.avatar_url;
      const thumb =
        mediaUrls[0] || (avatar && isSafeHttpUrl(avatar) ? avatar : "");
      if (thumb) {
        return {
          thumbnailUrl: thumb,
          mediaUrls: mediaUrls.length > 0 ? mediaUrls : [thumb],
          authorName: fxData.tweet.author?.name,
          source: "fxtwitter",
        };
      }
    }

    const vxData = (await fetchJsonSafe(
      `https://api.vxtwitter.com/${encodeURIComponent(parsed.handle)}/status/${encodeURIComponent(parsed.statusId)}`,
      fetchImpl,
    )) as {
      user_name?: string;
      user_profile_image_url?: string;
      mediaURLs?: string[];
      media_extended?: { thumbnail_url?: string; url?: string }[];
    } | null;

    if (vxData) {
      const mediaUrls = uniqueSafeUrls([
        ...(vxData.media_extended ?? []).map((m) => m.thumbnail_url || m.url),
        ...(vxData.mediaURLs ?? []),
      ]);
      const avatar = vxData.user_profile_image_url;
      const thumb =
        mediaUrls[0] || (avatar && isSafeHttpUrl(avatar) ? avatar : "");
      if (thumb) {
        return {
          thumbnailUrl: thumb,
          mediaUrls: mediaUrls.length > 0 ? mediaUrls : [thumb],
          authorName: vxData.user_name,
          source: "vxtwitter",
        };
      }
    }

    return { thumbnailUrl: "", mediaUrls: [], source: "none" };
  }

  if (parsed.kind === "x-profile") {
    const fxUser = (await fetchJsonSafe(
      `https://api.fxtwitter.com/${encodeURIComponent(parsed.handle)}`,
      fetchImpl,
    )) as {
      user?: { name?: string; avatar_url?: string; banner_url?: string };
    } | null;

    if (fxUser?.user) {
      const mediaUrls = uniqueSafeUrls([
        fxUser.user.banner_url,
        fxUser.user.avatar_url,
      ]);
      if (mediaUrls[0]) {
        return {
          thumbnailUrl: mediaUrls[0],
          mediaUrls,
          authorName: fxUser.user.name,
          source: "fxtwitter",
        };
      }
    }
    return { thumbnailUrl: "", mediaUrls: [], source: "none" };
  }

  if (parsed.kind === "bsky-post") {
    const uri = `at://${parsed.actor}/app.bsky.feed.post/${parsed.rkey}`;
    const bsky = (await fetchJsonSafe(
      `https://public.api.bsky.app/xrpc/app.bsky.feed.getPostThread?uri=${encodeURIComponent(uri)}&depth=0`,
      fetchImpl,
    )) as {
      thread?: {
        post?: {
          author?: { displayName?: string; handle?: string; avatar?: string };
          embed?: {
            images?: { thumb?: string; fullsize?: string }[];
            media?: { images?: { thumb?: string; fullsize?: string }[] };
            external?: { thumb?: string };
          };
        };
      };
    } | null;

    const post = bsky?.thread?.post;
    if (post) {
      const embedImgs = [
        ...(post.embed?.images ?? []).map((i) => i.fullsize || i.thumb),
        ...(post.embed?.media?.images ?? []).map((i) => i.fullsize || i.thumb),
        post.embed?.external?.thumb,
      ];
      const mediaUrls = uniqueSafeUrls(embedImgs);
      const avatar = post.author?.avatar;
      const thumb =
        mediaUrls[0] || (avatar && isSafeHttpUrl(avatar) ? avatar : "");
      if (thumb) {
        return {
          thumbnailUrl: thumb,
          mediaUrls: mediaUrls.length > 0 ? mediaUrls : [thumb],
          authorName: post.author?.displayName || post.author?.handle,
          source: "bluesky",
        };
      }
    }
    return { thumbnailUrl: "", mediaUrls: [], source: "none" };
  }

  const ml = (await fetchJsonSafe(
    `https://api.microlink.io/?url=${encodeURIComponent(parsed.url)}`,
    fetchImpl,
  )) as {
    status?: string;
    data?: {
      title?: string;
      image?: { url?: string };
      logo?: { url?: string };
    };
  } | null;

  if (ml?.status === "success" && ml.data) {
    const mediaUrls = uniqueSafeUrls([ml.data.image?.url, ml.data.logo?.url]);
    if (mediaUrls[0]) {
      return {
        thumbnailUrl: mediaUrls[0],
        mediaUrls,
        authorName: ml.data.title,
        source: "microlink",
      };
    }
  }

  return { thumbnailUrl: "", mediaUrls: [], source: "none" };
}
