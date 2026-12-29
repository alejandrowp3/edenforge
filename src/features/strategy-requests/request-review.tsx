"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Ban,
  ChevronRight,
  Eye,
  EyeOff,
  Save,
  Undo2,
} from "lucide-react";
import { useAccountSession } from "../account/account";
import { SaveDialog, type SaveSubject } from "./save-dialog";
import type { SaveTarget } from "./save-client";
import { PortraitArt } from "../../components/codex/portrait";
import { Button } from "../../components/ui/button";
import { SealedRegion } from "../../components/ui/skeleton";
import { InlineNotice } from "../../components/ui/feedback";
import { cn } from "../../lib/cn";
import type { Form } from "../catalog/schema";
import { positions } from "../team-builder/model";
import { teamNameFor } from "./builder/draft";
import { envelopeOf, ProposalTeam } from "./builder/proposal-reader";
import { indexSnapshot } from "./builder/snapshot-index";
import { formView } from "./builder/present";
import {
  strategyMessage,
  useStrategyRequestDetail,
  type ModerationOperation,
  type useStrategyRequests,
} from "./client";
import { Confirm } from "./confirm";
import { shortDate } from "./format";
import { Card, Chip, FieldLabel, StatePill } from "./pieces";
import { verdictNotice, type Verdict } from "./reconcile";
import {
  useObservedGeneration,
  useRequestContributors,
  useRequestProposals,
  useSeenMarker,
} from "./review-client";
import type { ProposalFilter, RequestProposal } from "./review-api";
import { useRequestsCatalog } from "./snapshot-view";
import { authorize, type Authority } from "./review-context";
import { strategyPrivateKey } from "./keys";
import { useQueryClient } from "@tanstack/react-query";
import { choiceClass } from "../../components/ui/fields";

// P9a: the requester reads the proposals sent to one request, marks what they
// read, and moderates — hide or restore a proposal, block or unblock a
// contributor. Contributors appear only as their per-request handle and the
// alias they chose; no account identifier reaches this screen. Saving a team
// arrives with P9b and is not offered here.

type Api = ReturnType<typeof useStrategyRequests>;

/** Whoever a moderation is about. A guest is known by the name EdenForge gave them; an account, by its number here. */
type Sender = { handle: number; guest: boolean; alias: string };
const contributor = ({ handle, guest, alias }: Sender) =>
  guest ? alias : `Contributor ${handle}`;
/** "by Lena · Contributor 2", or just "by Guest 4F2A": a guest has no second name to give. */
const signature = (sender: Sender) =>
  sender.guest ? "" : `${contributor(sender)} · `;

/** What a row and the reader say about a proposal's reading and saving state. */
function proposalChips(p: RequestProposal) {
  const chips: { label: string; tone?: "warning" }[] = [];
  if (p.guest) chips.push({ label: "No account" });
  if (p.unread) chips.push({ label: p.seenRevision > 0 ? "Updated" : "New" });
  if (p.revision > 1) chips.push({ label: `Edited · rev ${p.revision}` });
  if (p.earlierSnapshot)
    chips.push({ label: `Snapshot v${p.snapshotVersion} · earlier` });
  // D-P9-05: the marker is evidence that a save happened, not that a copy
  // still exists, so it is worded as history.
  if (p.savedRevision !== null) {
    chips.push({
      label: `Saved rev ${p.savedRevision}${p.savedAt ? ` · ${shortDate(p.savedAt)}` : ""}`,
    });
    if (p.revision > p.savedRevision)
      chips.push({ label: "Updated since saved", tone: "warning" });
  }
  if (p.blocked)
    chips.push({
      label: p.guest ? "Blocked guest" : "Blocked contributor",
      tone: "warning",
    });
  if (p.hidden) chips.push({ label: "Hidden", tone: "warning" });
  return chips;
}

function useForms() {
  const catalog = useRequestsCatalog().data;
  const forms = useMemo(
    () => new Map<string, Form>(catalog?.forms.map((f) => [f.id, f]) ?? []),
    [catalog],
  );
  return { catalog: catalog ?? undefined, forms };
}

const filterLabels: Record<ProposalFilter, string> = {
  all: "All",
  new: "New",
  hidden: "Hidden",
};
const emptyCopy: Record<ProposalFilter, string> = {
  all: "No proposals yet. When someone sends a team through your link, it appears here.",
  new: "Nothing new. Every proposal here has been read at its current version.",
  hidden:
    "Nothing hidden. Proposals you hide, and those of contributors you block, appear here.",
};

/** The proposal list that replaces the P5 placeholder in the request detail. */
export function ProposalList({
  account,
  requestId,
  total,
  unread,
  onOpen,
}: {
  account: string;
  requestId: string;
  total: number;
  unread: number;
  onOpen: (proposalId: string) => void;
}) {
  const [filter, setFilter] = useState<ProposalFilter>("all");
  const list = useRequestProposals(account, requestId, filter);
  const { catalog, forms } = useForms();
  // People who signed in come first: they can be answered, and their teams may carry a guide.
  const members = list.proposals.filter((p) => !p.guest);
  const guests = list.proposals.filter((p) => p.guest);
  const rows = (proposals: readonly RequestProposal[]) => (
    <ul className="flex flex-col gap-2">
      {proposals.map((p) => (
        <ProposalRow
          key={p.proposalId}
          proposal={p}
          forms={forms}
          catalog={catalog}
          onOpen={() => onOpen(p.proposalId)}
        />
      ))}
    </ul>
  );

  return (
    <section
      aria-labelledby="proposals-heading"
      className="flex flex-col gap-3"
      data-proposal-list
    >
      <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2">
        <h2 id="proposals-heading" className="font-serif text-[20px] text-text">
          Proposals · {total}
          {unread > 0 && (
            <span className="ml-2 font-sans text-[13.5px] font-normal text-text-2">
              {unread} unread
            </span>
          )}
        </h2>
        <div
          role="group"
          aria-label="Show proposals"
          className="ef-field inline-flex rounded-md border border-border bg-secondary p-[3px]"
        >
          {(["all", "new", "hidden"] as const).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={filter === value}
              data-filter={value}
              onClick={() => setFilter(value)}
              className={cn(
                "min-h-11 min-w-16 rounded-sm px-3 font-serif text-[14px] transition-colors duration-fast",
                filter === value
                  ? cn(choiceClass(true), "font-semibold")
                  : "text-text-2",
              )}
            >
              {filterLabels[value]}
            </button>
          ))}
        </div>
      </div>

      {list.status === "loading" && (
        <SealedRegion slim message="Loading proposals…" />
      )}
      {list.status === "unavailable" && (
        <InlineNotice tone="error" title="These proposals can’t be shown">
          {list.error
            ? strategyMessage(list.error.code)
            : "This request is not available to this account."}
        </InlineNotice>
      )}
      {list.status === "failed" && (
        <InlineNotice
          tone="error"
          title="Proposals could not be read"
          actions={
            <Button onClick={() => void list.refetch()}>Try again</Button>
          }
        >
          {list.error
            ? strategyMessage(list.error.code)
            : "The connection failed. Nothing has changed."}
        </InlineNotice>
      )}
      {list.stale && (
        <InlineNotice tone="warning" title="This may not be the latest list">
          The last read did not get through, so this is what was read before.
        </InlineNotice>
      )}
      {list.status === "ready" && list.proposals.length === 0 && (
        <p
          className="rounded-lg border border-dashed border-border p-4 font-sans text-[14px] text-text-2"
          data-empty={filter}
        >
          {emptyCopy[filter]}
        </p>
      )}
      {members.length > 0 && rows(members)}
      {guests.length > 0 && (
        <>
          <h3 className="font-serif text-[17px] text-text">
            Teams from guests{list.hasMore ? "" : ` · ${guests.length}`}
          </h3>
          {rows(guests)}
        </>
      )}
      {list.hasMore && (
        <div>
          <Button onClick={list.loadMore} loading={list.loadingMore}>
            Show older proposals
          </Button>
        </div>
      )}
    </section>
  );
}

function ProposalRow({
  proposal: p,
  forms,
  catalog,
  onOpen,
}: {
  proposal: RequestProposal;
  forms: ReadonlyMap<string, Form>;
  catalog: Parameters<typeof formView>[2];
  onOpen: () => void;
}) {
  const envelope = envelopeOf(p.content);
  const guidance = envelope?.guidance?.phases.length ?? 0;
  const videos = envelope?.videos?.length ?? 0;
  const members = envelope
    ? positions
        .slice(0, 4)
        .map((pos) => envelope.team.slots[pos].assignment?.formId ?? null)
    : [];
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        data-proposal-row={p.proposalId}
        data-unread={p.unread || undefined}
        className={cn(
          "flex w-full min-w-0 items-center gap-3 rounded-lg border border-border bg-surface p-3 text-left transition-colors duration-fast hover:bg-secondary",
          p.unread && "border-l-[3px] border-l-gold",
        )}
      >
        {members.length > 0 && (
          <span
            aria-hidden="true"
            className="hidden shrink-0 gap-1 min-[400px]:flex"
          >
            {members.map((formId, index) => {
              const view = formId ? formView(formId, forms, catalog) : null;
              return (
                <span
                  key={index}
                  className="relative block size-9 overflow-hidden rounded-md border border-border-control bg-secondary"
                >
                  {view && (
                    <PortraitArt
                      name={view.name}
                      element={view.element}
                      src={view.portrait}
                      initialSize={14}
                      glyphSize={8}
                      frameOpacity={0}
                      className="absolute inset-0 aspect-auto h-full rounded-none"
                    />
                  )}
                </span>
              );
            })}
          </span>
        )}
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="font-serif text-[17px] leading-snug text-text [overflow-wrap:anywhere]">
            {envelope?.team.name ?? "A proposal this version can’t display"}
          </span>
          <span className="font-sans text-[13px] text-text-2 [overflow-wrap:anywhere]">
            by {p.alias} · {signature(p)}
            {shortDate(p.updatedAt)}
          </span>
          {p.guest && envelope?.team.strategyNotes && (
            <span className="line-clamp-2 font-sans text-[14px] text-text [overflow-wrap:anywhere]">
              {envelope.team.strategyNotes}
            </span>
          )}
          <span className="flex flex-wrap gap-1.5">
            {guidance > 0 && <Chip>Combat guidance</Chip>}
            {videos > 0 && (
              <Chip>
                {videos} {videos === 1 ? "video" : "videos"}
              </Chip>
            )}
            {proposalChips(p).map((chip) => (
              <Chip key={chip.label} tone={chip.tone}>
                {chip.label}
              </Chip>
            ))}
          </span>
        </span>
        <ChevronRight
          size={18}
          strokeWidth={1.9}
          aria-hidden="true"
          className="shrink-0 text-text-3"
        />
      </button>
    </li>
  );
}

/**
 * One moderation, pinned when its dialog opens: the target, the request
 * revision and the recovery generation it was confirmed against. Nothing in
 * it is re-read while the dialog is open, so a background refetch can never
 * retarget a confirmation.
 */
type Pinned = {
  operation: ModerationOperation;
  generation: string;
  title: string;
  label: string;
  body: string;
  destructive?: boolean;
  done: string;
};

function useModeration(
  api: Api,
  account: string,
  requestId: string,
  /** The request detail shows its own notice for an unresolved command. */
  ownsUncertain = true,
) {
  const {
    detail,
    stale: detailStale,
    fetching: detailFetching,
  } = useStrategyRequestDetail(account, requestId, true);
  const client = useQueryClient();
  const observedGeneration = useObservedGeneration(account);
  const [pinned, setPinned] = useState<Pinned | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [settled, setSettled] = useState<Verdict>();
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const intentOf = (operation: ModerationOperation) =>
    `${operation.kind}:${requestId}:${
      "proposalId" in operation ? operation.proposalId : `h${operation.handle}`
    }`;
  const held =
    !!pinned &&
    api.work?.phase === "uncertain" &&
    api.work.intent === intentOf(pinned.operation);
  const conflict =
    pinned &&
    !held &&
    (detail?.revision !== pinned.operation.expectedRevision ||
      api.overview?.generation !== pinned.generation ||
      // The generation it was confirmed against is no longer in force, even
      // if the overview on screen has not caught up (F43-1).
      observedGeneration !== pinned.generation)
      ? "It changed somewhere else while this was open. Close this, look at the current state, and choose again."
      : undefined;

  /**
   * Opens a confirmation pinned to the read that authorized it: the target,
   * and the revision and generation that read was taken at.
   */
  const open = (
    make: (expectedRevision: number) => Omit<Pinned, "generation">,
    authority: Authority,
  ) => {
    if (!authority.ready || api.busy) return;
    setFailure(undefined);
    setNotice(undefined);
    setPinned({
      ...make(authority.revision),
      generation: authority.generation,
    });
  };
  /** Reads everything this account shows again, together. */
  const refresh = () =>
    void client.invalidateQueries({ queryKey: strategyPrivateKey(account) });
  const authorityOf = (
    input: Omit<
      Parameters<typeof authorize>[0],
      "detailRevision" | "overviewGeneration" | "observedGeneration"
    >,
  ) =>
    // The detail and the overview are part of every decision: a failed
    // refresh of either leaves an older copy that authorizes nothing, and a
    // read of either still in flight is waited for.
    authorize({
      ...input,
      failed: input.failed || detailStale || api.stale,
      fetching: input.fetching || detailFetching || api.fetching,
      detailRevision: detail?.revision,
      overviewGeneration: api.overview?.generation,
      observedGeneration,
    });
  const confirm = async () => {
    if (!pinned) return;
    setBusy(true);
    setFailure(undefined);
    const outcome = await api.run(
      intentOf(pinned.operation),
      pinned.generation,
      pinned.operation,
      pinned.title,
    );
    if (!live.current) return;
    setBusy(false);
    if (outcome.status === "ok") {
      setNotice(pinned.done);
      setPinned(null);
      return;
    }
    if (outcome.status === "busy") return;
    if (outcome.status === "rejected" && outcome.review) {
      setPinned(null);
      setNotice(undefined);
      // The P3 wording speaks of a preview; a moderation has none.
      setFailure(
        outcome.code === "stale-generation"
          ? "EdenForge was restored from a backup. Look at the current state, then choose again."
          : outcome.message,
      );
      return;
    }
    setFailure(outcome.message);
  };
  const reload = async () => {
    setBusy(true);
    setFailure(undefined);
    const outcome = await api.discard();
    if (!live.current) return;
    setBusy(false);
    if (outcome.status === "failed") setFailure(outcome.message);
    if (outcome.status === "reconciled") {
      setSettled(outcome.verdict);
      setPinned(null);
    }
  };
  const close = () => {
    if (busy) return;
    setPinned(null);
    setFailure(undefined);
  };

  const dialog = pinned && (
    <Confirm
      title={pinned.title}
      confirmLabel={pinned.label}
      destructive={pinned.destructive}
      busy={busy}
      failure={failure}
      held={held}
      conflict={conflict}
      onDiscard={() => void reload()}
      onConfirm={() => void confirm()}
      onClose={close}
    >
      <p data-moderation-dialog={pinned.operation.kind}>{pinned.body}</p>
    </Confirm>
  );
  const feedback = (
    <>
      {notice && (
        <InlineNotice tone="success" onDismiss={() => setNotice(undefined)}>
          {notice}
        </InlineNotice>
      )}
      {!pinned && failure && (
        <InlineNotice tone="error" onDismiss={() => setFailure(undefined)}>
          {failure}
        </InlineNotice>
      )}
      {settled && (
        <InlineNotice
          tone={verdictNotice[settled].tone}
          onDismiss={() => setSettled(undefined)}
        >
          <span data-reconcile-verdict={settled}>
            {verdictNotice[settled].message}
          </span>
        </InlineNotice>
      )}
      {ownsUncertain && api.work?.phase === "uncertain" && !pinned && (
        <InlineNotice
          tone="warning"
          title="The outcome of the last change is unknown"
          actions={
            <>
              {api.canRetry && (
                <Button onClick={() => void api.retry()} disabled={api.busy}>
                  Retry the same attempt
                </Button>
              )}
              <Button onClick={() => void reload()} disabled={api.busy}>
                Reload the current state
              </Button>
            </>
          }
        >
          {api.work.message}
        </InlineNotice>
      )}
    </>
  );
  return {
    detail,
    idle: !api.busy,
    authorityOf,
    refresh,
    open,
    dialog,
    feedback,
  };
}

const moderation = {
  hide:
    (requestId: string, proposalId: string) => (expectedRevision: number) => ({
      operation: {
        kind: "hide" as const,
        requestId,
        proposalId,
        expectedRevision,
      },
      title: "Hide this proposal?",
      label: "Hide proposal",
      body: "It leaves All and New and moves to Hidden, where only you can see it. Its author sees only that it isn’t shown, never why.",
      done: "Proposal hidden.",
    }),
  restore:
    (requestId: string, proposalId: string) => (expectedRevision: number) => ({
      operation: {
        kind: "restore" as const,
        requestId,
        proposalId,
        expectedRevision,
      },
      title: "Restore this proposal?",
      label: "Restore proposal",
      body: "It returns to All. If its contributor is blocked, it stays in Hidden until you unblock them.",
      done: "Proposal restored.",
    }),
  block: (requestId: string, who: Sender) => (expectedRevision: number) => ({
    operation: {
      kind: "block" as const,
      requestId,
      handle: who.handle,
      expectedRevision,
    },
    title: `Block ${contributor(who)}?`,
    label: who.guest ? "Block guest" : "Block contributor",
    destructive: true,
    body: who.guest
      ? `Every team from ${contributor(who)} leaves All and New and moves to Hidden, and they can’t send more from the browser they used. They aren’t told. To stop all teams from guests, turn off “Accept teams without an account”.`
      : `Every proposal from ${contributor(who)} — under any alias, now or later — leaves All and New and moves to Hidden, and they can’t send more to this request. The block follows the contributor, not the alias, so changing alias doesn’t lift it. They aren’t told.`,
    done: `${contributor(who)} blocked.`,
  }),
  unblock: (requestId: string, who: Sender) => (expectedRevision: number) => ({
    operation: {
      kind: "unblock" as const,
      requestId,
      handle: who.handle,
      expectedRevision,
    },
    title: `Unblock ${contributor(who)}?`,
    label: who.guest ? "Unblock guest" : "Unblock contributor",
    body: `Their proposals return to All. A proposal you hid on its own stays hidden.`,
    done: `${contributor(who)} unblocked.`,
  }),
};

const rosterSender = (c: {
  handle: number;
  guest: boolean;
  alias: string | null;
}): Sender => ({ ...c, alias: c.alias ?? `Guest ${c.handle}` });

/** The aside card listing blocked contributors, with Unblock. */
export function BlockedContributors({
  api,
  account,
  requestId,
}: {
  api: Api;
  account: string;
  requestId: string;
}) {
  const roster = useRequestContributors(account, requestId);
  const mod = useModeration(api, account, requestId, false);
  const blocked = (roster.contributors ?? []).filter((c) => c.blocked);
  const [openedAt] = useState(() => Date.now());
  // A cached roster is read again before it can authorize anything.
  useEffect(() => {
    if (roster.updatedAt) void roster.refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const authority = mod.authorityOf({
    source: roster.context,
    fresh: roster.updatedAt >= openedAt,
    failed: roster.stale,
    fetching: roster.fetching,
  });
  return (
    <Card>
      <FieldLabel>Blocked contributors</FieldLabel>
      {mod.feedback}
      {roster.status === "loading" && (
        <p role="status" className="font-sans text-[13px] text-text-3">
          Reading contributors…
        </p>
      )}
      {roster.status === "failed" && (
        <p className="font-sans text-[13px] text-text-2">
          Contributors could not be read just now.
        </p>
      )}
      {roster.status === "ready" && blocked.length === 0 && (
        <p className="font-sans text-[13px] text-text-2">
          Nobody is blocked. Blocking follows a contributor’s identity on this
          request, not the alias they use.
        </p>
      )}
      {blocked.length > 0 && (
        <ul className="flex flex-col gap-2" data-blocked-list>
          {blocked.map((c) => (
            <li
              key={c.handle}
              data-blocked-handle={c.handle}
              className="flex flex-wrap items-center justify-between gap-2"
            >
              <span className="min-w-0 flex-1 font-sans text-[13.5px] [overflow-wrap:anywhere]">
                <span className="font-semibold text-text">
                  {contributor(rosterSender(c))}
                </span>
                {!c.guest && c.alias && (
                  <span className="block text-text-3">
                    Seen as{" "}
                    {[c.alias, ...c.aliasHistory]
                      .map((alias) => `“${alias}”`)
                      .join(", ")}
                  </span>
                )}
              </span>
              <Button
                variant="tertiary"
                disabled={!authority.ready || !mod.idle}
                data-unblock={c.handle}
                onClick={() =>
                  mod.open(
                    moderation.unblock(requestId, rosterSender(c)),
                    authority,
                  )
                }
              >
                Unblock
              </Button>
            </li>
          ))}
        </ul>
      )}
      {blocked.length > 0 && !authority.ready && (
        <AuthorityNotice authority={authority} onRefresh={mod.refresh} />
      )}
      {mod.dialog}
    </Card>
  );
}

/**
 * One proposal, read by its requester. Only a read made while this screen is
 * open counts: a cached row may describe a proposal that has since been
 * withdrawn, and a withdrawn one is never shown again (D-P9-04).
 */
export function ProposalReview({
  api,
  account,
  requestId,
  proposalId,
  onBack,
  cloudTeams = false,
}: {
  api: Api;
  account: string;
  requestId: string;
  proposalId: string;
  onBack: () => void;
  /** Cloud teams are switched on for this deployment, so Save to my teams can be offered (P9b). */
  cloudTeams?: boolean;
}) {
  const { session } = useAccountSession();
  // The revision the requester decided to save, and what the dialog says about
  // it, captured when the dialog opens: a later read that moves on never
  // changes what the open dialog saves or describes.
  const [saving, setSaving] = useState<SaveSubject | null>(null);
  const all = useRequestProposals(account, requestId, "all");
  const hidden = useRequestProposals(account, requestId, "hidden");
  const roster = useRequestContributors(account, requestId);
  const mod = useModeration(api, account, requestId);
  const markSeen = useSeenMarker(account);
  const [openedAt] = useState(() => Date.now());

  // Read both lists again on open, whatever is cached. A list with nothing
  // cached is already being read for the first time.
  useEffect(() => {
    if (all.updatedAt) void all.refetch();
    if (hidden.updatedAt) void hidden.refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // A list whose last refresh failed is an older copy: it neither proves a
  // proposal gone nor authorizes anything.
  const failed = all.stale || hidden.stale;
  const fresh =
    all.status === "ready" &&
    hidden.status === "ready" &&
    all.updatedAt >= openedAt &&
    hidden.updatedAt >= openedAt &&
    !all.fetching &&
    !hidden.fetching &&
    !failed;
  const found = all.find(proposalId) ?? hidden.find(proposalId);
  const proposal = found?.proposal;
  const missing = fresh && !proposal;
  const more =
    (all.hasMore && !all.loadingMore) ||
    (hidden.hasMore && !hidden.loadingMore);

  // Beyond the first page: keep reading older pages until it is found.
  useEffect(() => {
    if (!missing || !more) return;
    if (all.hasMore) all.loadMore();
    else if (hidden.hasMore) hidden.loadMore();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missing, more]);

  // Only a coherent, fresh set of reads authorizes a new command: a
  // moderation, or the seen marker for the revision on screen. What is shown
  // while they disagree is display only.
  const authority = mod.authorityOf({
    source: found?.context,
    fresh,
    failed,
    fetching: all.fetching || hidden.fetching,
    others: [...all.contexts, ...hidden.contexts],
  });
  const canModerate = authority.ready && mod.idle && saving === null;
  const generation = authority.ready ? authority.generation : undefined;
  const shown = authority.ready ? found?.proposal : undefined;
  useEffect(() => {
    if (!shown || !generation) return;
    void markSeen(requestId, generation, shown, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown?.proposalId, shown?.revision, generation]);

  const entry = roster.contributors?.find((c) => c.handle === proposal?.handle);
  const earlierAliases = (entry?.aliasHistory ?? []).filter(
    (alias) => alias !== proposal?.alias,
  );
  const envelope = proposal ? envelopeOf(proposal.content) : null;
  const detail = mod.detail;
  const shared = useMemo(
    () => detail && indexSnapshot(detail.snapshot, detail.snapshotVersion),
    [detail],
  );
  // Save to my teams (P9b): Cloud teams only, never a hidden proposal or one of
  // a blocked contributor, and only the revision a coherent, fresh read shows.
  const liveTarget: SaveTarget | null =
    authority.ready && proposal
      ? {
          account,
          generation: authority.generation,
          requestId,
          proposalId: proposal.proposalId,
          revision: proposal.revision,
        }
      : null;
  const savable =
    cloudTeams &&
    session.state === "signed-in" &&
    session.cloud &&
    !!proposal &&
    !proposal.hidden &&
    !proposal.blocked &&
    !!envelope;
  const status = mod.detail?.status;
  const unavailable =
    all.status === "unavailable" || hidden.status === "unavailable";

  const back = (
    <div>
      <Button
        variant="tertiary"
        className="-ml-2 px-2"
        icon={<ArrowLeft size={16} strokeWidth={1.9} aria-hidden="true" />}
        onClick={onBack}
      >
        Request
      </Button>
    </div>
  );

  if (unavailable)
    return (
      <ReaderShell>
        {back}
        <InlineNotice tone="error" title="This proposal can’t be shown">
          {(all.error ?? hidden.error)
            ? strategyMessage((all.error ?? hidden.error)!.code)
            : "This request is not available to this account."}
        </InlineNotice>
      </ReaderShell>
    );
  if (missing && !more && !all.loadingMore && !hidden.loadingMore)
    return (
      <ReaderShell>
        {back}
        <InlineNotice tone="info" title="This proposal is no longer available">
          <span data-proposal-gone>
            Its author may have withdrawn it. Withdrawn proposals leave your
            request entirely.
          </span>
        </InlineNotice>
      </ReaderShell>
    );
  if (!proposal)
    return (
      <ReaderShell>
        {back}
        {all.status === "failed" || hidden.status === "failed" ? (
          <InlineNotice
            tone="error"
            title="This proposal could not be read"
            actions={
              <Button
                onClick={() => {
                  void all.refetch();
                  void hidden.refetch();
                }}
              >
                Try again
              </Button>
            }
          >
            The connection failed. Nothing has changed.
          </InlineNotice>
        ) : (
          <SealedRegion
            message="Loading this proposal…"
            className="min-h-[min(46vh,340px)]"
          />
        )}
      </ReaderShell>
    );

  return (
    <ReaderShell>
      {back}
      <header
        className="flex flex-col gap-1.5"
        data-proposal-reader={proposal.proposalId}
      >
        <span className="font-sans text-[12px] font-semibold uppercase tracking-[0.14em] text-gold-ink [overflow-wrap:anywhere]">
          Proposal{mod.detail ? ` · ${mod.detail.title}` : ""}
        </span>
        <h1
          tabIndex={-1}
          className="font-serif text-[26px] leading-tight text-text [overflow-wrap:anywhere]"
        >
          {envelope?.team.name ?? "A proposal this version can’t display"}
        </h1>
        <p className="font-sans text-[14px] text-text-2 [overflow-wrap:anywhere]">
          {/* A guest's team is named after them unless they named it, so the line under it need not repeat who. */}
          {!(
            proposal.guest &&
            envelope?.team.name === teamNameFor(proposal.alias)
          ) && (
            <>
              by{" "}
              <span className="font-semibold text-text">{proposal.alias}</span>{" "}
              · {signature(proposal)}
            </>
          )}
          {shortDate(proposal.updatedAt)}
          {earlierAliases.length > 0 &&
            ` · previously ${earlierAliases.map((a) => `“${a}”`).join(", ")}`}
        </p>
        <div className="flex flex-wrap gap-1.5" data-reader-chips>
          {status && status !== "open" && <StatePill status={status} />}
          {proposalChips(proposal)
            .filter((chip) => chip.label !== "New" && chip.label !== "Updated")
            .map((chip) => (
              <Chip key={chip.label} tone={chip.tone}>
                {chip.label}
              </Chip>
            ))}
        </div>
      </header>

      {mod.feedback}
      {!authority.ready && (
        <AuthorityNotice authority={authority} onRefresh={mod.refresh} />
      )}
      {proposal.blocked && (
        <InlineNotice
          tone="warning"
          title={
            proposal.guest
              ? "You blocked this guest"
              : "You blocked this contributor"
          }
        >
          {proposal.guest
            ? "Their team stays in Hidden, and they can’t send another from the same browser."
            : "Their proposals stay in Hidden. The block follows their identity on this request, so changing alias doesn’t lift it."}
        </InlineNotice>
      )}
      {proposal.hidden && (
        <InlineNotice tone="info" title="You hid this proposal">
          Only you can see it. Its author sees only that it isn’t shown, never
          why.
        </InlineNotice>
      )}
      {proposal.earlierSnapshot && (
        <InlineNotice tone="info" title="Built on an earlier snapshot">
          You have refreshed the shared collection since this was sent, so some
          characters here may no longer match it.
        </InlineNotice>
      )}
      {status && status !== "open" && (
        <InlineNotice tone="info" title={`This request is ${status}`}>
          You can still read, hide and restore proposals, and block or unblock
          contributors.
        </InlineNotice>
      )}

      {envelope ? (
        <ProposalTeam
          envelope={envelope}
          named={false}
          shared={shared}
          unlisted="Not among the characters you shared"
        />
      ) : (
        <InlineNotice tone="warning" title="This proposal can’t be displayed">
          It was saved in a newer format than this version of EdenForge reads.
        </InlineNotice>
      )}

      {/* Inside the letter's inner line, down to where it closes. */}
      <div className="sticky bottom-0 z-[5] -mb-[18px] ml-[calc(10px-var(--ef-letter-pad))] mr-[calc(10px-var(--ef-letter-pad))] border-t border-border bg-plate px-[calc(var(--ef-letter-pad)-10px)] pb-[calc(10px+var(--ef-safe-bottom))] pt-2.5 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1000px] flex-wrap items-center gap-x-3 gap-y-2">
          <p className="min-w-[min(100%,12rem)] flex-1 font-sans text-[13.5px] text-text-2 [overflow-wrap:anywhere]">
            From{" "}
            <span className="font-semibold text-text">{proposal.alias}</span> ·{" "}
            {signature(proposal)}private to you and them
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={!canModerate}
              data-moderate={proposal.hidden ? "restore" : "hide"}
              aria-label={
                proposal.hidden ? "Restore proposal" : "Hide proposal"
              }
              icon={
                proposal.hidden ? (
                  <Eye size={16} strokeWidth={1.9} aria-hidden="true" />
                ) : (
                  <EyeOff size={16} strokeWidth={1.9} aria-hidden="true" />
                )
              }
              onClick={() =>
                mod.open(
                  (proposal.hidden ? moderation.restore : moderation.hide)(
                    requestId,
                    proposal.proposalId,
                  ),
                  authority,
                )
              }
            >
              {proposal.hidden ? "Restore" : "Hide"}
            </Button>
            <Button
              // Confirmed in a destructive dialog; in the bar Block stays
              // secondary so it does not compete with Save (P10-A UX-P9-2).
              variant="secondary"
              disabled={!canModerate}
              data-moderate={proposal.blocked ? "unblock" : "block"}
              aria-label={`${proposal.blocked ? "Unblock" : "Block"} ${proposal.guest ? "guest" : "contributor"}`}
              icon={
                proposal.blocked ? (
                  <Undo2 size={16} strokeWidth={1.9} aria-hidden="true" />
                ) : (
                  <Ban size={16} strokeWidth={1.9} aria-hidden="true" />
                )
              }
              onClick={() =>
                mod.open(
                  (proposal.blocked ? moderation.unblock : moderation.block)(
                    requestId,
                    proposal,
                  ),
                  authority,
                )
              }
            >
              {proposal.blocked ? "Unblock" : "Block"}
            </Button>
            {savable && (
              <Button
                variant="primary"
                disabled={!canModerate}
                data-save={
                  proposal.savedRevision === proposal.revision
                    ? "again"
                    : "save"
                }
                icon={<Save size={16} strokeWidth={1.9} aria-hidden="true" />}
                onClick={() =>
                  liveTarget &&
                  envelope &&
                  setSaving({
                    target: liveTarget,
                    teamName: envelope.team.name,
                    guidanceSteps:
                      envelope.guidance?.phases.reduce(
                        (n, phase) => n + phase.steps.length,
                        0,
                      ) ?? 0,
                    videos: envelope.videos?.length ?? 0,
                  })
                }
              >
                {proposal.savedRevision === proposal.revision
                  ? "Save again"
                  : "Save to my teams"}
              </Button>
            )}
          </div>
        </div>
      </div>
      {mod.dialog}
      {saving && (
        <SaveDialog
          subject={saving}
          onClose={() => setSaving(null)}
          onRead={mod.refresh}
        />
      )}
    </ReaderShell>
  );
}

function ReaderShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="ef-letter mx-auto flex w-full max-w-[1000px] flex-col gap-4 px-4 pt-5 md:px-6 lg:px-8">
      {children}
    </div>
  );
}

/** Why a moderation is not offered right now, and how to get it back. */
function AuthorityNotice({
  authority,
  onRefresh,
}: {
  authority: Exclude<Authority, { ready: true }>;
  onRefresh: () => void;
}) {
  if (authority.reason === "loading" || authority.reason === "checking")
    return (
      <p
        role="status"
        data-authority={authority.reason}
        className="font-sans text-[13px] text-text-3"
      >
        Checking for the latest version…
      </p>
    );
  return (
    <InlineNotice
      tone="warning"
      title={
        authority.reason === "failed"
          ? "This may not be the latest version"
          : "This view is out of date"
      }
      actions={<Button onClick={onRefresh}>Read it again</Button>}
    >
      <span data-authority={authority.reason}>
        {authority.reason === "failed"
          ? "The last check did not get through, so this is what was read before. Hiding and blocking wait for a successful read."
          : "Parts of this screen were read at different moments. Hiding and blocking wait until they are read again together."}
      </span>
    </InlineNotice>
  );
}
