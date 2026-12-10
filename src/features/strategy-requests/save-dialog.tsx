"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Dialog } from "../../components/dialog";
import { Button } from "../../components/ui/button";
import { InlineNotice } from "../../components/ui/feedback";
import { useAccountSession } from "../account/account";
import { cloudTeamsKey } from "../team-builder/cloud-key";
import { Seal } from "../team-sharing/copy-dialog";
import {
  copyErrorFallback,
  copyErrorMessages,
} from "../team-sharing/copy-client";
import { rememberOpenTeam } from "../team-sharing/copy-return";
import {
  strategyDetailKey,
  strategyOverviewKey,
  strategyProposalsKey,
  strategySaveKey,
} from "./keys";
import {
  holdSave,
  saveSlot,
  sendCopy,
  sendMarker,
  type CopyOutcome,
  type MarkerOutcome,
  type SaveTarget,
  type SaveWork,
} from "./save-client";

/**
 * Save to my teams (P9b): the requester's explicit decision to copy one
 * proposal revision into their own Cloud teams, and what came of it.
 */

/** What one save came to: the copy's outcome and, after a confirmed copy, the marker's. */
export type SaveResult = {
  copy: CopyOutcome;
  marker?: MarkerOutcome;
};

type Running = SaveWork & { running: Map<string, Promise<SaveResult>> };

/**
 * The account's save work, in its private query cache: a held command survives
 * navigation and a closed dialog, and leaves with the account
 * (`clearStrategyAccount`), so no late answer reaches another session.
 */
function saveWork(client: QueryClient, account: string): Running {
  const key = strategySaveKey(account);
  const found = client.getQueryData<Running>(key);
  if (found) return found;
  const work: Running = { saves: new Map(), running: new Map() };
  client.setQueryDefaults(key, { gcTime: Infinity });
  client.setQueryData(key, work);
  return work;
}

/**
 * Copies, then marks. One run per revision at a time: a second request while
 * one is running joins it. The run finishes whether or not a reader is still
 * open, and only touches the cache while its account's work is still current.
 */
function runSave(
  client: QueryClient,
  target: SaveTarget,
  confirmation?: string,
): Promise<SaveResult> {
  const work = saveWork(client, target.account);
  const slot = saveSlot(target);
  const running = work.running.get(slot);
  if (running) return running;
  const run = (async (): Promise<SaveResult> => {
    const held = holdSave(work, target, confirmation);
    const copy = await sendCopy(work, held);
    if (copy.kind !== "saved") return { copy };
    const marker = await sendMarker(work, held);
    return { copy, marker };
  })().finally(() => {
    if (work.running.get(slot) === run) work.running.delete(slot);
  });
  work.running.set(slot, run);
  void run.then((result) => {
    // Retired with its account: nothing is read again or remembered.
    if (client.getQueryData(strategySaveKey(target.account)) !== work) return;
    if (result.copy.kind === "saved") {
      void client.invalidateQueries({
        queryKey: cloudTeamsKey(target.account),
      });
      void client.invalidateQueries({
        queryKey: strategyProposalsKey(
          target.account,
          target.requestId,
          "all",
        ).slice(0, 4),
      });
      void client.invalidateQueries({
        queryKey: strategyDetailKey(target.account, target.requestId),
      });
      void client.invalidateQueries({
        queryKey: strategyOverviewKey(target.account),
      });
    }
  });
  return run;
}

/** A save of this revision that is still running, so a reader opened again can show it. */
export function useRunningSave(account: string, target: SaveTarget | null) {
  const client = useQueryClient();
  if (!target) return undefined;
  return client
    .getQueryData<Running>(strategySaveKey(account))
    ?.running.get(saveSlot(target));
}

type Phase =
  | { kind: "confirm" }
  | { kind: "working" }
  | { kind: "result"; result: SaveResult }
  | { kind: "marking"; teamId: string; existing: boolean };

const refusalText: Partial<Record<CopyOutcome["kind"], string>> = {
  "library-full": copyErrorMessages["team-capacity"],
  "stale-revision":
    "This proposal changed since you opened it. Nothing was saved. Read the latest version, then decide again.",
  unavailable:
    "This proposal can’t be saved any more: its author may have withdrawn it, or it’s hidden or blocked. Nothing was saved.",
  "generation-changed":
    "EdenForge was restored from a backup while you were deciding. Nothing was saved. Read the proposal again before saving.",
};

const markerText = (marker: MarkerOutcome) =>
  marker.kind === "refused" && marker.code === "quota-exceeded"
    ? "Your team is saved, but EdenForge couldn’t mark this proposal as saved: today’s limit for marking proposals is reached. Your team isn’t affected; you can mark it again tomorrow by saving it again."
    : "Your team is saved, but EdenForge couldn’t mark this proposal as saved. Your team isn’t affected, and trying again can’t create a second copy.";

export function SaveDialog({
  target,
  teamName,
  guidanceSteps,
  videos,
  onClose,
  onRead,
}: {
  target: SaveTarget;
  teamName: string;
  guidanceSteps: number;
  videos: number;
  onClose: () => void;
  /** Read the proposal again: after a refusal that means what is on screen is out of date. */
  onRead: () => void;
}) {
  const client = useQueryClient();
  const router = useRouter();
  const { expire } = useAccountSession();
  const pending = useRunningSave(target.account, target);
  const [phase, setPhase] = useState<Phase>(
    pending ? { kind: "working" } : { kind: "confirm" },
  );
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  function settle(result: SaveResult) {
    if (!live.current) return;
    if (result.copy.kind === "session" || result.marker?.kind === "session") {
      expire();
      return onClose();
    }
    if (result.copy.kind === "saved")
      rememberOpenTeam(window.sessionStorage, target.account, {
        teamId: result.copy.teamId,
        destination: "cloud",
      });
    setPhase({ kind: "result", result });
  }

  // A save already running for this revision (the reader was left and opened
  // again) is joined, never started a second time.
  useEffect(() => {
    if (!pending) return;
    void pending.then(settle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function save(confirmation?: string) {
    setPhase({ kind: "working" });
    void runSave(client, target, confirmation).then(settle);
  }

  async function markAgain(teamId: string, existing: boolean) {
    setPhase({ kind: "marking", teamId, existing });
    // The copy is confirmed: only the marker is sent again, never the copy.
    const result = await runSave(client, target);
    settle({
      copy: { kind: "saved", teamId, copy: existing ? "existing" : "created" },
      marker: result.marker,
    });
  }

  function close() {
    const result = phase.kind === "result" ? phase.result : null;
    onClose();
    if (
      result &&
      ["stale-revision", "unavailable", "generation-changed"].includes(
        result.copy.kind,
      )
    )
      onRead();
  }

  const busy = phase.kind === "working" || phase.kind === "marking";
  const result = phase.kind === "result" ? phase.result : null;
  const saved = result?.copy.kind === "saved" ? result.copy : null;
  const title = saved
    ? saved.copy === "existing"
      ? "Already saved"
      : "Saved"
    : result?.copy.kind === "deleted-before"
      ? "Save a new copy?"
      : "Save to my teams";

  return (
    <Dialog title={title} onClose={close} closeDisabled={busy} narrow={false}>
      <div data-save-phase={phase.kind} className="contents">
        {phase.kind === "confirm" && (
          <>
            <p className="m-0 font-sans text-[14px] leading-[1.5] text-text-2 [text-wrap:pretty]">
              Creates an independent team in your Cloud teams that you can edit
              without changing the proposal. Ownership comes from your own
              Collection.
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="rounded-md border border-border bg-raised p-3.5">
                <p className="m-0 font-sans text-[14px] font-semibold text-text">
                  Copied
                </p>
                <p className="m-0 mt-1 font-sans text-[13px] leading-[1.45] text-text-2">
                  Formation, Main and Sub Sidekick and the “why this team”
                  explanation.
                </p>
              </div>
              <div className="rounded-md border border-border bg-raised p-3.5">
                <p className="m-0 font-sans text-[14px] font-semibold text-text">
                  Stays with the proposal
                </p>
                <p className="m-0 mt-1 font-sans text-[13px] leading-[1.45] text-text-2">
                  {guidanceSteps || videos
                    ? `${[
                        guidanceSteps
                          ? `Combat guidance (${guidanceSteps} step${guidanceSteps === 1 ? "" : "s"})`
                          : null,
                        videos
                          ? `${videos} video reference${videos === 1 ? "" : "s"}`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" and ")}. `
                    : "Combat guidance and video references, when there are any. "}
                  Open the proposal any time to read them.
                </p>
              </div>
            </div>
            <div className="rounded-md border-[1.5px] border-selected-border bg-selected px-3.5 py-2.5 font-sans">
              <p className="m-0 text-[14px] font-semibold text-text">
                Cloud teams
              </p>
              <p className="m-0 text-[13px] text-text-2">
                Your own library · opens on your devices
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <Button onClick={close}>Cancel</Button>
              <Button
                variant="primary"
                data-save-confirm
                onClick={() => save()}
              >
                Save to my teams
              </Button>
            </div>
          </>
        )}
        {busy && (
          <div
            role="status"
            className="flex min-h-20 items-center gap-2.5 font-sans text-[15px] text-text-2"
          >
            <Loader2
              aria-hidden="true"
              size={18}
              className="animate-spin motion-reduce:animate-none"
            />
            {phase.kind === "marking"
              ? "Marking this proposal as saved…"
              : "Checking the proposal is still available, then saving…"}
          </div>
        )}
        {saved && phase.kind === "result" && (
          <>
            <div
              role="status"
              data-save-outcome={saved.copy}
              className="flex flex-col gap-2.5 font-sans"
            >
              <div className="flex items-center gap-2.5">
                <Seal />
                <span className="text-[15.5px] font-semibold text-text">
                  {saved.copy === "existing"
                    ? "Already in your Cloud teams"
                    : "Added to Cloud teams"}
                </span>
              </div>
              <p className="m-0 text-[14px] text-text-2 [overflow-wrap:anywhere]">
                {saved.copy === "existing"
                  ? `You saved this version of “${teamName}” before. That team is unchanged, including any edits you made; no second copy was made.`
                  : `“${teamName}” is now an independent team in your Cloud teams. The proposal stays here unchanged, and your team stays even if the proposal is withdrawn later.`}
              </p>
            </div>
            {phase.result.marker && phase.result.marker.kind !== "marked" && (
              <InlineNotice tone="warning" title="Saved, not marked">
                <span data-save-marker={phase.result.marker.kind}>
                  {markerText(phase.result.marker)}
                </span>
              </InlineNotice>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              {phase.result.marker &&
                phase.result.marker.kind !== "marked" &&
                !(
                  phase.result.marker.kind === "refused" &&
                  phase.result.marker.code === "quota-exceeded"
                ) && (
                  <Button
                    onClick={() =>
                      void markAgain(saved.teamId, saved.copy === "existing")
                    }
                  >
                    Mark as saved
                  </Button>
                )}
              <Button variant="tertiary" onClick={close}>
                Stay here
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  rememberOpenTeam(window.sessionStorage, target.account, {
                    teamId: saved.teamId,
                    destination: "cloud",
                  });
                  router.push("/teams");
                }}
              >
                Open in Team Builder
              </Button>
            </div>
          </>
        )}
        {result?.copy.kind === "deleted-before" && (
          <>
            <p
              data-save-outcome="deleted-before"
              className="m-0 font-sans text-[14px] text-text-2 [text-wrap:pretty]"
            >
              You saved this version before and later deleted that team. Saving
              again makes a new, separate team; the deleted one doesn’t come
              back.
            </p>
            <div className="flex justify-end gap-2">
              <Button onClick={close}>Cancel</Button>
              <Button
                variant="primary"
                onClick={() =>
                  result.copy.kind === "deleted-before" &&
                  save(result.copy.confirmation)
                }
              >
                Save a new copy
              </Button>
            </div>
          </>
        )}
        {result?.copy.kind === "uncertain" && (
          <>
            <InlineNotice tone="warning">
              <span data-save-outcome="uncertain">
                EdenForge couldn’t confirm the save. Try again: it can’t create
                a second copy.
              </span>
            </InlineNotice>
            <div className="flex justify-end gap-2">
              <Button variant="tertiary" onClick={close}>
                Close
              </Button>
              <Button variant="primary" onClick={() => save()}>
                Try again
              </Button>
            </div>
          </>
        )}
        {result &&
          !saved &&
          result.copy.kind !== "deleted-before" &&
          result.copy.kind !== "uncertain" && (
            <>
              <InlineNotice
                tone={result.copy.kind === "library-full" ? "warning" : "error"}
              >
                <span data-save-outcome={result.copy.kind}>
                  {refusalText[result.copy.kind] ??
                    (result.copy.kind === "refused"
                      ? (copyErrorMessages[result.copy.code] ??
                        copyErrorFallback)
                      : copyErrorFallback)}
                </span>
              </InlineNotice>
              <div className="flex justify-end gap-2">
                {result.copy.kind === "library-full" && (
                  <Button onClick={() => router.push("/teams")}>
                    Open Team Builder
                  </Button>
                )}
                <Button variant="primary" onClick={close}>
                  {[
                    "stale-revision",
                    "unavailable",
                    "generation-changed",
                  ].includes(result.copy.kind)
                    ? "Read it again"
                    : "Close"}
                </Button>
              </div>
            </>
          )}
      </div>
    </Dialog>
  );
}
