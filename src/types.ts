export type PriorityColor = "red" | "yellow" | "blue" | "green" | "grey";
export type BoothStatus = PriorityColor | null;
export type DayNumber = 1 | 2 | 3;
export type SpaceSide = "" | "a" | "b" | "ab";
export type PageId = "east123" | "east7" | "west12" | "south12";

export interface MapBooth {
  id: string;
  displayId: string;
  pageId: PageId;
  area: string;
  hall: string;
  block: string;
  number: number;
  isWall: boolean;
  shaded: boolean;
  absentDays: number[];
  x: number;
  y: number;
  w: number;
  h: number;
  poly?: [number, number][];
}

export interface BlockLabel {
  text: string;
  x: number;
  y: number;
  hall: string;
  isWall?: boolean;
}

export interface HallLabel {
  text: string;
  sub: string;
  x: number;
  y: number;
}

export interface MapNotice {
  text: string;
  x: number;
  y: number;
  vertical?: boolean;
  absentDay?: number;
}

export interface MapFacility {
  type: "restroom" | "info" | "medical" | "counter" | "ev";
  label: string;
  x: number;
  y: number;
  vertical?: boolean;
}

export interface MapWall {
  d: string;
  tone: "dark" | "mid";
  bbox: [number, number, number, number];
}

export interface MapPage {
  id: PageId;
  name: string;
  shortName: string;
  viewBox: [number, number, number, number];
  booths: MapBooth[];
  blockLabels: BlockLabel[];
  hallLabels: HallLabel[];
  notices: MapNotice[];
  facilities: MapFacility[];
  walls: MapWall[];
}

export interface EventDate {
  day: DayNumber;
  label: string;
  date: string;
}

export interface C109MapData {
  event: string;
  dates: EventDate[];
  pages: MapPage[];
}

export interface BoothEntry {
  boothId: string;
  circleName: string;
  spaceSide: SpaceSide;
  color: BoothStatus;
  snsUrl: string;
  customImage: string;
  snsThumbnailUrl: string;
  snsMediaUrls?: string[];
  snsAuthor?: string;
  memo: string;
  updatedAt: number;
}

export type DayEntries = Record<string, BoothEntry>;

export interface SavedStore {
  version: 1;
  days: Record<DayNumber, DayEntries>;
}

export type RouteFilter = "unbought" | "all_colored";
export type RouteOrdering = "shortest" | "priority";

export interface RouteStop {
  booth: MapBooth;
  entry: BoothEntry;
  order: number;
  anchor: [number, number];
}

export interface CalculatedRoute {
  stops: RouteStop[];
  /** Polyline segments connecting consecutive stops along walkable aisles */
  segments: [number, number][][];
  /** Total path length in SVG units */
  svgDistance: number;
  /** Approximate walking distance in meters */
  metersEstimate: number;
  /** Number of shutter-mae booths omitted when excludeShutterMae is active */
  excludedShutterCount: number;
}

export interface PriorityMeta {
  id: PriorityColor;
  label: string;
  shortLabel: string;
  rank: number;
  fill: string;
  stroke: string;
  textOnFill: string;
  softBg: string;
  softText: string;
}

export const PRIORITY_META: Record<PriorityColor, PriorityMeta> = {
  red: {
    id: "red",
    label: "絶対買う (最優先)",
    shortLabel: "最優先",
    rank: 0,
    fill: "#EF4444",
    stroke: "#B91C1C",
    textOnFill: "#FFFFFF",
    softBg: "#FEE2E2",
    softText: "#991B1B",
  },
  yellow: {
    id: "yellow",
    label: "買いたい (優先)",
    shortLabel: "買いたい",
    rank: 1,
    fill: "#F59E0B",
    stroke: "#B45309",
    textOnFill: "#1C1917",
    softBg: "#FEF3C7",
    softText: "#92400E",
  },
  blue: {
    id: "blue",
    label: "気になる (チェック)",
    shortLabel: "気になる",
    rank: 2,
    fill: "#3B82F6",
    stroke: "#1D4ED8",
    textOnFill: "#FFFFFF",
    softBg: "#DBEAFE",
    softText: "#1E40AF",
  },
  green: {
    id: "green",
    label: "購入済 (成功)",
    shortLabel: "購入済",
    rank: 3,
    fill: "#10B981",
    stroke: "#047857",
    textOnFill: "#FFFFFF",
    softBg: "#D1FAE5",
    softText: "#065F46",
  },
  grey: {
    id: "grey",
    label: "完売・断念",
    shortLabel: "断念",
    rank: 4,
    fill: "#64748B",
    stroke: "#334155",
    textOnFill: "#FFFFFF",
    softBg: "#E2E8F0",
    softText: "#334155",
  },
};

export const PRIORITY_LIST: PriorityColor[] = [
  "red",
  "yellow",
  "blue",
  "green",
  "grey",
];
