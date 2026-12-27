import './roomCatalog.js';

export interface PatternRoomInfo {
  pattern: string;
  roomTitle: string;
  character: string;
  district: string;
  linearBitsSlug: string;
  chamber: string;
  invariant: string;
  spatialCue: string;
  roomUrl: string;
  matched?: boolean;
  guessed?: boolean;
}

type RoomCatalog = {
  PATTERN_ROOMS: Readonly<Record<string, PatternRoomInfo>>;
  extractLeetCodeSlug: (pathname: string) => string | null;
  matchPatternRoom: (slug: string | null) => PatternRoomInfo;
};

export const { PATTERN_ROOMS, extractLeetCodeSlug, matchPatternRoom } = (
  globalThis as typeof globalThis & { LinearBitsRoomCatalog: RoomCatalog }
).LinearBitsRoomCatalog;
