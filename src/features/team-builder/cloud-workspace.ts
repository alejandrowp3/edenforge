"use client";

import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, useSyncExternalStore } from "react";
import { z } from "zod";
import { useAccountSession } from "../account/account";
import { accountHeader } from "../collection/cloud-model";
import {
  teamCommandTime,
  teamCommandWindowMs,
  type CloudTeamEdit,
  type TeamCommand,
} from "./cloud-contract";
import { cloudTeamsKey, cloudTeamWorkKey } from "./cloud-key";
import {
  applyGuestTeamEdit,
  maxGuestTeams,
  type GuestTeamEdit,
  type GuestTeamEntry,
  type GuestTeamLibrary,
  type TeamVersion,
} from "./library";
import { teamSchema } from "./model";
import type { TeamResult } from "./runtime";
import { readOpenTeam } from "../team-sharing/copy-return";

const entrySchema = z.strictObject({
  revision: z.number().int().positive(),
  team: teamSchema,
});
const librarySchema = z
  .strictObject({
    generation: z.uuid(),
    teams: z.array(entrySchema).max(maxGuestTeams),
  })
  .refine(
    ({ teams }) =>
      new Set(teams.map(({ team }) => team.id)).size === teams.length,
  );
const acknowledgmentSchema = z.strictObject({
  generation: z.uuid(),
  commandId: z.uuidv7(),
  teams: z
    .array(
      z.strictObject({
        teamId: z.uuid(),
        revision: z.number().int().positive(),
        sourceId: z.string().optional(),
      }),
    )
    .max(maxGuestTeams)
    .optional(),
  deleted: z.uuid().optional(),
});
const duplicateSchema = z.object({
  confirmation: z.string().regex(/^[a-f0-9]{64}$/),
  findings: z
    .array(
      z.strictObject({
        sourceId: z.string(),
        matches: z.array(z.uuid()),
        previous: z.boolean(),
        duplicate: z.boolean(),
      }),
    )
    .max(maxGuestTeams),
});
type Library = z.infer<typeof librarySchema>;
type Operation = TeamCommand["operation"];
type CopyOperation = Extract<Operation, { kind: "copy-guest" }>;
type Ack = z.infer<typeof acknowledgmentSchema>;
type Pending = {
  command: TeamCommand;
  before?: GuestTeamEntry;
  edit?: GuestTeamEdit;
};
type Duplicate = z.infer<typeof duplicateSchema>;
type Work = {
  phase: "saving" | "saved" | "rejected" | "stale" | "unknown" | "unverified";
  message: string;
  controller?: AbortController;
  pending?: Pending;
  refreshed?: boolean;
};
type Result = TeamResult & { duplicate?: Duplicate };

function matchesAcknowledgment(command: TeamCommand, ack: Ack) {
  if (
    ack.commandId !== command.commandId ||
    ack.generation !== command.generation
  )
    return false;
  const operation = command.operation;
  if (operation.kind === "delete")
    return ack.deleted === operation.teamId && !ack.teams;
  if (!ack.teams || ack.deleted) return false;
  if (operation.kind === "copy-guest")
    return (
      ack.teams.length === operation.teams.length &&
      new Set(ack.teams.map((entry) => entry.teamId)).size ===
        ack.teams.length &&
      new Set(ack.teams.map((entry) => entry.sourceId)).size ===
        operation.teams.length &&
      ack.teams.every(
        (entry) =>
          entry.revision === 1 &&
          operation.teams.some(({ team }) => team.id === entry.sourceId),
      )
    );
  const [entry] = ack.teams;
  if (ack.teams.length !== 1) return false;
  return operation.kind === "edit"
    ? entry.teamId === operation.teamId &&
        [operation.revision, operation.revision + 1].includes(entry.revision)
    : entry.revision === 1;
}

const messages: Record<string, string> = {
  "team-capacity":
    "Cloud teams holds up to 50 teams. Delete a team before adding another.",
  "receipt-capacity":
    "Cloud editing reached its seven-day save limit. Try again after older saves expire.",
  "stale-revision":
    "This team changed on another device or in another tab. Review the latest revision before editing.",
  "stale-generation":
    "Cloud teams were recovered. Review the current library before editing.",
  "team-unavailable": "This team is no longer available. Refresh Cloud teams.",
  "invalid-formation-change":
    "The formation no longer matches the reviewed change.",
  "team-size": "This team exceeds the supported size.",
  "request-size": "The selected teams exceed the copy size limit.",
  "command-outside-window": "The execution window for this command has closed.",
};
/** The account's Cloud teams, validated. Throws TeamsReadError when the server answers without them. */
export async function fetchCloudTeams(account: string, signal: AbortSignal) {
  const response = await fetch("/api/teams", {
    cache: "no-store",
    headers: { [accountHeader]: account },
    signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
  });
  if (!response.ok) throw new TeamsReadError(response.status);
  const parsed = librarySchema.safeParse(
    await response.json().catch(() => null),
  );
  if (!parsed.success) throw new TeamsReadError(response.status);
  return parsed.data;
}

/** Why a Cloud write cannot start. A save in flight is waiting for confirmation, not read-only. */
export function readOnlyReason({
  online = true,
  phase,
}: {
  online?: boolean;
  phase?: Work["phase"];
}) {
  if (phase === "saving")
    return "A Cloud save is waiting for confirmation. Wait for it to finish before editing.";
  if (phase === "unknown")
    return "The last Cloud save is unconfirmed. Retry it or refresh Cloud teams before editing.";
  if (!online) return "Offline. Cloud teams are read-only.";
  return "Cloud teams are unavailable right now. Refresh Cloud teams to try again.";
}
const failure = (
  message: string,
  status: TeamResult["status"] = "unavailable",
): Result => ({ status, message });

function subscribeOnline(callback: () => void) {
  window.addEventListener("online", callback);
  window.addEventListener("offline", callback);
  return () => {
    window.removeEventListener("online", callback);
    window.removeEventListener("offline", callback);
  };
}
const commandId = () => {
  const timestamp = Date.now().toString(16).padStart(12, "0");
  return (
    timestamp.slice(0, 8) +
    "-" +
    timestamp.slice(8) +
    "-7" +
    crypto.randomUUID().slice(15)
  );
};

function cloudEdit(edit: GuestTeamEdit): CloudTeamEdit {
  switch (edit.kind) {
    case "details": {
      const [details] = edit.args;
      return {
        kind: edit.kind,
        details: {
          ...("name" in details ? { name: details.name } : {}),
          ...("purpose" in details ? { purpose: details.purpose ?? null } : {}),
          ...("strategyNotes" in details
            ? { strategyNotes: details.strategyNotes ?? null }
            : {}),
        },
      };
    }
    case "assign": {
      // The contract has no equipment here, so `lostDespiteUndo` makes the editor ask before it would be lost.
      const [position, { formId, notes }, expected] = edit.args;
      return { kind: edit.kind, position, formId, notes, expected };
    }
    case "style": {
      const [position, expected, formId] = edit.args;
      return { kind: edit.kind, position, expected, formId };
    }
    case "remove": {
      const [position, expected] = edit.args;
      return { kind: edit.kind, position, expected };
    }
    case "notes": {
      const [position, expected, notes] = edit.args;
      return { kind: edit.kind, position, expected, notes };
    }
    case "build": {
      const [position, expected, build] = edit.args;
      return { kind: edit.kind, position, expected, build };
    }
    case "intent": {
      const [position, intent] = edit.args;
      return { kind: edit.kind, position, intent };
    }
    case "move": {
      const [from, to, method, expected] = edit.args;
      return { kind: edit.kind, from, to, method, expected: [...expected] };
    }
    case "sidekick": {
      const [position, reference, expected] = edit.args;
      return { kind: edit.kind, position, reference, expected };
    }
    case "moveSidekick": {
      const [from, expectedFrom, expectedTo, method] = edit.args;
      return { kind: edit.kind, from, expectedFrom, expectedTo, method };
    }
  }
}

class TeamsReadError extends Error {
  status: number;
  constructor(status: number) {
    super("Cloud teams unavailable");
    this.status = status;
  }
}
const isSessionFailure = (error: unknown) =>
  error instanceof TeamsReadError &&
  (error.status === 401 || error.status === 403);

export function useCloudWorkspace(account: string, enabled: boolean) {
  const client = useQueryClient();
  const { expire, trackSave, confirmReconciled } = useAccountSession();
  // A team just copied from a shared link opens first; it still has to exist in the library to be shown.
  const [selected, setSelected] = useState<string | null>(() =>
    typeof window === "undefined"
      ? null
      : (() => {
          const open = readOpenTeam(window.sessionStorage, account);
          return open?.destination === "cloud" ? open.teamId : null;
        })(),
  );
  const online = useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );
  const key = cloudTeamsKey(account),
    workKey = cloudTeamWorkKey(account);
  const options = {
    queryKey: key,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const priorError = client.getQueryState(key)?.error;
      return fetchCloudTeams(account, signal).catch((error: unknown) => {
        // A transport failure cannot reverse a known server rejection.
        throw !(error instanceof TeamsReadError) &&
          priorError instanceof TeamsReadError
          ? priorError
          : error;
      });
    },
    retry: false as const,
  };
  const query = useQuery({
    ...options,
    enabled: enabled && online,
    staleTime: 15_000,
  });
  const { data: work } = useQuery<Work>({
    queryKey: workKey,
    queryFn: skipToken,
    gcTime: Infinity,
    structuralSharing: false,
  });
  useEffect(() => {
    if (enabled && isSessionFailure(query.error)) expire();
  }, [enabled, expire, query.error]);

  async function readLatest() {
    try {
      return await client.fetchQuery({
        ...options,
        staleTime: 0,
        networkMode: "always",
      });
    } catch (error) {
      if (isSessionFailure(error)) expire();
      return undefined;
    }
  }

  async function adopt(pending: Pending, ack: Ack, active: () => boolean) {
    const { command, before, edit } = pending;
    const operation = command.operation;
    const current = client.getQueryData<Library>(key);
    if (current && current.generation !== ack.generation)
      return { state: "stale" } as const;
    const sameGeneration =
      current?.generation === ack.generation &&
      client.getQueryState(key)?.status === "success";
    const one = ack.teams?.length === 1 ? ack.teams[0] : undefined;
    const latest =
      before && current?.teams.find(({ team }) => team.id === before.team.id);
    let after: GuestTeamEntry | undefined;
    let refresh = true;
    // Creation receipts establish a past commit, not current library membership.
    if (
      sameGeneration &&
      operation.kind === "delete" &&
      ack.deleted === operation.teamId &&
      latest?.revision === operation.revision
    ) {
      client.setQueryData(key, {
        ...current,
        teams: current.teams.filter(({ team }) => team.id !== operation.teamId),
      });
      refresh = false;
    } else if (
      sameGeneration &&
      operation.kind === "edit" &&
      before &&
      edit &&
      latest?.revision === operation.revision &&
      one?.teamId === operation.teamId
    ) {
      if (one.revision === before.revision) {
        refresh = false;
      } else if (
        one.revision === before.revision + 1 &&
        edit.kind !== "assign"
      ) {
        try {
          after = {
            revision: one.revision,
            team: applyGuestTeamEdit(before.team, edit, () => {
              throw new Error("Server ID required");
            }),
          };
          client.setQueryData(key, {
            ...current,
            teams: [
              after,
              ...current.teams.filter(({ team }) => team.id !== one.teamId),
            ],
          });
          refresh = false;
        } catch {
          /* Fetch the confirmed row if the local reducer cannot reproduce the edit. */
        }
      }
    }
    const confirmed = refresh
      ? await readLatest()
      : client.getQueryData<Library>(key);
    if (!active() || !confirmed) return { state: "unverified" } as const;
    if (confirmed.generation !== ack.generation)
      return { state: "stale" } as const;
    if (refresh && edit && one)
      after = confirmed.teams.find(
        (item) => item.team.id === one.teamId && item.revision === one.revision,
      );
    let createdId: string | undefined;
    if (
      (operation.kind === "create" ||
        operation.kind === "duplicate" ||
        operation.kind === "copy-guest") &&
      ack.teams
    ) {
      const live = ack.teams.find(({ teamId }) =>
        confirmed.teams.some(({ team }) => team.id === teamId),
      );
      if (live) setSelected(live.teamId);
      if (operation.kind === "create") createdId = live?.teamId;
    }
    if (before && after && edit && after.revision === before.revision + 1)
      return {
        state: "verified" as const,
        committed: {
          version: {
            libraryId: ack.generation,
            teamId: after.team.id,
            revision: after.revision,
          },
          before: before.team,
          after: after.team,
        },
      };
    return { state: "verified", committed: undefined, createdId } as const;
  }

  function send(pending: Pending): Promise<Result> {
    const wasUncertain = client.getQueryData<Work>(workKey)?.refreshed;
    const controller = new AbortController();
    const active = () =>
      client.getQueryData<Work>(workKey)?.controller === controller;
    client.setQueryData<Work>(workKey, {
      phase: "saving",
      message: "Saving Cloud teams…",
      controller,
      pending,
    });
    async function perform(): Promise<Result> {
      const { command } = pending;
      try {
        const response = await fetch("/api/teams", {
          method: "POST",
          cache: "no-store",
          headers: {
            [accountHeader]: account,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(command),
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(20_000),
          ]),
        });
        const payload: unknown = await response.json();
        if (!active()) return failure("This account is no longer active.");
        if (response.status === 401 || response.status === 403) {
          expire();
          return failure("Your session expired.");
        }
        if (!response.ok) {
          if (response.status >= 500) throw new Error("Save outcome unknown");
          const parsed = z.object({ error: z.string() }).safeParse(payload);
          const code = parsed.data?.error ?? "";
          const duplicate = duplicateSchema.safeParse(payload);
          if (code === "copy-confirmation" && duplicate.success) {
            client.setQueryData<Work>(workKey, {
              phase: "rejected",
              message: "Review the possible duplicate teams.",
            });
            return {
              ...failure("Review the possible duplicate teams.", "invalid"),
              duplicate: duplicate.data,
            };
          }
          // A timeout followed by an expired command still leaves the original result unknown.
          if (code === "command-outside-window" && pending === retryPending) {
            client.setQueryData<Work>(workKey, {
              phase: "unknown",
              message: messages[code],
              pending,
              refreshed: wasUncertain,
            });
            return failure(messages[code]);
          }
          const stale = [
            "stale-revision",
            "stale-generation",
            "team-unavailable",
          ].includes(code);
          const message =
            messages[code] ?? "The Cloud team change was rejected.";
          if (stale) await readLatest();
          if (!active()) return failure("This account is no longer active.");
          client.setQueryData<Work>(workKey, {
            phase: stale ? "stale" : "rejected",
            message,
          });
          return failure(message, stale ? "stale" : "invalid");
        }
        const ack = acknowledgmentSchema.parse(payload);
        if (!matchesAcknowledgment(command, ack))
          throw new Error("Unmatched acknowledgment");
        await client.cancelQueries({ queryKey: key, exact: true });
        if (!active()) return failure("This account is no longer active.");
        const result = await adopt(pending, ack, active);
        if (!active()) return failure("This account is no longer active.");
        if (result.state !== "verified") {
          const message =
            result.state === "stale"
              ? messages["stale-generation"]
              : "Cloud confirmed the save, but the current library could not be verified. Refresh Cloud teams.";
          client.setQueryData<Work>(workKey, { phase: result.state, message });
          return failure(
            message,
            result.state === "stale" ? "stale" : "unavailable",
          );
        }
        client.setQueryData<Work>(workKey, {
          phase: "saved",
          message: "Saved to Cloud.",
        });
        return {
          status: "saved",
          committed: result.committed,
          createdId: "createdId" in result ? result.createdId : undefined,
        };
      } catch {
        if (!active()) return failure("This account is no longer active.");
        const message =
          "Save outcome unknown. Retry this exact command or refresh Cloud teams to review the server state.";
        client.setQueryData<Work>(workKey, {
          phase: "unknown",
          message,
          pending,
          refreshed: wasUncertain,
        });
        return failure(message);
      }
    }
    const result = perform();
    trackSave(
      account,
      result.then(() => {
        const latest = client.getQueryData<Work>(workKey);
        const safe = latest?.phase !== "unknown";
        if (safe) confirmReconciled(account, "teams");
        return safe;
      }),
      "teams",
    );
    return result;
  }

  const retryPending = work?.phase === "unknown" ? work.pending : undefined;
  const retryId = retryPending?.command.commandId;
  const [expiredCommand, setExpiredCommand] = useState<string>();
  useEffect(() => {
    if (!retryId) return;
    const delay = Math.max(
      0,
      teamCommandTime(retryId) + teamCommandWindowMs - Date.now(),
    );
    const timer = window.setTimeout(() => setExpiredCommand(retryId), delay);
    return () => window.clearTimeout(timer);
  }, [retryId]);
  const data =
    query.isError && (online || query.error instanceof TeamsReadError)
      ? undefined
      : query.data;
  const status: "loading" | "unavailable" | "ready" = !data
    ? query.isPending && online
      ? "loading"
      : "unavailable"
    : "ready";
  const writable =
    enabled &&
    online &&
    !!data &&
    work?.phase !== "saving" &&
    work?.phase !== "unknown";
  const library: GuestTeamLibrary | null = data
    ? { id: data.generation, teams: data.teams, selectedId: selected }
    : null;

  function submit(
    operation: Operation,
    version?: TeamVersion,
    edit?: GuestTeamEdit,
  ) {
    const snapshot = client.getQueryData<Library>(key);
    const phase = client.getQueryData<Work>(workKey)?.phase;
    if (
      !enabled ||
      !navigator.onLine ||
      !snapshot ||
      query.isError ||
      phase === "saving" ||
      phase === "unknown"
    )
      return Promise.resolve(failure(readOnlyReason({ online, phase })));
    const before =
      version && snapshot.teams.find((item) => item.team.id === version.teamId);
    if (
      version &&
      (version.libraryId !== snapshot.generation ||
        before?.revision !== version.revision)
    )
      return Promise.resolve(
        failure(
          "This team changed on another device or in another tab. Review the latest version.",
          "stale",
        ),
      );
    return send({
      command: {
        generation: snapshot.generation,
        commandId: commandId(),
        operation,
      },
      before,
      edit,
    });
  }
  const canRetry =
    !!retryPending &&
    retryId !== expiredCommand &&
    retryPending.command.generation === query.data?.generation;
  return {
    library,
    status,
    writable,
    online,
    work,
    canRetry,
    refresh: async () => {
      if (
        client.getQueryData<Work>(workKey)?.phase === "saving" ||
        !navigator.onLine
      )
        return;
      const marker = client.getQueryData<Work>(workKey);
      const latest = await readLatest();
      if (!latest || client.getQueryData(workKey) !== marker) return;
      if (marker?.phase === "unknown")
        client.setQueryData<Work>(workKey, { ...marker, refreshed: true });
      if (marker?.phase === "unverified")
        client.setQueryData<Work>(workKey, {
          phase: "saved",
          message: "Cloud teams refreshed.",
        });
    },
    retry: () => {
      if (
        !retryPending ||
        !canRetry ||
        !navigator.onLine ||
        client.getQueryData<Work>(workKey)?.phase !== "unknown"
      )
        return Promise.resolve(
          failure("This command can no longer be retried."),
        );
      if (
        teamCommandTime(retryPending.command.commandId) + teamCommandWindowMs <=
        Date.now()
      ) {
        setExpiredCommand(retryPending.command.commandId);
        return Promise.resolve(
          failure("This command can no longer be retried."),
        );
      }
      return send(retryPending);
    },
    acceptRefreshed: () => {
      if (
        work?.phase !== "unknown" ||
        !work.refreshed ||
        client.getQueryData(workKey) !== work
      )
        return;
      confirmReconciled(account, "teams");
      client.setQueryData<Work>(workKey, {
        phase: "rejected",
        message:
          "Showing the latest Cloud teams. The previous save outcome could not be confirmed.",
      });
    },
    create: (name: string) => submit({ kind: "create", name }),
    duplicate: (version: TeamVersion, name?: string) =>
      submit(
        {
          kind: "duplicate",
          teamId: version.teamId,
          revision: version.revision,
          name,
        },
        version,
      ),
    delete: (version: TeamVersion) =>
      submit(
        { kind: "delete", teamId: version.teamId, revision: version.revision },
        version,
      ),
    edit: (version: TeamVersion, edit: GuestTeamEdit) =>
      submit(
        {
          kind: "edit",
          teamId: version.teamId,
          revision: version.revision,
          edit: cloudEdit(edit),
        },
        version,
        edit,
      ),
    select: async (generation: string, id: string): Promise<TeamResult> => {
      if (client.getQueryData<Library>(key)?.generation !== generation)
        return failure(
          "The Cloud library changed on another device or in another tab.",
          "stale",
        );
      setSelected(id);
      return { status: "saved" };
    },
    copy: (operation: CopyOperation) => submit(operation),
  };
}
