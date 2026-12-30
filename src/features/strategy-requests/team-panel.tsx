"use client";

import {
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { ArrowLeft } from "lucide-react";
import { StarGlyph } from "../../components/icons";
import { Button, buttonClass } from "../../components/ui/button";
import { InlineNotice } from "../../components/ui/feedback";
import { cn } from "../../lib/cn";
import type { Position } from "../team-builder/model";
import { explanationLimit } from "./builder/draft";
import type { FormView } from "./builder/present";
import { guestNoteProblem, signInHelps } from "./guest-client";
import type { GuestOutcome, useGuestTeam } from "./guest-team";
import { Field } from "./inputs";
import { besideCharacters, shortName, TeamBoard } from "./quick-team";

/** How this visitor sends a team. `ready` is false while the session is still being checked. */
export type Way =
  /** Signed in: the full builder takes over, with videos and guidance, under their own name. */
  | { kind: "account"; name: string }
  | { kind: "guest"; ready: boolean }
  /** The requester takes teams only from players who sign in. */
  | { kind: "sign-in"; ready: boolean };

const wide = "w-full whitespace-normal py-1 text-center leading-tight";

/**
 * The team being built and the way to send it. Beside the characters on a computer; a screen of its own on a phone,
 * where the strip at the bottom of the characters leads to it. Once a guest has sent their team it shows that instead.
 */
export function TeamPanel({
  headingRef,
  hidden,
  way,
  signInAvailable,
  sent,
  settled,
  slots,
  views,
  status,
  note,
  missing,
  outside,
  gear,
  carrying,
  onNote,
  held,
  onPress,
  onTakeOut,
  onBack,
  onSend,
  onChange,
  onKeep,
  onTakeBack,
  onNext,
  onSignIn,
  children,
}: {
  headingRef: RefObject<HTMLHeadingElement | null>;
  /** On a phone only, while the characters are on screen. */
  hidden: boolean;
  way: Way;
  signInAvailable: boolean;
  sent: ReturnType<typeof useGuestTeam>;
  /** The guest's team is with the requester and nobody is changing it. */
  settled: boolean;
  slots: readonly (string | null)[];
  views: ReadonlyMap<string, FormView>;
  status: string;
  note: string;
  /** Characters in the team that the requester no longer shares, when only theirs will do. */
  missing: readonly string[];
  /** Characters in the team that are not among the requester's, when others are welcome. */
  outside: readonly string[];
  /** Where a guest equips the team. */
  gear?: ReactNode;
  /** Who carries something in the team that was sent. */
  carrying: readonly string[];
  onNote: (value: string) => void;
  /** The position that was pressed first, waiting for where it goes. */
  held: Position | null;
  onPress: (position: Position) => void;
  onTakeOut: (event: MouseEvent<HTMLButtonElement>) => void;
  onBack: () => void;
  onSend: () => Promise<GuestOutcome | null>;
  onChange: () => void;
  onKeep: () => void;
  onTakeBack: () => Promise<GuestOutcome | null>;
  onNext: () => void;
  onSignIn: () => void;
  /** Notices about this visitor's own situation. */
  children?: ReactNode;
}) {
  const [problem, setProblem] = useState<Extract<
    GuestOutcome,
    { ok: false }
  > | null>(null);
  const pressed = useRef<HTMLButtonElement>(null);
  const attempt = async (
    event: MouseEvent<HTMLButtonElement>,
    work: () => Promise<GuestOutcome | null>,
  ) => {
    pressed.current = event.currentTarget;
    setProblem(null);
    const outcome = await work();
    if (outcome && !outcome.ok) setProblem(outcome);
  };
  // A button that waits lets go of the focus: after a refusal it is where the visitor left it.
  useEffect(() => {
    if (problem && !sent.busy && document.activeElement === document.body)
      pressed.current?.focus({ preventScroll: true });
  }, [problem, sent.busy]);
  const empty = !slots.some(Boolean);
  const holding =
    held !== null && slots[held] ? views.get(slots[held]) : undefined;
  const linked = way.kind === "guest" ? guestNoteProblem(note) : undefined;
  const failure = problem && (
    <InlineNotice
      tone="error"
      actions={
        signInAvailable && signInHelps(problem.code) ? (
          <Button onClick={onSignIn}>Sign in</Button>
        ) : undefined
      }
    >
      {problem.message}
    </InlineNotice>
  );

  return (
    <aside
      aria-label="Your team"
      className={cn(
        "flex min-w-0 flex-1 flex-col gap-4 lg:sticky lg:top-[calc(68px+var(--ef-safe-top))] lg:max-h-[calc(100dvh-84px)] lg:w-[340px] lg:flex-none lg:overflow-y-auto lg:rounded-lg lg:border lg:border-border lg:bg-surface lg:p-[18px]",
        // What the block at the bottom takes up, which is more with a refusal in it (support.css).
        problem ? "[--ef-room-below:390px]" : "[--ef-room-below:222px]",
        hidden && "max-lg:hidden",
      )}
    >
      {settled && sent.team ? (
        <>
          <div className="flex flex-col items-center gap-2 pt-5 text-center lg:pt-2">
            <span className="text-gold">
              <StarGlyph size={36} filled />
            </span>
            <h2
              ref={headingRef}
              tabIndex={-1}
              className="font-serif text-[30px] leading-[1.1] focus:outline-none lg:text-[26px]"
            >
              Team sent. Thank you!
            </h2>
            <p className="max-w-[34ch] font-sans text-[15px] leading-normal text-text-2 [text-wrap:pretty]">
              {sent.team.shown
                ? "They can read it now. "
                : "It isn’t shown to them right now. "}
              {way.kind !== "guest"
                ? "This player now takes teams only from people who sign in, so you can’t change it. You can still take it back."
                : sent.kept
                  ? "While their request is open, you can change it or take it back from this browser."
                  : "This browser won’t remember it, so change it or take it back before you close this page."}
            </p>
          </div>
          <TeamBoard slots={slots} views={views} />
          {carrying.length > 0 && (
            <p className="font-sans text-[14px] leading-normal text-text-2">
              With gear for {carrying.join(", ")}.
            </p>
          )}
          {failure}
          {children}
          <div className="flex flex-col gap-2">
            {way.kind === "guest" && (
              <Button
                onClick={onChange}
                disabled={sent.busy}
                className="w-full"
              >
                Change my team
              </Button>
            )}
            <Button
              variant="tertiary"
              disabled={sent.busy}
              onClick={(event) => void attempt(event, onTakeBack)}
              className="self-center"
            >
              Take it back
            </Button>
          </div>
          <div className="mt-auto flex flex-col items-center gap-0.5 border-t border-border pb-4 pt-3 text-center lg:mt-0 lg:pb-0">
            <p className="font-sans text-[15px] text-text-2">
              Stuck on a boss too?
            </p>
            {/* A plain anchor, like every way out of this page. */}
            <a href="/requests" className={buttonClass("tertiary", wide)}>
              Ask for help with your own characters
            </a>
          </div>
        </>
      ) : (
        <>
          <div>
            <Button
              variant="tertiary"
              icon={<ArrowLeft size={18} aria-hidden="true" />}
              disabled={sent.busy}
              onClick={onBack}
              className="-ml-2 -mt-2 px-2 lg:hidden"
            >
              Back to characters
            </Button>
            <h2
              ref={headingRef}
              tabIndex={-1}
              className="font-serif text-[26px] leading-tight focus:outline-none lg:text-[24px]"
            >
              Your team for them
            </h2>
            <p
              role="status"
              className="mt-0.5 font-sans text-[14px] text-text-2"
            >
              {holding ? `Moving ${shortName(holding)}` : status}
            </p>
          </div>
          <TeamBoard slots={slots} views={views} held={held} onPress={onPress}>
            {holding ? (
              <>
                <p>
                  Tap their new place
                  <span className="max-lg:hidden">, or a replacement</span>.
                </p>
                <Button disabled={sent.busy} onClick={onTakeOut}>
                  Take out
                </Button>
              </>
            ) : (
              !empty &&
              held === null && <p>Tap someone to move them or take them out.</p>
            )}
          </TeamBoard>
          {way.kind === "guest" && gear}
          {way.kind === "guest" && (
            <div
              onFocus={({ target }) => {
                // A click leaves the note where it is, which on a low screen is partly behind the block below.
                if (besideCharacters())
                  target.scrollIntoView({ block: "nearest" });
              }}
            >
              <Field
                label="Why this team?"
                optional
                rows={4}
                counterInLabel
                value={note}
                maxLength={explanationLimit}
                placeholder="How to play it, or who can be swapped"
                error={linked}
                onChange={onNote}
              />
            </div>
          )}
          {children}
          {/* A sticky child stops at the panel's padding, so on a computer it reaches past it to the edge. */}
          <div
            data-send
            className="sticky bottom-0 z-[4] -mx-3.5 mt-auto flex flex-col gap-2.5 border-t border-border bg-plate px-3.5 pb-[calc(12px+var(--ef-safe-bottom))] pt-3 backdrop-blur-md md:-mx-6 md:px-6 lg:-mx-[18px] lg:bottom-[-18px] lg:-mb-[18px] lg:rounded-b-lg lg:mt-0 lg:bg-surface lg:px-[18px] lg:pb-[14px] lg:backdrop-blur-none max-lg:[@media(max-height:560px)]:static"
          >
            {failure}
            {outside.length > 0 && (
              <p className="font-sans text-[14px] leading-normal text-text">
                {outside.length > 2
                  ? `${outside.length} of these are not on their list.`
                  : `Not on their list: ${outside.join(", ")}.`}
              </p>
            )}
            {missing.length > 0 && (
              <p
                role="status"
                className="font-sans text-[14px] leading-normal text-text"
              >
                Not on their list now: {missing.join(", ")}. Take them out to
                send your team.
              </p>
            )}
            {way.kind === "guest" ? (
              <>
                <p className="font-sans text-[14px] leading-normal text-text-2">
                  {sent.alias && (
                    <>
                      You’ll appear as{" "}
                      <b className="font-semibold text-text">{sent.alias}</b>
                      .{" "}
                    </>
                  )}
                  Only the person who asked can read your team.
                </p>
                <Button
                  variant="primary"
                  loading={sent.busy}
                  disabled={
                    empty || !way.ready || missing.length > 0 || !!linked
                  }
                  onClick={(event) => void attempt(event, onSend)}
                  className="h-[50px] w-full text-[18px]"
                >
                  {sent.team ? "Save changes" : "Send team"}
                </Button>
                {sent.team ? (
                  <Button
                    variant="tertiary"
                    disabled={sent.busy}
                    onClick={onKeep}
                    className="self-center"
                  >
                    Leave it as it was
                  </Button>
                ) : (
                  signInAvailable && (
                    <Button
                      variant="tertiary"
                      disabled={sent.busy}
                      onClick={onSignIn}
                      className="self-center px-2 text-[15px]"
                    >
                      Or sign in to add videos
                    </Button>
                  )
                )}
              </>
            ) : way.kind === "account" ? (
              <>
                <p className="font-sans text-[14px] leading-normal text-text-2">
                  {way.name && `Signed in as ${way.name}. `}Next, say why, and
                  add gear, videos or a guide if you want. Only the person who
                  asked can read it.
                </p>
                <Button
                  variant="primary"
                  onClick={onNext}
                  className="h-[50px] w-full text-[18px]"
                >
                  Next
                </Button>
              </>
            ) : (
              <>
                <p className="font-sans text-[14px] leading-normal text-text-2">
                  {signInAvailable
                    ? "This player takes teams only from people who sign in. It’s free, and your team stays here while you do."
                    : "Sign-in isn’t available here, so teams can’t be sent."}
                </p>
                <Button
                  variant="primary"
                  disabled={!signInAvailable || !way.ready}
                  onClick={onSignIn}
                  className="h-[50px] w-full text-[18px]"
                >
                  Sign in to send
                </Button>
              </>
            )}
          </div>
        </>
      )}
    </aside>
  );
}
