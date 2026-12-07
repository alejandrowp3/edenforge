import assert from "node:assert/strict";
import test from "node:test";
import type { Form } from "../src/features/catalog/schema.ts";
import {
  newShareCommandId,
  overviewSchema,
  readShareToken,
  teamShareUrl,
} from "../src/features/team-sharing/api.ts";
import {
  type CreateCommand,
  type HeldCommand,
  ShareRequestError,
  outcomeUncertain,
  sendCreate,
  submitCommand,
} from "../src/features/team-sharing/client.ts";
import { teamShareCommandSchema } from "../src/features/team-sharing/commands.ts";
import {
  captureDeviceTeam,
  clearShareReturn,
  readShareReturn,
  rememberShareReturn,
  verifyDeviceCapture,
} from "../src/features/team-sharing/device-source.ts";
import { closesOn, expiryLine } from "../src/features/team-sharing/format.ts";
import { publicTeamSchema } from "../src/features/team-sharing/projection.ts";
import {
  buildTeamView,
  strategyParagraphs,
} from "../src/features/team-sharing/view.ts";
import {
  encodeGuestTeamLibrary,
  guestTeamStorageKey,
  type GuestTeamLibrary,
} from "../src/features/team-builder/library.ts";

const form = (id: string, element: string, extra: Partial<Form> = {}) =>
  ({
    id,
    identityId: id,
    name: id.toUpperCase(),
    sourceId: id,
    style: "NS",
    elements: [element],
    personalities: [],
    ...extra,
  }) as Form;
const forms = new Map([
  ["aldo", form("aldo", "fire")],
  ["zed", form("zed", "fire", { style: "AC", alias: "Zed the Late" })],
  ["mira", form("mira", "water")],
]);
const emptySlot = { assignment: null };
const team = publicTeamSchema.parse({
  version: 1,
  name: "Phantom <b>Choir</b>",
  purpose: "Superboss",
  strategyNotes: "Phase one.\n\nPhase two.\n\n\n  \nPhase three.",
  slots: [
    {
      intent: "Main damage",
      assignment: { formId: "aldo", notes: "Buff first <script>" },
    },
    { assignment: { formId: "zed" } },
    { assignment: { formId: "kira-es-2024", notes: "Old form" } },
    emptySlot,
    { assignment: { formId: "mira" } },
    emptySlot,
  ],
  sidekicks: {
    main: { kind: "catalog", formId: "not-a-known-sidekick" },
    sub: { kind: "user-defined", name: "Winter Lantern", style: "Event style" },
  },
});

test("the public view keeps historical IDs visible and never rewrites them", () => {
  const view = buildTeamView(team, forms);
  const historical = view.front[2];
  assert.equal(historical.historical, true);
  assert.equal(historical.name, "Unavailable form");
  assert.equal(
    historical.historicalLine,
    "Historical reference “kira-es-2024” · not in the current catalog",
  );
  assert.equal(historical.note, "Old form");
  assert.equal(view.front[3].name, "Empty");
  assert.equal(view.front[3].historical, false);
});

test("the public view treats every user string as plain text", () => {
  const view = buildTeamView(team, forms);
  assert.equal(view.name, "Phantom <b>Choir</b>");
  assert.equal(view.front[0].note, "Buff first <script>");
});

test("sidekicks are labelled by origin and unknown catalog references stay legible", () => {
  const { sidekicks } = buildTeamView(team, forms);
  assert.equal(sidekicks[0].name, "Unavailable Sidekick");
  assert.equal(sidekicks[1].name, "Winter Lantern");
  assert.equal(
    sidekicks[1].detail,
    "User-defined · Event style · not in catalog",
  );
  assert.equal(sidekicks[1].initial, "W");
});

test("the dominant element and strategy paragraphs come from the snapshot alone", () => {
  assert.equal(buildTeamView(team, forms).dominantElement, "fire");
  assert.deepEqual(strategyParagraphs(team.strategyNotes), [
    "Phase one.",
    "Phase two.",
    "Phase three.",
  ]);
  assert.deepEqual(strategyParagraphs(undefined), []);
});

test("only a well-formed team fragment yields a token, and the URL keeps it in the fragment", () => {
  const token = "A".repeat(32);
  assert.equal(readShareToken(`#s=${token}`), token);
  for (const bad of [
    "",
    "#",
    "#s=",
    `#s=${token}x`,
    `#collection=${token}`,
    `s=${token}`,
    `#s=${"!".repeat(32)}`,
  ])
    assert.equal(readShareToken(bad), null);
  assert.equal(
    teamShareUrl("https://example.test", token),
    `https://example.test/t#s=${token}`,
  );
  assert.equal(new URL(teamShareUrl("https://example.test", token)).search, "");
});

test("generated command IDs satisfy the server command schema", () => {
  const command = {
    generation: crypto.randomUUID(),
    commandId: newShareCommandId(),
    operation: { kind: "revoke", shareId: crypto.randomUUID() },
  };
  assert.equal(teamShareCommandSchema.safeParse(command).success, true);
});

test("link management responses carry no token or digest", () => {
  const link = {
    id: crypto.randomUUID(),
    name: "Phantom Choir",
    createdAt: "2026-12-07T10:00:00.000Z",
    expiresAt: null,
    revokedAt: null,
    status: "active",
  };
  const base = { generation: crypto.randomUUID(), activeLimit: 12 };
  assert.equal(
    overviewSchema.safeParse({ ...base, links: [link] }).success,
    true,
  );
  assert.equal(
    overviewSchema.safeParse({ ...base, links: [{ ...link, token: "x" }] })
      .success,
    false,
  );
});

test("expiry wording follows the chosen option", () => {
  assert.equal(expiryLine(null), "No expiry");
  assert.match(
    expiryLine("2027-01-06T12:00:00.000Z"),
    /^Expires \d{1,2} Jan 2027$/,
  );
  assert.equal(closesOn("never"), null);
  assert.equal(closesOn("7", new Date(2026, 11, 7)), "14 Dec 2026");
});

const guestTeam = {
  version: 1 as const,
  id: "team-1",
  name: "Local team",
  slots: Array.from({ length: 6 }, () => ({ assignment: null })),
  sidekicks: { main: null, sub: null },
} as GuestTeamLibrary["teams"][number]["team"];
const library: GuestTeamLibrary = {
  id: "library-1",
  selectedId: "team-1",
  teams: [{ revision: 3, team: guestTeam }],
};
const lockManager = (calls: unknown[]) =>
  ({
    request: async (
      name: string,
      options: unknown,
      run: () => Promise<unknown>,
    ) => {
      calls.push([name, options]);
      return run();
    },
  }) as unknown as Pick<LockManager, "request">;

test("a reviewed Guest snapshot is re-read under the Guest Web Lock before submission", async () => {
  const capture = captureDeviceTeam("library-1", library.teams[0]);
  const stored = { getItem: () => encodeGuestTeamLibrary(library) };
  const calls: unknown[] = [];
  assert.equal(
    await verifyDeviceCapture(capture, {
      locks: lockManager(calls),
      storage: stored,
    }),
    "same",
  );
  assert.equal(calls.length, 1);
  assert.equal((calls[0] as string[])[0], guestTeamStorageKey);
  const moved = { ...library, teams: [{ revision: 4, team: guestTeam }] };
  assert.equal(
    await verifyDeviceCapture(capture, {
      locks: lockManager([]),
      storage: { getItem: () => encodeGuestTeamLibrary(moved) },
    }),
    "changed",
  );
  const renamed = {
    ...library,
    teams: [{ revision: 3, team: { ...guestTeam, name: "Edited elsewhere" } }],
  };
  assert.equal(
    await verifyDeviceCapture(capture, {
      locks: lockManager([]),
      storage: { getItem: () => encodeGuestTeamLibrary(renamed) },
    }),
    "changed",
  );
  assert.equal(
    await verifyDeviceCapture(capture, {
      locks: lockManager([]),
      storage: { getItem: () => "not json" },
    }),
    "unverifiable",
  );
});

test("a browser without Web Locks cannot publish an unverified snapshot", async () => {
  const capture = captureDeviceTeam("library-1", library.teams[0]);
  assert.equal(
    await verifyDeviceCapture(capture, {
      storage: { getItem: () => encodeGuestTeamLibrary(library) },
    }),
    "unverifiable",
  );
});

test("the sign-in return marker names a team, expires, and holds no team content", () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
  const now = 1_000_000;
  rememberShareReturn(
    storage,
    { libraryId: "library-1", teamId: "team-1", revision: 3 },
    now,
  );
  assert.deepEqual(readShareReturn(storage, now + 60_000), {
    libraryId: "library-1",
    teamId: "team-1",
    revision: 3,
  });
  assert.doesNotMatch([...values.values()].join(), /Local team/);
  assert.equal(readShareReturn(storage, now + 31 * 60_000), null);
  clearShareReturn(storage);
  assert.equal(readShareReturn(storage, now), null);
  values.set("edenforge-team-share-return", "{broken");
  assert.equal(readShareReturn(storage, now), null);
});

// A server that commits each command once and answers replays of the same command ID with the stored result.
function fakeShareServer(
  lossy: Array<(commit: () => Response) => Response | Error>,
) {
  const shares = new Map<string, Response["body"] | object>();
  const calls: string[] = [];
  const ok = (commandId: string) => {
    if (!shares.has(commandId))
      shares.set(commandId, {
        generation: "0192f2a0-0000-7000-8000-000000000001",
        commandId,
        shareId: crypto.randomUUID(),
        token: "T".repeat(32),
      });
    return Response.json(shares.get(commandId));
  };
  const original = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const { command } = JSON.parse(String(init?.body));
    calls.push(command.commandId);
    const outcome = lossy.shift();
    const result = outcome
      ? outcome(() => ok(command.commandId))
      : ok(command.commandId);
    if (result instanceof Error) throw result;
    return result;
  }) as typeof fetch;
  return { shares, calls, restore: () => (globalThis.fetch = original) };
}
const createCommand = (): CreateCommand => ({
  generation: "0192f2a0-0000-7000-8000-000000000001",
  commandId: newShareCommandId(),
  operation: {
    kind: "create-guest" as const,
    projection: team,
    expiration: "30" as const,
  },
});

test("outcomes that prove a refusal are definitive; everything else on a write is uncertain", () => {
  for (const code of [
    "team-sharing-unavailable",
    "team-share-unavailable",
    "unsupported-isolation",
    "receipt-integrity",
  ])
    assert.equal(outcomeUncertain(true, 503, code), false, code);
  // A generic server error, a gateway timeout or a non-JSON reply may follow a commit.
  for (const [status, code] of [
    [500, "unexpected"],
    [503, "unexpected"],
    [502, "unavailable"],
    [504, "unavailable"],
  ] as const)
    assert.equal(
      outcomeUncertain(true, status, code),
      true,
      `${status} ${code}`,
    );
  assert.equal(outcomeUncertain(true, 409, "stale-team"), false);
  assert.equal(
    outcomeUncertain(false, 503, "unexpected"),
    false,
    "reads never block on uncertainty",
  );
});

for (const [label, lose] of [
  [
    "a generic 503 after the commit",
    (commit: () => Response) => (
      commit(),
      Response.json({ error: "unexpected" }, { status: 503 })
    ),
  ],
  [
    "a 500 after the commit",
    (commit: () => Response) => (
      commit(),
      Response.json({ error: "unexpected" }, { status: 500 })
    ),
  ],
  [
    "a gateway timeout with no JSON",
    (commit: () => Response) => (
      commit(),
      new Response("timeout", { status: 504 })
    ),
  ],
  [
    "a dropped connection",
    (commit: () => Response) => (commit(), new TypeError("network")),
  ],
] as const)
  test(`after ${label}, repeating the held command publishes only one link`, async () => {
    const server = fakeShareServer([lose]);
    try {
      const slot: { current: HeldCommand | null } = {
        current: null,
      };
      let built = 0;
      const build = async () => (built++, createCommand());
      const send = (command: CreateCommand) => sendCreate("acct", command);
      await assert.rejects(
        submitCommand(slot, build, send),
        (error) => error instanceof ShareRequestError && error.uncertain,
      );
      assert.ok(
        slot.current,
        "the command is kept while the outcome is unknown",
      );
      const first = slot.current.command.commandId;
      const retry = await submitCommand(slot, build, send);
      assert.ok(retry.sent && retry.result.token);
      assert.equal(built, 1, "the retry does not build a new command");
      assert.deepEqual(
        server.calls,
        [first, first],
        "same command ID both times",
      );
      assert.equal(server.shares.size, 1, "one publication");
      assert.equal(slot.current, null, "dropped once confirmed");
    } finally {
      server.restore();
    }
  });

test("a definitive refusal drops the command so the next attempt starts fresh", async () => {
  const server = fakeShareServer([
    () => Response.json({ error: "stale-team" }, { status: 409 }),
  ]);
  try {
    const slot: { current: HeldCommand | null } = {
      current: null,
    };
    const send = (command: CreateCommand) => sendCreate("acct", command);
    await assert.rejects(
      submitCommand(slot, async () => createCommand(), send),
      (error) => error instanceof ShareRequestError && !error.uncertain,
    );
    assert.equal(slot.current, null);
    await submitCommand(slot, async () => createCommand(), send);
    assert.equal(
      new Set(server.calls).size,
      2,
      "a new command ID after a refusal",
    );
    assert.equal(server.shares.size, 1);
  } finally {
    server.restore();
  }
});

test("a refusal of a repeat does not prove the first attempt failed: the command is kept and the player reconciles", async () => {
  // The first attempt commits but its answer is lost; the repeat is then refused (the server answers
  // team-share-key-mismatch when a creation receipt already exists, so that proves nothing about absence).
  assert.equal(outcomeUncertain(true, 503, "team-share-key-mismatch"), true);
  for (const refusal of [
    () => Response.json({ error: "team-share-key-mismatch" }, { status: 503 }),
    () => Response.json({ error: "stale-generation" }, { status: 409 }),
    () => Response.json({ error: "command-outside-window" }, { status: 409 }),
  ]) {
    const server = fakeShareServer([
      (commit) => (
        commit(),
        Response.json({ error: "unexpected" }, { status: 500 })
      ),
      refusal,
    ]);
    try {
      const slot: { current: HeldCommand | null } = { current: null };
      let built = 0;
      const build = async () => (built++, createCommand());
      const send = (command: CreateCommand) => sendCreate("acct", command);
      await assert.rejects(
        submitCommand(slot, build, send),
        (e) => e instanceof ShareRequestError && e.uncertain && !e.reconcile,
      );
      await assert.rejects(
        submitCommand(slot, build, send),
        (e) => e instanceof ShareRequestError && e.uncertain && e.reconcile,
      );
      assert.ok(slot.current?.unresolved, "still held, still unresolved");
      assert.equal(
        built,
        1,
        "no new command is built to replace the unconfirmed one",
      );
      assert.equal(
        server.shares.size,
        1,
        "the first attempt's publication exists exactly once",
      );
      // Once the same command finally answers, it resolves to that one publication and is dropped.
      const done = await submitCommand(slot, build, send);
      assert.ok(done.sent);
      assert.equal(server.shares.size, 1);
      assert.equal(slot.current, null);
    } finally {
      server.restore();
    }
  }
});
