import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { QueryClient } from "@tanstack/react-query";
import {
  addressToOpen,
  inAppBrowser,
} from "../src/features/account/in-app-browser.ts";
import { catalogSchema, type Form } from "../src/features/catalog/schema.ts";
import {
  previewSchema,
  publicRequestSchema,
} from "../src/features/strategy-requests/api.ts";
import {
  affectedSelections,
  buildEnvelope,
  draftReducer,
  emptyDraft,
} from "../src/features/strategy-requests/builder/draft.ts";
import { indexSnapshot } from "../src/features/strategy-requests/builder/snapshot-index.ts";
import {
  buildCollectionTiles,
  filterTiles,
} from "../src/features/strategy-requests/public-collection.ts";
import {
  snapshotSchema,
  type StrategySnapshot,
} from "../src/features/strategy-requests/schema.ts";
import {
  projectStrategySnapshot,
  withRequestedTeam,
} from "../src/features/strategy-requests/snapshot.ts";
import {
  clearStrategyAccount,
  strategyNewRequestKey,
} from "../src/features/strategy-requests/keys.ts";
import { buildItems, buildSchema } from "../src/features/team-builder/build.ts";
import type { PublicTeam } from "../src/features/team-sharing/projection.ts";
import {
  requestReview,
  verifyRequestReview,
} from "../src/server/strategy-requests/crypto.ts";
import { strategyRows } from "../src/server/db/strategy-recovery-data.ts";

const catalog = catalogSchema.parse(
  JSON.parse(readFileSync("public/data/characters.v1.json", "utf8")),
);
const forms = new Map<string, Form>(catalog.forms.map((f) => [f.id, f]));
const [first, second, third, stranger] = [
  ...new Map(catalog.forms.map((f) => [f.identityId, f.id])).values(),
].filter((id) => !id.startsWith("akane") && !id.startsWith("dewey"));

const seat = (formId?: string) => ({
  assignment: formId
    ? {
        formId,
        notes: "Opens with the synthetic buff",
        build: {
          weapon: { kind: "user-defined" as const, name: "Synthetic blade" },
        },
      }
    : null,
});
const team: PublicTeam = {
  version: 1,
  name: "Synthetic team",
  slots: [seat(first), seat(stranger), seat(), seat(), seat(), seat()],
  sidekicks: { main: { kind: "user-defined", name: "Moke" }, sub: null },
};
const disclosure = { stellar: true, rarity: true, points: false };
const collected = projectStrategySnapshot(
  {
    forms: {
      [first]: { owned: true },
      [second]: { owned: true, rarity: 5 },
      [third]: { owned: false },
    },
    points: {},
  },
  disclosure,
  forms,
);
const asked = (
  characters: StrategySnapshot["characters"],
  withTeam = true,
): StrategySnapshot =>
  withRequestedTeam(collected, {
    team: withTeam ? team : null,
    characters,
  });

test("a request keeps its team and choice when only the collection is refreshed", () => {
  const published = asked("owned");
  assert.deepEqual(published.team, team);
  assert.deepEqual(withRequestedTeam(collected, {}, published), published);
  const without = withRequestedTeam(collected, { team: null }, published);
  assert.equal("team" in without, false);
  assert.equal(without.characters, "owned");
  const changed = withRequestedTeam(
    collected,
    { team: { ...team, name: "Second" }, characters: "any" },
    published,
  );
  assert.equal(changed.team?.name, "Second");
  assert.equal(changed.characters, "any");
  // Requests made before this existed stay exactly as they were.
  assert.deepEqual(withRequestedTeam(collected, {}, collected), collected);
});

test("the team travels as Team Sharing publishes it, and nothing else is accepted", () => {
  const preview = {
    kind: "create",
    requestId: "018f0000-0000-7000-8000-000000000001",
    source: "cloud",
    disclosure,
    expiresInDays: 30,
    team,
    characters: "any",
  };
  assert.equal(previewSchema.safeParse(preview).success, true);
  for (const wrong of [
    { ...preview, characters: "everyone" },
    { ...preview, team: { ...team, id: "private-id" } },
    { ...preview, team: { ...team, slots: team.slots.slice(1) } },
  ])
    assert.equal(previewSchema.safeParse(wrong).success, false);
  assert.equal(
    publicRequestSchema.safeParse({
      status: "open",
      id: "018f0000-0000-7000-8000-000000000001",
      title: "Synthetic",
      description: "Synthetic",
      constraints: [],
      videos: [],
      snapshot: asked("owned"),
      snapshotVersion: 1,
      expiresAt: "2027-01-08T12:34:56.789012+00:00",
    }).success,
    true,
  );
});

test("what the owner reviewed includes the team and the choice", () => {
  const ring = { current: 1, keys: new Map([[1, Buffer.alloc(32, 7)]]) };
  const sign = (snapshot: StrategySnapshot) =>
    [
      "018f0000-0000-4000-8000-000000000009",
      "owner",
      "018f0000-0000-7000-8000-000000000001",
      1,
      disclosure,
      // PostgreSQL and the browser both return the keys in their own order.
      snapshotSchema.parse(JSON.parse(JSON.stringify(snapshot))),
      "2027-01-08T12:34:56.789Z",
    ] as const;
  const review = requestReview(ring, ...sign(asked("owned")));
  assert.equal(
    verifyRequestReview(ring, review, ...sign(asked("owned"))),
    true,
  );
  for (const other of [asked("any"), asked("owned", false)])
    assert.equal(verifyRequestReview(ring, review, ...sign(other)), false);
});

test("a backup accepts requests with a team, and the ones from before", () => {
  const row = strategyRows.shape.strategy_requests.element.shape.snapshot;
  for (const snapshot of [collected, asked("owned"), asked("any", false)])
    assert.deepEqual(row.parse(snapshot), snapshot);
});

test("a helper starts from the requester's team and their characters are never out of place", () => {
  const index = indexSnapshot(asked("owned"), 1);
  assert.deepEqual(index.teamOnly, [stranger]);
  let draft = draftReducer(emptyDraft(1), { type: "start", team });
  assert.deepEqual(draft.slots, [first, stranger, null, null, null, null]);
  assert.deepEqual(draft.sidekicks, team.sidekicks);
  assert.deepEqual(affectedSelections(draft, index), []);
  draft = draftReducer(draft, { type: "select", position: 2 });
  draft = draftReducer(draft, { type: "pick", formId: third, catalog: forms });
  assert.deepEqual(affectedSelections(draft, index), [
    { position: 2, formId: third },
  ]);
  assert.deepEqual(
    affectedSelections(draft, indexSnapshot(asked("any"), 1)),
    [],
  );
  // With nothing shared there is no list to be missing from, as the owner is told.
  assert.deepEqual(
    affectedSelections(
      draft,
      indexSnapshot({ ...asked("owned"), forms: [] }, 1),
    ),
    [],
  );
  // Sidekicks the helper chose first are kept.
  const mine = {
    main: { kind: "user-defined" as const, name: "Mine" },
    sub: null,
  };
  assert.deepEqual(
    draftReducer({ ...emptyDraft(1), sidekicks: mine }, { type: "start", team })
      .sidekicks,
    mine,
  );
  // The requester's words are not sent back as if the helper had written them.
  const built = buildEnvelope({ ...draft, alias: "Helper" });
  assert.ok(built.ok);
  assert.equal(built.envelope.team.name, "Team by Helper");
  assert.doesNotMatch(JSON.stringify(built.envelope), /Opens with/);
});

test("the shared characters can be narrowed by element, alone or with a search", () => {
  const tiles = buildCollectionTiles(collected, catalog);
  assert.equal(filterTiles(tiles, "").length, 2);
  const [tile] = tiles;
  const same = filterTiles(tiles, "", tile.element);
  assert.ok(same.length && same.every((t) => t.element === tile.element));
  assert.deepEqual(filterTiles(tiles, tile.name, "no-such-element"), []);
});

test("everything a build publishes is listed for the owner and the helpers", () => {
  const typed = (name: string) => ({ kind: "user-defined" as const, name });
  const build = buildSchema.parse({
    weapon: typed("weapon"),
    armor: [typed("armor one"), typed("armor two")],
    badges: [typed("badge one"), typed("badge two")],
    grastas: [{ ...typed("grasta"), ore: typed("its ore") }, typed("bare")],
    special: typed("special"),
    ores: [typed("older ore")],
    notes: "Shown on its own",
  });
  assert.deepEqual(
    buildItems(build).map(({ field, entry, ore }) =>
      [field, entry, ore].map((part) =>
        typeof part === "object" && part.kind === "user-defined"
          ? part.name
          : part,
      ),
    ),
    [
      ["weapon", "weapon", undefined],
      ["armor", "armor one", undefined],
      ["armor", "armor two", undefined],
      ["badges", "badge one", undefined],
      ["badges", "badge two", undefined],
      ["grastas", "grasta", "its ore"],
      ["grastas", "bare", undefined],
      ["special", "special", undefined],
      ["ores", "older ore", undefined],
    ],
  );
  // A field added to a build later has to be listed too.
  assert.deepEqual(
    Object.keys(buildSchema.shape).sort(),
    [
      ...new Set(buildItems(build).map(({ field }) => field)),
      "catalogVersion",
      "notes",
    ].sort(),
  );
});

test("what one account typed in the form is gone when another takes its place", () => {
  const client = new QueryClient();
  client.setQueryData(strategyNewRequestKey("a"), { title: "Private" });
  assert.equal(client.getQueryData(strategyNewRequestKey("b")), undefined);
  clearStrategyAccount(client, "a");
  assert.equal(client.getQueryData(strategyNewRequestKey("a")), undefined);
  client.clear();
});

test("browsers built into other apps are recognised and ordinary ones are not", () => {
  const chrome =
    "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36";
  const safari =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";
  for (const [app, agent] of [
    [null, chrome],
    [null, `${safari} Version/18.6 Mobile/15E148 Safari/604.1`],
    ["Facebook", `${safari} Mobile/15E148 [FBAN/FBIOS;FBAV/530.0.0;FBDV/x]`],
    ["Facebook", `${chrome} [FB_IAB/FB4A;FBAV/530.0.0.1;]`],
    ["Messenger", `${chrome} [FB_IAB/Orca-Android;FBAV/530.0.0.1;]`],
    ["Messenger", `${safari} [FBAN/MessengerForiOS;FBAV/530.0.0]`],
    ["Instagram", `${safari} Mobile/15E148 Instagram 400.0.0`],
    ["this app", chrome.replace("Pixel 9)", "Pixel 9; wv)")],
  ])
    assert.equal(inAppBrowser(agent!), app, agent!);
  assert.equal(
    addressToOpen(
      "https://edenforge.vercel.app/r?utm_source=facebook&fbclid=click&auth=error#r=token",
    ),
    "https://edenforge.vercel.app/r?utm_source=facebook#r=token",
  );
});
