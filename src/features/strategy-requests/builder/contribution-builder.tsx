"use client";

import {
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ArrowLeft, Send } from "lucide-react";
import { Button } from "../../../components/ui/button";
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
  sidekickCandidates,
  sidekickName,
} from "../../team-builder/sidekicks";
import { newStrategyCommandId } from "../api";
import type { ContributorCommand } from "../contributor-api";
import { Field } from "../inputs";
import { limits } from "../limits";
import type { ProposalEnvelope, StrategySnapshot } from "../schema";
import {
  fetchContribution,
  fetchContributions,
  useContributorCommands,
  ContributorError,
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
  needsReview,
  pick,
  teamNameLimit,
} from "./draft";
import { FormationStrip } from "./formation-strip";
import { contributorMessage } from "./messages";
import { formView, type FormView } from "./present";
import { indexSnapshot } from "./snapshot-index";
import { SnapshotRoster } from "./snapshot-roster";
import {
  draftStore,
  readDraft,
  removeDraft,
  restoreDraft,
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
export type Reload = () => Promise<
  | { kind: "open"; current: BuilderSnapshot; generation?: string }
  | { kind: "ended"; message: string }
>;

type Notice = {
  tone: "info" | "warning" | "error";
  title?: string;
  message: string;
  /** Rendered live from the command state, so Retry appears once the attempt is held. */
  uncertain?: boolean;
};

const scopeOf = (target: BuilderTarget): DraftScope =>
  target.mode === "new"
    ? { kind: "request", requestId: target.requestId }
    : { kind: "proposal", proposalId: target.proposalId };

function initialState(account: string, target: BuilderTarget, version: number) {
  const store = draftStore();
  const scope = scopeOf(target);
  const stored = readDraft(store, account, scope);
  if (target.mode === "new") {
    return stored
      ? {
          draft: restoreDraft(stored),
          proposalId: stored.proposalId,
          restored: true,
          discarded: false,
        }
      : {
          draft: emptyDraft(version),
          proposalId: newStrategyCommandId(),
          restored: false,
          discarded: false,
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
      discarded: false,
    };
  // Local changes made on another revision would overwrite what was saved since: they are not reapplied.
  if (stored) removeDraft(store, account, scope);
  return {
    draft: base,
    proposalId: target.proposalId,
    restored: false,
    discarded: !!stored,
  };
}

export function ContributionBuilder({
  account,
  target,
  initial,
  catalog,
  catalogFailed,
  retryCatalog,
  reload,
  onExit,
  exitLabel,
  contributionsHref,
  stickyTop = "top-0",
  done,
}: {
  account: string;
  target: BuilderTarget;
  initial: BuilderSnapshot;
  catalog: Catalog | undefined;
  catalogFailed: boolean;
  retryCatalog: () => void;
  reload: Reload;
  onExit: () => void;
  exitLabel: string;
  /** A plain link: on /r every way out is a full navigation. */
  contributionsHref: string;
  stickyTop?: string;
  /** What to offer once the proposal is saved. */
  done: (proposalId: string) => ReactNode;
}) {
  const [start] = useState(() =>
    initialState(account, target, initial.version),
  );
  const [draft, dispatch] = useReducer(draftReducer, start.draft);
  const [current, setCurrent] = useState(initial);
  const [phase, setPhase] = useState<
    | { kind: "editing" }
    | { kind: "sent"; proposalId: string }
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
      : start.discarded
        ? {
            tone: "warning",
            message:
              "Unsaved changes from an older version of this proposal were discarded, because it was saved again since.",
          }
        : null,
  );
  const [announcement, setAnnouncement] = useState("");
  const [tried, setTried] = useState(false);
  const generation = useRef(
    target.mode === "edit" ? target.generation : undefined,
  );
  const commands = useContributorCommands(account);
  const proposalId = start.proposalId;
  const intent = `${target.mode === "new" ? "submit" : "revise"}:${proposalId}`;
  const heading = useRef<HTMLHeadingElement>(null);
  const reviewRef = useRef<HTMLDivElement>(null);
  const aliasRef = useRef<HTMLDivElement>(null);
  const changed = useRef(start.restored);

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
  const review = needsReview(draft, index);
  const filled = filledCount(draft);

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);

  // Kept on this device, scoped to this account and this request or proposal, once the author changed something.
  useEffect(() => {
    if (!changed.current || phase.kind === "sent") return;
    const timer = window.setTimeout(() => {
      writeDraft(draftStore(), account, scopeOf(target), draft, {
        proposalId,
        ...(target.mode === "edit" ? { baseRevision: target.revision } : {}),
      });
    }, 300);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, phase.kind, account]);

  function edit(action: Parameters<typeof draftReducer>[1]) {
    changed.current = true;
    dispatch(action);
  }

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

  async function refreshSnapshot(reason: string) {
    try {
      const next = await reload();
      if (next.kind === "ended") {
        setPhase({ kind: "ended", message: next.message });
        return;
      }
      if (next.generation) generation.current = next.generation;
      setCurrent(next.current);
      setNotice({ tone: "warning", message: reason });
      requestAnimationFrame(() =>
        reviewRef.current?.focus({ preventScroll: false }),
      );
    } catch {
      setNotice({
        tone: "error",
        message:
          "The request couldn’t be read again. Check your connection and try again. Your draft is kept.",
      });
    }
  }

  async function settle() {
    const outcome = await commands.reconcile();
    if (outcome.status === "reconciled") {
      if (outcome.committed) finish(outcome.proposalId);
      else
        setNotice({
          tone: "info",
          message:
            "It wasn’t saved. Nothing reached the requester; you can send it again.",
        });
    } else if (outcome.status === "failed")
      setNotice({
        tone: "error",
        message:
          "We still couldn’t check what was saved. The attempt is kept; try again when the connection is back.",
        uncertain: true,
      });
  }

  function uncertainActions() {
    return (
      <>
        {commands.canRetry && (
          <Button onClick={() => void retry()} disabled={commands.busy}>
            Try the same attempt again
          </Button>
        )}
        <Button onClick={() => void settle()} disabled={commands.busy}>
          Check what was saved
        </Button>
      </>
    );
  }

  function finish(saved: string) {
    removeDraft(draftStore(), account, scopeOf(target));
    changed.current = false;
    setNotice(null);
    setPhase({ kind: "sent", proposalId: saved });
  }

  async function handle(outcome: Awaited<ReturnType<typeof commands.run>>) {
    if (outcome.status === "busy") return;
    if (outcome.status === "ok") return finish(outcome.result.proposalId);
    if (outcome.status === "uncertain")
      return setNotice({
        tone: "warning",
        title: "We couldn’t confirm that",
        message: outcome.message,
        uncertain: true,
      });
    if (outcome.status === "blocked")
      return setNotice({
        tone: "warning",
        message: outcome.message,
        uncertain: true,
      });
    switch (outcome.code) {
      case "snapshot-stale":
        return refreshSnapshot(contributorMessage("snapshot-stale"));
      case "stale-generation":
        generation.current = undefined;
        return setNotice({ tone: "warning", message: outcome.message });
      case "proposal-exists": {
        // A draft sent earlier from this device under the same identity: read it rather than send it twice.
        try {
          await fetchContribution(account, proposalId);
          return finish(proposalId);
        } catch {
          return setNotice({ tone: "error", message: outcome.message });
        }
      }
      case "request-closed":
      case "request-unavailable":
        return setPhase({ kind: "ended", message: outcome.message });
      default:
        return setNotice({ tone: "error", message: outcome.message });
    }
  }

  async function retry() {
    setNotice(null);
    await handle(await commands.retry());
  }

  async function send() {
    if (commands.busy) return;
    setTried(true);
    const built = buildEnvelope(draft);
    if (!built.ok) {
      if (built.problem === "no-character")
        document.querySelector<HTMLButtonElement>('[data-slot="0"]')?.focus();
      else if (built.problem === "no-alias")
        aliasRef.current?.querySelector("input")?.focus();
      else
        setNotice({
          tone: "error",
          message: contributorMessage("invalid-input"),
        });
      return;
    }
    if (review) {
      reviewRef.current?.focus();
      return;
    }
    setNotice(null);
    if (!generation.current) {
      try {
        generation.current = (
          await fetchContributions(account, undefined)
        ).generation;
      } catch (error) {
        return setNotice({
          tone: "error",
          message:
            error instanceof ContributorError
              ? contributorMessage(error.code)
              : "Your proposal couldn’t be sent. Check your connection and try again. Your draft is kept.",
        });
      }
    }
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
    await handle(await commands.run(intent, generation.current, operation));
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
            className="inline-flex h-11 items-center rounded-md px-3 font-sans text-[15px] font-medium text-gold-ink hover:bg-secondary"
          >
            My contributions
          </a>
        </div>
      </div>
    );

  const kept = draft.kept;
  const keptSteps =
    kept.guidance?.phases.reduce((n, p) => n + p.steps.length, 0) ?? 0;
  const keptVideos = kept.videos?.length ?? 0;
  const status = commands.sending
    ? "Sending…"
    : tried && filled === 0
      ? "Choose at least one character to send."
      : tried && !draft.alias.trim()
        ? "Add an alias to send."
        : review
          ? "Review the updated character list before sending."
          : "Draft kept on this device · private to the requester";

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
            Build from the forms the requester shared. Choose a slot, then a
            character. Nothing is sent until you choose to.
          </p>
        </div>

        {notice && (
          <InlineNotice
            tone={notice.tone}
            title={notice.title}
            actions={notice.uncertain ? uncertainActions() : undefined}
            onDismiss={
              commands.uncertain && notice.uncertain
                ? undefined
                : () => setNotice(null)
            }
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
              The requester updated the characters they share (v
              {draft.reviewedVersion} → v{index.version}).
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
                Your characters are all still shared.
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

        {target.mode === "edit" && (keptSteps > 0 || keptVideos > 0) && (
          <InlineNotice tone="info" live={false}>
            This proposal also has{" "}
            {[
              keptSteps > 0 &&
                `combat guidance (${keptSteps} ${keptSteps === 1 ? "step" : "steps"})`,
              keptVideos > 0 &&
                `${keptVideos} ${keptVideos === 1 ? "video" : "videos"}`,
            ]
              .filter(Boolean)
              .join(" and ")}
            . They are kept exactly as they are when you save.
          </InlineNotice>
        )}

        <div className="grid items-start gap-x-6 gap-y-4 [grid-template-areas:'strip'_'side'_'roster'_'rest'] lg:grid-cols-[minmax(0,1fr)_minmax(360px,420px)] lg:[grid-template-areas:'strip_roster'_'side_roster'_'rest_roster']">
          <div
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
                edit({ type: "clear" });
                setAnnouncement("Team cleared.");
              }}
            />
          </div>

          <div className="grid gap-3 [grid-area:side] min-[360px]:grid-cols-2">
            {sidekickPositions.map((position) => (
              <SidekickSelect
                key={position}
                position={position}
                value={draft.sidekicks[position]}
                onChange={(value) => sidekick(position, value)}
              />
            ))}
          </div>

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
              <p role="status" className="font-sans text-[14px] text-text-2">
                Loading characters…
              </p>
            )}
          </div>

          <div className="flex min-w-0 flex-col gap-5 [grid-area:rest]">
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
            <div ref={aliasRef}>
              <Field
                label="Your alias"
                value={draft.alias}
                maxLength={limits.alias}
                placeholder="How should the requester see you?"
                hint="Shown instead of your account name. You can change it later; blocking follows your account, not the alias."
                error={
                  tried && !draft.alias.trim()
                    ? "Choose an alias to continue."
                    : undefined
                }
                onChange={(value) =>
                  edit({ type: "text", field: "alias", value })
                }
              />
            </div>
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
            loading={commands.sending}
            disabled={commands.busy}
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
      <label htmlFor={id} className="font-sans text-[14px] font-semibold">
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
        {sidekickCandidates.map((candidate) => (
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
