"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from "react";
import {
  burst,
  bursts,
  centreOf,
  pop,
  reducedMotion,
  curve,
  tune,
} from "../../lib/fx";
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { AlertTriangle, Check, Info, Link2, Lock, Share } from "lucide-react";
import { Dialog } from "../../components/dialog";
import { Button } from "../../components/ui/button";
import { Bone, LoadingRegion } from "../../components/ui/skeleton";
import { InlineNotice } from "../../components/ui/feedback";
import { cn } from "../../lib/cn";
import type { Catalog } from "../catalog/schema";
import { useAccountSession } from "../account/account";
import type { GuestTeamEntry } from "../team-builder/library";
import { newShareCommandId, teamShareUrl } from "./api";
import {
  ShareRequestError,
  fetchCloudPreview,
  fetchShareOverview,
  sendCreate,
  submitCommand,
  shareLinksKey,
  type HeldCommand,
} from "./client";
import {
  captureDeviceTeam,
  rememberShareReturn,
  verifyDeviceCapture,
  type DeviceCapture,
} from "./device-source";
import {
  closesOn,
  expiryChoices,
  expiryLabel,
  type ShareExpiry,
} from "./format";
import { maxPublicTeamBytes } from "./projection";
import { PreviewCard } from "./team-view";
import { buildTeamView } from "./view";

const noSubscribe = () => () => {};
/** Native sharing exists only in some browsers and secure contexts; feature-detect after mount. */
const useCanShare = () =>
  useSyncExternalStore(
    noSubscribe,
    () => typeof navigator.share === "function",
    () => false,
  );

function ExpiryChips({
  value,
  onChange,
  disabled,
}: {
  value: ShareExpiry;
  onChange: (value: ShareExpiry) => void;
  disabled: boolean;
}) {
  const group = useRef<HTMLDivElement>(null);
  function onKeyDown(event: KeyboardEvent) {
    const step = ["ArrowRight", "ArrowDown"].includes(event.key)
      ? 1
      : ["ArrowLeft", "ArrowUp"].includes(event.key)
        ? -1
        : 0;
    if (!step || disabled) return;
    event.preventDefault();
    const index = expiryChoices.findIndex((choice) => choice.value === value);
    const next =
      expiryChoices[
        (index + step + expiryChoices.length) % expiryChoices.length
      ];
    onChange(next.value);
    window.requestAnimationFrame(() =>
      group.current
        ?.querySelector<HTMLElement>(`[data-value="${next.value}"]`)
        ?.focus(),
    );
  }
  return (
    <div
      ref={group}
      role="radiogroup"
      aria-label="Link lasts"
      onKeyDown={onKeyDown}
      className="flex flex-wrap items-center gap-x-1.5"
    >
      <span className="mr-1 font-sans text-[13.5px] text-text-2">Lasts</span>
      {expiryChoices.map((choice) => {
        const selected = choice.value === value;
        return (
          // The 36px chip sits inside a 44px hit area, so the touch target meets the 44px minimum.
          <button
            key={choice.value}
            type="button"
            role="radio"
            aria-checked={selected}
            data-value={choice.value}
            tabIndex={selected ? 0 : -1}
            disabled={disabled}
            onClick={() => onChange(choice.value)}
            className="group flex h-11 items-center whitespace-nowrap px-0.5 disabled:opacity-45"
          >
            <span
              className={cn(
                "flex h-9 items-center rounded-full border px-3.5 font-sans text-[14px] text-text transition-colors duration-fast group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-focus",
                selected
                  ? "border-selected-border bg-selected font-semibold"
                  : "border-border-control bg-surface font-medium group-hover:bg-secondary",
              )}
            >
              {choice.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function Steps({ signedIn }: { signedIn: boolean }) {
  const steps = [
    { label: "Sign in", done: signedIn, current: !signedIn },
    { label: "Confirm and publish", done: false, current: signedIn },
  ];
  return (
    <ol
      aria-label="Publishing steps"
      className="m-0 flex list-none flex-wrap items-center gap-x-2.5 gap-y-1.5 p-0"
    >
      {steps.map((step, index) => (
        <li
          key={step.label}
          aria-current={step.current ? "step" : undefined}
          className="flex items-center gap-2"
        >
          {index > 0 && (
            <span
              aria-hidden="true"
              className="h-px w-[18px] bg-border-control"
            />
          )}
          <span
            aria-hidden="true"
            className={cn(
              "grid size-[22px] place-items-center rounded-full border font-sans text-[12px] font-semibold",
              step.done
                ? "border-success bg-success-tint text-success"
                : step.current
                  ? "border-selected-border bg-selected text-text"
                  : "border-border-control text-text",
            )}
          >
            {step.done ? <Check size={13} strokeWidth={2.4} /> : index + 1}
          </span>
          <span
            className={cn(
              "whitespace-nowrap font-sans text-[13.5px]",
              step.current ? "font-semibold text-text" : "text-text-2",
            )}
          >
            {step.label}
            {step.done && <span className="sr-only"> (done)</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}

function Stamp() {
  const ref = useRef<HTMLSpanElement>(null);
  // The stamp lands with a spring, the card settles under it and gold stars fly off, one time only.
  useEffect(() => {
    const stamp = ref.current;
    if (!stamp) return;
    if (reducedMotion()) {
      stamp.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160 });
      return;
    }
    const feel = curve("stamp");
    stamp.animate(
      [
        { transform: "rotate(-14deg) scale(2)", opacity: 0 },
        { transform: "rotate(-7deg) scale(1)", opacity: 1 },
      ],
      { duration: feel.duration, easing: feel.easing },
    );
    const card = stamp.parentElement;
    const timers = [
      window.setTimeout(
        () =>
          card?.animate(
            [
              { transform: "translateY(0)" },
              { transform: "translateY(3px)" },
              { transform: "translateY(0)" },
            ],
            { duration: 260, easing: "ease-out" },
          ),
        140,
      ),
      window.setTimeout(() => {
        const [x, y] = centreOf(stamp);
        burst(x, y, bursts.publish);
      }, 150),
    ];
    return () => timers.forEach(window.clearTimeout);
  }, []);
  return (
    <span
      ref={ref}
      aria-hidden="true"
      className="absolute right-3.5 top-3.5 z-[2] -rotate-[7deg] rounded-[5px] border-2 border-owned bg-plate px-3.5 py-[7px] font-serif text-[18px] uppercase tracking-[0.2em] text-owned-ink shadow-[0_6px_18px_rgba(0,0,0,.15)]"
    >
      Published
    </span>
  );
}

type Reviewed = { revision: number; raw: string; entry: GuestTeamEntry };
const reviewOf = (entry: GuestTeamEntry): Reviewed => ({
  revision: entry.revision,
  raw: JSON.stringify(entry.team),
  entry,
});

/**
 * Share team. The card is the public layout itself: what is reviewed here is what visitors get.
 * Nothing is created, and no Guest snapshot leaves the device, until the player confirms.
 */
export function ShareSheet({
  catalog,
  entry,
  libraryId,
  cloud,
  returning = null,
  onClose,
  onReviewLinks,
}: {
  catalog: Catalog;
  entry: GuestTeamEntry;
  libraryId: string;
  cloud: boolean;
  /** Set when the player comes back from signing in; `changed` means the team moved while they were away. */
  returning?: { changed: boolean } | null;
  onClose: () => void;
  /** Opens Published links so an unconfirmed publication can be checked before another is created. */
  onReviewLinks?: () => void;
}) {
  const { session, openAccount } = useAccountSession();
  const client = useQueryClient();
  const canShare = useCanShare();
  const account = session.state === "signed-in" ? session.account : null;
  const [opened] = useState(account?.id ?? null);
  const [reviewed, setReviewed] = useState(() => reviewOf(entry));
  const [expiry, setExpiry] = useState<ShareExpiry>("30");
  const [detail, setDetail] = useState(true);
  const [phase, setPhase] = useState<
    "review" | "working" | "uncertain" | "done"
  >("review");
  const [failure, setFailure] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [message, setMessage] = useState("");
  const pending = useRef<HeldCommand | null>(null);
  const [reconcile, setReconcile] = useState(false);
  const copyButton = useRef<HTMLButtonElement>(null);

  const stale =
    reviewed.revision !== entry.revision ||
    reviewed.raw !== JSON.stringify(entry.team);
  const capture = useMemo<DeviceCapture | null>(() => {
    if (cloud) return null;
    try {
      return captureDeviceTeam(libraryId, reviewed.entry);
    } catch {
      return null;
    }
  }, [cloud, libraryId, reviewed]);

  const accountId = account?.id ?? null;
  const sessionChanged = opened !== null && opened !== accountId;
  const active = phase !== "done";
  const preview = useQuery({
    queryKey: [
      "team-share-preview",
      accountId,
      entry.team.id,
      reviewed.revision,
      expiry,
    ],
    queryFn: ({ signal }) =>
      fetchCloudPreview(
        accountId!,
        {
          teamId: entry.team.id,
          revision: reviewed.revision,
          expiration: expiry,
        },
        signal,
      ),
    enabled: cloud && accountId !== null && active && !sessionChanged,
    placeholderData: keepPreviousData,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const overview = useQuery({
    queryKey: shareLinksKey(accountId ?? ""),
    queryFn: ({ signal }) => fetchShareOverview(accountId!, signal),
    enabled: !cloud && accountId !== null && !sessionChanged,
    staleTime: 0,
    refetchOnMount: "always",
    retry: false,
  });

  const forms = useMemo(
    () => new Map(catalog.forms.map((form) => [form.id, form])),
    [catalog],
  );
  const projection = cloud ? preview.data?.projection : capture?.projection;
  const view = useMemo(
    () => (projection ? buildTeamView(projection, forms) : null),
    [projection, forms],
  );
  const previewCurrent =
    !cloud || (preview.data !== undefined && !preview.isPlaceholderData);
  const tooLarge =
    capture !== null &&
    new TextEncoder().encode(JSON.stringify(capture.projection)).byteLength >
      maxPublicTeamBytes;

  useEffect(() => {
    if (phase === "done") copyButton.current?.focus({ preventScroll: true });
  }, [phase]);

  function fail(error: unknown) {
    const known = error instanceof ShareRequestError ? error : null;
    pending.current = null;
    setFailure(
      known?.message ??
        "Sharing isn't available right now. Try again in a moment.",
    );
    if (
      known &&
      ["stale-team", "stale-review", "stale-generation"].includes(known.code)
    ) {
      void preview.refetch();
      void overview.refetch();
    }
    setPhase("review");
  }

  async function publish() {
    if (!accountId) return;
    setFailure(null);
    setPhase("working");
    try {
      const outcome = await submitCommand(
        pending,
        async () => {
          if (cloud) {
            if (!preview.data || preview.isPlaceholderData) {
              setPhase("review");
              return null;
            }
            return {
              generation: preview.data.generation,
              commandId: newShareCommandId(),
              operation: {
                kind: "create-cloud",
                teamId: entry.team.id,
                revision: reviewed.revision,
                review: preview.data.review,
                expiration: expiry,
              },
            };
          }
          if (!capture || !overview.data) {
            setPhase("review");
            return null;
          }
          // Re-read the stored bytes under the Web Lock; the lock is gone before any network call.
          const check = await verifyDeviceCapture(capture, {
            locks: navigator.locks,
            storage: window.localStorage,
          });
          if (check !== "same") {
            setFailure(
              check === "changed"
                ? "This team changed on this device. Update the preview, then confirm."
                : "This browser can't verify the saved team, so it can't be published.",
            );
            setPhase("review");
            return null;
          }
          return {
            generation: overview.data.generation,
            commandId: newShareCommandId(),
            operation: {
              kind: "create-guest",
              projection: capture.projection,
              expiration: expiry,
            },
          };
        },
        (command) => sendCreate(accountId, command),
      );
      if (!outcome.sent) return;
      const created = outcome.result;
      setUrl(teamShareUrl(window.location.origin, created.token));
      setPhase("done");
      void client.invalidateQueries({ queryKey: shareLinksKey(accountId) });
    } catch (error) {
      if (error instanceof ShareRequestError && error.uncertain) {
        setReconcile((current) => current || error.reconcile);
        setPhase("uncertain");
        return;
      }
      fail(error);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      pop(copyButton.current, tune("copy"));
      setMessage("Copied. Paste it in Discord, Reddit or a chat.");
    } catch {
      setCopied(false);
      setMessage(
        "Copying isn’t available here. Select the link text and copy it.",
      );
    }
  }
  async function nativeShare() {
    try {
      await navigator.share({ title: view?.name, url });
      setMessage("Shared.");
    } catch (error) {
      setMessage(
        error instanceof DOMException && error.name === "AbortError"
          ? "Sharing cancelled. The link is still ready."
          : "Sharing failed. Use Copy link instead.",
      );
    }
  }

  const needsSignIn = !cloud && account === null;
  const checking = session.state === "loading";
  const unreachable =
    session.state === "offline" || session.state === "unavailable";
  const working = phase === "working";
  const ready =
    !needsSignIn &&
    !stale &&
    !sessionChanged &&
    !tooLarge &&
    previewCurrent &&
    (cloud ? preview.isSuccess : overview.isSuccess && capture !== null);
  const done = phase === "done";
  const guestLike = !cloud;

  return (
    <Dialog
      title={done ? "Link ready" : "Share team"}
      placement="sheet"
      onClose={onClose}
      closeDisabled={working}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto px-3.5 pb-4">
        <p className="px-1 font-sans text-[13px] text-text-2">
          {done
            ? "Published exactly as shown."
            : "This card is what anyone with the link will see."}
        </p>
        {view ? (
          <PreviewCard
            view={view}
            catalog={catalog}
            detailOpen={detail}
            onToggleDetail={() => setDetail((open) => !open)}
            stamp={done ? <Stamp /> : undefined}
          />
        ) : preview.isError ? (
          <InlineNotice
            tone="error"
            actions={
              <Button
                onClick={() =>
                  stale ? setReviewed(reviewOf(entry)) : void preview.refetch()
                }
              >
                {stale ? "Update preview" : "Retry"}
              </Button>
            }
          >
            {preview.error instanceof ShareRequestError
              ? preview.error.message
              : "The preview couldn’t be prepared."}
          </InlineNotice>
        ) : (
          <LoadingRegion message="Preparing preview…">
            <Bone kind="plate" className="h-72 rounded-lg" />
          </LoadingRegion>
        )}
        <p className="px-1 font-sans text-[12.5px] text-text-3">
          Stays private: collection, ownership, rarity, Light/Shadow, other
          teams.
        </p>
      </div>
      <div className="flex flex-none flex-col gap-2.5 border-t border-border bg-surface px-3.5 pb-[calc(12px+var(--ef-safe-bottom))] pt-3">
        {!done && (
          <>
            {guestLike && (needsSignIn || returning) && (
              <Steps signedIn={!needsSignIn} />
            )}
            {returning && !needsSignIn && (
              <p role="status" className="font-sans text-[13.5px] text-text-2">
                Signed in as {account?.email || account?.name || "your account"}
                . Nothing has been published yet — check the card, then confirm.
                {returning.changed &&
                  " This team changed while you were signing in; the card shows its current state."}
              </p>
            )}
            {stale && (
              <InlineNotice
                tone="info"
                actions={
                  <Button onClick={() => setReviewed(reviewOf(entry))}>
                    Update preview
                  </Button>
                }
              >
                This team changed after you opened this panel.
              </InlineNotice>
            )}
            {sessionChanged && (
              <InlineNotice tone="warning">
                Your account changed. Close this panel and review again.
              </InlineNotice>
            )}
            {unreachable && !cloud && (
              <InlineNotice tone="warning">
                {session.state === "offline"
                  ? "You’re offline. Reconnect to sign in and publish."
                  : "The account service is unavailable. Try again in a moment."}
              </InlineNotice>
            )}
            {tooLarge && (
              <InlineNotice tone="error">
                This team is too large to publish. Shorten the strategy or notes
                and try again.
              </InlineNotice>
            )}
            {failure && <InlineNotice tone="error">{failure}</InlineNotice>}
            {phase === "uncertain" && (
              <InlineNotice
                tone="warning"
                actions={
                  <>
                    {reconcile && onReviewLinks && (
                      <Button onClick={onReviewLinks}>
                        Open Published links
                      </Button>
                    )}
                    <Button
                      variant={reconcile ? "tertiary" : undefined}
                      onClick={() => void publish()}
                    >
                      Check again
                    </Button>
                  </>
                }
              >
                {reconcile
                  ? "An earlier attempt may already have created the link, and this one was refused. Check Published links before publishing again, so you don’t end up with two."
                  : "We couldn’t confirm whether the link was created. Checking again repeats the same request, so it can’t create a second link. If it keeps failing, look in Published links."}
              </InlineNotice>
            )}
            <ExpiryChips
              value={expiry}
              onChange={setExpiry}
              disabled={working || phase === "uncertain"}
            />
            <p className="flex items-start gap-1.5 font-sans text-[13px] leading-[1.45] text-text-2 [text-wrap:pretty]">
              {needsSignIn ? (
                <Info
                  size={15}
                  aria-hidden="true"
                  className="mt-0.5 shrink-0 text-info"
                />
              ) : (
                <AlertTriangle
                  size={15}
                  aria-hidden="true"
                  className="mt-0.5 shrink-0 text-warning"
                />
              )}
              <span>
                {needsSignIn
                  ? "Sign in to manage and revoke your published links. Only this team’s public preview will be shared after you confirm. Your local library stays on this device."
                  : "Anyone with the link can view and forward this team."}
              </span>
            </p>
            {needsSignIn ? (
              <Button
                variant="primary"
                className="h-12 text-[15.5px]"
                disabled={checking || unreachable}
                icon={<Lock size={16} aria-hidden="true" />}
                onClick={() => {
                  rememberShareReturn(window.sessionStorage, {
                    libraryId,
                    teamId: reviewed.entry.team.id,
                    revision: reviewed.revision,
                  });
                  openAccount();
                }}
              >
                {checking ? "Checking your account…" : "Sign in"}
              </Button>
            ) : (
              <Button
                variant="primary"
                className="h-12 text-[15.5px]"
                disabled={!ready || phase === "uncertain"}
                loading={working}
                icon={<Link2 size={16} aria-hidden="true" />}
                onClick={() => void publish()}
              >
                {working
                  ? "Publishing…"
                  : `Confirm and publish · ${expiryLabel(expiry)}`}
              </Button>
            )}
          </>
        )}
        {done && (
          <div className="flex flex-col gap-2.5">
            <div className="flex min-h-12 items-center gap-2 rounded-full border border-border-control bg-raised py-1 pl-3.5 pr-1 [animation:ef-rise_520ms_var(--ef-spring-settle)_220ms_both] motion-reduce:animate-none">
              <Check
                size={16}
                strokeWidth={2.2}
                aria-hidden="true"
                className="shrink-0 text-success"
              />
              <span
                tabIndex={0}
                aria-label="Published link"
                onClick={(event) => {
                  const range = document.createRange();
                  range.selectNodeContents(event.currentTarget);
                  const selection = window.getSelection();
                  selection?.removeAllRanges();
                  selection?.addRange(range);
                }}
                className="min-w-0 flex-1 select-all overflow-hidden text-ellipsis whitespace-nowrap font-sans text-[14px] font-medium"
              >
                {url}
              </span>
              <button
                ref={copyButton}
                type="button"
                onClick={() => void copy()}
                className="h-10 shrink-0 whitespace-nowrap rounded-full bg-linear-to-b from-primary-top to-primary-bottom px-4 font-sans text-[14.5px] font-semibold text-on-primary hover:brightness-110"
              >
                {copied ? "Copied" : "Copy link"}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <p
                role="status"
                className="min-w-40 flex-1 font-sans text-[13.5px] text-text-2"
              >
                {message ||
                  `${expiry === "never" ? "No expiry" : `Expires ${closesOn(expiry)}`}. Manage it from Published links.`}
              </p>
              {canShare && (
                <Button
                  icon={<Share size={16} aria-hidden="true" />}
                  onClick={() => void nativeShare()}
                >
                  Share…
                </Button>
              )}
              <Button variant="tertiary" onClick={onClose}>
                Done
              </Button>
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}
