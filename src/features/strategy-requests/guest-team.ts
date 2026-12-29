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
import type { Draft } from "./builder/draft";
import { draftStore } from "./builder/storage";
import {
  contributionsSchema,
  contributorCommandResponseSchema,
  type ContributorCommand,
} from "./contributor-api";
import { guestAlias } from "./guest-api";
import {
  carriesTeam,
  guestDigest,
  guestEnvelope,
  guestMessage,
  guestTeamOf,
  keepGuestSecret,
  newGuestSecret,
  readGuestSecret,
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
  const response = await fetch(path, {
    method: "POST",
    cache: "no-store",
    referrerPolicy: "no-referrer",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: signalFor(signal),
  });
  if (!response.ok) throw await readFailure(response);
  return (await response.json()) as unknown;
}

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
  return contributorCommandResponseSchema.parse(
    await post(endpoint, {
      secret,
      command: { generation, commandId: newStrategyCommandId(), operation },
    }),
  );
}

export type GuestOutcome =
  { ok: true } | { ok: false; code?: string; message: string };

const unreachable: GuestOutcome = {
  ok: false,
  message:
    "We couldn’t reach EdenForge. Check your connection, then try again. Your team is kept here.",
};
/** Only the service's own answer says what happened; anything else leaves it unknown. */
const refusal = (error: unknown) =>
  error instanceof ContributorError && !error.transport && error.status < 500
    ? error.code
    : null;

/**
 * The one team this browser sent to this request without an account. Every action starts by reading what the server
 * holds and, when an answer never arrives, ends the same way, so pressing the button twice, or again after a lost
 * connection, can never leave two teams or undo a newer change. The database allows one open team per guest as well.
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
  const [secret] = useState(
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
  const look = () => readTeams(secret, request.id).catch(() => null);

  const send = (draft: Pick<Draft, "slots" | "explanation">) =>
    run(async () => {
      const name = alias ?? guestAlias(await guestDigest(secret));
      const content = guestEnvelope(draft, name);
      if (!content)
        return {
          ok: false,
          code: "invalid-input",
          message: guestMessage("invalid-input"),
        };
      // Kept before anything leaves, so a team that was sent is never out of reach.
      setKept(keepGuestSecret(draftStore(), request.id, secret));
      let before: Awaited<ReturnType<typeof readTeams>>;
      try {
        before = await readTeams(secret, request.id);
      } catch (error) {
        const code = refusal(error);
        return code
          ? { ok: false, code, message: guestMessage(code) }
          : unreachable;
      }
      const shared = {
        requestId: request.id,
        expectedSnapshotVersion: request.snapshotVersion,
        alias: name,
        content,
      };
      try {
        const receipt = await command(
          secret,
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
          shown: before.team?.shown ?? true,
        });
      } catch (error) {
        const after = await look();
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
