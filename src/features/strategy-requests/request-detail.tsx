"use client";

import { useEffect, useState } from "react";
import { z } from "zod";
import {
  ArrowLeft,
  Clock,
  Eye,
  Lock,
  Pencil,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { Dialog } from "../../components/dialog";
import { Button } from "../../components/ui/button";
import { SealedRegion } from "../../components/ui/skeleton";
import { InlineNotice } from "../../components/ui/feedback";
import { readGuestCollection } from "../collection/store";
import type { previewResponseSchema, requestDetailSchema } from "./api";
import {
  StrategyError,
  strategyMessage,
  uncertainMessage,
  useStrategyRequestDetail,
  type useStrategyRequests,
} from "./client";
import {
  daysLeft,
  disclosureSummary,
  durationChoices,
  endsOn,
  shortDate,
  statusLine,
} from "./format";
import { ChoiceGroup, Field } from "./inputs";
import { limits, requestDurationDays } from "./limits";
import {
  Card,
  Chip,
  DisclosureSwitch,
  FieldLabel,
  GuestsSwitch,
  HeldNotice,
  LinkField,
  SheetBody,
  SheetFooter,
  StatePill,
} from "./pieces";
import { SnapshotInspector, useRequestsCatalog } from "./snapshot-view";
import {
  CharactersChoice,
  TeamChoice,
  useMyTeams,
  type TeamPick,
} from "./team-choice";
import { videosSchema } from "./video";
import { verdictNotice, type Verdict } from "./reconcile";
import { Confirm } from "./confirm";
import { BlockedContributors, ProposalList } from "./request-review";
import {
  extendMovesForward,
  refreshOperation,
  reopenNeedsDuration,
} from "./commands";

type Api = ReturnType<typeof useStrategyRequests>;
type Detail = z.infer<typeof requestDetailSchema>;
type Reviewed = z.infer<typeof previewResponseSchema>;
type Duration = (typeof requestDurationDays)[number];
type EditMetadata = Extract<
  Parameters<Api["run"]>[2],
  { kind: "edit" }
>["metadata"];

/**
 * What a request says today, re-sent unchanged with whatever is being edited. The videos are parsed first: a stored value
 * is never trusted just because it came back from the server.
 */
function metadataOf(detail: Detail): EditMetadata {
  const videos = videosSchema.safeParse(detail.videos);
  return {
    title: detail.title,
    description: detail.description,
    ...(detail.constraints.length ? { constraints: detail.constraints } : {}),
    ...(videos.success && videos.data.length ? { videos: videos.data } : {}),
  };
}
type Source = "cloud" | "guest-published";
/** What an open dialog was opened against. Never re-read while it is open. */
type Expected = {
  revision: number;
  snapshotVersion: number;
  linkGeneration: number;
  generation: string;
};
type Sheet =
  | "edit"
  | "inspect"
  | "refresh"
  | "close"
  | "reopen"
  | "extend"
  | "replace"
  | "delete"
  | null;

export function RequestDetail({
  api,
  account,
  cloudTeams,
  requestId,
  source,
  onBack,
  onOpenProposal,
}: {
  api: Api;
  account: string;
  /** Cloud teams are switched on, so they can be attached. */
  cloudTeams: boolean;
  requestId: string;
  source: Source;
  onBack: () => void;
  onOpenProposal: (proposalId: string) => void;
}) {
  const { detail, status, error, stale } = useStrategyRequestDetail(
    account,
    requestId,
    true,
  );
  const catalog = useRequestsCatalog();
  const [sheet, setSheet] = useState<Sheet>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [reconcile, setReconcile] = useState<string>();
  /** What reloading established about the last unresolved change. */
  const [settled, setSettled] = useState<Verdict>();
  // The state the owner is actually acting on, captured when the dialog opens.
  // Commands carry these numbers, so a background refetch can never move the
  // revision, the snapshot version or the recovery generation underneath an
  // open draft or confirmation.
  const [expected, setExpected] = useState<Expected | null>(null);

  const [held, setHeld] = useState<{ generation: number; url: string } | null>(
    null,
  );
  const [linkIssue, setLinkIssue] = useState<string>();
  const generation = detail?.linkGeneration;

  // The owner's own current link, read through the owner-only action. It is
  // held in memory for this view only and never written to storage, and it is
  // read again whenever the link generation moves, so a replaced link is never
  // left on screen.
  useEffect(() => {
    if (status !== "ready" || generation === undefined) return;
    let live = true;
    api
      .link(requestId)
      .then((result) => {
        if (!live) return;
        setHeld({ generation: result.linkGeneration, url: result.url });
        setLinkIssue(undefined);
      })
      .catch((caught: unknown) => {
        if (!live) return;
        setLinkIssue(
          caught instanceof StrategyError
            ? strategyMessage(caught.code)
            : "The link could not be read just now.",
        );
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestId, status, generation]);
  /** Only a link issued for the generation now on screen is shown. */
  const link = held && held.generation === generation ? held.url : null;

  if (status === "loading")
    return (
      <Shell onBack={onBack}>
        <SealedRegion
          message="Loading this request…"
          className="min-h-[min(46vh,340px)]"
        />
      </Shell>
    );
  if (!detail)
    return (
      <Shell onBack={onBack}>
        <InlineNotice tone="error" title="This request is not available">
          {error
            ? strategyMessage(error.code)
            : "It may have been deleted, or it belongs to another account."}
        </InlineNotice>
      </Shell>
    );

  const closed = detail.status !== "open";
  const current = detail;
  const close = () => {
    setSheet(null);
    setExpected(null);
    setFailure(undefined);
    setBusy(false);
  };
  /**
   * Reads the current state before releasing an unresolved command. A read that
   * does not get through changes nothing: the command stays held, and the owner
   * is told why, rather than being left to assume it was undone.
   */
  const reload = async () => {
    setBusy(true);
    setFailure(undefined);
    const outcome = await api.discard();
    setBusy(false);
    if (outcome.status === "failed") setFailure(outcome.message);
    if (outcome.status === "reconciled") setSettled(outcome.verdict);
  };
  const openSheet = (next: Exclude<Sheet, null>) => {
    if (!api.overview) return;
    setExpected({
      revision: current.revision,
      snapshotVersion: current.snapshotVersion,
      linkGeneration: current.linkGeneration,
      generation: api.overview.generation,
    });
    setFailure(undefined);
    setReconcile(undefined);
    setSheet(next);
  };
  // Nothing is resubmitted against a newer revision: the owner is told what
  // moved and reopens the action against the state now on screen.
  const conflict =
    expected &&
    (current.revision !== expected.revision ||
      current.snapshotVersion !== expected.snapshotVersion ||
      current.linkGeneration !== expected.linkGeneration ||
      api.overview?.generation !== expected.generation)
      ? "It changed somewhere else while this was open. Close this, look at the current version, and choose again."
      : undefined;
  const intentFor = (kind: string) => `${kind}:${requestId}`;
  const heldFor = (kind: string) =>
    api.work?.phase === "uncertain" && api.work.intent === intentFor(kind);

  /**
   * Runs one lifecycle command under its workflow's identity. A repeat of the
   * same confirmation replays; a refusal that retires the review closes the
   * dialog so the owner reconciles against the current state instead of
   * resubmitting an old draft.
   */
  const command = async (
    kind: string,
    operation: Parameters<Api["run"]>[2],
    description: string,
    after?: () => void,
  ) => {
    if (!expected) return;
    setBusy(true);
    setFailure(undefined);
    const outcome = await api.run(
      intentFor(kind),
      expected.generation,
      operation,
      description,
    );
    setBusy(false);
    if (outcome.status === "ok") {
      setNotice(`${description} done.`);
      close();
      after?.();
      return;
    }
    // Already on its way: this click starts nothing.
    if (outcome.status === "busy") return;
    if (outcome.status === "rejected" && outcome.review) {
      close();
      setReconcile(outcome.message);
      return;
    }
    setFailure(outcome.message);
  };

  /** One switch, acted on at once: there is nothing to review, and pressing it again undoes it. */
  const acceptGuests = async (next: boolean) => {
    if (!api.overview) return;
    setBusy(true);
    setNotice(undefined);
    setReconcile(undefined);
    const outcome = await api.run(
      intentFor("edit"),
      api.overview.generation,
      {
        kind: "edit",
        requestId,
        expectedRevision: current.revision,
        metadata: { ...metadataOf(current), acceptGuests: next },
      },
      "Saving who can send you teams",
    );
    setBusy(false);
    if (outcome.status === "ok")
      setNotice(
        next
          ? "Anyone with the link can send you a team now."
          : "Only people who sign in can send you teams now. The ones you have stay here.",
      );
    if (outcome.status === "rejected") setReconcile(outcome.message);
  };

  return (
    <Shell onBack={onBack}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className="font-sans text-[12px] font-semibold uppercase tracking-[0.14em] text-gold-ink">
            Request
          </span>
          <h1
            tabIndex={-1}
            className="font-serif text-[26px] leading-[1.2] text-text [overflow-wrap:anywhere]"
          >
            {detail.title}
          </h1>
          <p className="font-sans text-[14px] text-text-2">
            {statusLine(detail.status, detail.expiresAt)}
          </p>
        </div>
        <StatePill status={detail.status} />
      </div>

      {notice && (
        <InlineNotice tone="success" onDismiss={() => setNotice(undefined)}>
          {notice}
        </InlineNotice>
      )}
      {reconcile && (
        <InlineNotice
          tone="warning"
          title="Nothing was changed"
          onDismiss={() => setReconcile(undefined)}
        >
          {reconcile}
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
      {stale && (
        <InlineNotice tone="warning" title="This may not be the latest version">
          The last check did not reach EdenForge, so what you see is the last
          copy that did. Nothing has been changed.
        </InlineNotice>
      )}
      {api.work?.phase === "uncertain" && (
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
          {!sheet && failure && (
            <span className="mt-2 block" data-settle-message>
              {failure}
            </span>
          )}
        </InlineNotice>
      )}
      {detail.status === "closed" && (
        <InlineNotice tone="info" title="This request is closed">
          Visitors with the link see a short closed notice, not your characters
          or videos. Everything already received stays here. Reopen it to accept
          proposals again
          {reopenNeedsDuration(detail.expiresAt)
            ? "; its end date has passed, so reopening asks you for a new one."
            : "."}
        </InlineNotice>
      )}
      {detail.status === "expired" && (
        <InlineNotice tone="warning" title="This request expired">
          It behaves like a closed request. Extend the end date to open it
          again.
        </InlineNotice>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex min-w-0 flex-col gap-5">
          <ProposalList
            account={account}
            requestId={requestId}
            total={detail.proposals}
            unread={detail.unread}
            onOpen={onOpenProposal}
          />

          <section className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-serif text-[20px] text-text">
                The challenge
              </h2>
              {!closed && (
                <Button
                  variant="tertiary"
                  icon={
                    <Pencil size={15} strokeWidth={1.9} aria-hidden="true" />
                  }
                  onClick={() => openSheet("edit")}
                >
                  Edit
                </Button>
              )}
            </div>
            <p className="whitespace-pre-wrap font-sans text-[15px] leading-[1.7] text-text-2 [overflow-wrap:anywhere]">
              {detail.description}
            </p>
            {detail.constraints.length > 0 && (
              <ul className="list-disc pl-5 font-sans text-[14.5px] leading-[1.7] text-text-2">
                {detail.constraints.map((line) => (
                  <li key={line} className="[overflow-wrap:anywhere]">
                    {line}
                  </li>
                ))}
              </ul>
            )}
            {detail.videos.length > 0 && (
              <p className="font-sans text-[13px] text-text-3">
                {detail.videos.length}{" "}
                {detail.videos.length === 1 ? "video" : "videos"} attached.
              </p>
            )}
          </section>
        </div>

        <aside className="flex min-w-0 flex-col gap-4">
          {!closed && (
            <Card>
              <GuestsSwitch
                checked={detail.acceptGuests}
                disabled={busy || api.busy || api.work?.phase === "uncertain"}
                onChange={(next) => void acceptGuests(next)}
              />
            </Card>
          )}
          <BlockedContributors
            api={api}
            account={account}
            requestId={requestId}
          />
          <Card>
            <FieldLabel>Request link</FieldLabel>
            {closed && (
              <p className="font-sans text-[13px] text-text-2">
                The link opens a short “{detail.status}” notice. Replacing it
                still retires the current address.
              </p>
            )}
            {link ? (
              <LinkField
                url={link}
                title={detail.title}
                onMessage={setNotice}
              />
            ) : linkIssue ? (
              <InlineNotice tone="warning">{linkIssue}</InlineNotice>
            ) : (
              <p role="status" className="font-sans text-[13px] text-text-3">
                Reading the current link…
              </p>
            )}
            {!detail.keyVersionAvailable && (
              <InlineNotice tone="warning" title="This link cannot be copied">
                The key this link was issued under has left the keyring.
                Visitors who already have it still reach the request. Replace
                the link to get one you can share again.
              </InlineNotice>
            )}
            <Button
              icon={
                <RefreshCw size={15} strokeWidth={1.9} aria-hidden="true" />
              }
              onClick={() => openSheet("replace")}
            >
              Replace link
            </Button>
          </Card>

          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <FieldLabel>Shared collection</FieldLabel>
              <Chip>v{detail.snapshotVersion} current</Chip>
            </div>
            <p className="font-sans text-[13px] text-text-2">
              {disclosureSummary(detail.snapshot)}
            </p>
            <p className="font-sans text-[12.5px] text-text-3">
              Refreshed {shortDate(detail.snapshotRefreshedAt)}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                icon={<Eye size={15} strokeWidth={1.9} aria-hidden="true" />}
                onClick={() => openSheet("inspect")}
              >
                Inspect
              </Button>
              {!closed && (
                <Button
                  icon={
                    <RefreshCw size={15} strokeWidth={1.9} aria-hidden="true" />
                  }
                  onClick={() => openSheet("refresh")}
                >
                  Refresh
                </Button>
              )}
            </div>
            <ul
              aria-label="Snapshot versions"
              className="flex flex-col gap-1 font-sans text-[13px] text-text-2"
            >
              {[...detail.snapshotHistory]
                .sort((a, b) => b.version - a.version)
                .map((entry) => (
                  <li key={entry.version} className="flex flex-wrap gap-x-1.5">
                    <strong className="font-semibold text-text">
                      v{entry.version}
                    </strong>
                    <span>· {shortDate(entry.at)}</span>
                    <span>
                      · {entry.forms} {entry.forms === 1 ? "form" : "forms"}
                    </span>
                    {entry.version === detail.snapshotVersion && (
                      <span>· current</span>
                    )}
                  </li>
                ))}
            </ul>
          </Card>

          <Card>
            <FieldLabel>Manage</FieldLabel>
            {detail.status === "open" ? (
              <Button
                icon={<Lock size={15} strokeWidth={1.9} aria-hidden="true" />}
                onClick={() => openSheet("close")}
              >
                Close request
              </Button>
            ) : detail.status === "closed" ? (
              <Button onClick={() => openSheet("reopen")}>
                Reopen request
              </Button>
            ) : null}
            <Button
              icon={<Clock size={15} strokeWidth={1.9} aria-hidden="true" />}
              onClick={() => openSheet("extend")}
            >
              {detail.status === "expired"
                ? "Extend to reopen"
                : "Change end date"}
            </Button>
            <Button
              variant="tertiary"
              className="text-error"
              icon={<Trash2 size={15} strokeWidth={1.9} aria-hidden="true" />}
              onClick={() => openSheet("delete")}
            >
              Delete request
            </Button>
          </Card>
        </aside>
      </div>

      {sheet === "inspect" && (
        <Dialog
          title={`What visitors see · v${detail.snapshotVersion}`}
          placement="sheet"
          onClose={close}
        >
          <SheetBody>
            <SnapshotInspector
              snapshot={detail.snapshot}
              catalog={catalog.data}
              catalogFailed={catalog.failed}
              version={detail.snapshotVersion}
            />
          </SheetBody>
          <SheetFooter>
            <Button onClick={close}>Close</Button>
          </SheetFooter>
        </Dialog>
      )}

      {sheet === "edit" && expected && (
        <EditSheet
          detail={detail}
          busy={busy || api.busy}
          failure={failure}
          conflict={conflict}
          held={heldFor("edit")}
          onDiscard={() => void reload()}
          onClose={close}
          onSave={(metadata) =>
            void command(
              "edit",
              {
                kind: "edit",
                requestId,
                expectedRevision: expected.revision,
                metadata,
              },
              "Saving the changes",
            )
          }
        />
      )}

      {sheet === "refresh" && expected && (
        <RefreshSheet
          account={account}
          cloudTeams={cloudTeams}
          api={api}
          detail={detail}
          expected={expected}
          conflict={conflict}
          catalog={catalog}
          source={source}
          onReconcile={(message) => {
            close();
            setReconcile(message);
          }}
          onClose={close}
        />
      )}

      {sheet === "close" && expected && (
        <Confirm
          title="Close this request?"
          confirmLabel="Close request"
          busy={busy || api.busy}
          failure={failure}
          conflict={conflict}
          held={heldFor("close")}
          onDiscard={() => void reload()}
          onClose={close}
          onConfirm={() =>
            void command(
              "close",
              { kind: "close", requestId, expectedRevision: expected.revision },
              "Closing the request",
            )
          }
        >
          <p>
            Visitors will see a short closed notice, not your characters or
            videos, and nobody can send or edit proposals. Everything already
            received stays here. You can reopen it before it expires.
          </p>
        </Confirm>
      )}

      {sheet === "reopen" && expected && (
        <ReopenSheet
          detail={detail}
          busy={busy || api.busy}
          failure={failure}
          conflict={conflict}
          held={heldFor("reopen")}
          onDiscard={() => void reload()}
          onClose={close}
          onConfirm={(days) =>
            void command(
              "reopen",
              {
                kind: "reopen",
                requestId,
                expectedRevision: expected.revision,
                ...(days === null ? {} : { expiresInDays: days }),
              },
              "Reopening the request",
            )
          }
        />
      )}

      {sheet === "extend" && expected && (
        <ExtendSheet
          detail={detail}
          busy={busy || api.busy}
          failure={failure}
          conflict={conflict}
          held={heldFor("extend")}
          onDiscard={() => void reload()}
          onClose={close}
          onConfirm={(days) =>
            void command(
              "extend",
              {
                kind: "extend",
                requestId,
                expectedRevision: expected.revision,
                expiresInDays: days,
              },
              "Changing the end date",
            )
          }
        />
      )}

      {sheet === "replace" && expected && (
        <Confirm
          title="Replace the link?"
          confirmLabel="Replace link"
          busy={busy || api.busy}
          failure={failure}
          conflict={conflict}
          held={heldFor("replace")}
          onDiscard={() => void reload()}
          onClose={close}
          onConfirm={() =>
            void command(
              "replace",
              {
                kind: "replace",
                requestId,
                expectedRevision: expected.revision,
                expectedLinkGeneration: expected.linkGeneration,
              },
              "Replacing the link",
            )
          }
        >
          <p>
            The current address stops working. Anyone who opens it is told the
            request is no longer available — not that it closed — and you get a
            new link to share instead.
          </p>
          <p>
            The request itself is untouched: it keeps its status, its snapshot
            and its proposals, and contributors can still edit theirs.
          </p>
          <p className="text-text-3">
            Use this if the link reached people you did not intend.
          </p>
        </Confirm>
      )}

      {sheet === "delete" && expected && (
        <Confirm
          title="Delete this request?"
          confirmLabel="Delete request"
          destructive
          busy={busy || api.busy}
          failure={failure}
          conflict={conflict}
          held={heldFor("delete")}
          onDiscard={() => void reload()}
          onClose={close}
          onConfirm={() =>
            void command(
              "delete",
              {
                kind: "delete",
                requestId,
                expectedRevision: expected.revision,
              },
              "Deleting the request",
              onBack,
            )
          }
        >
          <p>
            This removes the request, its snapshots and all {detail.proposals}{" "}
            {detail.proposals === 1 ? "proposal" : "proposals"}. Contributors
            will see that it is unavailable. Teams you already saved stay yours.
          </p>
          <p className="font-semibold text-error">This cannot be undone.</p>
        </Confirm>
      )}
    </Shell>
  );
}

function Shell({
  onBack,
  children,
}: {
  onBack: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="ef-letter mx-auto flex w-full max-w-[1180px] flex-col gap-5 px-4 py-5 md:px-6 lg:px-8">
      <div>
        <Button
          variant="tertiary"
          className="-ml-2 px-2"
          icon={<ArrowLeft size={16} strokeWidth={1.9} aria-hidden="true" />}
          onClick={onBack}
        >
          Requests
        </Button>
      </div>
      {children}
    </div>
  );
}

function EditSheet({
  detail,
  busy,
  failure,
  conflict,
  held,
  onDiscard,
  onClose,
  onSave,
}: {
  detail: Detail;
  busy: boolean;
  failure?: string;
  conflict?: string;
  held?: boolean;
  onDiscard: () => void;
  onClose: () => void;
  onSave: (metadata: EditMetadata) => void;
}) {
  const [title, setTitle] = useState(detail.title);
  const [description, setDescription] = useState(detail.description);
  const [constraints, setConstraints] = useState(detail.constraints.join("\n"));
  const lines = constraints
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const valid = !!title.trim() && !!description.trim();
  const { videos } = metadataOf(detail);
  return (
    <Dialog
      title="Edit the request"
      placement="sheet"
      closeDisabled={busy}
      onClose={onClose}
    >
      <SheetBody>
        {conflict && (
          <InlineNotice tone="warning" title="This request has changed">
            {conflict} Your draft here has not been sent.
          </InlineNotice>
        )}
        {held && (
          <HeldNotice>
            Retry the same attempt, or reload the current state.
          </HeldNotice>
        )}
        <Field
          label="Challenge"
          value={title}
          onChange={setTitle}
          maxLength={limits.title}
          error={
            title.trim()
              ? undefined
              : "Name the challenge so contributors know what to plan for."
          }
        />
        <Field
          label="What is going wrong?"
          value={description}
          onChange={setDescription}
          rows={5}
          maxLength={limits.description}
          error={
            description.trim()
              ? undefined
              : "Describe what is going wrong, so a proposal can answer it."
          }
        />
        <Field
          label="Constraints"
          optional
          value={constraints}
          onChange={setConstraints}
          rows={3}
          hint={`One per line · up to ${limits.constraints}`}
        />
        <p className="font-sans text-[13px] text-text-3">
          Editing the text never changes the shared snapshot. Refresh the
          snapshot separately when your collection changes.
        </p>
      </SheetBody>
      <SheetFooter
        failure={held && failure === uncertainMessage ? undefined : failure}
      >
        <Button onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        {held && (
          <Button onClick={onDiscard} disabled={busy}>
            Reload the current state
          </Button>
        )}
        <Button
          variant="primary"
          loading={busy}
          disabled={!valid || !!conflict}
          onClick={() =>
            onSave({
              title: title.trim(),
              description: description.trim(),
              ...(lines.length ? { constraints: lines } : {}),
              // The stored references are re-sent unchanged; this screen does
              // not edit them.
              ...(videos ? { videos } : {}),
            })
          }
        >
          {held ? "Retry the same attempt" : "Save changes"}
        </Button>
      </SheetFooter>
    </Dialog>
  );
}

/**
 * Reopening is a command about a *closed* request. P3 restores its stored end
 * date when that date is still ahead, and refuses the command outright when it
 * has passed, so a new duration is collected in exactly that case.
 */
function ReopenSheet({
  detail,
  busy,
  failure,
  conflict,
  held,
  onDiscard,
  onClose,
  onConfirm,
}: {
  detail: Detail;
  busy: boolean;
  failure?: string;
  conflict?: string;
  held?: boolean;
  onDiscard: () => void;
  onClose: () => void;
  /** `null` keeps the stored end date; a number sets a new one. */
  onConfirm: (days: Duration | null) => void;
}) {
  const needsDuration = reopenNeedsDuration(detail.expiresAt);
  const forward = requestDurationDays.filter((days) =>
    extendMovesForward(days, detail.expiresAt),
  );
  const [choice, setChoice] = useState<number | null>(needsDuration ? null : 0);
  const options = [
    ...(needsDuration
      ? []
      : [{ value: 0, label: `Keep ${shortDate(detail.expiresAt)}` }]),
    ...forward.map((days) => ({
      value: days,
      label: `${days} days`,
      hint: endsOn(days),
    })),
  ];
  return (
    <Dialog title="Reopen this request?" closeDisabled={busy} onClose={onClose}>
      <div className="flex flex-col gap-4 font-sans text-[14.5px] text-text-2">
        {conflict && (
          <InlineNotice tone="warning" title="This request has changed">
            {conflict}
          </InlineNotice>
        )}
        {held && (
          <InlineNotice
            tone="warning"
            title="The outcome of your last attempt is unknown"
            live={false}
          >
            Retry the same attempt, or reload the current state.
          </InlineNotice>
        )}
        {failure && <InlineNotice tone="error">{failure}</InlineNotice>}
        {needsDuration ? (
          <p>
            The link works again and contributors can send proposals. This
            request&rsquo;s end date, {shortDate(detail.expiresAt)}, has already
            passed, so choose a new one.
          </p>
        ) : (
          <p>
            The link works again and contributors can send proposals. Keep the
            end date it already has, or give it a later one. An end date cannot
            be brought forward.
          </p>
        )}
        <ChoiceGroup
          label="End date"
          value={choice}
          options={options}
          onChange={setChoice}
          disabled={busy}
        />
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        {held && (
          <Button onClick={onDiscard} disabled={busy}>
            Reload the current state
          </Button>
        )}
        <Button
          variant="primary"
          loading={busy}
          disabled={choice === null || !!conflict}
          onClick={() =>
            choice !== null &&
            onConfirm(choice === 0 ? null : (choice as Duration))
          }
        >
          {held ? "Retry the same attempt" : "Reopen request"}
        </Button>
      </div>
    </Dialog>
  );
}

/**
 * Extending moves the end date forward. P3 refuses a date that is not later
 * than the current one, so a duration that would not move it is never offered.
 * On an expired request — one still open, whose date has passed — a longer date
 * makes it reachable again; on a closed one it changes the date and nothing
 * else, which is said plainly rather than described as reopening it.
 */
function ExtendSheet({
  detail,
  busy,
  failure,
  conflict,
  held,
  onDiscard,
  onClose,
  onConfirm,
}: {
  detail: Detail;
  busy: boolean;
  failure?: string;
  conflict?: string;
  held?: boolean;
  onDiscard: () => void;
  onClose: () => void;
  onConfirm: (days: Duration) => void;
}) {
  const [days, setDays] = useState<Duration | null>(null);
  const forward = durationChoices.filter((choice) =>
    extendMovesForward(choice.value, detail.expiresAt),
  );
  return (
    <Dialog
      title={
        detail.status === "expired" ? "Extend to reopen" : "Change the end date"
      }
      closeDisabled={busy}
      onClose={onClose}
    >
      <div className="flex flex-col gap-4 font-sans text-[14.5px] text-text-2">
        {conflict && (
          <InlineNotice tone="warning" title="This request has changed">
            {conflict}
          </InlineNotice>
        )}
        {held && (
          <InlineNotice
            tone="warning"
            title="The outcome of your last attempt is unknown"
            live={false}
          >
            Retry the same attempt, or reload the current state.
          </InlineNotice>
        )}
        {failure && <InlineNotice tone="error">{failure}</InlineNotice>}
        <p>
          Choose a new end date counted from today.
          {detail.status === "expired" &&
            " The request becomes reachable again straight away."}
          {detail.status === "closed" &&
            " This does not reopen the request: it stays closed until you reopen it."}{" "}
          An end date cannot be brought forward.
        </p>
        {forward.length === 0 ? (
          <InlineNotice tone="info" live={false}>
            This request already ends as far ahead as EdenForge allows, so there
            is no later date to move it to yet.
          </InlineNotice>
        ) : (
          <ChoiceGroup
            label="New end date"
            value={days}
            options={forward.map((choice) => ({
              ...choice,
              hint: endsOn(choice.value),
            }))}
            onChange={setDays}
            disabled={busy}
          />
        )}
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        {held && (
          <Button onClick={onDiscard} disabled={busy}>
            Reload the current state
          </Button>
        )}
        <Button
          variant="primary"
          loading={busy}
          disabled={days === null || !!conflict}
          onClick={() => days !== null && onConfirm(days)}
        >
          {held ? "Retry the same attempt" : "Apply"}
        </Button>
      </div>
    </Dialog>
  );
}

/**
 * A refresh is reviewed before it is published: the server builds v+1, the
 * owner looks at exactly that, and confirmation commits that same snapshot.
 */
function RefreshSheet({
  api,
  account,
  cloudTeams,
  detail,
  expected,
  conflict,
  catalog,
  source,
  onReconcile,
  onClose,
}: {
  api: Api;
  account: string;
  cloudTeams: boolean;
  detail: Detail;
  expected: Expected;
  conflict?: string;
  catalog: ReturnType<typeof useRequestsCatalog>;
  source: Source;
  onReconcile: (message: string) => void;
  onClose: () => void;
}) {
  const [disclosure, setDisclosure] = useState(detail.snapshot.disclosure);
  const teams = useMyTeams(account, cloudTeams);
  const [pick, setTeam] = useState<TeamPick>(
    detail.snapshot.team ? "keep" : "",
  );
  const team = teams.current(pick);
  const [characters, setCharacters] = useState(
    detail.snapshot.characters ?? null,
  );
  const [reviewed, setReviewed] = useState<Reviewed | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();

  const build = async () => {
    const problem = teams.problem(team);
    setFailure(problem);
    if (problem) return;
    setBusy(true);
    try {
      const collection =
        source === "guest-published"
          ? readGuestCollection(window.localStorage)
          : undefined;
      setReviewed(
        await api.preview({
          kind: "refresh",
          requestId: detail.id,
          source,
          disclosure,
          expectedSnapshotVersion: expected.snapshotVersion,
          team: teams.read(team),
          ...(characters ? { characters } : {}),
          ...(collection ? { collection } : {}),
        }),
      );
    } catch (error) {
      setFailure(
        error instanceof StrategyError
          ? strategyMessage(error.code)
          : "The new snapshot could not be built. Try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  const intent = `refresh:${detail.id}`;
  const held = api.work?.phase === "uncertain" && api.work.intent === intent;

  const reloadHeld = async () => {
    setBusy(true);
    setFailure(undefined);
    const outcome = await api.discard();
    setBusy(false);
    if (outcome.status === "failed") setFailure(outcome.message);
  };

  const publish = async () => {
    if (!reviewed) return;
    setBusy(true);
    setFailure(undefined);
    const outcome = await api.run(
      intent,
      // The generation and the versions the owner reviewed against, not
      // whatever a background read has since put in the cache.
      expected.generation,
      refreshOperation(reviewed, {
        expectedRevision: expected.revision,
        expectedSnapshotVersion: expected.snapshotVersion,
      }),
      "Publishing the new snapshot",
    );
    setBusy(false);
    // A first attempt and a replay both end the same way: the dialog closes and
    // the request is read back.
    if (outcome.status === "ok") {
      onClose();
      return;
    }
    if (outcome.status === "busy") return;
    if (outcome.status === "rejected" && outcome.review) {
      // The snapshot or the revision moved: the reviewed copy is retired and
      // the owner builds a new one against the current state.
      setReviewed(null);
      onReconcile(outcome.message);
      return;
    }
    setFailure(outcome.message);
  };

  return (
    <Dialog
      title={`Refresh the shared collection`}
      placement="sheet"
      closeDisabled={busy}
      onClose={onClose}
    >
      <p className="flex-none px-[18px] pb-2 font-sans text-[13px] text-text-2">
        Snapshot v{expected.snapshotVersion} → v{expected.snapshotVersion + 1}
      </p>
      <SheetBody>
        {conflict && (
          <InlineNotice tone="warning" title="This request has changed">
            {conflict} Nothing here has been published.
          </InlineNotice>
        )}
        {held && (
          <HeldNotice>
            Retry the same attempt — the server answers with the original result
            rather than publishing a second version — or reload the current
            state.
          </HeldNotice>
        )}
        {reviewed ? (
          <>
            <InlineNotice tone="info" live={false}>
              Proposals already received keep their content and stay marked with
              the snapshot they were built on.
            </InlineNotice>
            <SnapshotInspector
              snapshot={reviewed.snapshot}
              catalog={catalog.data}
              catalogFailed={catalog.failed}
              version={reviewed.snapshotVersion}
            />
          </>
        ) : (
          <>
            <FieldLabel>Share in v{expected.snapshotVersion + 1}</FieldLabel>
            <DisclosureSwitch
              checked={disclosure.stellar}
              onChange={(next) =>
                setDisclosure({ ...disclosure, stellar: next })
              }
              label="Stellar Awakening"
              description="Off shows “Awakening unknown”."
            />
            <DisclosureSwitch
              checked={disclosure.rarity}
              onChange={(next) =>
                setDisclosure({ ...disclosure, rarity: next })
              }
              label="Rarity"
              description="Off shows “Rarity unknown”."
            />
            <DisclosureSwitch
              checked={disclosure.points}
              onChange={(next) =>
                setDisclosure({ ...disclosure, points: next })
              }
              label="Light and Shadow points"
              description="Off shows no points at all."
            />
            <TeamChoice
              teams={teams}
              value={team}
              onChange={setTeam}
              published={detail.snapshot.team?.name}
            />
            <CharactersChoice value={characters} onChange={setCharacters} />
            <InlineNotice tone="warning" live={false}>
              Older versions leave EdenForge, but anyone who already opened the
              link may have seen or copied them.
            </InlineNotice>
          </>
        )}
      </SheetBody>
      <SheetFooter
        failure={held && failure === uncertainMessage ? undefined : failure}
      >
        {reviewed ? (
          <>
            <Button onClick={() => setReviewed(null)} disabled={busy}>
              Change what is shared
            </Button>
            {held && (
              <Button
                onClick={() => void reloadHeld()}
                disabled={busy || api.busy}
              >
                Reload the current state
              </Button>
            )}
            <Button
              variant="primary"
              loading={busy}
              disabled={!!conflict}
              onClick={() => void publish()}
            >
              {held
                ? "Retry the same attempt"
                : `Confirm and publish v${reviewed.snapshotVersion}`}
            </Button>
          </>
        ) : (
          <>
            <Button onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={busy}
              onClick={() => void build()}
            >
              Build the new snapshot
            </Button>
          </>
        )}
      </SheetFooter>
    </Dialog>
  );
}
