"use client";

import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { recordOnce } from "../usage/record";
import { newStrategyCommandId } from "./api";
import {
  ContributorError,
  readFailure,
  signalFor,
} from "./builder/contributor-client";
import { draftStore } from "./builder/storage";
import {
  contributionsSchema,
  contributorCommandResponseSchema,
  type ContributorCommand,
} from "./contributor-api";
import { gearOf } from "./gear";
import { fitsGuest, guestAlias } from "./guest-api";
import {
  carriesTeam,
  guestDigest,
  guestEnvelope,
  guestGearProblem,
  guestMessage,
  guestTeamOf,
  keepGuestSecret,
  newGuestSecret,
  readGuestSecret,
  type GuestDraft,
  type GuestTeam,
} from "./guest-client";
import type { OpenRequest } from "./public-request";

const endpoint = "/api/strategy-requests/guest";

let check: Promise<unknown> | undefined;
/**
 * Vercel's invisible bot check. It is loaded only for a guest who is building a team, so reading a request costs
 * nothing, and it exists only on Vercel: a local server has no script to answer with.
 */
export function loadGuestCheck() {
  if (["localhost", "127.0.0.1"].includes(window.location.hostname))
    return Promise.resolve();
  return (check ??= import("botid/client/core").then(
    ({ initBotId }) =>
      initBotId({ protect: [{ path: endpoint, method: "POST" }] }),
    () => {
      // The next attempt loads it again. Without it the server refuses, and says why.
      check = undefined;
    },
  ));
}

async function post(path: string, body: unknown, signal?: AbortSignal) {
  const limit = signalFor(signal);
  const response = await Promise.race([
    fetch(path, {
      method: "POST",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: limit,
    }),
    // The bot check waits for its own script before the request leaves, where the signal does not reach.
    new Promise<never>((_, refuse) =>
      limit.addEventListener("abort", () => refuse(limit.reason), {
        once: true,
      }),
    ),
  ]);
  if (!response.ok) throw await readFailure(response);
  return (await response.json()) as unknown;
}

/**
 * The check takes a script tag that is on the page for one that loaded, so after a failure the next attempt would wait
 * for it for ever. Without the tag it loads the script again. The path is the one botid 1.5 loads its scripts from.
 */
const forgetCheckScript = () =>
  document
    .querySelectorAll('script[src*="/149e9513-01fa-4fb0-aad4-566afd725d1b/"]')
    .forEach((script) => script.remove());

/** Only the service's own answer says what happened; anything else leaves it unknown. */
const refusal = (error: unknown) =>
  error instanceof ContributorError && !error.transport && error.status < 500
    ? error.code
    : null;

async function readTeams(
  secret: string,
  requestId: string,
  signal?: AbortSignal,
) {
  const answer = contributionsSchema.parse(
    await post(`${endpoint}/teams`, { secret }, signal),
  );
  return {
    generation: answer.generation,
    team: guestTeamOf(answer, requestId),
  };
}

async function command(
  secret: string,
  generation: string,
  operation: ContributorCommand["operation"],
) {
  if (operation.kind !== "withdraw") await loadGuestCheck();
  try {
    return contributorCommandResponseSchema.parse(
      await post(endpoint, {
        secret,
        command: { generation, commandId: newStrategyCommandId(), operation },
      }),
    );
  } catch (error) {
    if (!refusal(error)) forgetCheckScript();
    throw error;
  }
}

export type GuestOutcome =
  { ok: true } | { ok: false; code?: string; message: string };

const unreachable: GuestOutcome = {
  ok: false,
  message:
    "We couldn’t reach EdenForge. Check your connection, then try again. Your team is kept here.",
};
const alreadySent: GuestOutcome = {
  ok: false,
  code: "already-sent",
  message:
    "You already sent them a team from this browser. Press Save changes to replace it with this one.",
};

/**
 * The one team this browser sent to this request without an account. Every action starts by reading what the server
 * holds and, when an answer never arrives, ends the same way, so pressing the button twice, or again after a lost
 * connection, can never leave two teams. All tabs share one secret, and a team or a change this tab did not know about
 * is never replaced before the person has been told. The database allows one open team per guest as well.
 */
export function useGuestTeam({
  request,
  token,
  active,
}: {
  request: OpenRequest;
  token: string;
  /** Nobody is signed in: an account sends under its own name instead. */
  active: boolean;
}) {
  const client = useQueryClient();
  const [secret, setSecret] = useState(
    () => readGuestSecret(draftStore(), request.id) ?? newGuestSecret(),
  );
  /** Whether something may have been sent with it: a secret is kept from the first attempt on. */
  const [used] = useState(
    () => readGuestSecret(draftStore(), request.id) !== null,
  );
  const [kept, setKept] = useState(true);
  const [alias, setAlias] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void guestDigest(secret).then(
      (digest) => live && setAlias(guestAlias(digest)),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [secret]);

  const key = ["strategy-guest-team", request.id];
  const known = useQuery<GuestTeam | null>({
    queryKey: key,
    queryFn: async ({ signal }) =>
      (await readTeams(secret, request.id, signal)).team,
    enabled: active && used,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
  const settle = (team: GuestTeam | null): GuestOutcome => {
    client.setQueryData(key, team);
    return { ok: true };
  };

  async function run(work: () => Promise<GuestOutcome>) {
    if (busy) return null;
    setBusy(true);
    try {
      return await work();
    } finally {
      setBusy(false);
    }
  }

  /** After an unknown outcome: what the server holds now, or null when it cannot be read either. */
  const look = (own = secret) => readTeams(own, request.id).catch(() => null);

  const send = (draft: GuestDraft) =>
    run(async () => {
      // Another tab may have sent the first team since this one was opened: they are the same guest.
      const own = readGuestSecret(draftStore(), request.id) ?? secret;
      if (own !== secret) setSecret(own);
      const name = guestAlias(await guestDigest(own));
      const content = guestEnvelope(draft, name);
      // Their own gear can come with a link in a name, from the player who asked.
      const linked = guestGearProblem(gearOf(draft.slots, draft.gear));
      const refused =
        !content || linked
          ? "invalid-input"
          : fitsGuest(content)
            ? null
            : "payload-too-large";
      if (!content || refused)
        return {
          ok: false,
          code: refused!,
          message: linked ?? guestMessage(refused!),
        };
      // Kept before anything leaves, so a team that was sent is never out of reach.
      setKept(keepGuestSecret(draftStore(), request.id, own));
      let before: Awaited<ReturnType<typeof readTeams>>;
      try {
        before = await readTeams(own, request.id);
      } catch (error) {
        const code = refusal(error);
        return code
          ? { ok: false, code, message: guestMessage(code) }
          : unreachable;
      }
      const seen = client.getQueryData<GuestTeam | null>(key) ?? null;
      if (
        before.team &&
        (before.team.proposalId !== seen?.proposalId ||
          before.team.revision !== seen.revision)
      ) {
        // An earlier attempt that did arrive, or another tab.
        if (!carriesTeam(before.team, draft)) {
          client.setQueryData(key, before.team);
          return alreadySent;
        }
        if (!seen) recordOnce("proposal sent", before.team.proposalId);
        return settle(before.team);
      }
      const shared = {
        requestId: request.id,
        expectedSnapshotVersion: request.snapshotVersion,
        alias: name,
        content,
      };
      try {
        const receipt = await command(
          own,
          before.generation,
          before.team
            ? {
                kind: "revise",
                proposalId: before.team.proposalId,
                expectedRevision: before.team.revision,
                ...shared,
              }
            : {
                kind: "submit",
                proposalId: newStrategyCommandId(),
                token,
                ...shared,
              },
        );
        if (!before.team) recordOnce("proposal sent", receipt.proposalId);
        return settle({
          proposalId: receipt.proposalId,
          revision: receipt.revision,
          slots: draft.slots,
          note: draft.explanation.trim(),
          gear: gearOf(draft.slots, draft.gear),
          shown: before.team?.shown ?? true,
        });
      } catch (error) {
        const after = await look(own);
        if (after?.team && carriesTeam(after.team, draft)) {
          if (!before.team) recordOnce("proposal sent", after.team.proposalId);
          return settle(after.team);
        }
        const code = refusal(error);
        if (code) return { ok: false, code, message: guestMessage(code) };
        return after
          ? {
              ok: false,
              message:
                "Your team wasn’t sent. Try again. If you block ads, allow this page first.",
            }
          : unreachable;
      }
    });

  const takeBack = () =>
    run(async () => {
      try {
        const { generation, team } = await readTeams(secret, request.id);
        if (team)
          await command(secret, generation, {
            kind: "withdraw",
            requestId: request.id,
            proposalId: team.proposalId,
            expectedRevision: team.revision,
          });
        return settle(null);
      } catch (error) {
        const after = await look();
        if (after && !after.team) return settle(null);
        const code = refusal(error);
        return code
          ? { ok: false, code, message: guestMessage(code) }
          : unreachable;
      }
    });

  return {
    alias,
    busy,
    kept,
    /** The team the requester has from this browser, once it is known. */
    team: active ? (known.data ?? null) : null,
    checking: known.isLoading,
    /** The team sent earlier could not be read. */
    failed: active && known.isError,
    retry: () => void known.refetch(),
    /** A team was sent from here, by someone who had not signed in yet. */
    used,
    send,
    takeBack,
  };
}
