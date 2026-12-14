// Invented figures for the development-only preview. Never imported by the real route.
import type { Overview } from "./model.ts";

const day = (offset: number) =>
  new Date(Date.UTC(2026, 11, 14 - offset)).toISOString().slice(0, 10);
const counts = [
  17, 27, 38, 34, 36, 29, 31, 18, 30, 26, 32, 37, 35, 28, 30, 33, 38, 48, 42,
  34, 29, 31, 36, 46, 39, 33, 37, 41, 52, 44,
];
const series = (length: number) =>
  counts
    .slice(0, length)
    .map((count, offset) => ({ day: day(offset), count }))
    .reverse();

const loaded: Overview = {
  version: 1,
  generatedAt: "2026-12-14T14:02:00.000Z",
  registrations: {
    available: true,
    total: 1284,
    today: 17,
    yesterday: 27,
    last7: 212,
    last30: 1031,
    daily: series(30),
  },
  cloudCollections: { accounts: 866 },
  teams: { teams: 2140, accounts: 512 },
  collectionLinks: { active: 301, revoked: 44, expired: 97 },
  teamLinks: { active: 188, revoked: 21, expired: 36 },
  strategyRequests: { open: 64, closed: 119, expired: 208 },
  proposals: { total: 733, active: 702, withdrawn: 31, hidden: 12 },
  activePublicLinks: 553,
  database: { logicalBytes: 43_000_000 },
};

const none = { active: 0, revoked: 0, expired: 0 };

export const fixtures = {
  loaded,
  young: {
    ...loaded,
    registrations: {
      available: true,
      total: 82,
      today: 17,
      yesterday: 27,
      last7: 82,
      last30: 82,
      daily: series(3),
    },
  },
  empty: {
    ...loaded,
    registrations: {
      available: true,
      total: 0,
      today: 0,
      yesterday: null,
      last7: 0,
      last30: 0,
      daily: [],
    },
    cloudCollections: { accounts: 0 },
    teams: { teams: 0, accounts: 0 },
    collectionLinks: none,
    teamLinks: none,
    strategyRequests: { open: 0, closed: 0, expired: 0 },
    proposals: { total: 0, active: 0, withdrawn: 0, hidden: 0 },
    activePublicLinks: 0,
  },
  unavailable: {
    ...loaded,
    registrations: { available: false, reason: "user-table-unavailable" },
  },
} satisfies Record<string, Overview>;
