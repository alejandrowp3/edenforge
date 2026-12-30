"use client";

import {
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import {
  ArrowLeft,
  ChevronDown,
  ListOrdered,
  PlaySquare,
  Send,
} from "lucide-react";
import { Button } from "../../../components/ui/button";
import { SealedRegion } from "../../../components/ui/skeleton";
import { InlineNotice } from "../../../components/ui/feedback";
import { cn } from "../../../lib/cn";
import type { Catalog, Form } from "../../catalog/schema";
import {
  sidekickPositions,
  type SidekickPosition,
  type SidekickReference,
} from "../../team-builder/model";
import { positionLabels, sidekickLabels } from "../../team-builder/picks";
import {
  sidekickById,
  listedSidekicks,
  sidekickName,
} from "../../team-builder/sidekicks";
import { newStrategyCommandId } from "../api";
import type { ContributorCommand } from "../contributor-api";
import { Field } from "../inputs";
import { limits } from "../limits";
import type { ProposalEnvelope, StrategySnapshot } from "../schema";
import { sameCommandInput } from "../commands";
import { charactersLine, CurrentTeam } from "../current-team";
import { GearSection } from "../gear-section";
import { recordOnce } from "../../usage/record";
import {
  PhaseEditor,
  StrategySection,
  VideoAttachmentsEditor,
  guidanceSummary,
  type VideoEditorHandle,
} from "../guidance";
import {
  fetchContribution,
  fetchContributions,
  intentFor,
  uncertainMessage,
  useContributorCommands,
  type ContributorOutcome,
  type Held,
} from "./contributor-client";
import {
  affectedSelections,
  buildEnvelope,
  chooseSidekick,
  draftFromEnvelope,
  draftReducer,
  emptyDraft,
  explanationLimit,
  filledCount,
  guidanceAffected,
  needsReview,
  pick,
  teamNameLimit,
  type Draft,
} from "./draft";
import { FormationStrip } from "./formation-strip";
import { SentTeam } from "./sent-team";
import { contributorMessage } from "./messages";
import { actorOptions, formView, type FormView } from "./present";
import { indexSnapshot } from "./snapshot-index";
import { SnapshotRoster } from "./snapshot-roster";
import {
  draftStore,
  readDraft,
  removeDraft,
  restoreDraft,
  storageWorks,
  writeDraft,
  type DraftScope,
} from "./storage";

export type BuilderSnapshot = { snapshot: StrategySnapshot; version: number };

/** What the builder edits. A new proposal carries the link capability in memory only; an edit never needs it. */
export type BuilderTarget =
  | { mode: "new"; requestId: string; title: string; token: string }
  | {
      mode: "edit";
      requestId: string;
      title: string;
      proposalId: string;
      revision: number;
      envelope: ProposalEnvelope;
      alias: string;
      /** The snapshot version the stored proposal was built on. */
      proposalVersion: number;
      generation: string;
    };

/** The current authorized read of the request: the public resolve for a new proposal, the author's own read for an edit. */
export type Reload = (signal: AbortSignal) => Promise<
  | { kind: "open"; current: BuilderSnapshot; generation?: string }
  | { kind: "ended"; message: string }
  /** Edit only: the proposal itself has a newer revision; the author reopens it. */
  | { kind: "moved" }
>;

type Notice = {
  tone: "info" | "warning" | "error";
  title?: string;
  message: string;
  /** A way forward that the notice offers. */
  action?: "reload-latest" | "open-existing" | "reread";
};

/**
 * What the author owes after the server refused a send for a restored service
 * (stale-generation). An edit needs a successful read of the proposal itself;
 * a new proposal needs a successful read of the request and then an explicit
 * review. Until then nothing is sent, whatever happens to the notice.
 */
type Recovery = { kind: "reload"; readAt?: number } | { kind: "reread" };
const restoredMessage = {
  reload:
    "EdenForge was restored since you opened this proposal. Load the latest version before saving: your changes here are kept for you to review.",
  reread:
    "EdenForge was restored since you started. Read the request again and check your team against it before sending. Your draft is kept.",
} as const;

const scopeOf = (target: BuilderTarget): DraftScope =>
  target.mode === "new"
    ? { kind: "request", requestId: target.requestId }
    : { kind: "proposal", proposalId: target.proposalId };

function initialState(
  account: string,
  target: BuilderTarget,
  version: number,
  begun?: Draft,
) {
  const store = draftStore();
  const scope = scopeOf(target);
  const stored = readDraft(store, account, scope);
  if (target.mode === "new") {
    return stored
      ? {
          draft: begun ?? restoreDraft(stored),
          proposalId: stored.proposalId,
          // The characters are the ones they just saw on the request page: only the rest is news to them.
          restored:
            !begun ||
            Boolean(
              stored.alias ||
              stored.name ||
              stored.explanation ||
              stored.guidance ||
              stored.videos,
            ),
          earlier: null,
        }
      : {
          draft: begun ?? emptyDraft(version),
          proposalId: newStrategyCommandId(),
          restored: false,
          earlier: null,
        };
  }
  const base = draftFromEnvelope(
    target.envelope,
    target.alias,
    target.proposalVersion,
  );
  if (stored && stored.baseRevision === target.revision)
    return {
      draft: restoreDraft(stored, base),
      proposalId: target.proposalId,
      restored: true,
      earlier: null,
    };
  // Changes made on an earlier revision are neither applied nor thrown away:
  // the author chooses, because applying them would overwrite what was saved since.
  return {
    draft: base,
    proposalId: target.proposalId,
    restored: false,
    earlier: stored,
  };
}

/** Whether what the server holds (or was sent) is exactly this author's draft. */
const carries = (
  draft: Parameters<typeof buildEnvelope>[0],
  sent: { alias: string; content: unknown },
) => {
  const built = buildEnvelope(draft);
  return (
    built.ok &&
    sameCommandInput(
      { alias: built.alias, content: built.envelope },
      { alias: sent.alias, content: sent.content },
    )
  );
};

const verbOf = { submit: "send", revise: "save", withdraw: "withdraw" };

export function ContributionBuilder({
  account,
  target,
  initial,
  start: begun,
  catalog,
  catalogFailed,
  retryCatalog,
  reload,
  onExit,
  exitLabel,
  contributionsHref,
  stickyTop = "top-0",
  challenge,
  done,
  onReloadLatest,
  onOpenHeld,
  readAt,
}: {
  account: string;
  target: BuilderTarget;
  initial: BuilderSnapshot;
  /** New only: the team the author already picked on the request page, on top of anything they had kept. */
  start?: Draft;
  catalog: Catalog | undefined;
  catalogFailed: boolean;
  retryCatalog: () => void;
  reload: Reload;
  onExit: () => void;
  exitLabel: string;
  /** A plain link: on /r every way out is a full navigation. */
  contributionsHref: string;
  stickyTop?: string;
  /** What the requester asked for, shown on demand so the helper never has to leave to re-read it. */
  challenge?: { description: string; constraints: readonly string[] };
  /** What to offer once the proposal is saved. */
  done: (proposalId: string) => ReactNode;
  /** Edit only: read the proposal again after a conflict, keeping the author's changes for review. */
  onReloadLatest?: () => void;
  /** Where the workspace can open another proposal's unresolved workflow. */
  onOpenHeld?: (held: Held) => void;
  /** Edit only: when the proposal this editor shows was last read successfully. */
  readAt?: number;
}) {
  const [start] = useState(() =>
    initialState(account, target, initial.version, begun),
  );
  const [storageOk] = useState(() => storageWorks(draftStore()));
  const [earlier, setEarlier] = useState(start.earlier);
  const [draft, dispatch] = useReducer(draftReducer, start.draft);
  /**
   * The draft as the author last changed it. Async continuations (a receipt, a
   * reconciliation, a retry) compare with this, never with the draft of the
   * render that started them, so later edits are never mistaken for the
   * attempt that was confirmed.
   */
  const latest = useRef(start.draft);
  const [current, setCurrent] = useState(initial);
  const [phase, setPhase] = useState<
    | { kind: "editing" }
    | {
        kind: "sent";
        proposalId: string;
        laterKept: boolean;
        /** The later changes could not be stored on this device. */
        notKept?: boolean;
      }
    | { kind: "ended"; message: string }
  >({ kind: "editing" });
  const [notice, setNotice] = useState<Notice | null>(
    start.restored
      ? {
          tone: "info",
          message:
            target.mode === "new"
              ? "Your draft for this request was restored from this device."
              : "Your unsaved changes to this proposal were restored from this device.",
        }
      : null,
  );
  const [announcement, setAnnouncement] = useState("");
  /** The draft as it was just before "Clear team", offered back only while the formation is still empty. */
  const [undoClear, setUndoClear] = useState<Draft | null>(null);
  const [tried, setTried] = useState(false);
  /** A review the author owes although the shared list kept its version (the service was restored). */
  const [forced, setForced] = useState(false);
  const [recovery, setRecoveryState] = useState<Recovery | null>(null);
  const recoveryRef = useRef<Recovery | null>(null);
  const setRecovery = (next: Recovery | null) => {
    recoveryRef.current = next;
    setRecoveryState(next);
  };
  /** Set once the proposal is confirmed: no draft write happens after that. */
  const confirmed = useRef(false);
  /** Read at the moment of a send (gate B), never from an effect-reported value. */
  const videoEditor = useRef<VideoEditorHandle>(null);
  const guidanceReviewRef = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const restRef = useRef<HTMLDivElement>(null);
  // Phase headers stick below whatever is pinned above them: the app header
  // and, below lg, the formation strip. Measured, because the strip wraps.
  useEffect(() => {
    const strip = stripRef.current;
    const rest = restRef.current;
    if (!strip || !rest) return;
    const place = () => {
      const style = getComputedStyle(strip);
      const top = parseFloat(style.top) || 0;
      const below =
        style.position === "sticky" ? top + strip.offsetHeight : top;
      rest.style.setProperty("--sr-sticky-top", `${below}px`);
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(strip);
    window.addEventListener("resize", place);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
    };
  }, []);
  const [guidanceOpen, setGuidanceOpen] = useState(
    () => !!start.draft.kept.guidance?.phases.length,
  );
  const [videosOpen, setVideosOpen] = useState(
    () => !!start.draft.kept.videos?.length,
  );
  const [editorError, setEditorError] = useState<{
    on: "guidance" | "videos";
    message: string;
  } | null>(null);
  /**
   * A confirmed proposal the screen does not leave yet:
   * - "input": a link or start time typed here is still not in the draft. The
   *   screen stays until the author resolves it, so nothing typed is dropped by
   *   the switch to the confirmation, nor reported as saved.
   * - "storage": changes made after the send could not be kept on this device.
   *   The screen stays so the author can copy them before leaving (F40-2).
   */
  const [awaiting, setAwaiting] = useState<"input" | "storage" | null>(null);
  /** Whether the latest changes made after the confirmed send are stored on this device. */
  const [holdKept, setHoldKept] = useState(true);
  /** The confirmed outcome, so later edits keep being stored against it while the screen waits. */
  const settled = useRef<{
    sent: { alias: string; content: unknown } | null;
    revision?: number;
  } | null>(null);
  const generation = useRef(
    target.mode === "edit" ? target.generation : undefined,
  );
  const commands = useContributorCommands(account);
  const proposalId = start.proposalId;
  const intent = intentFor(
    target.mode === "new" ? "submit" : "revise",
    proposalId,
  );
  const held = commands.held;
  const own = held?.intent === intent ? held : undefined;
  const other =
    held && held.intent !== intent && held.phase === "uncertain"
      ? held
      : undefined;
  const heading = useRef<HTMLHeadingElement>(null);
  const reviewRef = useRef<HTMLDivElement>(null);
  const earlierRef = useRef<HTMLDivElement>(null);
  const aliasRef = useRef<HTMLDivElement>(null);
  const changed = useRef(start.restored || begun !== undefined);
  /** The operation this screen last sent, to tell an existing proposal from proof of this draft. */
  const attempted = useRef<{
    alias: string;
    content: unknown;
    version: number;
  }>(undefined);
  const sending = useRef(false);
  /** Whether the proposal identity this draft is sent under survives a reload. */
  const [identityKept, setIdentityKept] = useState(storageOk);

  // Everything this screen starts outside the command slot (snapshot reloads,
  // existence reads) stops with it. A late answer never updates, finishes or
  // clears anything after the screen, the account or the request is gone.
  const live = useRef<AbortController | null>(null);
  const leave = useRef(() => {});
  useEffect(() => {
    leave.current = () => commands.abandon(intent);
  });
  useEffect(() => {
    const controller = new AbortController();
    live.current = controller;
    return () => {
      controller.abort();
      // A send still reading its generation stops with the screen.
      leave.current();
    };
  }, []);
  const alive = () => !!live.current && !live.current.signal.aborted;
  const signal = () => live.current?.signal ?? AbortSignal.abort();

  const index = useMemo(
    () => indexSnapshot(current.snapshot, current.version),
    [current],
  );
  const forms = useMemo(
    () => new Map<string, Form>(catalog?.forms.map((f) => [f.id, f]) ?? []),
    [catalog],
  );
  const views = useMemo(() => {
    const map = new Map<string, FormView>();
    for (const formId of draft.slots)
      if (formId) map.set(formId, formView(formId, forms, catalog));
    return map;
  }, [draft.slots, forms, catalog]);
  const affected = affectedSelections(draft, index);
  const review = needsReview(draft, index) || forced;
  const actors = useMemo(
    () => actorOptions(draft.slots, forms, catalog),
    [draft.slots, forms, catalog],
  );
  const guidanceChanged = guidanceAffected(draft);
  const guidanceNotices = new Map(
    guidanceChanged.map((a) => [
      `${a.phase}:${a.step}`,
      `Check this step: ${a.slots
        .map((slot) => {
          const formId = draft.slots[slot];
          return `${positionLabels[slot]} now ${formId ? `holds ${formView(formId, forms, catalog).name}` : "is empty"}`;
        })
        .join("; ")}. Its acting slots were kept as they were.`,
    ]),
  );
  const filled = filledCount(draft);

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);

  // Nothing is written once the screen, the request or the account is gone:
  // the account cleanup always wins over a late answer.
  const keep = (d = latest.current) =>
    alive() &&
    writeDraft(draftStore(), account, scopeOf(target), d, {
      proposalId,
      ...(target.mode === "edit" ? { baseRevision: target.revision } : {}),
    });

  // Kept on this device, scoped to this account and this request or proposal,
  // once the author changed something. Changes from an earlier revision wait for
  // the author's choice and are never overwritten by this write.
  useEffect(() => {
    if (!changed.current || phase.kind === "sent" || earlier) return;
    const timer = window.setTimeout(() => {
      if (!confirmed.current) keep();
    }, 300);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, phase.kind, account, earlier]);

  function edit(action: Parameters<typeof draftReducer>[1]) {
    changed.current = true;
    latest.current = draftReducer(latest.current, action);
    dispatch(action);
    // After a confirmed send the screen may be left at any moment: what the
    // author changes is stored now, not after a debounce that leaving cancels
    // (F40-2). Nothing is written once the screen or the account is gone.
    if (confirmed.current && settled.current && alive())
      setHoldKept(record(settled.current).kept);
  }

  /** Opens the Videos section first, so the field the editor focuses is visible (F40-3). */
  function checkVideos() {
    const editor = videoEditor.current;
    const videos = latest.current.kept.videos ?? [];
    if (!editor || editor.peek(videos).valid) return true;
    flushSync(() => setVideosOpen(true));
    editor.check(videos);
    // Clear of the sticky formation strip and action bar.
    if (document.activeElement instanceof HTMLElement)
      document.activeElement.scrollIntoView({ block: "center" });
    return false;
  }

  // An edit's gate opens only with a newer successful read of the proposal.
  useEffect(() => {
    const gate = recoveryRef.current;
    if (gate?.kind === "reload" && readAt !== gate.readAt) {
      setRecovery(null);
      setForced(true);
    }
  }, [readAt]);

  function choose(formId: string) {
    const { result } = pick(draft, formId, forms);
    const name = formView(formId, forms, catalog).name;
    if (result.kind === "conflict") {
      setAnnouncement(
        `Another style of ${name} is already in ${positionLabels[result.other]}. Remove it there first.`,
      );
      return;
    }
    edit({ type: "pick", formId, catalog: forms });
    setAnnouncement(
      result.kind === "removed"
        ? `${name} removed from ${positionLabels[result.position]}.`
        : result.kind === "replaced"
          ? `${name} replaced ${formView(result.previous, forms, catalog).name} in ${positionLabels[result.position]}.`
          : result.kind === "alter-warning"
            ? `${name} placed in ${positionLabels[result.position]}. Another style is in ${positionLabels[result.other]}; check that the game allows both.`
            : `${name} placed in ${positionLabels[result.position]}.`,
    );
  }

  function sidekick(position: SidekickPosition, value: string) {
    const reference: SidekickReference | null =
      value === "none"
        ? null
        : value === "kept"
          ? draft.sidekicks[position]
          : { kind: "catalog", formId: value.slice("catalog:".length) };
    const { result } = chooseSidekick(draft, position, reference);
    edit({ type: "sidekick", position, reference });
    if (result.kind === "moved")
      setAnnouncement(
        `${sidekickName(reference)} moved from ${sidekickLabels[result.from]} to ${sidekickLabels[position]}.`,
      );
    else if (result.kind === "both-styles")
      setAnnouncement(
        "Two styles of one Sidekick are chosen. The game rule for this is unverified.",
      );
  }

  function keepEarlier() {
    if (!earlier) return;
    const base = draftFromEnvelope(
      (target as Extract<BuilderTarget, { mode: "edit" }>).envelope,
      (target as Extract<BuilderTarget, { mode: "edit" }>).alias,
      (target as Extract<BuilderTarget, { mode: "edit" }>).proposalVersion,
    );
    edit({ type: "replace", draft: restoreDraft(earlier, base) });
    setEarlier(null);
    setNotice({
      tone: "info",
      message:
        "Your changes are applied to the latest saved version. Check them before saving.",
    });
  }

  function discardEarlier() {
    removeDraft(draftStore(), account, scopeOf(target));
    setEarlier(null);
    setNotice({
      tone: "info",
      message: "Your earlier changes were discarded.",
    });
  }

  async function refreshSnapshot(reason: string, force = false) {
    try {
      const next = await reload(signal());
      if (!alive()) return;
      if (next.kind === "ended") {
        setPhase({ kind: "ended", message: next.message });
        return;
      }
      if (next.kind === "moved") {
        keep();
        setNotice({
          tone: "warning",
          message:
            "This proposal was saved somewhere else since you opened it. Load the latest version: your changes here are kept for you to review.",
          action: "reload-latest",
        });
        return;
      }
      // A different recovery generation means the service was restored: the
      // author looks again before anything is sent against it.
      if (
        next.generation &&
        generation.current &&
        next.generation !== generation.current
      )
        force = true;
      if (next.generation) generation.current = next.generation;
      if (force) setForced(true);
      // The request was read again: what remains is the author's explicit review.
      if (recoveryRef.current?.kind === "reread") {
        setForced(true);
        setRecovery(null);
      }
      setCurrent(next.current);
      setNotice({ tone: "warning", message: reason });
      requestAnimationFrame(() =>
        reviewRef.current?.focus({ preventScroll: false }),
      );
    } catch {
      if (!alive()) return;
      setNotice({
        tone: "error",
        message:
          "The request couldn’t be read again. Check your connection and try again. Your draft is kept.",
        action: "reread",
      });
    }
  }

  /**
   * The proposal ends here only for its own receipt. The draft goes only when
   * what was confirmed is the draft as the author last left it; otherwise the
   * later changes stay on this device, also under the proposal at the confirmed
   * revision, so editing it from My contributions opens with them.
   */
  function finish(
    saved: string,
    sent: { alias: string; content: unknown } | null,
    revision?: number,
  ) {
    if (!alive() || saved !== proposalId) return;
    if (target.mode === "new") recordOnce("proposal sent", proposalId);
    settled.current = { sent, ...(revision ? { revision } : {}) };
    confirmed.current = true;
    // Stored now, so changes made after the send stay recoverable at the
    // confirmed revision even if the author leaves this screen next.
    const outcome = record(settled.current);
    setHoldKept(outcome.kept);
    // A link or start time still being typed is not in the draft: the screen
    // waits for the author instead of dropping it with the editor, and keeps
    // storing what they change meanwhile.
    if (!videoEditor.current?.peek(latest.current.kept.videos ?? []).valid) {
      setAwaiting("input");
      setNotice(null);
      return;
    }
    // Later changes this browser would not keep are not reported as kept.
    if (!outcome.kept) {
      setAwaiting("storage");
      setNotice(null);
      return;
    }
    showSent(saved, outcome);
  }

  /**
   * `same`: the latest draft is exactly what was confirmed, so the drafts go.
   * Otherwise the later changes are kept for a later, explicit save, also under
   * the proposal at the confirmed revision; `kept` says whether this browser
   * actually stored them. It is never assumed.
   */
  function record(outcome: NonNullable<typeof settled.current>) {
    if (!alive()) return { same: false, kept: false };
    const store = draftStore();
    const same = !!outcome.sent && carries(latest.current, outcome.sent);
    if (same) {
      removeDraft(store, account, scopeOf(target));
      if (target.mode === "new")
        removeDraft(store, account, { kind: "proposal", proposalId });
      return { same, kept: true };
    }
    // Both writes run: an incomplete first write must not skip the copy at the
    // confirmed revision, which still holds the rest of the draft (F40-4).
    const here = keep();
    const atRevision =
      !outcome.revision ||
      writeDraft(
        store,
        account,
        { kind: "proposal", proposalId },
        latest.current,
        { proposalId, baseRevision: outcome.revision },
      );
    return { same, kept: here && atRevision };
  }

  function showSent(saved: string, outcome: { same: boolean; kept: boolean }) {
    setAwaiting(null);
    changed.current = false;
    setNotice(null);
    setPhase({
      kind: "sent",
      proposalId: saved,
      laterKept: !outcome.same,
      ...(outcome.same || outcome.kept ? {} : { notKept: true }),
    });
  }

  function continueAwaiting() {
    const settledOutcome = settled.current;
    if (!awaiting || !settledOutcome) return;
    if (!checkVideos()) return;
    const outcome = record(settledOutcome);
    setHoldKept(outcome.kept);
    // Changes this browser would not keep are shown once more before leaving.
    if (!outcome.kept && awaiting !== "storage") {
      setAwaiting("storage");
      return;
    }
    showSent(proposalId, outcome);
  }

  async function settle() {
    const outcome = await commands.reconcile(intent);
    if (!alive()) return;
    if (outcome.status === "failed")
      return setNotice({ tone: "error", message: outcome.message });
    if (outcome.status !== "reconciled") return;
    if (outcome.verdict === "committed")
      return finish(
        outcome.proposalId,
        outcome.sent.kind !== "withdraw" ? outcome.sent : null,
        outcome.revision,
      );
    if (outcome.verdict === "absent")
      return setNotice({
        tone: "info",
        message:
          target.mode === "new"
            ? "Your proposal isn’t on the server yet. If that attempt is still being processed it may still arrive; sending again can’t create a second copy."
            : "Your change isn’t on the server yet. If that attempt is still being processed it may still arrive; saving again can’t apply it twice.",
      });
    keep();
    return target.mode === "new"
      ? setNotice({
          tone: "warning",
          message:
            "A proposal from this draft exists, but it isn’t what this attempt carried, so we can’t say your latest changes were saved. Open it in My contributions to check.",
          action: "open-existing",
        })
      : setNotice({
          tone: "warning",
          message:
            "This proposal changed after your attempt, so we can’t tell whether your change was saved. Load the latest version: your changes here are kept for you to review.",
          action: "reload-latest",
        });
  }

  /** Another proposal's unknown outcome, settled for that proposal only. */
  async function settleOther() {
    if (!other) return;
    const outcome = await commands.reconcile(other.intent);
    if (!alive()) return;
    if (outcome.status === "failed")
      return setNotice({ tone: "error", message: outcome.message });
    if (outcome.status !== "reconciled") return;
    setNotice({
      tone: outcome.verdict === "committed" ? "info" : "warning",
      message:
        outcome.verdict === "committed"
          ? "Your earlier change to the other proposal was saved. You can send this one now."
          : outcome.verdict === "absent"
            ? "Your earlier change to the other proposal isn’t on the server yet. Open it from My contributions to try again."
            : "The other proposal changed since, so that earlier attempt can’t be confirmed. Open it from My contributions to review it.",
    });
  }

  async function existing() {
    try {
      const read = await fetchContribution(account, proposalId, signal());
      if (!alive()) return;
      const sent = attempted.current;
      if (
        sent &&
        read.state === "active" &&
        read.snapshotVersion === sent.version &&
        sameCommandInput(
          { alias: read.alias, content: read.content },
          { alias: sent.alias, content: sent.content },
        )
      )
        return finish(proposalId, sent, read.revision);
      keep();
      setNotice({
        tone: "warning",
        message:
          "A proposal from this draft was already sent, but it doesn’t match your latest changes. Edit it from My contributions to update it.",
        action: "open-existing",
      });
    } catch {
      if (!alive()) return;
      setNotice({
        tone: "error",
        message:
          "A proposal from this draft was already sent, but it couldn’t be read right now. Check My contributions.",
        action: "open-existing",
      });
    }
  }

  async function handle(outcome: ContributorOutcome) {
    if (!alive()) return;
    switch (outcome.status) {
      case "busy":
        return;
      case "ok":
        return finish(
          outcome.result.proposalId,
          outcome.sent.kind !== "withdraw" ? outcome.sent : null,
          outcome.result.revision,
        );
      case "uncertain":
        // The held attempt's own notice says so, with its retry.
        return setNotice(null);
      case "not-sent":
        return outcome.interrupted
          ? undefined
          : setNotice({ tone: "error", message: outcome.message });
      case "blocked":
        return setNotice({ tone: "warning", message: outcome.message });
    }
    switch (outcome.code) {
      case "snapshot-stale":
        return refreshSnapshot(contributorMessage("snapshot-stale"));
      case "stale-generation":
        // The gate closes here, before any read: neither a dismissed notice
        // nor a failed read can let the next send through.
        generation.current = undefined;
        keep();
        if (target.mode === "edit") {
          setRecovery({ kind: "reload", readAt });
          return setNotice({
            tone: "warning",
            message: restoredMessage.reload,
            action: "reload-latest",
          });
        }
        setRecovery({ kind: "reread" });
        return refreshSnapshot(
          "EdenForge was restored since you started. Check your team against the request as it is now, then send again.",
          true,
        );
      case "proposal-conflict":
        keep();
        return setNotice({
          tone: "warning",
          message:
            "This proposal was saved somewhere else since you opened it. Load the latest version: your changes here are kept for you to review.",
          action: "reload-latest",
        });
      case "proposal-exists":
        return existing();
      case "request-closed":
      case "request-unavailable":
        return setPhase({ kind: "ended", message: outcome.message });
      default:
        return setNotice({ tone: "error", message: outcome.message });
    }
  }

  async function retry() {
    setNotice(null);
    await handle(await commands.retry(intent));
  }

  async function send() {
    if (commands.busy || sending.current || awaiting) return;
    const gate = recoveryRef.current;
    if (gate) {
      setNotice({
        tone: "warning",
        message: restoredMessage[gate.kind],
        action: gate.kind === "reload" ? "reload-latest" : "reread",
      });
      return;
    }
    setTried(true);
    setEditorError(null);
    // Gate B: the video editor exactly as it is now. A link that was typed but
    // not added, or a start time that does not parse, stops the send beside its
    // field; nothing is added or dropped for the author.
    if (!checkVideos()) return;
    const built = buildEnvelope(latest.current);
    if (!built.ok) {
      if (built.problem === "no-character")
        document.querySelector<HTMLButtonElement>('[data-slot="0"]')?.focus();
      else if (built.problem === "no-alias")
        aliasRef.current?.querySelector("input")?.focus();
      else if (built.problem === "invalid-guidance") {
        setGuidanceOpen(true);
        setEditorError({
          on: "guidance",
          message:
            "Part of the combat guidance can’t be sent as it is. Check the steps and phase titles, then send again.",
        });
      } else if (built.problem === "invalid-videos") {
        setVideosOpen(true);
        setEditorError({
          on: "videos",
          message: "Check the attached videos, then send again.",
        });
      } else
        setNotice({
          tone: "error",
          message: contributorMessage("invalid-input"),
        });
      return;
    }
    if (earlier) {
      earlierRef.current?.focus();
      return;
    }
    if (review) {
      reviewRef.current?.focus();
      return;
    }
    // Gate A: steps whose acting slot changed wait for the author's review.
    if (guidanceAffected(latest.current).length) {
      setGuidanceOpen(true);
      guidanceReviewRef.current?.focus();
      return;
    }
    setNotice(null);
    const operation: ContributorCommand["operation"] =
      target.mode === "new"
        ? {
            kind: "submit",
            requestId: target.requestId,
            proposalId,
            token: target.token,
            expectedSnapshotVersion: index.version,
            alias: built.alias,
            content: built.envelope,
          }
        : {
            kind: "revise",
            requestId: target.requestId,
            proposalId,
            expectedRevision: target.revision,
            expectedSnapshotVersion: index.version,
            alias: built.alias,
            content: built.envelope,
          };
    attempted.current = {
      alias: built.alias,
      content: built.envelope,
      version: index.version,
    };
    // The identity goes on the device before anything leaves it, so a reload
    // after an unknown outcome sends under the same proposal and the server's
    // proposal-exists check prevents a second copy. Only ids and text are kept.
    // An edit's text is kept the same way, so leaving after an unknown outcome
    // loses nothing the author wrote.
    const kept = keep();
    if (target.mode === "new") setIdentityKept(kept);
    sending.current = true;
    try {
      const outcome = await commands.run(intent, async (claim) => {
        // Read under the workflow's own claim: the account cleanup aborts it,
        // and a second click finds the claim instead of a second lookup.
        if (!generation.current)
          generation.current = (
            await fetchContributions(account, undefined, claim)
          ).generation;
        return { generation: generation.current, operation };
      });
      await handle(outcome);
    } finally {
      sending.current = false;
    }
  }

  if (phase.kind === "sent")
    return (
      <div className="mx-auto flex w-full max-w-[600px] flex-col items-center gap-4 px-5 py-12 text-center">
        <span className="rounded-full bg-success-tint px-3 py-1 font-sans text-[12.5px] font-semibold uppercase tracking-[0.14em] text-success">
          {target.mode === "new" ? "Sent" : "Updated"}
        </span>
        <h1
          ref={(el) => el?.focus()}
          tabIndex={-1}
          className="font-serif text-[30px] leading-tight focus:outline-none"
        >
          {target.mode === "new" ? "Proposal sent" : "Proposal updated"}
        </h1>
        <p className="font-sans text-[15px] text-text-2 [text-wrap:pretty]">
          Only the requester and you can see it. You appear as{" "}
          <b className="[overflow-wrap:anywhere]">{draft.alias.trim()}</b>. You
          can edit or withdraw it from My contributions while the request is
          open.
        </p>
        {!phase.laterKept && filled > 0 && (
          <SentTeam slots={draft.slots} views={views} name={draft.name} />
        )}
        {phase.laterKept && phase.notKept && (
          <p
            data-later-not-kept
            className="font-sans text-[14.5px] text-text-2 [text-wrap:pretty]"
          >
            What was saved is the attempt you sent earlier. Changes you made
            after it weren’t part of it, and they couldn’t all be kept on this
            device.
          </p>
        )}
        {phase.laterKept && !phase.notKept && (
          <p
            data-later-kept
            className="font-sans text-[14.5px] text-text-2 [text-wrap:pretty]"
          >
            What was saved is the attempt you sent earlier. Changes you made
            after it weren’t part of it; they are still in your draft on this
            device
            {target.mode === "new"
              ? ", and you can apply them by editing the proposal from My contributions"
              : ""}
            .
          </p>
        )}
        <div className="flex flex-wrap justify-center gap-2">
          {done(phase.proposalId)}
        </div>
      </div>
    );

  if (phase.kind === "ended")
    return (
      <div className="mx-auto flex w-full max-w-[600px] flex-col gap-4 px-5 py-10">
        <InlineNotice tone="warning" title="This request can’t take proposals">
          {phase.message} Nothing was sent.
          {target.mode === "new" &&
            " Your draft is kept on this device for 30 days."}
        </InlineNotice>
        <div className="flex flex-wrap gap-2">
          <Button
            onClick={onExit}
            icon={<ArrowLeft size={16} aria-hidden="true" />}
          >
            {exitLabel}
          </Button>
          <a
            href={contributionsHref}
            className="inline-flex h-11 items-center rounded-md px-3 font-serif text-[15px] font-medium text-gold-ink hover:bg-secondary"
          >
            My contributions
          </a>
        </div>
      </div>
    );

  const phases = draft.kept.guidance?.phases ?? [];
  const videos = draft.kept.videos ?? [];
  const totals = guidanceSummary(phases);
  const sendingNow = !!own && own.phase !== "uncertain";
  const status = sendingNow
    ? "Sending…"
    : awaiting === "input"
      ? "Already saved · resolve the video field, then press Continue above"
      : awaiting === "storage"
        ? "Already saved · your later changes aren’t all kept on this device"
        : tried && filled === 0
          ? "Choose at least one character to send."
          : tried && !draft.alias.trim()
            ? "Add a display name to send."
            : review
              ? "Review the updated character list before sending."
              : guidanceChanged.length
                ? "Review the combat guidance before sending."
                : filled === 0
                  ? "No characters placed yet · choose one to send"
                  : storageOk
                    ? `${filled} ${filled === 1 ? "character" : "characters"} placed · draft kept on this device`
                    : "This browser isn’t keeping drafts · keep this page open until it’s sent";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="mx-auto flex w-full max-w-[1120px] flex-1 flex-col gap-4 px-3.5 pb-8 pt-4 md:px-6">
        <div>
          <Button
            variant="tertiary"
            onClick={onExit}
            icon={<ArrowLeft size={16} aria-hidden="true" />}
            className="-ml-2"
          >
            {exitLabel}
          </Button>
        </div>
        <div className="flex flex-col gap-1">
          <span className="font-sans text-[12px] font-semibold uppercase tracking-[0.14em] text-gold-ink">
            {target.mode === "new" ? "Propose a team" : "Edit proposal"}
          </span>
          <h1
            ref={heading}
            tabIndex={-1}
            className="font-serif text-[26px] leading-[1.2] [overflow-wrap:anywhere] focus:outline-none md:text-[30px]"
          >
            For “{target.title}”
          </h1>
          <p className="max-w-[68ch] font-sans text-[14px] text-text-2">
            Choose a slot, then a character. Nothing is sent until you choose
            to.
          </p>
        </div>

        {index.team && filled === 0 && (
          <section
            aria-label="Their team"
            className="flex max-w-[68ch] flex-wrap items-center gap-x-4 gap-y-2.5 rounded-md border border-border bg-surface px-3.5 py-3"
          >
            <p className="min-w-[min(100%,14rem)] flex-1 font-sans text-[14px] text-text-2">
              <b className="font-semibold text-text">
                Improve the team they use now.
              </b>{" "}
              It places their characters, and you change only what you would
              change.
            </p>
            <Button
              variant="primary"
              onClick={() => {
                edit({ type: "start", team: index.team! });
                setAnnouncement(
                  "Their team is in place. Choose a position to change it.",
                );
                // This card leaves the page, so the focus goes to what it filled.
                requestAnimationFrame(() =>
                  document
                    .querySelector<HTMLButtonElement>('[data-slot="0"]')
                    ?.focus(),
                );
              }}
            >
              Start from their team
            </Button>
          </section>
        )}

        {challenge && (
          <details className="group max-w-[68ch] rounded-md border border-border bg-surface">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-3.5 py-2 font-serif text-[14px] font-semibold text-text [&::-webkit-details-marker]:hidden">
              <span>
                What they asked for
                {challenge.constraints.length > 0 && (
                  <span className="ml-2 font-normal text-text-2">
                    {challenge.constraints.length}{" "}
                    {challenge.constraints.length === 1
                      ? "constraint"
                      : "constraints"}
                  </span>
                )}
              </span>
              <ChevronDown
                size={18}
                aria-hidden="true"
                className="shrink-0 text-text-3 transition-transform group-open:rotate-180"
              />
            </summary>
            <div className="flex flex-col gap-2 border-t border-border px-3.5 py-3 font-sans text-[14px] leading-[1.55] text-text-2">
              <p className="m-0 whitespace-pre-line [overflow-wrap:anywhere]">
                {challenge.description}
              </p>
              {challenge.constraints.length > 0 && (
                <ul className="m-0 list-disc pl-5 [overflow-wrap:anywhere]">
                  {challenge.constraints.map((c, i) => (
                    <li key={i}>{c}</li>
                  ))}
                </ul>
              )}
              {index.characters && index.ids.length > 0 && (
                <p className="m-0">{charactersLine[index.characters]}</p>
              )}
              {index.team && catalog && (
                <div className="flex flex-col gap-2 border-t border-border pt-3">
                  <b className="font-serif text-[14px] font-semibold text-text">
                    The team they use now
                  </b>
                  <CurrentTeam team={index.team} catalog={catalog} />
                </div>
              )}
            </div>
          </details>
        )}

        {!storageOk && (
          <InlineNotice tone="info" live={false}>
            This browser isn’t keeping drafts on this device, so a reload loses
            this draft and can’t recognise an attempt that was already sent.
            Keep this page open until your proposal is sent.
          </InlineNotice>
        )}

        {earlier && (
          <div
            ref={earlierRef}
            tabIndex={-1}
            data-earlier
            className="flex flex-col gap-3 rounded-md border border-[color-mix(in_oklab,var(--ef-warning)_35%,transparent)] bg-warning-tint px-4 py-3.5 font-sans text-[14px] focus:outline-2 focus:outline-offset-2 focus:outline-focus"
          >
            <p className="font-semibold text-text">
              You have changes on this device from an earlier version of this
              proposal.
            </p>
            <p className="text-text-2">
              It was saved again since, so they weren’t applied. Keep them to
              review them on top of the latest version, or discard them.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" onClick={keepEarlier}>
                Keep my changes
              </Button>
              <Button onClick={discardEarlier}>Discard them</Button>
            </div>
          </div>
        )}

        {own?.phase === "uncertain" && (
          <InlineNotice
            tone="warning"
            title="We couldn’t confirm that"
            live={false}
            actions={
              <>
                {commands.canRetry(intent) && (
                  <Button onClick={() => void retry()} disabled={commands.busy}>
                    Try the same attempt again
                  </Button>
                )}
                <Button onClick={() => void settle()} disabled={commands.busy}>
                  Check what was saved
                </Button>
              </>
            }
          >
            {uncertainMessage}
            {!identityKept &&
              " This browser couldn’t keep the draft, so don’t reload: settle it here."}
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
                  onClick={() => void settleOther()}
                  disabled={commands.busy}
                >
                  Check what was saved
                </Button>
              </>
            }
          >
            Your attempt to {verbOf[other.kind]} another proposal hasn’t been
            accounted for. Nothing new can be sent until it is; this draft is
            untouched.
          </InlineNotice>
        )}

        {notice && (
          <InlineNotice
            tone={notice.tone}
            title={notice.title}
            actions={
              notice.action === "reload-latest" && onReloadLatest ? (
                <Button variant="primary" onClick={onReloadLatest}>
                  Load the latest version
                </Button>
              ) : notice.action === "reread" ? (
                <Button
                  variant="primary"
                  onClick={() =>
                    void refreshSnapshot(
                      "Check your team against the request as it is now, then send again.",
                      recoveryRef.current?.kind === "reread",
                    )
                  }
                >
                  Read the request again
                </Button>
              ) : notice.action === "open-existing" ? (
                <a
                  href={`/requests?p=${encodeURIComponent(proposalId)}`}
                  className="inline-flex h-11 items-center rounded-md px-3 font-serif text-[15px] font-medium text-gold-ink hover:bg-secondary"
                >
                  Open it in My contributions
                </a>
              ) : undefined
            }
            onDismiss={() => setNotice(null)}
          >
            {notice.message}
          </InlineNotice>
        )}

        {review && (
          <div
            ref={reviewRef}
            tabIndex={-1}
            data-rebase
            className="flex flex-col gap-3 rounded-md border border-[color-mix(in_oklab,var(--ef-warning)_35%,transparent)] bg-warning-tint px-4 py-3.5 font-sans text-[14px] focus:outline-2 focus:outline-offset-2 focus:outline-focus"
          >
            <p className="font-semibold text-text">
              {draft.reviewedVersion !== index.version
                ? `The requester updated the characters they share (v${draft.reviewedVersion} → v${index.version}).`
                : "Check your team against the request as it is now."}
            </p>
            {affected.length > 0 ? (
              <>
                <p className="text-text-2">
                  {affected.length} of your characters{" "}
                  {affected.length === 1 ? "is" : "are"} no longer in the shared
                  list and {affected.length === 1 ? "is" : "are"} marked “!”.
                  Keep or replace {affected.length === 1 ? "it" : "them"}:
                  nothing was swapped for you.
                </p>
                <ul className="flex flex-col gap-2">
                  {affected.map(({ position, formId }) => (
                    <li
                      key={position}
                      className="flex flex-wrap items-center gap-x-3 gap-y-1"
                    >
                      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                        <b>{positionLabels[position]}</b> ·{" "}
                        {formView(formId, forms, catalog).full}
                      </span>
                      <Button
                        onClick={() => edit({ type: "remove", position })}
                      >
                        Remove
                      </Button>
                      <Button
                        variant="tertiary"
                        onClick={() => edit({ type: "select", position })}
                      >
                        Replace
                      </Button>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="text-text-2">
                {index.characters === "any"
                  ? "This request welcomes any character."
                  : "Your characters are all still shared."}
              </p>
            )}
            <p className="text-text-2">
              Your explanation, alias and Sidekicks are kept.
            </p>
            <div>
              <Button
                variant="primary"
                onClick={() => {
                  edit({ type: "reviewed", version: index.version });
                  setForced(false);
                  setAnnouncement(
                    `Reviewed against snapshot v${index.version}.`,
                  );
                }}
              >
                I’ve reviewed my team
              </Button>
            </div>
          </div>
        )}

        {guidanceChanged.length > 0 && (
          <div
            ref={guidanceReviewRef}
            tabIndex={-1}
            data-guidance-review
            className="flex flex-col gap-3 rounded-md border border-[color-mix(in_oklab,var(--ef-warning)_35%,transparent)] bg-warning-tint px-4 py-3.5 font-sans text-[14px] focus:outline-2 focus:outline-offset-2 focus:outline-focus"
          >
            <p className="font-semibold text-text">
              Your team changed in{" "}
              {guidanceChanged.length === 1 ? "a slot" : "slots"} your combat
              guidance refers to.
            </p>
            <p className="text-text-2">
              {guidanceChanged.length === 1
                ? "Step " + (guidanceChanged[0]!.number + 1) + " is marked."
                : "Steps " +
                  guidanceChanged.map((a) => a.number + 1).join(", ") +
                  " are marked."}{" "}
              Each step still refers to the same slot, whoever is in it now:
              nothing was moved or removed for you. Check them, then confirm.
            </p>
            <div>
              <Button
                variant="primary"
                onClick={() => {
                  edit({ type: "guidance-reviewed" });
                  setAnnouncement("Combat guidance reviewed.");
                }}
              >
                I’ve reviewed the guidance
              </Button>
            </div>
          </div>
        )}

        {awaiting && (
          <div data-awaiting={awaiting}>
            <InlineNotice
              tone="warning"
              title={
                target.mode === "new" ? "Proposal sent" : "Proposal updated"
              }
              actions={
                <Button variant="primary" onClick={continueAwaiting}>
                  Continue
                </Button>
              }
            >
              {awaiting === "input" ? (
                <>
                  What you sent earlier was saved. A video link or start time
                  you are still typing below isn’t part of it and isn’t saved
                  yet: add it, correct it or clear it, then continue.{" "}
                  {holdKept
                    ? "Anything else you changed since stays in your draft on this device."
                    : "The other changes you made since couldn’t all be kept on this device, so copy anything you need before you leave."}
                </>
              ) : (
                <>
                  What you sent earlier was saved. The changes you made after it
                  couldn’t all be kept on this device, so what wasn’t kept will
                  be lost when you leave this screen. Copy anything you want to
                  keep, then continue.
                </>
              )}
            </InlineNotice>
          </div>
        )}

        <div className="grid items-start gap-x-6 gap-y-4 [grid-template-areas:'strip'_'side'_'roster'_'rest'] lg:grid-cols-[minmax(0,1fr)_minmax(360px,420px)] lg:[grid-template-areas:'strip_roster'_'side_roster'_'rest_roster']">
          <div
            ref={stripRef}
            className={cn(
              "sticky z-[4] -mx-3.5 border-b border-border bg-canvas px-3.5 pb-2.5 pt-2 [grid-area:strip] md:-mx-6 md:px-6 lg:static lg:mx-0 lg:border-0 lg:bg-transparent lg:p-0",
              stickyTop,
            )}
          >
            <FormationStrip
              slots={draft.slots}
              selected={draft.selected}
              views={views}
              affected={new Set(affected.map((a) => a.position))}
              announcement={announcement}
              onSelect={(position) => edit({ type: "select", position })}
              onRemove={(position) => {
                const formId = draft.slots[position];
                edit({ type: "remove", position });
                if (formId)
                  setAnnouncement(
                    `${formView(formId, forms, catalog).name} removed from ${positionLabels[position]}.`,
                  );
              }}
              onClear={() => {
                setUndoClear(latest.current);
                edit({ type: "clear" });
                setAnnouncement("Team cleared.");
              }}
              canUndo={undoClear !== null && filled === 0}
              onUndo={() => {
                if (!undoClear) return;
                edit({ type: "replace", draft: undoClear });
                setUndoClear(null);
                setAnnouncement("Team restored.");
              }}
            />
          </div>

          <details className="group rounded-md border border-border bg-surface [grid-area:side]">
            <summary className="flex h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 font-serif text-[14px] font-semibold [&::-webkit-details-marker]:hidden">
              <span>
                Sidekicks{" "}
                <span className="font-normal text-text-3">
                  {sidekickPositions.some((p) => draft.sidekicks[p])
                    ? "· chosen"
                    : "· optional"}
                </span>
              </span>
              <ChevronDown
                size={16}
                aria-hidden="true"
                className="text-text-3 transition-transform group-open:rotate-180"
              />
            </summary>
            <div className="grid gap-3 border-t border-border p-3 min-[360px]:grid-cols-2">
              {sidekickPositions.map((position) => (
                <SidekickSelect
                  key={position}
                  position={position}
                  value={draft.sidekicks[position]}
                  onChange={(value) => sidekick(position, value)}
                />
              ))}
            </div>
          </details>

          <div className="min-w-0 [grid-area:roster] lg:sticky lg:top-3 lg:max-h-[calc(100dvh-120px)] lg:overflow-y-auto">
            {catalog ? (
              <SnapshotRoster
                index={index}
                catalog={catalog}
                forms={forms}
                slots={draft.slots}
                selected={draft.selected}
                onPick={choose}
              />
            ) : catalogFailed ? (
              <InlineNotice
                tone="warning"
                actions={<Button onClick={retryCatalog}>Try again</Button>}
              >
                The character catalog could not be loaded.
              </InlineNotice>
            ) : (
              <SealedRegion message="Loading characters…" />
            )}
          </div>

          <div
            ref={restRef}
            className="flex min-w-0 flex-col gap-5 [grid-area:rest]"
          >
            <div ref={aliasRef}>
              <Field
                label="Display name"
                value={draft.alias}
                maxLength={limits.alias}
                placeholder="How should the requester see you?"
                hint="Shown instead of your account name. You can change it later; blocking follows your account, not the alias."
                error={
                  tried && !draft.alias.trim()
                    ? "Choose a display name to continue."
                    : undefined
                }
                onChange={(value) =>
                  edit({ type: "text", field: "alias", value })
                }
              />
            </div>
            <Field
              label="Team name"
              optional
              value={draft.name}
              maxLength={teamNameLimit}
              placeholder="For example: Barrier break, then burst"
              onChange={(value) => edit({ type: "text", field: "name", value })}
            />
            <Field
              label="Why this team?"
              optional
              rows={4}
              value={draft.explanation}
              maxLength={explanationLimit}
              placeholder="For example: break the barrier first, then stack buffs before your main attacker goes in."
              hint="Plain text only. A team and a few words is a complete proposal."
              onChange={(value) =>
                edit({ type: "text", field: "explanation", value })
              }
            />
            <GearSection
              slots={draft.slots}
              views={views}
              forms={forms}
              gear={draft.gear}
              index={index}
              onChange={(formId, build) =>
                edit({ type: "gear", formId, build })
              }
            />
            <StrategySection
              title="Combat guidance"
              closedTitle="Add combat guidance"
              icon={<ListOrdered size={18} aria-hidden="true" />}
              open={guidanceOpen}
              onOpenChange={setGuidanceOpen}
              summary={
                phases.length
                  ? `${totals.phases} ${totals.phases === 1 ? "phase" : "phases"} · ${totals.steps} ${totals.steps === 1 ? "step" : "steps"}${guidanceChanged.length ? " · review needed" : ""}`
                  : "Phases and steps, if you want to explain the fight"
              }
            >
              <div className="flex min-w-0 flex-col gap-3" data-guidance-editor>
                {editorError?.on === "guidance" && (
                  <InlineNotice tone="error">
                    {editorError.message}
                  </InlineNotice>
                )}
                <PhaseEditor
                  phases={phases}
                  actors={actors}
                  onChange={(next) => edit({ type: "guidance", phases: next })}
                  stepNotice={(p, s) => guidanceNotices.get(`${p}:${s}`)}
                />
              </div>
            </StrategySection>
            <StrategySection
              title="Videos"
              closedTitle="Attach videos"
              icon={<PlaySquare size={18} aria-hidden="true" />}
              open={videosOpen}
              onOpenChange={setVideosOpen}
              summary={
                videos.length
                  ? `${videos.length} ${videos.length === 1 ? "video" : "videos"} · nothing plays until someone presses Play`
                  : "YouTube links that show the fight"
              }
            >
              <div className="flex min-w-0 flex-col gap-3">
                {editorError?.on === "videos" && (
                  <InlineNotice tone="error">
                    {editorError.message}
                  </InlineNotice>
                )}
                <VideoAttachmentsEditor
                  handle={videoEditor}
                  videos={videos}
                  onChange={(next) => edit({ type: "videos", videos: next })}
                />
              </div>
            </StrategySection>
          </div>
        </div>
      </div>

      <div className="sticky bottom-0 z-[5] border-t border-border bg-plate px-3.5 pb-[calc(10px+var(--ef-safe-bottom))] pt-2.5 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1000px] flex-wrap items-center gap-x-3 gap-y-2">
          <p
            role="status"
            className="min-w-[min(100%,12rem)] flex-1 font-sans text-[13.5px] text-text-2"
          >
            {status}
          </p>
          <Button
            variant="primary"
            onClick={() => void send()}
            data-recovery={recovery?.kind}
            loading={sendingNow}
            disabled={commands.busy || !!awaiting}
            icon={<Send size={16} aria-hidden="true" />}
            className="h-12 shrink-0 px-5 text-[15.5px]"
          >
            {target.mode === "new" ? "Send proposal" : "Save changes"}
          </Button>
        </div>
      </div>
    </div>
  );
}

function SidekickSelect({
  position,
  value,
  onChange,
}: {
  position: SidekickPosition;
  value: SidekickReference | null;
  onChange: (value: string) => void;
}) {
  const id = `sidekick-${position}`;
  const known =
    value?.kind === "catalog" && sidekickById.has(value.formId)
      ? `catalog:${value.formId}`
      : null;
  const selected = value === null ? "none" : (known ?? "kept");
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="font-serif text-[14px] font-semibold">
        {sidekickLabels[position]}
        <span className="ml-1.5 font-normal text-text-3">(optional)</span>
      </label>
      <select
        id={id}
        value={selected}
        onChange={(event) => onChange(event.target.value)}
        className="h-11 w-full min-w-0 rounded-md border border-border-control bg-surface px-3 font-sans text-[15px] text-text focus-visible:border-border-deco focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        <option value="none">None</option>
        {selected === "kept" && (
          // A reference this build cannot list (user-defined or retired) is kept as it is, never replaced.
          <option value="kept">{sidekickName(value)} (kept)</option>
        )}
        {listedSidekicks(
          value?.kind === "catalog" ? value.formId : undefined,
        ).map((candidate) => (
          <option key={candidate.id} value={`catalog:${candidate.id}`}>
            {candidate.style
              ? `${candidate.name} · ${candidate.style}`
              : candidate.name}
          </option>
        ))}
      </select>
    </div>
  );
}
