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
import { InlineNotice } from "../../components/ui/feedback";
import { readGuestCollection } from "../collection/store";
import type { previewResponseSchema, requestDetailSchema } from "./api";
import {
  StrategyError,
  strategyMessage,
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
  LinkField,
  SheetBody,
  SheetFooter,
  StatePill,
} from "./pieces";
import { SnapshotInspector, useRequestsCatalog } from "./snapshot-view";
import { videosSchema } from "./video";
import { refreshOperation } from "./commands";

type Api = ReturnType<typeof useStrategyRequests>;
type Detail = z.infer<typeof requestDetailSchema>;
type Reviewed = z.infer<typeof previewResponseSchema>;
type Duration = (typeof requestDurationDays)[number];
type EditMetadata = Extract<
  Parameters<Api["run"]>[1],
  { kind: "edit" }
>["metadata"];
type Source = "cloud" | "guest-published";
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

/** A plain confirmation, with the consequence stated before the action. */
function Confirm({
  title,
  confirmLabel,
  destructive,
  busy,
  failure,
  onConfirm,
  onClose,
  children,
}: {
  title: string;
  confirmLabel: string;
  destructive?: boolean;
  busy: boolean;
  failure?: string;
  onConfirm: () => void;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <Dialog title={title} serif={false} closeDisabled={busy} onClose={onClose}>
      <div className="flex flex-col gap-3 font-sans text-[14.5px] text-text-2">
        {failure && <InlineNotice tone="error">{failure}</InlineNotice>}
        {children}
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button
          variant={destructive ? "destructive" : "primary"}
          loading={busy}
          onClick={onConfirm}
        >
          {confirmLabel}
        </Button>
      </div>
    </Dialog>
  );
}

export function RequestDetail({
  api,
  account,
  requestId,
  source,
  onBack,
}: {
  api: Api;
  account: string;
  requestId: string;
  source: Source;
  onBack: () => void;
}) {
  const { detail, status, error } = useStrategyRequestDetail(
    account,
    requestId,
    true,
  );
  const catalog = useRequestsCatalog();
  const [sheet, setSheet] = useState<Sheet>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [notice, setNotice] = useState<string>();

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
        <p role="status" className="font-sans text-text-2">
          Loading this request…
        </p>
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
  const close = () => {
    setSheet(null);
    setFailure(undefined);
    setBusy(false);
  };

  /** Runs one lifecycle command and keeps the dialog open on a refusal. */
  const command = async (
    operation: Parameters<Api["run"]>[1],
    description: string,
    after?: () => void,
  ) => {
    if (!api.overview) return;
    setBusy(true);
    setFailure(undefined);
    const outcome = await api.run(
      api.overview.generation,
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
    setFailure(outcome.message);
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
            className="font-serif text-[26px] font-semibold leading-[1.2] text-text [overflow-wrap:anywhere]"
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
      {api.work?.phase === "uncertain" && (
        <InlineNotice
          tone="warning"
          title="The outcome of the last change is unknown"
          actions={
            api.canRetry ? (
              <Button onClick={() => void api.retry()}>
                Retry the same attempt
              </Button>
            ) : undefined
          }
        >
          {api.work.message}
        </InlineNotice>
      )}
      {detail.status === "closed" && (
        <InlineNotice tone="info" title="This request is closed">
          Visitors with the link see a short closed notice, not your characters
          or videos. Everything already received stays here. Reopen it to accept
          proposals again.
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
          <section className="flex flex-col gap-2">
            <h2 className="font-serif text-[20px] font-semibold text-text">
              Proposals · {detail.proposals}
            </h2>
            <InlineNotice
              tone="info"
              live={false}
              title="Not in this increment"
            >
              Reading and reviewing proposals, hiding them and saving a team
              arrive with their own increments. The count above is the real one
              from your request; no proposal content is shown here, and none is
              invented.
            </InlineNotice>
          </section>

          <section className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-serif text-[20px] font-semibold text-text">
                The challenge
              </h2>
              {!closed && (
                <Button
                  variant="tertiary"
                  icon={
                    <Pencil size={15} strokeWidth={1.9} aria-hidden="true" />
                  }
                  onClick={() => setSheet("edit")}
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
              onClick={() => setSheet("replace")}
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
                onClick={() => setSheet("inspect")}
              >
                Inspect
              </Button>
              {!closed && (
                <Button
                  icon={
                    <RefreshCw size={15} strokeWidth={1.9} aria-hidden="true" />
                  }
                  onClick={() => setSheet("refresh")}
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
                onClick={() => setSheet("close")}
              >
                Close request
              </Button>
            ) : detail.status === "closed" ? (
              <Button onClick={() => setSheet("reopen")}>Reopen request</Button>
            ) : null}
            <Button
              icon={<Clock size={15} strokeWidth={1.9} aria-hidden="true" />}
              onClick={() => setSheet("extend")}
            >
              {detail.status === "expired"
                ? "Extend to reopen"
                : "Change end date"}
            </Button>
            <Button
              variant="tertiary"
              className="text-error"
              icon={<Trash2 size={15} strokeWidth={1.9} aria-hidden="true" />}
              onClick={() => setSheet("delete")}
            >
              Delete request
            </Button>
            <p className="font-sans text-[12.5px] text-text-3">
              Ends {shortDate(detail.expiresAt)}
              {detail.status === "open" &&
                ` · ${daysLeft(detail.expiresAt)} days left`}
            </p>
          </Card>
        </aside>
      </div>

      {sheet === "inspect" && (
        <Dialog
          title={`What visitors see · v${detail.snapshotVersion}`}
          placement="sheet"
          serif={false}
          onClose={close}
        >
          <SheetBody>
            <SnapshotInspector
              snapshot={detail.snapshot}
              catalog={catalog}
              version={detail.snapshotVersion}
            />
          </SheetBody>
          <SheetFooter>
            <Button onClick={close}>Close</Button>
          </SheetFooter>
        </Dialog>
      )}

      {sheet === "edit" && (
        <EditSheet
          detail={detail}
          busy={busy}
          failure={failure}
          onClose={close}
          onSave={(metadata) =>
            void command(
              {
                kind: "edit",
                requestId,
                expectedRevision: detail.revision,
                metadata,
              },
              "Saving the changes",
            )
          }
        />
      )}

      {sheet === "refresh" && (
        <RefreshSheet
          api={api}
          detail={detail}
          catalog={catalog}
          source={source}
          onClose={close}
        />
      )}

      {sheet === "close" && (
        <Confirm
          title="Close this request?"
          confirmLabel="Close request"
          busy={busy}
          failure={failure}
          onClose={close}
          onConfirm={() =>
            void command(
              { kind: "close", requestId, expectedRevision: detail.revision },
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

      {sheet === "reopen" && (
        <Confirm
          title="Reopen this request?"
          confirmLabel="Reopen request"
          busy={busy}
          failure={failure}
          onClose={close}
          onConfirm={() =>
            void command(
              { kind: "reopen", requestId, expectedRevision: detail.revision },
              "Reopening the request",
            )
          }
        >
          <p>
            The link works again and contributors can send proposals until{" "}
            {shortDate(detail.expiresAt)}.
          </p>
        </Confirm>
      )}

      {sheet === "extend" && (
        <ExtendSheet
          detail={detail}
          busy={busy}
          failure={failure}
          onClose={close}
          onConfirm={(days) =>
            void command(
              {
                kind: "extend",
                requestId,
                expectedRevision: detail.revision,
                expiresInDays: days,
              },
              "Changing the end date",
            )
          }
        />
      )}

      {sheet === "replace" && (
        <Confirm
          title="Replace the link?"
          confirmLabel="Replace link"
          busy={busy}
          failure={failure}
          onClose={close}
          onConfirm={() =>
            void command(
              {
                kind: "replace",
                requestId,
                expectedRevision: detail.revision,
                expectedLinkGeneration: detail.linkGeneration,
              },
              "Replacing the link",
            )
          }
        >
          <p>
            Anyone using the current link will see a closed page. Your request,
            its snapshot and its proposals stay exactly as they are, and
            contributors can still edit their proposals.
          </p>
          <p className="text-text-3">
            Use this if the link reached people you did not intend.
          </p>
        </Confirm>
      )}

      {sheet === "delete" && (
        <Confirm
          title="Delete this request?"
          confirmLabel="Delete request"
          destructive
          busy={busy}
          failure={failure}
          onClose={close}
          onConfirm={() =>
            void command(
              { kind: "delete", requestId, expectedRevision: detail.revision },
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
    <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-5 px-4 py-5 md:px-6 lg:px-8">
      <div>
        <Button
          variant="tertiary"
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
  onClose,
  onSave,
}: {
  detail: Detail;
  busy: boolean;
  failure?: string;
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
  const parsedVideos = videosSchema.safeParse(detail.videos);
  const storedVideos = parsedVideos.success ? parsedVideos.data : [];
  return (
    <Dialog
      title="Edit the request"
      placement="sheet"
      serif={false}
      closeDisabled={busy}
      onClose={onClose}
    >
      <SheetBody>
        {failure && <InlineNotice tone="error">{failure}</InlineNotice>}
        <Field
          label="Challenge"
          value={title}
          onChange={setTitle}
          maxLength={limits.title}
        />
        <Field
          label="What is going wrong?"
          value={description}
          onChange={setDescription}
          rows={5}
          maxLength={limits.description}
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
      <SheetFooter>
        <Button onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button
          variant="primary"
          loading={busy}
          disabled={!valid}
          onClick={() =>
            onSave({
              title: title.trim(),
              description: description.trim(),
              ...(lines.length ? { constraints: lines } : {}),
              // The stored references are re-sent unchanged; this screen does
              // not edit them. They are parsed first: a stored value is never
              // trusted just because it came back from the server.
              ...(storedVideos.length ? { videos: storedVideos } : {}),
            })
          }
        >
          Save changes
        </Button>
      </SheetFooter>
    </Dialog>
  );
}

function ExtendSheet({
  detail,
  busy,
  failure,
  onClose,
  onConfirm,
}: {
  detail: Detail;
  busy: boolean;
  failure?: string;
  onClose: () => void;
  onConfirm: (days: Duration) => void;
}) {
  const [days, setDays] = useState<Duration | null>(null);
  return (
    <Dialog
      title={
        detail.status === "expired" ? "Extend to reopen" : "Change the end date"
      }
      serif={false}
      closeDisabled={busy}
      onClose={onClose}
    >
      <div className="flex flex-col gap-4 font-sans text-[14.5px] text-text-2">
        {failure && <InlineNotice tone="error">{failure}</InlineNotice>}
        <p>
          Choose a new end date counted from today.
          {detail.status === "expired" &&
            " The request opens again straight away."}{" "}
          An end date cannot be brought forward.
        </p>
        <ChoiceGroup
          label="New end date"
          value={days}
          options={durationChoices.map((choice) => ({
            ...choice,
            hint: endsOn(choice.value),
          }))}
          onChange={setDays}
          disabled={busy}
        />
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button
          variant="primary"
          loading={busy}
          disabled={days === null}
          onClick={() => days !== null && onConfirm(days)}
        >
          Apply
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
  detail,
  catalog,
  source,
  onClose,
}: {
  api: Api;
  detail: Detail;
  catalog: ReturnType<typeof useRequestsCatalog>;
  source: Source;
  onClose: () => void;
}) {
  const [disclosure, setDisclosure] = useState(detail.snapshot.disclosure);
  const [reviewed, setReviewed] = useState<Reviewed | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();

  const build = async () => {
    setBusy(true);
    setFailure(undefined);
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
          expectedSnapshotVersion: detail.snapshotVersion,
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

  const publish = async () => {
    if (!reviewed || !api.overview) return;
    setBusy(true);
    setFailure(undefined);
    const outcome = await api.run(
      reviewed.generation,
      refreshOperation(reviewed, {
        expectedRevision: detail.revision,
        expectedSnapshotVersion: detail.snapshotVersion,
      }),
      "Publishing the new snapshot",
    );
    setBusy(false);
    if (outcome.status === "ok") {
      onClose();
      return;
    }
    setFailure(outcome.message);
    if (outcome.status === "rejected" && outcome.review) setReviewed(null);
  };

  return (
    <Dialog
      title={`Refresh the shared collection`}
      placement="sheet"
      serif={false}
      closeDisabled={busy}
      onClose={onClose}
    >
      <p className="flex-none px-[18px] pb-2 font-sans text-[13px] text-text-2">
        Snapshot v{detail.snapshotVersion} → v{detail.snapshotVersion + 1}
      </p>
      <SheetBody>
        {failure && <InlineNotice tone="error">{failure}</InlineNotice>}
        {reviewed ? (
          <>
            <InlineNotice tone="info" live={false}>
              Proposals already received keep their content and stay marked with
              the snapshot they were built on.
            </InlineNotice>
            <SnapshotInspector
              snapshot={reviewed.snapshot}
              catalog={catalog}
              version={reviewed.snapshotVersion}
            />
          </>
        ) : (
          <>
            <FieldLabel>Share in v{detail.snapshotVersion + 1}</FieldLabel>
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
            <InlineNotice tone="warning" live={false}>
              Older versions leave EdenForge, but anyone who already opened the
              link may have seen or copied them.
            </InlineNotice>
          </>
        )}
      </SheetBody>
      <SheetFooter>
        {reviewed ? (
          <>
            <Button onClick={() => setReviewed(null)} disabled={busy}>
              Change what is shared
            </Button>
            <Button
              variant="primary"
              loading={busy}
              onClick={() => void publish()}
            >
              Confirm and publish v{reviewed.snapshotVersion}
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
