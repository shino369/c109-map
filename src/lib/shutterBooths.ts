import type { MapBooth } from "../types";

/**
 * Identifies Tokyo Big Sight C109 "shutter-mae" (シャッター前) booths positioned
 * inside exterior truck-loading shutter bays.
 *
 * At Comiket, queues for these booths form outside the hall and crowd-control
 * staff frequently block direct indoor re-entry, so indoor shortest-route
 * calculations can optionally exclude them.
 */
export function isShutterMaeBooth(
  booth: Pick<MapBooth, "pageId" | "block" | "number" | "isWall">,
): boolean {
  if (!booth.isWall) return false;
  const n = booth.number;

  if (booth.pageId === "east123" && booth.block === "ア") {
    return (
      (n >= 4 && n <= 7) ||
      (n >= 16 && n <= 19) ||
      (n >= 30 && n <= 32) ||
      (n >= 47 && n <= 49) ||
      (n >= 64 && n <= 66) ||
      (n >= 77 && n <= 80)
    );
  }

  if (booth.pageId === "west12") {
    if (booth.block === "あ") {
      return (
        (n >= 34 && n <= 36) || (n >= 43 && n <= 45) || (n >= 52 && n <= 54)
      );
    }
    if (booth.block === "め") {
      return (
        (n >= 19 && n <= 21) ||
        (n >= 34 && n <= 36) ||
        (n >= 43 && n <= 45) ||
        (n >= 52 && n <= 54)
      );
    }
  }

  if (booth.pageId === "south12" && booth.block === "a") {
    return (n >= 27 && n <= 29) || (n >= 39 && n <= 41);
  }

  return false;
}
