"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ChevronRight, Mail, Plus } from "lucide-react";
import { Dialog } from "../../components/dialog";
import { Button } from "../../components/ui/button";
import { InlineNotice } from "../../components/ui/feedback";
import { LoadingRegion } from "../../components/ui/skeleton";
import { cn } from "../../lib/cn";
import { useAccountSession } from "../account/account";
import { strategyMessage, useStrategyRequests } from "./client";
import { statusLine } from "./format";
import { rememberLayout } from "../../lib/layout-hint";
import { RequestListSkeleton, RequestsLoading } from "./loading";
import { NewRequestDialog } from "./new-request";
import { Chip, StatePill } from "./pieces";
import { RequestDetail } from "./request-detail";
import { ProposalReview } from "./request-review";
import {
  ContributionDetail,
  ContributionsList,
  EditContribution,
} from "./builder/my-contributions";
import type { z } from "zod";
import type { requestSummarySchema } from "./api";
import { verdictNotice, type Verdict } from "./reconcile";

type Summary = z.infer<typeof requestSummarySchema>;
type Source = "cloud" | "guest-published";
type Tab = "requests" | "contributions";

function Page({ children }: { children: React.ReactNode }) {
  return (
    <div className="ef-volume ef-mail flex flex-col gap-5 py-6">{children}</div>
  );
}

/**
 * One request card. Below 640px the title takes the whole width beside the
 * chevron, and the proposal count shares the state's line, moving under it
 * only when the line is full — a long title is never squeezed into half the
 * card. From 640px the meta wrapper dissolves (`display: contents`) and the
 * count sits in a column at the end, as before. The state pill names the state
 * once: a closed request has no date to add, so "Closed" is not repeated.
 */
function RequestRow({
  request,
  onOpen,
}: {
  request: Summary;
  onOpen: () => void;
}) {
  const line =
    request.status === "closed"
      ? null
      : statusLine(request.status, request.expiresAt);
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className={cn(
          "ef-envelope grid w-full items-center gap-x-3 gap-y-1.5 rounded-lg border border-border bg-surface px-3.5 py-3 text-left transition-colors duration-fast hover:bg-secondary md:px-4 md:py-3.5",
          "grid-cols-[minmax(0,1fr)_auto] [grid-template-areas:'title_chevron'_'meta_chevron']",
          "md:grid-cols-[minmax(0,1fr)_auto_auto] md:[grid-template-areas:'title_count_chevron'_'state_count_chevron']",
        )}
      >
        <Mail aria-hidden="true" size={18} className="ef-postmark" />
        <span
          data-card-title
          className="font-serif text-[15.5px] font-semibold leading-[1.35] text-text [grid-area:title] [overflow-wrap:anywhere] [text-wrap:pretty]"
        >
          {request.title}
        </span>
        <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 [grid-area:meta] md:contents">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 font-sans text-[13.5px] text-text-2 md:[grid-area:state]">
            <StatePill status={request.status} />
            {line && <span>{line}</span>}
          </span>
          <span className="flex flex-wrap items-center gap-2 md:flex-col md:items-end md:gap-1 md:self-center md:[grid-area:count]">
            <span
              className={cn(
                "font-sans text-[13.5px]",
                request.proposals === 0
                  ? "text-text-3"
                  : "font-semibold text-text",
              )}
            >
              {request.proposals}{" "}
              {request.proposals === 1 ? "proposal" : "proposals"}
            </span>
            {request.unread > 0 && (
              <Chip tone="warning">{request.unread} new</Chip>
            )}
          </span>
        </span>
        <ChevronRight
          size={18}
          strokeWidth={1.9}
          aria-hidden="true"
          className="text-text-3 [grid-area:chevron]"
        />
      </button>
    </li>
  );
}

function Section({
  heading,
  requests,
  onOpen,
}: {
  heading: string;
  requests: Summary[];
  onOpen: (id: string) => void;
}) {
  if (requests.length === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      <h2 className="font-sans text-[12px] font-semibold uppercase tracking-[0.14em] text-text-3">
        {heading} · {requests.length}
      </h2>
      <ul className="flex flex-col gap-2">
        {requests.map((request) => (
          <RequestRow
            key={request.id}
            request={request}
            onOpen={() => onOpen(request.id)}
          />
        ))}
      </ul>
    </section>
  );
}

/**
 * Everything private to one owner lives under this key, so a change of account
 * unmounts it outright: no reviewed snapshot, held link, open dialog or
 * half-filled form can carry over into the next account's session.
 */
export function RequestsWorkspace({
  cloudTeams = false,
}: {
  /** Cloud teams are switched on for this deployment (P9b Save to my teams). */
  cloudTeams?: boolean;
}) {
  const { session } = useAccountSession();
  return (
    <Workspace
      key={session.state === "signed-in" ? session.account.id : "signed-out"}
      cloudTeams={cloudTeams}
    />
  );
}

function Workspace({ cloudTeams }: { cloudTeams: boolean }) {
  const router = useRouter();
  const params = useSearchParams();
  const base = usePathname();
  const openId = params.get("r");
  const reviewId = params.get("proposal");
  // One of the author's own proposals, read by its id: no link token is involved.
  const proposalId = params.get("p");
  const editing = params.get("edit") === "1";
  const { session, openAccount } = useAccountSession();
  const account = session.state === "signed-in" ? session.account.id : null;
  const cloud = session.state === "signed-in" && session.cloud;
  const api = useStrategyRequests(account, !!account);
  // The next placeholder takes the shape this page has now.
  useEffect(() => {
    if (session.state !== "loading")
      rememberLayout(account ? "requests-account" : "requests-guest");
  }, [session.state, account]);
  const [settleError, setSettleError] = useState<string>();
  /**
   * Reads the current state before releasing an unresolved command. If the read
   * does not get through, the command is still held and the owner is told, so
   * nothing here claims a change was undone.
   */
  const reload = async () => {
    setSettleError(undefined);
    const outcome = await api.discard();
    if (outcome.status === "failed") setSettleError(outcome.message);
    if (outcome.status === "reconciled") setSettled(outcome.verdict);
  };
  const [settled, setSettled] = useState<Verdict>();
  const [tab, setTab] = useState<Tab>(() =>
    params.get("view") === "contributions" ? "contributions" : "requests",
  );
  const [creating, setCreating] = useState<Source | null>(null);
  const [askSource, setAskSource] = useState(false);

  // Deep links are relative to wherever the workspace is mounted, so the route
  // owns its own address instead of this component assuming one.
  const show = (id: string | null) =>
    router.push(id ? `${base}?r=${encodeURIComponent(id)}` : base);
  const showProposal = (id: string, proposal: string) =>
    router.push(
      `${base}?r=${encodeURIComponent(id)}&proposal=${encodeURIComponent(proposal)}`,
    );
  const showContribution = (id: string | null, edit = false) => {
    if (!id) setTab("contributions");
    router.push(
      id
        ? `${base}?p=${encodeURIComponent(id)}${edit ? "&edit=1" : ""}`
        : `${base}?view=contributions`,
    );
  };

  if (session.state === "loading")
    return <RequestsLoading message="Checking your account…" />;

  if (!account)
    return (
      <Page>
        <h1 className="font-serif text-[26px]">Requests</h1>
        <InlineNotice
          tone="info"
          title={
            session.state === "expired"
              ? "Your session expired"
              : "Sign in to continue"
          }
          actions={
            <Button variant="primary" onClick={openAccount}>
              Sign in
            </Button>
          }
        >
          Requests are tied to your account. Sign in to ask the community for a
          team; your requests will be here when you return. You can still open a
          link someone sent you and read it without an account.
        </InlineNotice>
      </Page>
    );

  if (proposalId && editing)
    return (
      <Page>
        <EditContribution
          key={proposalId}
          account={account}
          proposalId={proposalId}
          onDone={() => showContribution(proposalId)}
          onOpenHeld={(held) =>
            showContribution(held.proposalId, held.kind === "revise")
          }
        />
      </Page>
    );
  if (proposalId)
    return (
      <Page>
        <ContributionDetail
          key={proposalId}
          account={account}
          proposalId={proposalId}
          onBack={() => showContribution(null)}
          onEdit={() => showContribution(proposalId, true)}
          onOpenHeld={(held) =>
            showContribution(held.proposalId, held.kind === "revise")
          }
        />
      </Page>
    );

  if (openId && reviewId)
    return (
      <ProposalReview
        key={`${openId}|${reviewId}`}
        api={api}
        account={account}
        requestId={openId}
        proposalId={reviewId}
        cloudTeams={cloudTeams}
        onBack={() => show(openId)}
      />
    );
  if (openId)
    return (
      <div className="ef-correspondence ef-volume">
        <aside aria-label="Request index" className="ef-request-index">
          <ul>
            {api.overview?.requests.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  aria-current={item.id === openId ? "page" : undefined}
                  disabled={item.id === openId}
                  onClick={() => show(item.id)}
                >
                  <span>
                    {item.status} · {item.proposals}{" "}
                    {item.proposals === 1 ? "proposal" : "proposals"}
                  </span>
                  {item.title}
                </button>
              </li>
            ))}
          </ul>
        </aside>
        <RequestDetail
          key={openId}
          api={api}
          account={account}
          cloudTeams={cloudTeams}
          requestId={openId}
          source={cloud ? "cloud" : "guest-published"}
          onBack={() => show(null)}
          onOpenProposal={(proposal) => showProposal(openId, proposal)}
        />
      </div>
    );

  const requests = api.overview?.requests ?? [];
  const open = requests.filter((request) => request.status === "open");
  const closed = requests.filter((request) => request.status === "closed");
  const expired = requests.filter((request) => request.status === "expired");
  const atLimit = !!api.overview && open.length >= api.overview.openLimit;

  const startNew = () => {
    if (cloud) setCreating("cloud");
    else setAskSource(true);
  };

  return (
    <Page>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1.5">
          <span className="font-sans text-[12px] font-semibold uppercase tracking-[0.14em] text-gold-ink">
            Letters from the road
          </span>
          <h1 className="font-serif text-[26px] leading-[1.2] text-text">
            Requests
          </h1>
          <p className="max-w-[62ch] font-sans text-[14px] text-text-2">
            Ask for help with a boss or challenge, and read the teams other
            players propose. Proposals stay private to you and their authors.
          </p>
        </div>
        <Button
          variant="primary"
          disabled={api.status !== "ready" || atLimit}
          icon={<Plus size={16} strokeWidth={2} aria-hidden="true" />}
          onClick={startNew}
        >
          New request
        </Button>
      </div>

      <div
        role="group"
        aria-label="Requests view"
        className="flex flex-wrap gap-1 rounded-md bg-secondary p-1"
      >
        {(
          [
            // No count until the overview has answered: a 0 while loading would claim an empty list.
            [
              "requests",
              "My requests",
              api.overview
                ? requests.filter((r) => r.status === "open").length
                : null,
            ],
            ["contributions", "My contributions", null],
          ] as const
        ).map(([key, label, count]) => (
          <button
            key={key}
            type="button"
            aria-pressed={tab === key}
            onClick={() => setTab(key)}
            className={
              tab === key
                ? "flex h-11 items-center gap-2 rounded-sm bg-surface px-3.5 font-serif text-[14px] font-semibold text-text shadow-ef-1"
                : "flex h-11 items-center gap-2 rounded-sm px-3.5 font-serif text-[14px] font-medium text-text-2"
            }
          >
            {label}
            {count !== null && <Chip>{count} open</Chip>}
          </button>
        ))}
      </div>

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
          {settleError && <span className="mt-2 block">{settleError}</span>}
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
      {api.stale && (
        <InlineNotice tone="warning" title="This may not be the latest version">
          The last attempt to read your requests did not get through, so this is
          what was read before. It is kept rather than cleared, because a
          connection failure proves nothing about what is on the server.
        </InlineNotice>
      )}

      {tab === "contributions" ? (
        <ContributionsList
          account={account}
          onOpen={(id) => showContribution(id)}
        />
      ) : api.status === "loading" ? (
        <LoadingRegion message="Loading your requests…">
          <RequestListSkeleton message="Loading your requests…" />
        </LoadingRegion>
      ) : api.status === "unavailable" ? (
        <InlineNotice tone="error" title="Requests could not be loaded">
          {api.error
            ? strategyMessage(api.error.code)
            : "Check your connection and try again."}
          <span className="mt-2 block">
            <Button onClick={() => void api.refresh()}>Try again</Button>
          </span>
        </InlineNotice>
      ) : requests.length === 0 ? (
        <div className="flex flex-col items-center gap-4 rounded-lg border border-border bg-surface px-5 py-9 text-center">
          <h2 className="font-serif text-[21px] text-text">No requests yet</h2>
          <p className="max-w-[50ch] font-sans text-[14.5px] text-text-2">
            Stuck on a boss? Share the characters you own and other players can
            send you teams built from them. Nobody sees a proposal but you and
            its author.
          </p>
          <ol className="max-w-[50ch] list-decimal space-y-1 pl-5 text-left font-sans text-[14px] leading-[1.7] text-text-2">
            <li>Describe the challenge and choose what to share.</li>
            <li>Send one link to the community.</li>
            <li>Read the proposals and save the one you like.</li>
          </ol>
          <Button
            variant="primary"
            icon={<Plus size={16} strokeWidth={2} aria-hidden="true" />}
            onClick={startNew}
          >
            Create your first request
          </Button>
        </div>
      ) : (
        <>
          {atLimit && api.overview && (
            <InlineNotice tone="warning" title="Open request limit reached">
              You have {open.length} of {api.overview.openLimit} open requests.
              Close one before creating another.
            </InlineNotice>
          )}
          <Section heading="Open" requests={open} onOpen={show} />
          <Section heading="Closed" requests={closed} onOpen={show} />
          <Section heading="Expired" requests={expired} onOpen={show} />
        </>
      )}

      {askSource && (
        <Dialog
          title="Publish from this device?"
          onClose={() => setAskSource(false)}
        >
          <div className="flex flex-col gap-3 font-sans text-[14.5px] text-text-2">
            <p>
              Your collection is not stored in the cloud for this account, so
              the snapshot would be built from the collection saved on this
              device. Nothing is published until you review the snapshot and
              confirm.
            </p>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button onClick={() => setAskSource(false)}>Cancel</Button>
            <Button
              variant="primary"
              onClick={() => {
                setAskSource(false);
                setCreating("guest-published");
              }}
            >
              Use this device&rsquo;s collection
            </Button>
          </div>
        </Dialog>
      )}

      {creating && (
        <NewRequestDialog
          api={api}
          account={account}
          cloudTeams={cloudTeams}
          source={creating}
          onClose={() => setCreating(null)}
          onOpenRequest={show}
        />
      )}
    </Page>
  );
}
