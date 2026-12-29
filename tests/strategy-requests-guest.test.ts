import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { catalogSchema, type Form } from "../src/features/catalog/schema.ts";
import {
  emptyDraft,
  tap,
  trade,
  type Draft,
} from "../src/features/strategy-requests/builder/draft.ts";
import { indexSnapshot } from "../src/features/strategy-requests/builder/snapshot-index.ts";
import {
  beyondGuest,
  guestAlias,
  guestCommandRequestSchema,
  guestSecretPattern,
  hasLink,
} from "../src/features/strategy-requests/guest-api.ts";
import {
  carriesTeam,
  guestDigest,
  guestEnvelope,
  guestTeamOf,
  keepGuestSecret,
  newGuestSecret,
  readGuestSecret,
  takeOver,
} from "../src/features/strategy-requests/guest-client.ts";
import type { StrategyContributions } from "../src/features/strategy-requests/contributor-api.ts";
import { pickerTiles } from "../src/features/strategy-requests/public-collection.ts";
import { snapshotSchema } from "../src/features/strategy-requests/schema.ts";
import { networkOf } from "../src/server/strategy-requests/network.ts";

const catalog = catalogSchema.parse(
  JSON.parse(readFileSync("public/data/characters.v1.json", "utf8")),
);
const forms = new Map<string, Form>(catalog.forms.map((f) => [f.id, f]));
/** One form per character, and another style of the first one that has it. */
const ids = [
  ...new Map(catalog.forms.map((f) => [f.identityId, f.id] as const)).values(),
];
const requestId = "01990000-0000-7000-8000-000000000001";

const tapped = (...picked: string[]) =>
  picked.reduce(
    (draft, formId) => tap(draft, formId, forms).draft,
    emptyDraft(1),
  );

/* ------------------------------------------------------------------ picking */

test("tapping fills the team in order, and tapping again takes that one out", () => {
  const draft = tapped(ids[0], ids[1], ids[2]);
  assert.deepEqual(draft.slots, [ids[0], ids[1], ids[2], null, null, null]);
  const out = tap(draft, ids[1], forms);
  assert.deepEqual(out.result, { kind: "removed", position: 1 });
  // The gap is the next place to fill; nobody else moves.
  assert.deepEqual(tap(out.draft, ids[3], forms).draft.slots, [
    ids[0],
    ids[3],
    ids[2],
    null,
    null,
    null,
  ]);
});

test("a full team takes nobody else, but another style replaces its own", () => {
  const twins = catalog.forms.filter(
    (form, _, all) =>
      all.filter((other) => other.identityId === form.identityId).length > 1,
  );
  const [one] = twins;
  const other = twins.find(
    (form) => form.identityId === one.identityId && form.id !== one.id,
  )!;
  const others = ids.filter(
    (id) => forms.get(id)!.identityId !== one.identityId,
  );
  const full = tapped(one.id, ...others.slice(0, 5));
  assert.equal(full.slots.indexOf(null), -1);
  const refused = tap(full, others[5], forms);
  assert.deepEqual(refused.result, { kind: "full" });
  assert.equal(refused.draft, full);
  const swapped = tap(full, other.id, forms);
  assert.deepEqual(swapped.result, {
    kind: "swapped",
    position: 0,
    previous: one.id,
  });
  assert.deepEqual(swapped.draft.slots, [other.id, ...others.slice(0, 5)]);
  // Asked for in a place, the new style goes there and trades with whoever was in it.
  const placed = tap(full, other.id, forms, 5);
  assert.deepEqual(placed.result, {
    kind: "swapped",
    position: 5,
    previous: one.id,
  });
  assert.deepEqual(placed.draft.slots, [
    others[4],
    ...others.slice(0, 4),
    other.id,
  ]);
});

test("a character goes where they were asked to, in place of whoever was there", () => {
  const team = tapped(ids[0], ids[1]);
  const reserve = tap(team, ids[2], forms, 4);
  assert.deepEqual(reserve.result, { kind: "placed", position: 4 });
  assert.deepEqual(reserve.draft.slots, [
    ids[0],
    ids[1],
    null,
    null,
    ids[2],
    null,
  ]);
  // The next one still goes to the first gap.
  assert.equal(tap(reserve.draft, ids[3], forms).draft.slots[2], ids[3]);
  const full = tapped(...ids.slice(0, 6));
  const replaced = tap(full, ids[6], forms, 3);
  assert.deepEqual(replaced.result, {
    kind: "swapped",
    position: 3,
    previous: ids[3],
  });
  assert.equal(replaced.draft.slots[3], ids[6]);
  assert.equal(replaced.draft.slots.includes(ids[3]), false);
});

test("two positions trade what they hold: notes follow the character, roles stay", () => {
  const team = tapped(ids[0], ids[1]);
  const noted = {
    ...team,
    kept: {
      ...team.kept,
      intents: team.kept.intents.map((intent, i) => (i ? intent : "Tank")),
      notes: team.kept.notes.map((note, i) =>
        i ? note : { formId: ids[0], notes: "Taunt first" },
      ),
    },
  };
  const swapped = trade(noted, 0, 1);
  assert.deepEqual(swapped.slots.slice(0, 2), [ids[1], ids[0]]);
  assert.deepEqual(swapped.kept.notes[1], {
    formId: ids[0],
    notes: "Taunt first",
  });
  assert.equal(swapped.kept.notes[0], undefined);
  assert.equal(swapped.kept.intents[0], "Tank");
  const moved = trade(noted, 0, 5);
  assert.deepEqual(moved.slots, [null, ids[1], null, null, null, ids[0]]);
  assert.equal(moved.selected, 0);
});

test("the strongest characters come first, and nobody is listed twice", () => {
  const snapshot = snapshotSchema.parse({
    version: 1,
    disclosure: { stellar: true, rarity: true, points: true },
    characters: "any",
    forms: [
      { formId: ids[0], awakened: false, rarity: 5, points: 250 },
      { formId: ids[1], awakened: true, rarity: 5, points: 10 },
      { formId: ids[2], awakened: true, rarity: 5, points: 200 },
      { formId: ids[3], awakened: null, rarity: null, points: null },
    ],
    team: {
      version: 1,
      name: "Theirs",
      slots: [ids[0], ids[4], null, null, null, null].map((formId) => ({
        assignment: formId ? { formId } : null,
      })),
      sidekicks: { main: null, sub: null },
    },
  });
  const { theirs, others } = pickerTiles(
    snapshot,
    catalog,
    indexSnapshot(snapshot, 1),
  );
  const order = theirs.map((tile) => tile.formId);
  assert.deepEqual(order.slice(0, 3), [ids[2], ids[1], ids[0]]);
  // "Not awakened yet" and "not said" are different answers, and nobody else has one.
  const awakened = new Map(theirs.map((t) => [t.formId, t.badges.awakened]));
  assert.deepEqual(
    [ids[2], ids[0], ids[3], ids[4]].map((id) => awakened.get(id)),
    [true, false, null, null],
  );
  assert.ok(
    others.every(
      (t) =>
        t.badges.awakened === null && t.label.endsWith("Not on their list."),
    ),
  );
  // Someone in their team whom they did not record as owned is theirs too.
  assert.deepEqual(new Set(order.slice(3)), new Set([ids[3], ids[4]]));
  const all = [...order, ...others.map((tile) => tile.formId)];
  assert.equal(new Set(all).size, all.length);
  assert.equal(all.length, catalog.forms.length);
});

test("signing in keeps the characters just picked and what the account had written", () => {
  const picked: Draft = {
    ...tapped(ids[0], ids[1]),
    explanation: "As a guest",
  };
  assert.equal(takeOver(picked, null), picked);
  const theirs: Draft = {
    ...tapped(ids[5]),
    name: "Mine",
    explanation: "",
    kept: { ...emptyDraft(1).kept, videos: [{ id: "abcdefghijk" }] },
  };
  const joined = takeOver(picked, theirs);
  assert.deepEqual(joined.slots, picked.slots);
  assert.equal(joined.name, "Mine");
  assert.deepEqual(joined.kept, theirs.kept);
  assert.equal(joined.explanation, "As a guest");
  assert.equal(
    takeOver(picked, { ...theirs, explanation: "Mine" }).explanation,
    "Mine",
  );
});

/* ------------------------------------------------------------------ who a guest is */

test("each request gets its own secret, kept only under a well-formed value", () => {
  const kept = new Map<string, string>();
  const store = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
  const secret = newGuestSecret();
  assert.match(secret, guestSecretPattern);
  assert.notEqual(secret, newGuestSecret());
  assert.equal(readGuestSecret(store, requestId), null);
  assert.equal(keepGuestSecret(store, requestId, secret), true);
  assert.equal(readGuestSecret(store, requestId), secret);
  assert.equal(readGuestSecret(store, requestId.replace(/1$/, "2")), null);
  for (const key of kept.keys()) kept.set(key, "<tampered>");
  assert.equal(readGuestSecret(store, requestId), null);
  // A browser that keeps nothing can still send; it is told so by the false.
  assert.equal(keepGuestSecret(null, requestId, secret), false);
});

test("the name shown before sending is the one the server gives", async () => {
  const secret = newGuestSecret();
  const digest = createHash("sha256").update(secret).digest("hex");
  assert.equal(await guestDigest(secret), digest);
  assert.equal(guestAlias("4f2a" + digest.slice(4)), "Guest 4F2A");
});

/* ------------------------------------------------------------------ what a guest may send */

test("addresses are caught and ordinary sentences are not", () => {
  for (const text of [
    "https://example.test/x",
    "see //evil.test",
    "www.example.test",
    "join discord.gg/abc",
    "watch youtu.be/abcdefghijk",
    "EXAMPLE.COM has it",
    "http://203.0.113.7/x",
    "go to 203.0.113.7",
    "bit.ly or t.me",
    "exam\u200Bple.com",
    "ｅｘａｍｐｌｅ．ｃｏｍ",
    "see my-site.dev",
  ])
    assert.equal(hasLink(text), true, text);
  for (const text of [
    "Two healers keep everyone standing.",
    "Swap in turn 3.Then attack",
    "Use 1.5x damage, e.g. with Radica/Felmina",
    "Front: Radica, Myrus. Reserve: Ciel",
    "50/50 chance, i.e. not reliable",
    "Atk.Up/Def.Up on turn 1",
    "w/ Radica // then swap",
    "Wait... me first, then Myrus",
  ])
    assert.equal(hasLink(text), false, text);
});

test("a guest's team is characters and one explanation, and reads back as sent", () => {
  const draft = { ...tapped(ids[0], ids[1]), explanation: " Hold turn 1. " };
  const content = guestEnvelope(draft, "Guest 4F2A")!;
  assert.ok(content);
  assert.equal(beyondGuest(content), false);
  assert.equal(
    beyondGuest({ ...content, videos: [{ id: "abcdefghijk" }] }),
    true,
  );
  assert.equal(beyondGuest({ ...content, guidance: { phases: [] } }), true);
  assert.equal(
    beyondGuest({
      ...content,
      team: { ...content.team, name: "www.example.test" },
    }),
    true,
  );
  assert.equal(guestEnvelope(emptyDraft(1), "Guest 4F2A"), null);

  const row = {
    requestId,
    proposalId: "01990000-0000-7000-8000-000000000002",
    state: "active",
    status: "active",
    revision: 2,
    content,
  };
  const answer = (over: object) =>
    ({
      contributions: [{ ...row, ...over }],
    }) as unknown as StrategyContributions;
  const team = guestTeamOf(answer({}), requestId)!;
  assert.equal(team.revision, 2);
  assert.equal(carriesTeam(team, draft), true);
  assert.equal(carriesTeam(team, { ...draft, explanation: "Other" }), false);
  assert.equal(carriesTeam(team, tapped(ids[0])), false);
  // Taken back, another request's, or something this version cannot read: there is no team to change.
  for (const over of [
    { state: "withdrawn" },
    { requestId: requestId.replace(/1$/, "9") },
    { content: { version: 9 } },
  ])
    assert.equal(guestTeamOf(answer(over), requestId), null);
});

test("the guest contract carries the secret in the body and refuses anything else beside it", () => {
  const secret = newGuestSecret();
  const command = {
    generation: "01990000-0000-4000-8000-0000000000aa",
    commandId: "01990000-0000-7000-8000-000000000003",
    operation: {
      kind: "withdraw",
      requestId,
      proposalId: "01990000-0000-7000-8000-000000000002",
      expectedRevision: 1,
    },
  };
  assert.ok(guestCommandRequestSchema.safeParse({ secret, command }).success);
  for (const bad of [
    { command },
    { secret: secret.slice(1), command },
    { secret, command, account: "someone" },
  ])
    assert.equal(guestCommandRequestSchema.safeParse(bad).success, false);
});

test("one home is one sender, however many addresses it has", () => {
  const home = networkOf("2001:db8:0:1:aaaa::1");
  for (const same of [
    "2001:0db8:0000:0001:0000:0000:0000:0002",
    "2001:DB8::1:0:0:0:3",
  ])
    assert.equal(networkOf(same), home, same);
  assert.notEqual(networkOf("2001:db8:0:2::1"), home);
  assert.equal(networkOf("::1"), "0:0:0:0");
  // Version 4 addresses, also when written inside a version 6 one, are counted one by one.
  assert.equal(networkOf("203.0.113.7"), "203.0.113.7");
  assert.equal(networkOf("::ffff:203.0.113.7"), "::ffff:203.0.113.7");
});
