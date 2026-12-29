"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Check, Copy, MessageSquareText, Share2 } from "lucide-react";
import { Button } from "../../components/ui/button";
import { InlineNotice } from "../../components/ui/feedback";
import { cn } from "../../lib/cn";
import { statusLabel, type RequestStatus } from "./format";

const statusTone: Record<RequestStatus, string> = {
  open: "bg-success-tint text-success",
  closed: "bg-secondary text-text-2",
  expired: "bg-warning-tint text-warning",
};

/** State is never colour alone: the pill always carries its word. */
export function StatePill({
  status,
  className,
}: {
  status: RequestStatus;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 font-sans text-[12.5px] font-semibold",
        statusTone[status],
        className,
      )}
    >
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      {statusLabel[status]}
    </span>
  );
}

/** A quiet count or label chip, for proposal counts and snapshot versions. */
export function Chip({
  children,
  tone = "quiet",
}: {
  children: React.ReactNode;
  tone?: "quiet" | "warning";
}) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 font-sans text-[12.5px]",
        tone === "warning"
          ? "bg-warning-tint text-warning"
          : "bg-secondary text-text-2",
      )}
    >
      {children}
    </span>
  );
}

/** Whether people without an account may answer. The same words when a request is made and while it is open. */
export function GuestsSwitch({
  checked,
  onChange,
  disabled,
  brief = false,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  /** One option among many, in the form for a new request. */
  brief?: boolean;
}) {
  const option = (
    <DisclosureSwitch
      checked={checked}
      onChange={onChange}
      disabled={disabled}
      label="Accept teams without an account"
      description={
        brief
          ? "Guests can’t send links or videos."
          : "More people answer when they don’t have to sign in. Guests can’t send links or videos, and you keep up to 20 of their teams at a time."
      }
    />
  );
  return brief ? (
    option
  ) : (
    <div className="flex flex-col gap-1.5">
      <FieldLabel>Who can send you teams</FieldLabel>
      {option}
    </div>
  );
}

/**
 * One disclosure control. Off is described as "unknown", never as an absence
 * of the thing: a visitor learns nothing about a value that is not shared.
 */
export function DisclosureSwitch({
  checked,
  onChange,
  label,
  description,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="ef-field flex w-full items-start gap-3 rounded-md border border-border-control bg-surface p-3 text-left transition-colors duration-fast hover:bg-secondary disabled:opacity-45"
    >
      <span
        aria-hidden="true"
        className={cn(
          "mt-0.5 flex h-6 w-10 shrink-0 items-center rounded-full p-[3px] transition-colors duration-fast",
          checked ? "bg-border-deco" : "bg-border-control",
        )}
      >
        <span
          className={cn(
            "size-[18px] rounded-full bg-surface shadow-ef-1 transition-transform duration-fast",
            checked && "translate-x-4",
          )}
        />
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="font-serif text-[15px] font-semibold text-text">
          {label}
        </span>
        <span className="font-sans text-[13px] text-text-2">{description}</span>
      </span>
    </button>
  );
}

const canShare = () =>
  typeof navigator !== "undefined" && typeof navigator.share === "function";
/** Mounted-only, so the server render never depends on the platform. */
const subscribeNothing = () => () => {};
const useMounted = () =>
  useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false,
  );

/**
 * The line a requester pastes next to the link in a group or chat. The link itself keeps the request's capability in
 * its fragment, so no site can build a preview card from it: this line is what tells readers what the link is for.
 */
export function shareMessage(title: string, url: string) {
  const name = title.trim();
  return `${name ? `I need help with "${name}" in Another Eden. ` : "I need help with a challenge in Another Eden. "}See my collection and suggest a team here: ${url}`;
}

/** Selects the link's text, so a blocked clipboard still leaves one keystroke. */
function selectText(element: HTMLElement | null) {
  const selection = window.getSelection();
  if (!element || !selection) return;
  const range = document.createRange();
  range.selectNodeContents(element);
  selection.removeAllRanges();
  selection.addRange(range);
}

/**
 * The owner's current link with Copy, and native sharing where the platform
 * offers it. Copy is always present, so a refused or missing share sheet and an
 * insecure context both still leave a working way to take the link; if the
 * clipboard itself is refused, the link is selected for a manual copy.
 *
 * `prominent` is the link-ready moment right after publishing: the whole link
 * is shown, Copy link is the view's primary action and takes focus, and the
 * outcome is reported beside the buttons. Without `onMessage` the field reports
 * its own outcome; with it, the caller does.
 */
export function LinkField({
  url,
  title,
  onMessage,
  prominent = false,
}: {
  url: string;
  title: string;
  onMessage?: (message: string) => void;
  prominent?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const [status, setStatus] = useState<string>();
  const timer = useRef<number>(undefined);
  const link = useRef<HTMLSpanElement>(null);
  const copyButton = useRef<HTMLButtonElement>(null);
  const share = useMounted() && canShare();
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    // The control that led here (Confirm and publish) is gone, so focus would
    // otherwise fall back to the dialog. The link is what the owner came for.
    if (prominent) copyButton.current?.focus({ preventScroll: true });
  }, [prominent]);

  const report = (message: string) => {
    if (onMessage) onMessage(message);
    else setStatus(message);
  };

  const message = shareMessage(title, url);
  // The link is already on screen above, so the preview shows only what the message adds around it.
  const messageIntro = message.endsWith(url)
    ? message.slice(0, -url.length).trimEnd()
    : message;
  const [copiedMessage, setCopiedMessage] = useState(false);

  const copyMessage = async () => {
    try {
      await navigator.clipboard.writeText(message);
      report("Message copied. Paste it where you are asking for help.");
      window.clearTimeout(timer.current);
      setCopiedMessage(true);
      timer.current = window.setTimeout(() => setCopiedMessage(false), 2400);
    } catch {
      report(
        "Copying was blocked. Copy the link instead and write your own line.",
      );
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      report("Link copied.");
      window.clearTimeout(timer.current);
      setCopied(true);
      timer.current = window.setTimeout(() => setCopied(false), 2400);
    } catch {
      selectText(link.current);
      report(
        "Copying was blocked, so the link is selected. Copy it with your keyboard or the context menu.",
      );
    }
  };

  const shareLink = () => {
    navigator
      .share({ title, text: message, url })
      .then(() => report("Link shared."))
      .catch((error: unknown) => {
        // Dismissing the sheet is not a failure worth reporting.
        if (error instanceof DOMException && error.name === "AbortError")
          return;
        report("Sharing is not available right now. Copy the link instead.");
      });
  };

  const copyIcon = copied ? (
    <Check size={16} strokeWidth={2.2} aria-hidden="true" />
  ) : (
    <Copy size={16} strokeWidth={1.9} aria-hidden="true" />
  );

  if (prominent)
    return (
      <div className="flex flex-col gap-3">
        <div className="rounded-md border border-border-control bg-sunken px-3 py-2.5">
          <span
            ref={link}
            className="block font-mono text-[13.5px] leading-[1.5] text-text [overflow-wrap:anywhere]"
          >
            {url}
          </span>
        </div>
        <div className="flex flex-col gap-2 md:flex-row md:flex-wrap">
          <Button
            ref={copyButton}
            variant="primary"
            className="w-full md:w-auto md:min-w-[168px]"
            icon={copyIcon}
            onClick={() => void copy()}
          >
            {copied ? "Copied" : "Copy link"}
          </Button>
          <Button
            className="w-full md:w-auto"
            icon={
              copiedMessage ? (
                <Check size={16} strokeWidth={2.2} aria-hidden="true" />
              ) : (
                <MessageSquareText
                  size={16}
                  strokeWidth={1.9}
                  aria-hidden="true"
                />
              )
            }
            onClick={() => void copyMessage()}
          >
            {copiedMessage ? "Copied" : "Copy message"}
          </Button>
          {share && (
            <Button
              className="w-full md:w-auto"
              icon={<Share2 size={16} strokeWidth={1.9} aria-hidden="true" />}
              onClick={shareLink}
            >
              Share…
            </Button>
          )}
        </div>
        <div className="rounded-md bg-sunken px-3 py-2 font-sans text-[13.5px] leading-[1.5] text-text-2 [overflow-wrap:anywhere]">
          <p className="m-0 text-[12.5px] font-semibold uppercase tracking-[0.08em] text-text-3">
            Copy message adds this line
          </p>
          <p className="m-0">
            {messageIntro}{" "}
            <span className="rounded-sm bg-surface px-1.5 py-px text-text-3">
              your link
            </span>
          </p>
        </div>
        {!onMessage && (
          <p
            role="status"
            className="min-h-5 font-sans text-[13.5px] text-text-2"
          >
            {status}
          </p>
        )}
      </div>
    );

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-stretch gap-2 rounded-md border border-border-control bg-sunken p-1.5">
        <span
          ref={link}
          className="min-w-0 flex-1 self-center overflow-x-auto whitespace-nowrap px-1.5 font-mono text-[13px] text-text-2"
        >
          {url}
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button icon={copyIcon} onClick={() => void copy()}>
          {copied ? "Copied" : "Copy link"}
        </Button>
        {share && (
          <Button
            variant="tertiary"
            icon={<Share2 size={16} strokeWidth={1.9} aria-hidden="true" />}
            onClick={shareLink}
          >
            Share
          </Button>
        )}
      </div>
      {!onMessage && status && (
        <p role="status" className="font-sans text-[13px] text-text-2">
          {status}
        </p>
      )}
    </div>
  );
}

/** The scrolling body and pinned footer a `sheet` dialog expects. */
export function SheetBody({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-[18px] pb-5 pt-1",
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * The last command of this sheet has no answer. It says what to do, so the footer does not repeat it: on a phone on its
 * side both would leave no room for the sheet. It comes into sight because the button that caused it is below.
 */
export function HeldNotice({ children }: { children: React.ReactNode }) {
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    notice.current?.scrollIntoView({ block: "nearest" });
  }, []);
  return (
    <div ref={notice} role="alert">
      <InlineNotice
        tone="warning"
        title="The outcome of your last attempt is unknown"
        live={false}
      >
        {children}
      </InlineNotice>
    </div>
  );
}

export function SheetFooter({
  failure,
  children,
}: {
  /** Why the last press did not go through. It stays in sight here, wherever the sheet is scrolled to. */
  failure?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-none flex-wrap justify-end gap-2 border-t border-border bg-raised px-[18px] py-3 pb-[calc(0.75rem+var(--ef-safe-bottom))]">
      {failure && (
        <div className="w-full">
          <InlineNotice tone="error">{failure}</InlineNotice>
        </div>
      )}
      {children}
    </div>
  );
}

export function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="font-sans text-[12px] font-semibold uppercase tracking-[0.14em] text-text-3">
      {children}
    </span>
  );
}

/** A bordered group used for the link, the snapshot and the manage actions. */
export function Card({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col gap-3 rounded-lg border border-border bg-surface p-4",
        className,
      )}
    >
      {children}
    </div>
  );
}
