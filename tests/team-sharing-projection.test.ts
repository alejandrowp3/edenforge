import assert from "node:assert/strict";
import test from "node:test";
import {
  projectPublicTeam,
  publicTeamSchema,
} from "../src/features/team-sharing/projection.ts";

const fixture = () => ({
  version: 1 as const,
  id: "private-team-id",
  name: "Synthetic team",
  strategyNotes: "Plan",
  slots: [
    {
      intent: "Lead",
      assignment: {
        id: "private-assignment-id",
        formId: "historical-missing-form",
        notes: "Note",
      },
    },
    ...Array.from({ length: 5 }, () => ({ assignment: null })),
  ],
  sidekicks: {
    main: { kind: "user-defined" as const, name: "Custom" },
    sub: null,
  },
});

test("public team projection preserves historical references and excludes internal ids", () => {
  const projection = projectPublicTeam(fixture());
  assert.equal(
    projection.slots[0].assignment?.formId,
    "historical-missing-form",
  );
  assert.equal(projection.slots[0].intent, "Lead");
  assert.equal(projection.sidekicks.main?.kind, "user-defined");
  assert.doesNotMatch(
    JSON.stringify(projection),
    /private-team-id|private-assignment-id/,
  );
});

test("public schema rejects private fields, invalid versions and malformed formations", () => {
  const projection = projectPublicTeam(fixture());
  for (const invalid of [
    { ...projection, userId: "private" },
    { ...projection, collection: { points: { aldo: 20 } } },
    { ...projection, guestLibraryId: "secret" },
    { ...projection, revision: 2 },
    {
      ...projection,
      sidekicks: {
        main: {
          kind: "catalog",
          formId: "historical-sidekick",
          accountId: "private",
        },
        sub: null,
      },
    },
    {
      ...projection,
      slots: [
        {
          assignment: { formId: "aldo", rarity: 5, stellar: true, shadow: 10 },
        },
        ...projection.slots.slice(1),
      ],
    },
    { ...projection, name: "x".repeat(121) },
    { ...projection, version: 2 },
    {
      ...projection,
      sidekicks: {
        main: { kind: "catalog", formId: "aldo", internalId: "secret" },
        sub: null,
      },
    },
    {
      ...projection,
      sidekicks: {
        main: { kind: "user-defined", name: "Custom", futureField: "secret" },
        sub: null,
      },
    },
    { ...projection, strategyNotes: "invalid\0text" },
    { ...projection, slots: projection.slots.slice(0, 5) },
    {
      ...projection,
      slots: [
        { assignment: { formId: "aldo", owned: true } },
        ...projection.slots.slice(1),
      ],
    },
  ])
    assert.equal(publicTeamSchema.safeParse(invalid).success, false);
});
