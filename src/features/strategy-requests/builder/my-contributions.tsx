"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { ArrowLeft, ChevronRight, Pencil } from "lucide-react";
import { Dialog } from "../../../components/dialog";
import { Button } from "../../../components/ui/button";
import { InlineNotice } from "../../../components/ui/feedback";
import { cn } from "../../../lib/cn";
import { useAccountSession } from "../../account/account";
import type { Form } from "../../catalog/schema";
import { positions } from "../../team-builder/model";
import { positionLabels, sidekickLabels } from "../../team-builder/picks";
import { sidekickName } from "../../team-builder/sidekicks";
import type { contributionStatusSchema } from "../contributor-api";
import { shortDate } from "../format";
import {
  readProposalEnvelope,
  snapshotSchema,
  type ProposalEnvelope,
} from "../schema";
import { contributionEditKey } from "../keys";
import { useRequestsCatalog } from "../snapshot-view";
import type { z } from "zod";
import {
  ContributionBuilder,
  type BuilderTarget,
  type Reload,
} from "./contribution-builder";
import {
  ContributorError,
  contributionKey,
  contributionsKey,
  fetchContribution,
  fetchContributions,
  intentFor,
  isDefinitiveRefusal,
  uncertainMessage,
  useContributorCommands,
  type ContributionRead,
  type ContributorOutcome,
  type Held,
} from "./contributor-client";
import { contributorMessage } from "./messages";
import { PhaseList } from "../guidance";
import { VideoCard } from "../video-card";
import { actorOptions, formView } from "./present";

type Status = z.infer<typeof contributionStatusSchema>;

/** The author's derived status. Hidden and blocked are one answer, "Not shown", by contract. */
export const statusMeta: Record<
  Status,
  {
    label: string;
    note: string;
    tone: "success" | "quiet" | "warning" | "error";
  }
> = {
  active: {
    label: "Active",
    note: "Private to you and the requester",
    tone: "success",
  },
  "not-shown": {
    label: "Not shown",
    note: "Not shown to the requester. You can still edit or withdraw it.",
    tone: "quiet",
  },
  withdrawn: {
    label: "Withdrawn",
    note: "You withdrew this proposal",
    tone: "quiet",
  },
  "request-closed": {
    label: "Request closed",
    note: "Read-only while the request is closed",
    tone: "quiet",
  },
  "request-expired": {
    label: "Request expired",
    note: "Read-only: the request reached its end date",
    tone: "warning",
  },
  "request-unavailable": {
    label: "Request unavailable",
    note: "This request is no longer available",
    tone: "error",
  },
};

const tones = {
  success: "bg-success-tint text-success",
  quiet: "bg-secondary text-text-2",
  warning: "bg-warning-tint text-warning",
  error: "bg-error-tint text-error",
};

export function ContributionPill({ status }: { status: Status }) {
  const meta = statusMeta[status];
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 font-sans text-[12.5px] font-semibold",
        tones[meta.tone],
      )}
    >
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      {meta.label}
    </span>
  );
}

/** A withdrawn tombstone or a newer envelope is never interpreted as a team. */
function envelopeOf(content: unknown): ProposalEnvelope | null {
  const read = readProposalEnvelope(content);
  return read.status === "supported" ? read.value : null;
}

const requestTitleOf = (row: { requestTitle: string; status: Status }) =>
  row.status === "request-unavailable" || !row.requestTitle
    ? "an unavailable request"
    : `“${row.requestTitle}”`;

function useSessionExpiry(error: unknown) {
  const { expire } = useAccountSession();
  useEffect(() => {
    if (error instanceof ContributorError && error.status === 401) expire();
  }, [error, expire]);
}

function loadMessage(error: unknown) {
  return error instanceof ContributorError
    ? contributorMessage(error.code)
    : "Check your connection and try again.";
}

/** D: the author's own proposals, newest first, a page at a time. */
export function ContributionsList({
  account,
  onOpen,
}: {
  account: string;
  onOpen: (proposalId: string) => void;
}) {
  const query = useInfiniteQuery({
    queryKey: contributionsKey(account),
    queryFn: ({ pageParam, signal }) =>
      fetchContributions(account, pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextBefore ?? undefined,
    staleTime: 15_000,
    retry: false,
  });
  useSessionExpiry(query.error);
  // A definitive refusal retires what was read; a transport failure keeps it, labelled.
  const definitive = isDefinitiveRefusal(query.error);
  const rows = definitive
    ? []
    : (query.data?.pages.flatMap((page) => page.contributions) ?? []);

  if (query.isPending)
    return (
      <p role="status" className="font-sans text-text-2">
        Loading your contributions…
      </p>
    );
  if (definitive || (query.isError && rows.length === 0))
    return (
      <InlineNotice
        tone="error"
        title={
          query.error instanceof ContributorError && query.error.status === 503
            ? "Requests aren’t available right now"
            : "Your contributions could not be loaded"
        }
        actions={
          <Button onClick={() => void query.refetch()}>Try again</Button>
        }
      >
        {loadMessage(query.error)}
      </InlineNotice>
    );
  if (rows.length === 0)
    return (
      <div className="flex flex-col items-center gap-3 rounded-lg border border-border bg-surface px-5 py-9 text-center">
        <h2 className="font-serif text-[21px] font-semibold text-text">
          Nothing contributed yet
        </h2>
        <p className="max-w-[46ch] font-sans text-[14.5px] text-text-2">
          When you propose a team from someone’s request link, it appears here
          so you can edit or withdraw it.
        </p>
      </div>
    );
  return (
    <section aria-label="My contributions" className="flex flex-col gap-2">
      {query.isRefetchError && (
        <InlineNotice
          tone="warning"
          title="This list may be out of date"
          actions={
            <Button onClick={() => void query.refetch()}>Try again</Button>
          }
        >
          It couldn’t be refreshed, so this is what was loaded earlier.{" "}
          {loadMessage(query.error)}
        </InlineNotice>
      )}
      <ul className="flex flex-col gap-2">
        {rows.map((row) => {
          const meta = statusMeta[row.status];
          const title =
            envelopeOf(row.content)?.team.name ??
            (row.state === "withdrawn"
              ? "Withdrawn proposal"
              : "Untitled team");
          const canOpen = row.status !== "request-unavailable";
          const note =
            row.status === "active" && row.revision > 1
              ? "Edited · private to you and the requester"
              : meta.note;
          const body = (
            <>
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="font-sans text-[15.5px] font-semibold leading-[1.35] text-text [overflow-wrap:anywhere]">
                  {title}
                </span>
                <span className="font-sans text-[14px] text-text-2 [overflow-wrap:anywhere]">
                  For {requestTitleOf(row)} · as {row.alias}
                </span>
                <span className="font-sans text-[13px] text-text-3">
                  {note}
                  {row.earlierSnapshot &&
                    row.state === "active" &&
                    " · Built on an earlier snapshot"}
                  {" · "}
                  {shortDate(row.updatedAt)}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-2">
                <ContributionPill status={row.status} />
                {canOpen && (
                  <ChevronRight
                    size={18}
                    strokeWidth={1.9}
                    aria-hidden="true"
                    className="text-text-3"
                  />
                )}
              </span>
            </>
          );
          const shared =
            "flex w-full flex-wrap items-center gap-3 rounded-lg border border-border bg-surface px-3.5 py-3 text-left md:px-4";
          return (
            <li key={row.proposalId}>
              {canOpen ? (
                <button
                  type="button"
                  onClick={() => onOpen(row.proposalId)}
                  className={cn(
                    shared,
                    "transition-colors duration-fast hover:bg-secondary",
                  )}
                >
                  {body}
                </button>
              ) : (
                <div className={shared}>{body}</div>
              )}
            </li>
          );
        })}
      </ul>
      {query.isFetchNextPageError && (
        <InlineNotice tone="warning" title="More couldn’t be loaded">
          {loadMessage(query.error)}
        </InlineNotice>
      )}
      {query.hasNextPage && (
        <Button
          onClick={() => void query.fetchNextPage()}
          loading={query.isFetchingNextPage}
          className="self-start"
        >
          Show older contributions
        </Button>
      )}
    </section>
  );
}

function TeamSummary({ envelope }: { envelope: ProposalEnvelope }) {
  const catalog = useRequestsCatalog().data;
  const forms = useMemo(
    () => new Map<string, Form>(catalog?.forms.map((f) => [f.id, f]) ?? []),
    [catalog],
  );
  const phases = envelope.guidance?.phases ?? [];
  const videos = envelope.videos ?? [];
  const actors = actorOptions(
    positions.map(
      (position) => envelope.team.slots[position].assignment?.formId ?? null,
    ),
    forms,
    catalog ?? undefined,
  );
  return (
    <section
      aria-labelledby="contribution-team"
      className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4"
    >
      <h2
        id="contribution-team"
        className="font-serif text-[21px] leading-tight [overflow-wrap:anywhere]"
      >
        {envelope.team.name}
      </h2>
      <ol className="grid gap-1.5 font-sans text-[14px] min-[480px]:grid-cols-2">
        {positions.map((position) => {
          const formId = envelope.team.slots[position].assignment?.formId;
          return (
            <li key={position} className="flex min-w-0 gap-2">
              <span className="w-[5.5rem] shrink-0 text-text-3">
                {positionLabels[position]}
              </span>
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {formId ? (
                  formView(formId, forms, catalog ?? undefined).full
                ) : (
                  <span className="text-text-3">Empty</span>
                )}
              </span>
            </li>
          );
        })}
        {(["main", "sub"] as const).map((position) => (
          <li key={position} className="flex min-w-0 gap-2">
            <span className="w-[5.5rem] shrink-0 text-text-3">
              {sidekickLabels[position].replace(" Sidekick", "")}
            </span>
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {sidekickName(envelope.team.sidekicks[position]) ?? (
                <span className="text-text-3">None</span>
              )}
            </span>
          </li>
        ))}
      </ol>
      {envelope.team.strategyNotes && (
        <p className="whitespace-pre-line font-sans text-[15px] leading-[1.6] text-text [overflow-wrap:anywhere]">
          {envelope.team.strategyNotes}
        </p>
      )}
      {phases.length > 0 && (
        <section
          aria-labelledby="contribution-guidance"
          className="flex min-w-0 flex-col gap-2 border-t border-border pt-3"
          data-contribution-guidance
        >
          <h3
            id="contribution-guidance"
            className="font-sans text-[15px] font-semibold text-text"
          >
            Combat guidance
          </h3>
          <PhaseList phases={phases} actors={actors} />
        </section>
      )}
      {videos.length > 0 && (
        <section
          aria-labelledby="contribution-videos"
          className="flex min-w-0 flex-col gap-2 border-t border-border pt-3"
          data-contribution-videos
        >
          <h3
            id="contribution-videos"
            className="font-sans text-[15px] font-semibold text-text"
          >
            Videos
          </h3>
          <ul className="flex min-w-0 flex-col gap-3">
            {videos.map((video, i) => (
              <li key={video.id} className="min-w-0">
                <VideoCard video={video} label={`Video ${i + 1}`} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}

/** What a reconciliation found, worded for the proposal it belongs to. */
function settledNotice(
  verdict: "committed" | "absent" | "unattributed",
  kind: Held["kind"],
  here: boolean,
): Notice {
  const what =
    kind === "withdraw"
      ? "withdrawal"
      : kind === "revise"
        ? "edit"
        : "proposal";
  const where = here ? "" : " to the other proposal";
  if (verdict === "committed")
    return {
      tone: "success",
      message: `Your ${what}${where} was saved.`,
    };
  if (verdict === "absent")
    return {
      tone: "info",
      message: `Your ${what}${where} isn’t on the server yet. If that attempt is still being processed it may still arrive; trying again can’t apply it twice.`,
    };
  return {
    tone: "warning",
    message: here
      ? "This proposal changed since that attempt, so it can’t be confirmed. Check it below before changing it again."
      : "The other proposal changed since that attempt, so it can’t be confirmed. Open it to check.",
  };
}

type Notice = {
  tone: "success" | "warning" | "error" | "info";
  message: string;
};

/** One contribution: its status, its content, and the edit and withdraw entry points. */
export function ContributionDetail({
  account,
  proposalId,
  onBack,
  onEdit,
  onOpenHeld,
}: {
  account: string;
  proposalId: string;
  onBack: () => void;
  onEdit: () => void;
  onOpenHeld?: (held: Held) => void;
}) {
  const query = useQuery({
    queryKey: contributionKey(account, proposalId),
    queryFn: ({ signal }) => fetchContribution(account, proposalId, signal),
    staleTime: 5_000,
    retry: false,
  });
  useSessionExpiry(query.error);
  const commands = useContributorCommands(account);
  /** The revision and recovery generation the author confirmed against. */
  const [confirming, setConfirming] = useState<{
    revision: number;
    generation: string;
  } | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  // A late answer never speaks on a screen that is gone.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const back = (
    <Button
      variant="tertiary"
      onClick={onBack}
      icon={<ArrowLeft size={16} aria-hidden="true" />}
      className="-ml-2 self-start"
    >
      My contributions
    </Button>
  );

  if (query.isPending)
    return (
      <div className="flex flex-col gap-3">
        {back}
        <p role="status" className="font-sans text-text-2">
          Loading your proposal…
        </p>
      </div>
    );
  // A definitive refusal retires what was read, with its controls; a transport
  // failure keeps it below, labelled as possibly out of date.
  const definitive = isDefinitiveRefusal(query.error);
  if (!query.data || definitive) {
    const status =
      query.error instanceof ContributorError ? query.error.status : 0;
    return (
      <div className="flex flex-col gap-3">
        {back}
        <InlineNotice
          tone="error"
          title={
            status === 404 || status === 410
              ? "This proposal isn’t available"
              : status === 503
                ? "Requests aren’t available right now"
                : status === 401 || status === 403
                  ? "This account can’t open this proposal"
                  : "Your proposal could not be loaded"
          }
          actions={
            !definitive || status === 503 ? (
              <Button onClick={() => void query.refetch()}>Try again</Button>
            ) : undefined
          }
        >
          {loadMessage(query.error)}
        </InlineNotice>
      </div>
    );
  }

  const read = query.data;
  const meta = statusMeta[read.status];
  const envelope = envelopeOf(read.content);
  const intent = intentFor("withdraw", read.proposalId);
  const canWithdraw =
    read.state === "active" && read.status !== "request-unavailable";
  const canEdit = read.editable && read.state === "active" && !!envelope;
  const held = commands.held?.phase === "uncertain" ? commands.held : undefined;
  /** An unknown outcome of this proposal's own workflow (a withdrawal or an edit). */
  const mine = held?.proposalId === read.proposalId ? held : undefined;
  const other = held && !mine ? held : undefined;

  function report(outcome: ContributorOutcome) {
    if (!mounted.current) return;
    switch (outcome.status) {
      case "busy":
      case "uncertain":
        return;
      case "not-sent":
        if (!outcome.interrupted)
          setNotice({ tone: "error", message: outcome.message });
        return;
      case "blocked":
        return setNotice({ tone: "warning", message: outcome.message });
      case "ok":
        setNotice({
          tone: "success",
          message:
            outcome.sent.kind === "withdraw"
              ? "Proposal withdrawn."
              : "Your edit was saved.",
        });
        void query.refetch();
        return;
    }
    setNotice({
      tone: "error",
      message:
        outcome.code === "proposal-conflict"
          ? "This proposal changed since you opened it. It was read again: check it before withdrawing."
          : outcome.code === "stale-generation"
            ? "EdenForge was restored since you opened this proposal. It was read again: check it before withdrawing."
            : outcome.message,
    });
    void query.refetch();
  }

  async function withdraw() {
    const pinned = confirming;
    setConfirming(null);
    if (!pinned) return;
    // The confirmation covers the revision the author looked at, nothing newer.
    if (
      read.revision !== pinned.revision ||
      read.generation !== pinned.generation
    ) {
      setNotice({
        tone: "warning",
        message:
          "This proposal changed while you were confirming. Check it again before withdrawing.",
      });
      return;
    }
    setNotice(null);
    report(
      await commands.run(intent, async () => ({
        generation: pinned.generation,
        operation: {
          kind: "withdraw",
          requestId: read.requestId,
          proposalId: read.proposalId,
          expectedRevision: pinned.revision,
        },
      })),
    );
  }

  async function check(target: Held, here: boolean) {
    const outcome = await commands.reconcile(target.intent);
    if (!mounted.current) return;
    if (outcome.status === "failed")
      return setNotice({ tone: "error", message: outcome.message });
    if (outcome.status !== "reconciled") return;
    setNotice(settledNotice(outcome.verdict, outcome.kind, here));
    if (here) void query.refetch();
  }

  return (
    <div className="flex flex-col gap-4 pb-24">
      {back}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="font-sans text-[12px] font-semibold uppercase tracking-[0.14em] text-gold-ink">
            My contribution
          </span>
          <h1
            tabIndex={-1}
            ref={(el) => el?.focus({ preventScroll: true })}
            className="font-serif text-[26px] font-semibold leading-[1.2] [overflow-wrap:anywhere] focus:outline-none"
          >
            {envelope?.team.name ??
              (read.state === "withdrawn" ? "Withdrawn proposal" : "Proposal")}
          </h1>
          <p className="font-sans text-[14px] text-text-2 [overflow-wrap:anywhere]">
            For {requestTitleOf(read)} · you appear as <b>{read.alias}</b> ·
            Contributor {read.handle}
          </p>
        </div>
        <ContributionPill status={read.status} />
      </div>

      {query.isRefetchError && (
        <InlineNotice
          tone="warning"
          title="This may be out of date"
          actions={
            <Button onClick={() => void query.refetch()}>Try again</Button>
          }
        >
          It couldn’t be read again, so this is what was loaded earlier.{" "}
          {loadMessage(query.error)}
        </InlineNotice>
      )}

      {mine && (
        <InlineNotice
          tone="warning"
          title={
            mine.kind === "withdraw"
              ? "We couldn’t confirm your withdrawal"
              : "We couldn’t confirm your last edit"
          }
          live={false}
          actions={
            <>
              {commands.canRetry(mine.intent) && (
                <Button
                  disabled={commands.busy}
                  onClick={() => void commands.retry(mine.intent).then(report)}
                >
                  Try the same attempt again
                </Button>
              )}
              {mine.kind === "revise" && canEdit && (
                <Button disabled={commands.busy} onClick={onEdit}>
                  Continue editing
                </Button>
              )}
              <Button
                disabled={commands.busy}
                onClick={() => void check(mine, true)}
              >
                Check what was saved
              </Button>
            </>
          }
        >
          {uncertainMessage}
        </InlineNotice>
      )}

      {other && (
        <InlineNotice
          tone="warning"
          title="An earlier change isn’t confirmed"
          live={false}
          actions={
            <>
              {onOpenHeld && other.kind !== "submit" && (
                <Button onClick={() => onOpenHeld(other)}>
                  Open that proposal
                </Button>
              )}
              <Button
                disabled={commands.busy}
                onClick={() => void check(other, false)}
              >
                Check what was saved
              </Button>
            </>
          }
        >
          An attempt on another of your proposals hasn’t been accounted for.
          Nothing new can be sent until it is.
        </InlineNotice>
      )}

      {notice && (
        <InlineNotice tone={notice.tone} onDismiss={() => setNotice(null)}>
          {notice.message}
        </InlineNotice>
      )}

      {read.status === "not-shown" && (
        <InlineNotice
          tone="info"
          live={false}
          title="Not shown to the requester"
        >
          You can still edit or withdraw it.
        </InlineNotice>
      )}
      {(read.status === "request-closed" ||
        read.status === "request-expired") && (
        <InlineNotice tone="info" live={false}>
          This request is{" "}
          {read.status === "request-closed" ? "closed" : "expired"}. Your
          proposal is kept for the requester but can’t be changed. You can still
          withdraw it.
        </InlineNotice>
      )}
      {read.state === "withdrawn" && (
        <InlineNotice tone="info" live={false}>
          You withdrew this proposal. The requester no longer sees it. A team
          they already saved stays theirs.
        </InlineNotice>
      )}
      {read.earlierSnapshot && read.state === "active" && read.editable && (
        <InlineNotice tone="warning" live={false}>
          The requester has updated the characters they share since you sent
          this. Editing it lets you review your team against the new list.
        </InlineNotice>
      )}
      {read.state === "active" && !envelope && (
        <InlineNotice tone="warning" live={false}>
          This proposal was saved by a newer version of EdenForge and can’t be
          shown or edited here.
        </InlineNotice>
      )}

      {envelope && <TeamSummary envelope={envelope} />}

      <div className="sticky bottom-0 z-[5] -mx-4 border-t border-border bg-plate px-4 pb-[calc(10px+var(--ef-safe-bottom))] pt-2.5 backdrop-blur-md md:-mx-6 md:px-6 lg:-mx-8 lg:px-8">
        <div className="mx-auto flex max-w-[1000px] flex-wrap items-center gap-x-3 gap-y-2">
          <p className="min-w-[min(100%,12rem)] flex-1 font-sans text-[13.5px] text-text-2">
            {canEdit ? "Only you and the requester can see this." : meta.note}
          </p>
          {canWithdraw && (
            <Button
              variant="tertiary"
              className="text-error"
              disabled={commands.busy}
              onClick={() =>
                setConfirming({
                  revision: read.revision,
                  generation: read.generation,
                })
              }
            >
              Withdraw
            </Button>
          )}
          {canEdit && (
            <Button
              variant="primary"
              disabled={commands.busy}
              icon={<Pencil size={16} aria-hidden="true" />}
              onClick={onEdit}
            >
              Edit proposal
            </Button>
          )}
        </div>
      </div>

      {confirming && (
        <Dialog
          title="Withdraw this proposal?"
          serif={false}
          narrow
          onClose={() => setConfirming(null)}
        >
          <p className="font-sans text-[14.5px] text-text-2">
            The requester will no longer see it. If they already saved it to
            their teams, that copy stays theirs. You can’t undo this, but you
            can send a new proposal while the request is open.
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button onClick={() => setConfirming(null)}>Keep it</Button>
            <Button variant="destructive" onClick={() => void withdraw()}>
              Withdraw
            </Button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function editTarget(read: ContributionRead): {
  target: BuilderTarget;
  snapshot: z.infer<typeof snapshotSchema>;
} | null {
  const envelope = envelopeOf(read.content);
  const snapshot = snapshotSchema.safeParse(read.request?.snapshot);
  if (!read.editable || !envelope || !snapshot.success) return null;
  return {
    snapshot: snapshot.data,
    target: {
      mode: "edit",
      requestId: read.requestId,
      title: read.requestTitle,
      proposalId: read.proposalId,
      revision: read.revision,
      envelope,
      alias: read.alias,
      proposalVersion: read.snapshotVersion,
      generation: read.generation,
    },
  };
}

/** Resumes an edit from the author's own read: the original link is never needed. */
export function EditContribution({
  account,
  proposalId,
  onDone,
  onOpenHeld,
}: {
  account: string;
  proposalId: string;
  onDone: () => void;
  onOpenHeld?: (held: Held) => void;
}) {
  const query = useQuery({
    queryKey: contributionEditKey(account, proposalId),
    queryFn: ({ signal }) => fetchContribution(account, proposalId, signal),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
  useSessionExpiry(query.error);
  const catalog = useRequestsCatalog();
  if (query.isPending)
    return (
      <p role="status" className="font-sans text-text-2">
        Opening your proposal…
      </p>
    );
  // Only a successful read opens the editor; a refusal or a failed reload never
  // leaves an earlier read editable.
  const edit = query.data && !query.isError ? editTarget(query.data) : null;
  if (!edit)
    return (
      <div className="flex flex-col gap-3">
        <InlineNotice tone="warning" title="This proposal can’t be edited now">
          {query.error
            ? loadMessage(query.error)
            : "The request no longer accepts changes, or this proposal can’t be read by this version."}
        </InlineNotice>
        <div className="flex flex-wrap gap-2">
          {query.error && !isDefinitiveRefusal(query.error) && (
            <Button onClick={() => void query.refetch()}>Try again</Button>
          )}
          <Button onClick={onDone}>Back to my contribution</Button>
        </div>
      </div>
    );
  const reload: Reload = async (signal) => {
    let next: ContributionRead;
    try {
      next = await fetchContribution(account, proposalId, signal);
    } catch (error) {
      if (isDefinitiveRefusal(error))
        return { kind: "ended", message: loadMessage(error) };
      throw error;
    }
    const again = editTarget(next);
    if (!again)
      return {
        kind: "ended",
        message:
          next.status === "request-closed"
            ? "The requester closed this request."
            : next.status === "request-expired"
              ? "This request reached its end date."
              : "This request no longer accepts changes.",
      };
    // A newer revision is not rebased silently: the editor is reopened on it instead.
    if (edit.target.mode === "edit" && next.revision !== edit.target.revision)
      return { kind: "moved" };
    return {
      kind: "open",
      current: {
        snapshot: again.snapshot,
        version: next.requestSnapshotVersion,
      },
      generation: next.generation,
    };
  };
  const target = edit.target as Extract<BuilderTarget, { mode: "edit" }>;
  return (
    <div className="-mx-4 -my-5 md:-mx-6 lg:-mx-8">
      <ContributionBuilder
        // A newer read is a new editor: the author's unsaved changes are offered
        // back for review there rather than applied to it silently.
        key={`${target.revision}:${target.generation}`}
        account={account}
        target={target}
        initial={{
          snapshot: edit.snapshot,
          version: query.data!.requestSnapshotVersion,
        }}
        catalog={catalog.data ?? undefined}
        catalogFailed={catalog.failed}
        retryCatalog={() => undefined}
        reload={reload}
        onExit={onDone}
        exitLabel="Cancel"
        contributionsHref="/requests?view=contributions"
        onReloadLatest={() => void query.refetch()}
        onOpenHeld={onOpenHeld}
        readAt={query.dataUpdatedAt}
        done={() => (
          <Button variant="primary" onClick={onDone}>
            Back to my contribution
          </Button>
        )}
      />
    </div>
  );
}
