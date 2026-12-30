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
} from "./keys";
import {
  markSave,
  runSave,
  resultCurrent,
  runningSave,
  type CopyOutcome,
  type MarkerOutcome,
  type SaveResult,
  type SaveTarget,
} from "./save-client";

/**
 * Save to my teams (P9b): the requester's explicit decision to copy one
 * proposal revision into their own Cloud teams, and what came of it.
 */

/**
 * Refreshes what the save changed: the account's Cloud teams and the request's
 * reads. Resolves once those reads are answered, so the save is published only
 * after them: they may be what observes a new generation (F42-8).
 */
const refreshAfterSave = (client: QueryClient, target: SaveTarget) => () =>
  Promise.all([
    client.invalidateQueries({ queryKey: cloudTeamsKey(target.account) }),
    client.invalidateQueries({
      queryKey: strategyProposalsKey(
        target.account,
        target.requestId,
        "all",
      ).slice(0, 4),
    }),
    client.invalidateQueries({
      queryKey: strategyDetailKey(target.account, target.requestId),
    }),
    client.invalidateQueries({
      queryKey: strategyOverviewKey(target.account),
    }),
  ]);

/** A save of this revision still running in this account and generation, so a reader opened again can join it. */
export function useRunningSave(target: SaveTarget | null) {
  const client = useQueryClient();
  return target ? runningSave(client, target) : undefined;
}

/**
 * What the open dialog describes: the revision the requester decided on, as it
 * read when Save was chosen. A later read that moves the proposal on never
 * changes it; the server refuses the decision if the revision is no longer current.
 */
export type SaveSubject = {
  target: SaveTarget;
  teamName: string;
  guidanceSteps: number;
  videos: number;
};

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

const rateLimited = (outcome: {
  kind: string;
  code?: string;
  refused?: string;
}) => outcome.code === "rate-limited" || outcome.refused === "rate-limited";

const markerText = (marker: MarkerOutcome) =>
  rateLimited(marker)
    ? "Your team is saved, but EdenForge couldn’t mark this proposal as saved: too many attempts right now. Your team isn’t affected; wait a minute, then try again."
    : marker.kind === "refused" && marker.code === "quota-exceeded"
      ? "Your team is saved, but EdenForge couldn’t mark this proposal as saved: today’s limit for marking proposals is reached. Your team isn’t affected; you can mark it again tomorrow by saving it again."
      : "Your team is saved, but EdenForge couldn’t mark this proposal as saved. Your team isn’t affected, and trying again can’t create a second copy.";

export function SaveDialog({
  subject,
  onClose,
  onRead,
}: {
  subject: SaveSubject;
  onClose: () => void;
  /** Read the proposal again: after a refusal that means what is on screen is out of date. */
  onRead: () => void;
}) {
  const client = useQueryClient();
  const router = useRouter();
  const { expire } = useAccountSession();
  const { target, teamName, guidanceSteps, videos } = subject;
  const pending = useRunningSave(target);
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
    // Work retired with its account or generation reaches no session: nothing
    // is shown, remembered or expired for it. A reader read again decides anew.
    // Asked again here, just before publishing: a result that settled in a
    // store is only shown while that store and its generation are current.
    if (
      result.retired ||
      (result.store && !resultCurrent(client, target, result))
    )
      return onClose();
    if (result.copy.kind === "session" || result.marker?.kind === "session") {
      expire();
      return onClose();
    }
    // Showing a receipt remembers nothing: a team is remembered for Team
    // Builder only when the requester chooses to open a current receipt.
    setPhase({ kind: "result", result });
  }

  // A save already running for this revision (the reader was left and opened
  // again) is joined, never started a second time.
  useEffect(() => {
    if (!pending) return;
    void pending.then(settle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** `save` and `confirm` are new decisions the server answers afresh; `retry` repeats the held command exactly. */
  function save(intent: "save" | "confirm" | "retry", confirmation?: string) {
    // Try again and a recreation confirmation answer the result on screen, and
    // are bound to its attempt; Save is a new decision.
    const from = phase.kind === "result" ? phase.result : undefined;
    setPhase({ kind: "working" });
    void runSave(client, target, {
      intent,
      confirmation,
      from,
      onSaved: refreshAfterSave(client, target),
    }).then(settle);
  }

  function markAgain(teamId: string, existing: boolean) {
    // Only the marker is sent again, for the copy this session confirmed; never a copy.
    const from = phase.kind === "result" ? phase.result : undefined;
    setPhase({ kind: "marking", teamId, existing });
    void markSave(client, target, {
      from,
      onSaved: refreshAfterSave(client, target),
    }).then(settle);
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
                <p className="m-0 font-serif text-[14px] font-semibold text-text">
                  Copied
                </p>
                <p className="m-0 mt-1 font-sans text-[13px] leading-[1.45] text-text-2">
                  Formation, gear, Main and Sub Sidekick and the “why this team”
                  explanation.
                </p>
              </div>
              <div className="rounded-md border border-border bg-raised p-3.5">
                <p className="m-0 font-serif text-[14px] font-semibold text-text">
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
                  Readable in the proposal while it is still available to you.
                </p>
              </div>
            </div>
            <div className="rounded-md border-[1.5px] border-selected-border bg-selected px-3.5 py-2.5 font-sans">
              <p className="m-0 text-[14px] font-semibold text-text">
                Cloud teams
              </p>
              <p className="m-0 font-sans text-[13px] text-text-2">
                Your own library · opens on your devices
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <Button onClick={close}>Cancel</Button>
              <Button
                variant="primary"
                data-save-confirm
                onClick={() => save("save")}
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
                  // A receipt shown before its generation or session was
                  // retired no longer describes the current state: nothing is
                  // remembered or opened; the proposal is read again instead.
                  if (!resultCurrent(client, target, phase.result)) {
                    onClose();
                    onRead();
                    return;
                  }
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
                  save("confirm", result.copy.confirmation)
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
                {rateLimited(result.copy)
                  ? "Too many attempts right now, and EdenForge still couldn’t confirm the save. Wait a minute, then try again: it can’t create a second copy."
                  : "EdenForge couldn’t confirm the save. Try again: it can’t create a second copy."}
              </span>
            </InlineNotice>
            <div className="flex justify-end gap-2">
              <Button variant="tertiary" onClick={close}>
                Close
              </Button>
              <Button variant="primary" onClick={() => save("retry")}>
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
                      ? result.copy.code === "rate-limited"
                        ? "Too many attempts right now. Nothing was saved. Wait a minute, then try again."
                        : (copyErrorMessages[result.copy.code] ??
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
