"use client";

import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MutableRefObject,
} from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Loader2 } from "lucide-react";
import { Dialog } from "../../components/dialog";
import { Button } from "../../components/ui/button";
import { InlineNotice } from "../../components/ui/feedback";
import { choiceClass } from "../../components/ui/fields";
import { burst, bursts, centreOf, curve, reducedMotion } from "../../lib/fx";
import { cn } from "../../lib/cn";
import { rememberLayout } from "../../lib/layout-hint";
import { useAccountSession } from "../account/account";
import { cloudTeamsKey } from "../team-builder/cloud-key";
import { createGuestTeamStore } from "../team-builder/store";
import {
  acknowledgeReconcile,
  reconcileMessage,
  restoredMessage,
  restoreHeldCopy,
  runCloudCopy,
  uncertainMessage,
  type CopyContext,
  type HeldCopy,
} from "./copy-client";
import { rememberCopyReturn, rememberOpenTeam } from "./copy-return";
import type { PublicTeam } from "./projection";
import { Busy, Closed, resolveShare } from "./resolve";
import { recordUsage } from "../usage/record";

type Destination = "cloud" | "device";
type Phase =
  | { kind: "choose"; problem?: string }
  | { kind: "working" }
  | { kind: "uncertain"; restored?: boolean }
  | { kind: "reconcile" }
  | { kind: "done"; destination: Destination };

/** The confirmation seal of a completed copy; shared with Save to my teams (P9b). */
export function Seal() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const seal = ref.current;
    if (!seal) return;
    if (reducedMotion()) {
      seal.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160 });
      return;
    }
    const feel = curve("stamp");
    seal.animate(
      [
        { transform: "scale(.4)", opacity: 0 },
        { transform: "scale(1)", opacity: 1 },
      ],
      { duration: feel.duration, easing: feel.easing },
    );
    const timer = window.setTimeout(() => {
      const [x, y] = centreOf(seal);
      burst(x, y, bursts.publish);
    }, 150);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <span
      ref={ref}
      aria-hidden="true"
      className="grid size-8 shrink-0 place-items-center rounded-full bg-success-tint text-success"
    >
      <Check size={18} strokeWidth={2.2} />
    </span>
  );
}

function Option({
  selected,
  disabled,
  label,
  detail,
  value,
  tabStop,
  onSelect,
}: {
  selected: boolean;
  disabled?: boolean;
  value: Destination;
  /** The one option a Tab key reaches; every enabled option until a choice is made. */
  tabStop: boolean;
  label: string;
  detail: string;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      data-value={value}
      tabIndex={tabStop ? 0 : -1}
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        "flex min-h-[60px] items-center gap-3 rounded-md border px-3 py-2.5 text-left transition-colors duration-fast focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:opacity-55",
        choiceClass(selected),
        selected && "[&_span]:text-cta-text",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "grid size-[18px] shrink-0 place-items-center rounded-full border-[1.5px]",
          selected ? "border-current" : "border-border-control",
        )}
      >
        <span
          className={cn(
            "size-[9px] rounded-full",
            selected ? "bg-current" : "bg-transparent",
          )}
        />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-px">
        <span className="font-serif text-[15px] font-semibold text-text">
          {label}
        </span>
        <span className="font-sans text-[13px] text-text-2 [overflow-wrap:anywhere]">
          {detail}
        </span>
      </span>
    </button>
  );
}

/**
 * Copy a shared team into the visitor's own library. The destination is always chosen here: signing in
 * never copies anything and nothing is uploaded from the device library.
 */
export function CopyDialog({
  token,
  team,
  cloudTeams,
  heldRef,
  onClose,
  onUnavailable,
}: {
  token: string;
  team: PublicTeam;
  /** Cloud teams are switched on for this deployment. */
  cloudTeams: boolean;
  /** The Cloud command whose outcome may still be unknown, kept by the page across closes. */
  heldRef: MutableRefObject<HeldCopy | null>;
  onClose: () => void;
  /** The link turned out to be closed: the page shows its generic unavailable state. */
  onUnavailable: () => void;
}) {
  const router = useRouter();
  const client = useQueryClient();
  const { session, openAccount } = useAccountSession();
  const account = session.state === "signed-in" ? session.account : null;
  const cloudReady =
    cloudTeams && session.state === "signed-in" && session.cloud;
  const signedIn = session.state === "signed-in";
  const [choice, setChoice] = useState<Destination | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "choose" });
  const destination: Destination | null = signedIn
    ? cloudReady || choice === "device"
      ? choice
      : null
    : "device";
  const busy = phase.kind === "working";
  const group = useRef<HTMLDivElement>(null);
  const enabled: Destination[] = cloudReady ? ["cloud", "device"] : ["device"];
  function onKeyDown(event: KeyboardEvent) {
    const step = ["ArrowRight", "ArrowDown"].includes(event.key)
      ? 1
      : ["ArrowLeft", "ArrowUp"].includes(event.key)
        ? -1
        : 0;
    if (!step) return;
    event.preventDefault();
    const focused = (event.target as HTMLElement).closest<HTMLElement>(
      "[data-value]",
    )?.dataset.value as Destination | undefined;
    const index = focused ? enabled.indexOf(focused) : -1;
    const next =
      enabled[(index + step + enabled.length) % enabled.length] ?? enabled[0];
    setChoice(next);
    window.requestAnimationFrame(() =>
      group.current
        ?.querySelector<HTMLElement>(`[data-value="${next}"]`)
        ?.focus(),
    );
  }

  const context = (): CopyContext | null =>
    account
      ? {
          account: account.id,
          token,
          storage: window.sessionStorage,
          held: heldRef,
        }
      : null;

  // After a reload the unconfirmed command is brought back and offered. It is never sent until the visitor asks.
  const accountId = account?.id;
  useEffect(() => {
    if (!accountId || heldRef.current?.account === accountId) return;
    let live = true;
    void restoreHeldCopy({
      account: accountId,
      token,
      storage: window.sessionStorage,
      held: heldRef,
    }).then((found) => {
      if (live && found)
        setPhase((now) =>
          now.kind === "choose" ? { kind: "uncertain", restored: true } : now,
        );
    });
    return () => {
      live = false;
    };
  }, [accountId, heldRef, token]);

  async function copy(retry = false) {
    // A held command is always a Cloud copy, so a retry after a reload needs no fresh choice.
    const target = retry ? "cloud" : destination;
    if (!target || busy) return;
    setPhase({ kind: "working" });
    try {
      if (target === "device") await copyToDevice();
      else await copyToCloud();
    } catch (error) {
      if (error instanceof Closed) return onUnavailable();
      setPhase({
        kind: "choose",
        problem:
          error instanceof Busy
            ? error.limited
              ? "Too many requests. Wait a minute, then try again."
              : "Shared teams are temporarily unavailable. Try again in a moment."
            : error instanceof Error
              ? error.message
              : "Copying isn't available right now. Try again in a moment.",
      });
    }
  }

  async function copyToDevice() {
    // The link is checked again inside the Guest library lock, right before the local write, so a long wait
    // for the lock cannot copy a link that was revoked meanwhile. A copy already made is independent.
    const store = createGuestTeamStore();
    store.getState().hydrate();
    const result = await store
      .getState()
      .importShared(
        async () =>
          (await resolveShare(token, AbortSignal.timeout(8_000))).projection,
      );
    if (result.cause) throw result.cause;
    if (result.status !== "saved" || !result.importedId)
      throw new Error(
        result.message ??
          store.getState().issue ??
          "This device couldn't save the team. Nothing was changed.",
      );
    if (account)
      rememberOpenTeam(window.sessionStorage, account.id, {
        teamId: result.importedId,
        destination: "device",
      });
    // A guest's Team Builder now opens on this team, so its placeholder must not be the empty table any more.
    else
      rememberLayout(
        store.getState().library?.teams.length === 1
          ? "teams-one"
          : "teams-many",
        "teams-sharing",
      );
    recordUsage("team copied");
    setPhase({ kind: "done", destination: "device" });
  }

  async function copyToCloud() {
    const ctx = context();
    if (!ctx) throw new Error("Sign in to copy to your account.");
    const attempt = await runCloudCopy(ctx);
    if (attempt.kind === "uncertain") return setPhase({ kind: "uncertain" });
    if (attempt.kind === "reconcile") return setPhase({ kind: "reconcile" });
    if (attempt.kind === "refused") {
      // A first attempt refused as closed is the generic closed page; anything else keeps the dialog open.
      if (attempt.error.status === 404) return onUnavailable();
      throw attempt.error;
    }
    rememberOpenTeam(window.sessionStorage, ctx.account, {
      teamId: attempt.teamId,
      destination: "cloud",
    });
    void client.invalidateQueries({ queryKey: cloudTeamsKey(ctx.account) });
    recordUsage("team copied");
    setPhase({ kind: "done", destination: "cloud" });
  }

  async function checkCloudTeams() {
    const ctx = context();
    if (ctx) await acknowledgeReconcile(ctx);
    void client.invalidateQueries({ queryKey: cloudTeamsKey(account!.id) });
    router.push("/teams");
  }

  function signIn() {
    // Closing clears any earlier marker, so the way back is remembered after it.
    onClose();
    rememberCopyReturn(window.sessionStorage, token);
    openAccount();
  }

  const done = phase.kind === "done" ? phase : null;
  return (
    <Dialog
      title={done ? "Copied" : "Copy to my teams"}
      onClose={onClose}
      closeDisabled={busy}
      narrow={false}
    >
      {phase.kind === "working" && (
        <div
          role="status"
          className="flex min-h-20 items-center gap-2.5 font-sans text-[15px] text-text-2"
        >
          <Loader2
            aria-hidden="true"
            size={18}
            className="animate-spin motion-reduce:animate-none"
          />
          Checking the link is still open, then copying…
        </div>
      )}
      {phase.kind === "uncertain" && (
        <>
          <InlineNotice tone="warning">
            {phase.restored ? restoredMessage : uncertainMessage}
          </InlineNotice>
          <div className="flex justify-end gap-2">
            <Button variant="tertiary" onClick={onClose}>
              Close
            </Button>
            <Button variant="primary" onClick={() => void copy(true)}>
              Try again
            </Button>
          </div>
        </>
      )}
      {phase.kind === "reconcile" && (
        <>
          <InlineNotice tone="warning">{reconcileMessage}</InlineNotice>
          <div className="flex justify-end gap-2">
            <Button variant="tertiary" onClick={onClose}>
              Close
            </Button>
            <Button variant="primary" onClick={() => void checkCloudTeams()}>
              Check Cloud teams
            </Button>
          </div>
        </>
      )}
      {done && (
        <>
          <div role="status" className="flex flex-col gap-2.5 font-sans">
            <div className="flex items-center gap-2.5">
              <Seal />
              <span className="text-[15.5px] font-semibold text-text">
                {done.destination === "cloud"
                  ? "Added to Cloud teams"
                  : "Added to teams on this device"}
              </span>
            </div>
            <p className="m-0 text-[14px] text-text-2 [overflow-wrap:anywhere]">
              “{team.name}” is now an editable team of your own. The original
              and your Collection are unchanged, and your copy stays even if the
              link is revoked later.
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="tertiary" onClick={onClose}>
              Stay here
            </Button>
            <Button variant="primary" onClick={() => router.push("/teams")}>
              Open in Team Builder
            </Button>
          </div>
        </>
      )}
      {phase.kind === "choose" && (
        <>
          {phase.problem && (
            <InlineNotice tone="error">{phase.problem}</InlineNotice>
          )}
          <div
            ref={group}
            role="radiogroup"
            aria-label="Destination"
            onKeyDown={onKeyDown}
            className="flex flex-col gap-2"
          >
            <Option
              label="Cloud teams"
              value="cloud"
              tabStop={
                cloudReady && (destination === null || destination === "cloud")
              }
              selected={choice === "cloud"}
              disabled={!cloudReady}
              detail={
                account && cloudReady
                  ? `${account.email} · opens on your devices`
                  : signedIn
                    ? "Not available right now"
                    : session.state === "loading"
                      ? "Checking your account…"
                      : "Sign in to copy to your account"
              }
              onSelect={() => setChoice("cloud")}
            />
            <Option
              label="This device"
              value="device"
              tabStop={destination === null || destination === "device"}
              selected={destination === "device"}
              detail="Guest library in this browser"
              onSelect={() => setChoice("device")}
            />
          </div>
          <p className="m-0 font-sans text-[13.5px] leading-[1.5] text-text-2 [text-wrap:pretty]">
            Create an independent copy you can edit without changing the
            original team. Nothing in your Collection changes.
          </p>
          {!signedIn && cloudTeams && session.state !== "loading" && (
            <p className="m-0 font-sans text-[13.5px] text-text-2">
              <button
                type="button"
                onClick={signIn}
                className="inline-flex h-11 items-center whitespace-nowrap rounded-md font-medium text-gold-ink underline underline-offset-2"
              >
                Sign in
              </button>{" "}
              to choose Cloud teams. Signing in doesn’t copy anything.
            </p>
          )}
          {signedIn && !destination && (
            <p className="m-0 font-sans text-[13.5px] text-text-2">
              Choose where to add the copy.
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button onClick={onClose}>Cancel</Button>
            <Button
              variant="primary"
              disabled={!destination}
              onClick={() => void copy()}
            >
              Copy team
            </Button>
          </div>
        </>
      )}
    </Dialog>
  );
}
