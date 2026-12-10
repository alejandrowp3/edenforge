"use client";

import { useEffect, useMemo, useState } from "react";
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
  useContributorCommands,
  type ContributionRead,
} from "./contributor-client";
import { contributorMessage } from "./messages";
import { formView } from "./present";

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
  const rows = query.data?.pages.flatMap((page) => page.contributions) ?? [];

  if (query.isPending)
    return (
      <p role="status" className="font-sans text-text-2">
        Loading your contributions…
      </p>
    );
  if (query.isError && rows.length === 0)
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
      {query.isError && (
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
  const steps =
    envelope.guidance?.phases.reduce((n, p) => n + p.steps.length, 0) ?? 0;
  const videos = envelope.videos?.length ?? 0;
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
      {(steps > 0 || videos > 0) && (
        <p className="font-sans text-[13px] text-text-3">
          Also includes{" "}
          {[
            steps > 0 &&
              `combat guidance (${steps} ${steps === 1 ? "step" : "steps"})`,
            videos > 0 && `${videos} ${videos === 1 ? "video" : "videos"}`,
          ]
            .filter(Boolean)
            .join(" and ")}
          .
        </p>
      )}
    </section>
  );
}

/** One contribution: its status, its content, and the edit and withdraw entry points. */
export function ContributionDetail({
  account,
  proposalId,
  onBack,
  onEdit,
}: {
  account: string;
  proposalId: string;
  onBack: () => void;
  onEdit: () => void;
}) {
  const query = useQuery({
    queryKey: contributionKey(account, proposalId),
    queryFn: ({ signal }) => fetchContribution(account, proposalId, signal),
    staleTime: 5_000,
    retry: false,
  });
  useSessionExpiry(query.error);
  const commands = useContributorCommands(account);
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState<{
    tone: "success" | "warning" | "error" | "info";
    message: string;
    uncertain?: boolean;
  } | null>(null);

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
  if (!query.data)
    return (
      <div className="flex flex-col gap-3">
        {back}
        <InlineNotice
          tone="error"
          title={
            query.error instanceof ContributorError &&
            (query.error.status === 404 ||
              query.error.code === "proposal-unavailable")
              ? "This proposal isn’t available"
              : "Your proposal could not be loaded"
          }
          actions={
            <Button onClick={() => void query.refetch()}>Try again</Button>
          }
        >
          {loadMessage(query.error)}
        </InlineNotice>
      </div>
    );

  const read = query.data;
  const meta = statusMeta[read.status];
  const envelope = envelopeOf(read.content);
  const intent = `withdraw:${read.proposalId}`;
  const canWithdraw =
    read.state === "active" && read.status !== "request-unavailable";
  const canEdit = read.editable && read.state === "active" && !!envelope;

  async function withdraw() {
    setConfirming(false);
    setNotice(null);
    const outcome = await commands.run(intent, read.generation, {
      kind: "withdraw",
      requestId: read.requestId,
      proposalId: read.proposalId,
      expectedRevision: read.revision,
    });
    settle(outcome);
  }
  function settle(outcome: Awaited<ReturnType<typeof commands.run>>) {
    if (outcome.status === "busy") return;
    if (outcome.status === "ok") {
      setNotice({ tone: "success", message: "Proposal withdrawn." });
      void query.refetch();
      return;
    }
    if (outcome.status === "uncertain" || outcome.status === "blocked") {
      setNotice({ tone: "warning", message: outcome.message, uncertain: true });
      return;
    }
    setNotice({ tone: "error", message: outcome.message });
    void query.refetch();
  }
  async function check() {
    const outcome = await commands.reconcile();
    if (outcome.status === "reconciled") {
      setNotice(
        outcome.committed
          ? { tone: "success", message: "Saved. The server has your change." }
          : { tone: "info", message: "It wasn’t saved. Nothing changed." },
      );
      void query.refetch();
    } else if (outcome.status === "failed")
      setNotice({
        tone: "error",
        message:
          "We still couldn’t check what was saved. The attempt is kept; try again when the connection is back.",
        uncertain: true,
      });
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

      {notice && (
        <InlineNotice
          tone={notice.tone}
          onDismiss={notice.uncertain ? undefined : () => setNotice(null)}
          actions={
            notice.uncertain && commands.uncertainIntent === intent ? (
              <>
                {commands.canRetry && (
                  <Button
                    disabled={commands.busy}
                    onClick={() => void commands.retry().then(settle)}
                  >
                    Try the same attempt again
                  </Button>
                )}
                <Button disabled={commands.busy} onClick={() => void check()}>
                  Check what was saved
                </Button>
              </>
            ) : undefined
          }
        >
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
              onClick={() => setConfirming(true)}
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
          onClose={() => setConfirming(false)}
        >
          <p className="font-sans text-[14.5px] text-text-2">
            The requester will no longer see it. If they already saved it to
            their teams, that copy stays theirs. You can’t undo this, but you
            can send a new proposal while the request is open.
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button onClick={() => setConfirming(false)}>Keep it</Button>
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
}: {
  account: string;
  proposalId: string;
  onDone: () => void;
}) {
  const query = useQuery({
    queryKey: [...contributionKey(account, proposalId), "edit"],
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
  const edit = query.data ? editTarget(query.data) : null;
  if (!edit)
    return (
      <div className="flex flex-col gap-3">
        <InlineNotice tone="warning" title="This proposal can’t be edited now">
          {query.error
            ? loadMessage(query.error)
            : "The request no longer accepts changes, or this proposal can’t be read by this version."}
        </InlineNotice>
        <Button onClick={onDone} className="self-start">
          Back to my contribution
        </Button>
      </div>
    );
  const reload: Reload = async () => {
    const next = await fetchContribution(account, proposalId);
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
    return {
      kind: "open",
      current: {
        snapshot: again.snapshot,
        version: next.requestSnapshotVersion,
      },
      generation: next.generation,
    };
  };
  return (
    <div className="-mx-4 -my-5 md:-mx-6 lg:-mx-8">
      <ContributionBuilder
        account={account}
        target={edit.target}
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
        done={() => (
          <Button variant="primary" onClick={onDone}>
            Back to my contribution
          </Button>
        )}
      />
    </div>
  );
}
