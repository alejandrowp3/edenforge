"use client";

import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { clearPickSource, rememberPickSource, SeatMotion } from "./seat-motion";
import { Copy, Pencil, Share, Trash2, Undo2 } from "lucide-react";
import { Dialog } from "../../components/dialog";
import { Button } from "../../components/ui/button";
import { InlineNotice } from "../../components/ui/feedback";
import { useIsMedium, useMediaQuery } from "../../lib/hooks";
import { cn } from "../../lib/cn";
import type { Catalog, Form } from "../catalog/schema";
import { formationIssues } from "./formation";
import { withCatalogEdit, withGrastaOre, withTypedLines } from "./build";
import { SeatConsole, SidekickConsole } from "./console";
import { ChoiceDialog, CommitField, type Choice } from "./fields";
import {
  teamVersion,
  type GuestTeamEdit,
  type GuestTeamEntry,
  type GuestTeamLibrary,
  type TeamVersion,
} from "./library";
import {
  frontlinePositions,
  reservePositions,
  type Assignment,
  type Position,
  type SidekickPosition,
  type SidekickReference,
  type Team,
} from "./model";
import {
  classifyPick,
  editForPick,
  inverseEdit,
  lostDespiteUndo,
  lostOnReplace,
  nextEmptySeat,
  positionLabels,
  positionNumerals,
  sidekickLabels,
  type PickOutcome,
} from "./picks";
import { formTitle, ownershipFor, purposes as presetPurposes } from "./present";
import {
  RosterBack,
  RosterComplete,
  RosterContent,
  RosterDock,
  RosterModal,
  dockClass,
} from "./roster";
import { explainResult, type TeamResult } from "./runtime";
import { FrontSeat, ReserveSeat, SidekickSeat } from "./seats";
import { ElementBalance, frontlineBalance } from "./balance";
import { classifySidekickPick, sidekickIds, sidekickName } from "./sidekicks";
import { pointsFor } from "../collection/model";
import { summarizeTeam, type CollectionAvailability } from "./composition";
import { useSettled } from "./double-click";
import { TeamSummary } from "./summary";

type Snapshot = { version: TeamVersion; team: Team };
export type Selection =
  | { kind: "seat"; position: Position }
  | { kind: "sidekick"; position: SidekickPosition };
/**
 * What the roster is doing. `fill` offers one empty position after another, `replace` changes the selected character
 * and closes, and `done` offers the next step once a row is full (`last` is where focus returns).
 */
type Picker =
  { mode: "fill" } | { mode: "replace" } | { mode: "done"; last: Position };
type Notice = {
  tone: "success" | "error";
  message: string;
  undo?: { version: TeamVersion; edit: GuestTeamEdit };
  settled?: boolean;
};
type Pending = {
  title: string;
  eyebrow?: string;
  body: ReactNode;
  choices: Choice[];
};

const seatKey = (position: Position) => `seat-${position}`;
const undoId = "team-undo";

/** Undo leaves with its message. If focus went with it, continue in the open picker, or at the given seat. */
function returnFocus(seat: string) {
  window.setTimeout(() => {
    if (document.activeElement && document.activeElement !== document.body)
      return;
    const touch = window.matchMedia("(pointer: coarse)").matches;
    const sheet = document.querySelector<HTMLElement>(
      'dialog[open]:not([aria-label="Roster"]) button[aria-label="Close dialog"]',
    );
    // The page behind an open sheet cannot take the focus.
    if (sheet) return sheet.focus({ preventScroll: true });
    for (const id of [touch ? "" : "roster-search", "roster-title", seat]) {
      const target = document.getElementById(id);
      if (target) return target.focus({ preventScroll: true });
    }
  }, 60);
}

function focusLater(id: string) {
  const focus = () =>
    document.getElementById(id)?.focus({ preventScroll: true });
  window.requestAnimationFrame(() => {
    focus();
    // A closing native dialog can hand focus back after this frame: to the page, or to the position that opened it.
    window.setTimeout(() => {
      const now = document.activeElement;
      if (!now || now === document.body || /^seat-\d$/.test(now.id)) focus();
    }, 120);
  });
}

function isTyping(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
  );
}

/** The selected team: formation, consoles, roster, rules and summary, bound to the guest store through revision-checked edits. */
export function TeamEditor({
  catalog,
  entry,
  library,
  source,
  writable,
  editTeam,
  cloud = false,
  readOnlyMessage,
  recovery,
  saveIssue,
  start,
  onStarted,
  menu,
  place,
  below,
  onRename,
  onDuplicate,
  onShare,
  onDelete,
}: {
  catalog: Catalog;
  entry: GuestTeamEntry;
  library: GuestTeamLibrary;
  source: CollectionAvailability;
  writable: boolean;
  editTeam: (version: TeamVersion, edit: GuestTeamEdit) => Promise<TeamResult>;
  cloud?: boolean;
  /** Why Cloud edits are unavailable right now (saving, unconfirmed, offline). */
  readOnlyMessage?: string;
  /** Exact-retry recovery shown beside the editor while a Cloud save is unconfirmed. */
  recovery?: ReactNode;
  /** Why the last Cloud save was turned down, once that is known. */
  saveIssue?: string;
  /** A team that was just created opens here at once: a position's picker or a Sidekick. */
  start?: Selection;
  onStarted?: () => void;
  /** On a phone, the one button that holds this team's actions and the other teams. They would push the seats down. */
  menu?: ReactNode;
  /** Where this team is kept and whether a save is on its way, for the phone header. */
  place?: string;
  /** Something to offer after the formation rather than above it. */
  below?: ReactNode;
  onRename: (entry: GuestTeamEntry) => void;
  onDuplicate: (entry: GuestTeamEntry) => void;
  /** Present only where Team sharing is enabled. */
  onShare?: (entry: GuestTeamEntry) => void;
  onDelete: (entry: GuestTeamEntry) => void;
}) {
  const medium = useIsMedium();
  const wide = useMediaQuery("(min-width: 80rem)");
  const { team } = entry;
  const forms = useMemo(
    () => new Map(catalog.forms.map((form) => [form.id, form])),
    [catalog],
  );
  const identityForms = useMemo(() => {
    const byIdentity = new Map<string, Form[]>();
    for (const form of catalog.forms) {
      const list = byIdentity.get(form.identityId);
      if (list) list.push(form);
      else byIdentity.set(form.identityId, [form]);
    }
    return byIdentity;
  }, [catalog]);
  const summary = useMemo(
    () => summarizeTeam(team, forms, source),
    [team, forms, source],
  );
  const issues = useMemo(
    () => formationIssues(team, forms, sidekickIds),
    [team, forms],
  );

  const [selection, setSelection] = useState<Selection | null>(null);
  const [picker, setPicker] = useState<Picker | null>(null);
  const [saving, setSaving] = useState(false);
  const inFlight = useRef<Promise<TeamResult> | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [customPurpose, setCustomPurpose] = useState(false);
  const consoleRef = useRef<HTMLElement>(null);

  // While filling, the target is always an empty position. Whatever fills it moves the picker on: this pick, the exact
  // retry of an unconfirmed Cloud save, or another tab. So the next pick can never replace someone by accident.
  if (
    picker?.mode === "fill" &&
    selection?.kind === "seat" &&
    team.slots[selection.position].assignment
  ) {
    const next = nextEmptySeat(team, selection.position);
    if (next === null) {
      setPicker({ mode: "done", last: selection.position });
      setSelection(null);
    } else setSelection({ kind: "seat", position: next });
  }
  // Removing or moving the character that was being replaced leaves nobody to replace.
  if (
    picker?.mode === "replace" &&
    selection?.kind === "seat" &&
    !team.slots[selection.position].assignment
  )
    setPicker(null);
  // Editing is possible again, so an earlier "outcome unknown" is settled: say what came of it, or nothing.
  // An issue that was there before editing stopped is an older save's, already told.
  // A refusal told by its field is settled already; it leaves with the next save.
  const [held, setHeld] = useState({ writable, issue: saveIssue, notice });
  if (held.writable !== writable) {
    setHeld({ writable, issue: saveIssue, notice });
    if (
      writable &&
      notice?.tone === "error" &&
      (!notice.settled || notice === held.notice)
    )
      setNotice(
        saveIssue && saveIssue !== held.issue
          ? { tone: "error", message: saveIssue, undo: notice.undo }
          : null,
      );
  }
  // An undone placement goes back to the position it emptied, once the team shows it empty (a Cloud team follows its
  // save by a moment) and unless the player has gone somewhere else since.
  const [returning, setReturning] = useState<{
    position: Position;
    picker: Picker | null;
    selection: Selection | null;
  } | null>(null);
  if (returning) {
    if (returning.picker !== picker || returning.selection !== selection)
      setReturning(null);
    else if (!team.slots[returning.position].assignment) {
      setReturning(null);
      setSelection({ kind: "seat", position: returning.position });
      setPicker({ mode: "fill" });
    }
  }
  const settled = useSettled(
    [picker?.mode, selection?.kind, selection?.position, !pending].join(" "),
  );
  // What is open now, for saves that finish after the player has moved on to something else.
  const live = useRef({ picker, selection });
  useEffect(() => {
    live.current = { picker, selection };
  });
  // Text left in a field is saved as the field goes. In Cloud not once the whole editor has gone: by then it can be
  // another account.
  const closed = useRef(false);
  useLayoutEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
    };
  }, []);
  function unsaved(result: TeamResult) {
    // An unconfirmed or paused Cloud save has its own notice, with what to do about it.
    if (cloud && result.status === "unavailable") return;
    const message = `What you last typed was not saved. ${explainResult(result)}`;
    setNotice((now) =>
      now?.undo
        ? {
            ...now,
            tone: "error",
            message: `${now.message} ${message}`,
            settled: true,
          }
        : { tone: "error", message, settled: true },
    );
  }

  const version = teamVersion(library, entry);
  const snapshot = (): Snapshot => ({ version, team });
  const nameOf = (position: Position) => {
    const assignment = team.slots[position].assignment;
    if (!assignment) return null;
    const form = forms.get(assignment.formId);
    return form ? formTitle(form) : "Unavailable form";
  };
  const applying = useRef(false);
  const seatFocusOnly = useRef(false);
  useEffect(() => {
    if (seatFocusOnly.current) {
      // After a move the destination seat keeps focus; the console only follows the character.
      seatFocusOnly.current = false;
    } else if (selection && !picker) showConsole();
    // The console takes focus when it opens or moves to another seat.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection?.kind, selection?.position, wide]);
  /** Focus goes to the panel beside the formation. The page moves only if the panel starts off the screen. */
  function showConsole() {
    const panel = consoleRef.current;
    if (!panel) return;
    panel.focus({ preventScroll: true });
    const { top } = panel.getBoundingClientRect();
    // The page scrolls under the masthead, not under the top of the window.
    const start =
      panel.closest("[data-scroller]")?.getBoundingClientRect().top ?? 0;
    if (top < start || top > window.innerHeight / 2)
      panel.scrollIntoView({ block: "nearest" });
  }

  // The outcome renders a few frames after the save settles and may disable the control that had focus.
  // Watch for a couple of seconds and give focus back only if it was lost; stop as soon as it goes somewhere on purpose.
  function restoreFocus(origin: HTMLElement, attempt = 0) {
    requestAnimationFrame(() => {
      // Undo leaves while the save is pending and comes back if nothing was saved: wait for it by id.
      const target = origin.isConnected
        ? origin
        : document.getElementById(origin.id);
      if (!target && origin.id !== undoId) return;
      const now = document.activeElement;
      const lost = !now || now === document.body || now.matches(":disabled");
      if (!lost && now !== origin) return;
      if (lost && target) {
        if (!target.matches(":disabled")) target.focus({ preventScroll: true });
        // Editing stays off until an unconfirmed save is resolved: land on its recovery controls.
        else
          (
            document.querySelector<HTMLElement>(
              'dialog[aria-label="Roster"][open] #roster-search',
            ) ??
            document.querySelector<HTMLElement>(
              "dialog[open] [data-save-recovery]",
            ) ??
            document.querySelector<HTMLElement>("[data-save-recovery]")
          )?.focus({
            preventScroll: true,
          });
        const after = document.activeElement;
        if (after && after !== document.body && after !== origin) return;
      }
      if (attempt < 120) restoreFocus(origin, attempt + 1);
    });
  }

  /** Sends one edit. A Cloud save shows as pending until it is confirmed. */
  async function commit(
    target: TeamVersion,
    edit: GuestTeamEdit,
    // A control that is disabled while the save is pending loses focus; give it back afterwards.
    origin = document.activeElement,
  ) {
    if (cloud) setSaving(true);
    const saving = editTeam(target, edit);
    inFlight.current = saving;
    try {
      return await saving;
    } finally {
      if (inFlight.current === saving) inFlight.current = null;
      setSaving(false);
      if (cloud && origin instanceof HTMLElement && origin !== document.body)
        restoreFocus(origin);
    }
  }

  async function run(
    edit: GuestTeamEdit,
    options: {
      snap?: Snapshot;
      message?: string;
      quiet?: boolean;
      /** Pressing it made another field save its text. It goes after that save, which would make it stale. */
      follow?: boolean;
      undoable?: boolean;
    } = {},
  ): Promise<TeamResult> {
    if (cloud && closed.current)
      return { status: "unavailable", message: undefined };
    const snap = options.snap ?? snapshot();
    if (!writable) {
      const result: TeamResult = {
        status: "unavailable",
        message: cloud
          ? (readOnlyMessage ?? "Cloud teams are unavailable right now.")
          : "Guest teams are read-only in this browser.",
      };
      setNotice({ tone: "error", message: explainResult(result) });
      return result;
    }
    const origin = document.activeElement;
    const before = options.follow ? await inFlight.current : null;
    // Nothing can be saved after a save that is not confirmed, and "Retry exact save" only repeats that one.
    if (cloud && before?.status === "unavailable")
      return {
        status: "invalid",
        message:
          "It was waiting for a save that is not confirmed. Choose it again once that is settled.",
      };
    const result = await commit(
      (before?.status === "saved" && before.committed?.version) || snap.version,
      edit,
      origin,
    );
    if (result.status !== "saved") {
      if (!options.quiet)
        setNotice({ tone: "error", message: explainResult(result) });
      return result;
    }
    if (!options.quiet) {
      // Undo is bound to what this exact write committed, never to whatever the team is now.
      const { committed } = result;
      const inverse =
        options.undoable && committed
          ? inverseEdit(edit, committed.before, committed.after, forms)
          : null;
      setNotice({
        tone: "success",
        message:
          options.message ??
          (cloud ? "Saved to Cloud." : "Saved on this device."),
        undo:
          inverse &&
          committed &&
          (!cloud ||
            inverse.kind !== "assign" ||
            forms.has(inverse.args[1].formId))
            ? { version: committed.version, edit: inverse }
            : undefined,
      });
    }
    return result;
  }

  async function undo() {
    const pendingUndo = notice?.undo;
    if (!pendingUndo) return;
    const { edit } = pendingUndo;
    const result = await commit(pendingUndo.version, edit);
    if (result.status === "saved") {
      const now = live.current;
      const stayed = now.picker === picker && now.selection === selection;
      if (
        stayed &&
        (picker?.mode === "fill" || picker?.mode === "done") &&
        (edit.kind === "remove" ||
          (edit.kind === "move" && edit.args[2] === "move"))
      )
        setReturning({ position: edit.args[0], picker, selection });
    }
    const [target] = edit.args;
    // Its button goes away unless the same Undo still fits.
    if (
      typeof target === "number" &&
      (result.status === "saved" || result.status === "stale")
    )
      returnFocus(seatKey(target));
    const without =
      edit.kind === "assign" && lostDespiteUndo(edit.args[1], forms, cloud);
    setNotice(
      result.status === "saved"
        ? {
            tone: "success",
            message: without ? `Undone, without the ${without}.` : "Undone.",
          }
        : {
            tone: "error",
            message:
              result.status === "stale"
                ? "Undo is no longer available because this team changed since."
                : explainResult(result),
            // Nothing was saved, so the same Undo still fits this team: the player can press it again.
            undo: result.status === "stale" ? undefined : pendingUndo,
          },
    );
  }
  const undoValid =
    writable &&
    notice?.undo &&
    notice.undo.version.libraryId === library.id &&
    notice.undo.version.teamId === entry.team.id &&
    notice.undo.version.revision === entry.revision;

  const [equipmentFor, setEquipmentFor] = useState<Position | null>(null);
  const clearEquipmentRequest = useCallback(() => setEquipmentFor(null), []);
  /** A tap on a seat's equipment area: select the seat and open its equipment dialog. */
  function openSeatEquipment(position: Position) {
    setPicker(null);
    setSelection({ kind: "seat", position });
    setEquipmentFor(position);
  }
  /** Opens the picker for an empty position, and keeps it open for the ones after it. */
  function fill(position: Position) {
    setSelection({ kind: "seat", position });
    setPicker({ mode: "fill" });
  }
  /** An empty position goes straight to the picker; a filled one opens its console. */
  function openSeat(position: Position) {
    // A Cloud save in flight is waiting for confirmation, not read-only: the picker can already open.
    if (!team.slots[position].assignment && (writable || saving)) {
      fill(position);
      return;
    }
    setPicker(null);
    setSelection({ kind: "seat", position });
  }
  function selectSeat(position: Position) {
    const current =
      selection?.kind === "seat" && selection.position === position;
    if (current && picker?.mode === "fill")
      document.getElementById("roster-search")?.focus({ preventScroll: true });
    else if (current) {
      setPicker(null);
      setSelection(null);
    } else openSeat(position);
  }
  // A new team opens its first picker in a later task, once this editor is on screen.
  useEffect(() => {
    if (!start) return;
    const timer = setTimeout(() => {
      setSelection(start);
      setPicker(start.kind === "seat" ? { mode: "fill" } : null);
      onStarted?.();
    }, 0);
    return () => clearTimeout(timer);
  }, [start, onStarted]);
  function closeConsole(refocus = true) {
    const current = selection;
    setPicker(null);
    setSelection(null);
    if (refocus && current)
      focusLater(
        current.kind === "seat"
          ? seatKey(current.position)
          : `sidekick-${current.position}`,
      );
  }
  function closeRoster() {
    const position =
      picker?.mode === "done"
        ? picker.last
        : selection?.kind === "seat"
          ? selection.position
          : null;
    setPicker(null);
    // An empty position has nothing to edit, so leaving the picker goes back to the formation.
    if (picker?.mode !== "replace") setSelection(null);
    if (position !== null) focusLater(seatKey(position));
  }
  /** From the picker of an empty position to its console, where its role is written. */
  function openIntent() {
    setPicker(null);
    window.requestAnimationFrame(showConsole);
  }

  /** Ends a pick made for `from`. The character can have landed elsewhere: another style of someone already playing. */
  function finishPlacement(from: Position, position = from) {
    // While filling, the picker stays open and has already moved to the next empty position.
    if (picker?.mode === "fill") return;
    // A slow save can finish after the player has opened something else, which then stays as it is.
    const now = live.current;
    if (
      now.picker !== picker ||
      now.selection?.kind !== "seat" ||
      now.selection.position !== from
    )
      return;
    setPicker(null);
    // The panel beside the formation goes on with the new character; a sheet would cover the seat it landed in.
    if (!wide) setSelection(null);
    focusLater(seatKey(position));
  }

  function confirm(next: Pending) {
    setPending(next);
  }
  /** Says what goes away with a character, and which part of it Undo cannot bring back. */
  function losing(action: string, position: Position, occupant: Assignment) {
    const final = lostDespiteUndo(occupant, forms, cloud);
    return (
      <p>
        {nameOf(position)} is in {positionLabels[position]}. {action} also
        removes its {lostOnReplace(occupant)}.
        {final && ` Undo cannot bring back the ${final}.`} The position’s role
        stays.
      </p>
    );
  }

  async function applyPick(
    snap: Snapshot,
    position: Position,
    form: Form,
    outcome: PickOutcome,
    message: string,
  ) {
    const edit = editForPick(snap.team, position, form.id, outcome, forms);
    // One choice at a time: a second one sent before the first is applied would be about an older team.
    if (!edit || applying.current) return;
    applying.current = true;
    try {
      rememberPickSource(form.id);
      const result = await run(edit, { snap, message, undoable: true });
      if (result.status === "saved") finishPlacement(position);
      else clearPickSource();
    } finally {
      applying.current = false;
    }
  }

  function pick(position: Position, form: Form) {
    const snap = snapshot();
    const label = positionLabels[position];
    const title = formTitle(form);
    const outcome = classifyPick(snap.team, position, form.id, forms);
    switch (outcome.kind) {
      case "unknown-form":
        setNotice({
          tone: "error",
          message: "That form is not in this catalog version.",
        });
        return;
      case "same-form":
        setNotice({
          tone: "success",
          message: `${title} is already in ${label}.`,
        });
        finishPlacement(position);
        return;
      case "place":
        void applyPick(
          snap,
          position,
          form,
          outcome,
          `Placed ${title} in ${label}.`,
        );
        return;
      case "style-replace":
        void applyPick(
          snap,
          position,
          form,
          outcome,
          `Switched ${label} to ${title}. The character note was kept.`,
        );
        return;
      case "replace": {
        const old = forms.get(outcome.occupant.formId);
        const replaced = `Replaced ${old ? formTitle(old) : "the character"} in ${label} with ${title}.`;
        const lost = lostOnReplace(outcome.occupant);
        if (!lost) {
          void applyPick(snap, position, form, outcome, replaced);
          return;
        }
        confirm({
          title: `Replace the character in ${label}?`,
          eyebrow: "Occupied position",
          body: losing(
            `Replacing it with ${title}`,
            position,
            outcome.occupant,
          ),
          choices: [
            {
              label: `Replace with ${title}`,
              variant: "primary",
              onChoose: async () => {
                setPending(null);
                await applyPick(snap, position, form, outcome, replaced);
              },
            },
          ],
        });
        return;
      }
      // Notes and equipment travel with the character and Undo is exact, so a move needs no question.
      case "move-existing": {
        const from = positionLabels[outcome.from];
        const other = nameOf(position);
        void applyPick(
          snap,
          position,
          form,
          outcome,
          outcome.method === "swap"
            ? `Moved ${title} from ${from} to ${label}. ${other} is now in ${from}.`
            : `Moved ${title} from ${from} to ${label}.`,
        );
        return;
      }
      case "identity-conflict": {
        const at = positionLabels[outcome.at];
        const existing = forms.get(outcome.existing.formId);
        confirm({
          title: `${form.name} is already in ${at}`,
          eyebrow: "One style per party",
          body: (
            <p>
              {existing
                ? formTitle(existing)
                : "Another style of this character"}{" "}
              already occupies {at}. A character can use only one style in a
              party, so {title} cannot be added to {label}. You can replace the
              style in {at}; its character note is kept.
            </p>
          ),
          choices: [
            {
              label: `Replace in ${at}`,
              variant: "primary",
              onChoose: async () => {
                setPending(null);
                const edit: GuestTeamEdit = {
                  kind: "style",
                  args: [outcome.at, outcome.existing, form.id, forms],
                };
                const result = await run(edit, {
                  snap,
                  undoable: true,
                  message: `Switched ${at} to ${title}. The character note was kept.`,
                });
                if (result.status === "saved")
                  finishPlacement(position, outcome.at);
              },
            },
          ],
        });
        return;
      }
      case "alter-style": {
        const at = positionLabels[outcome.at];
        const { targetOccupant } = outcome;
        const lost = targetOccupant && lostOnReplace(targetOccupant);
        const final =
          targetOccupant && lostDespiteUndo(targetOccupant, forms, cloud);
        confirm({
          title: `Two styles of ${form.name}`,
          eyebrow: "Unverified combination",
          body: (
            <p>
              Another style of this Alter is in {at}. The game’s rule for
              combining Alter styles is not verified, so EdenForge warns instead
              of blocking. Replace the style in {at}, or keep both
              {targetOccupant
                ? `; ${nameOf(position) ?? "the occupant"} in ${label} would be replaced${lost ? `, which also removes its ${lost}` : ""}`
                : ""}
              .{final && ` Undo cannot bring back the ${final}.`}
            </p>
          ),
          choices: [
            {
              label: `Replace in ${at}`,
              variant: "primary",
              onChoose: async () => {
                setPending(null);
                const edit: GuestTeamEdit = {
                  kind: "style",
                  args: [outcome.at, outcome.existing, form.id, forms],
                };
                const result = await run(edit, {
                  snap,
                  undoable: true,
                  message: `Switched ${at} to ${title}.`,
                });
                if (result.status === "saved")
                  finishPlacement(position, outcome.at);
              },
            },
            {
              label: "Keep both (unverified)",
              onChoose: async () => {
                setPending(null);
                const edit: GuestTeamEdit = {
                  kind: "assign",
                  args: [position, { formId: form.id }, targetOccupant, forms],
                };
                const result = await run(edit, {
                  snap,
                  undoable: true,
                  message: `Placed ${title} in ${label}. Both styles are kept; the combination is unverified.`,
                });
                if (result.status === "saved") finishPlacement(position);
              },
            },
          ],
        });
        return;
      }
    }
  }

  async function move(
    from: Position,
    to: Position,
    method: "move" | "swap" | "reorder",
  ) {
    const snap = snapshot();
    const who = nameOf(from) ?? "Character";
    const other = nameOf(to);
    const message =
      method === "swap"
        ? `Swapped ${who} with ${other}: ${who} is now in ${positionLabels[to]}.`
        : method === "reorder"
          ? `Moved ${who} ${to < from ? "earlier" : "later"}, to ${positionLabels[to]}.`
          : `Moved ${who} to ${positionLabels[to]}.`;
    const result = await run(
      { kind: "move", args: [from, to, method, snap.team.slots] },
      { snap, message, undoable: true },
    );
    if (result.status === "saved") {
      // The panel beside the formation follows the character; a drawer or a sheet closes, so the result is visible.
      seatFocusOnly.current = wide;
      setSelection(wide ? { kind: "seat", position: to } : null);
      focusLater(seatKey(to));
    }
  }

  async function remove(position: Position) {
    const snap = snapshot();
    const assignment = snap.team.slots[position].assignment;
    if (!assignment) return;
    const label = positionLabels[position];
    const message = `Removed ${nameOf(position)} from ${label}.`;
    const apply = async () => {
      const result = await run(
        { kind: "remove", args: [position, assignment] },
        { snap, message, undoable: true },
      );
      if (result.status === "saved") {
        if (!wide) setSelection(null);
        focusLater(seatKey(position));
      }
    };
    // Undo puts back everything else, so only what it cannot bring back needs a question.
    if (!lostDespiteUndo(assignment, forms, cloud)) return apply();
    confirm({
      title: `Remove the character in ${label}?`,
      eyebrow: "Occupied position",
      body: losing("Removing it", position, assignment),
      choices: [
        {
          label: `Remove from ${label}`,
          variant: "destructive",
          onChoose: async () => {
            setPending(null);
            await apply();
          },
        },
      ],
    });
  }

  async function setSidekick(
    position: SidekickPosition,
    reference: SidekickReference,
  ) {
    const snap = snapshot();
    const outcome = classifySidekickPick(snap.team, position, reference);
    const name = sidekickName(reference);
    const label = sidekickLabels[position];
    const other: SidekickPosition = position === "main" ? "sub" : "main";
    const set = (message: string, edit?: GuestTeamEdit) =>
      run(
        edit ?? {
          kind: "sidekick",
          args: [position, reference, snap.team.sidekicks[position]],
        },
        { snap, message },
      );
    if (outcome.kind === "same") {
      setNotice({
        tone: "success",
        message: `${name} is already the ${label}.`,
      });
      return;
    }
    if (outcome.kind === "set") {
      await set(`${label} set to ${name}.`);
      return;
    }
    if (outcome.kind === "move") {
      const swap = outcome.destination !== null;
      const displaced = sidekickName(outcome.destination);
      confirm({
        title: `${name} is already the ${sidekickLabels[other]}`,
        eyebrow: "One position each",
        body: (
          <p>
            The same Sidekick cannot fill both positions.
            {swap
              ? ` Swap them: ${name} becomes the ${label} and ${displaced} becomes the ${sidekickLabels[other]}.`
              : ` Move it to the ${label}.`}
          </p>
        ),
        choices: [
          {
            label: swap ? "Swap Sidekicks" : `Move to ${label}`,
            variant: "primary",
            onChoose: async () => {
              setPending(null);
              await run(
                {
                  kind: "moveSidekick",
                  args: [
                    outcome.from,
                    reference,
                    outcome.destination,
                    swap ? "swap" : "move",
                  ],
                },
                {
                  snap,
                  message: swap
                    ? `Swapped ${name} and ${displaced}.`
                    : `Moved ${name} to the ${label}.`,
                },
              );
            },
          },
        ],
      });
      return;
    }
    confirm({
      title: `Two styles of one Sidekick`,
      eyebrow: "Unverified combination",
      body: (
        <p>
          Another style of this Sidekick is the {sidekickLabels[outcome.other]}.
          Whether a party may use both is not verified, so EdenForge warns
          instead of blocking.
        </p>
      ),
      choices: [
        {
          label: "Keep both (unverified)",
          variant: "primary",
          onChoose: async () => {
            setPending(null);
            await set(
              `${label} set to ${name}. The combination is unverified.`,
            );
          },
        },
      ],
    });
  }

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented) return;
    if (event.target instanceof Element && event.target.closest("dialog"))
      return;
    if (
      event.altKey &&
      (event.key === "ArrowLeft" || event.key === "ArrowRight")
    ) {
      if (isTyping(event.target)) return;
      const active = document.activeElement?.id.match(/^seat-(\d)$/);
      const position =
        selection?.kind === "seat"
          ? selection.position
          : active
            ? (Number(active[1]) as Position)
            : null;
      const delta = event.key === "ArrowLeft" ? -1 : 1;
      if (position === null || !team.slots[position].assignment) return;
      const to = position + delta;
      if (to < 0 || to > 5) return;
      event.preventDefault();
      void move(position, to as Position, "reorder");
      return;
    }
    if (
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      isTyping(event.target)
    )
      return;
    if (/^[1-6]$/.test(event.key)) {
      event.preventDefault();
      openSeat((Number(event.key) - 1) as Position);
    } else if (event.key === "/" && picker) {
      event.preventDefault();
      document.getElementById("roster-search")?.focus();
    } else if (event.key === "Escape") {
      if (picker) closeRoster();
      else if (selection) closeConsole();
    }
  });
  useEffect(() => {
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const begin = () => snapshot();
  const consoleBody =
    selection?.kind === "seat" ? (
      <SeatConsole
        openEquipment={equipmentFor === selection.position}
        onEquipmentOpened={clearEquipmentRequest}
        key={`${selection.position}-${team.slots[selection.position].assignment?.id ?? "empty"}`}
        bare={!wide}
        catalog={catalog}
        position={selection.position}
        team={team}
        form={
          team.slots[selection.position].assignment
            ? forms.get(team.slots[selection.position].assignment!.formId)
            : undefined
        }
        siblings={
          identityForms.get(
            forms.get(team.slots[selection.position].assignment?.formId ?? "")
              ?.identityId ?? "",
          ) ?? []
        }
        ownership={
          summary.assignments.find((a) => a.position === selection.position)
            ?.ownership ?? "unknown"
        }
        ownershipOf={(form) => ownershipFor(source, form)}
        points={(() => {
          const current = forms.get(
            team.slots[selection.position].assignment?.formId ?? "",
          );
          return current && source.status === "available"
            ? pointsFor(source.collection, current.identityId)
            : undefined;
        })()}
        nameAt={nameOf}
        writable={writable}
        begin={begin}
        onClose={() => closeConsole()}
        onChoose={() =>
          setPicker({
            mode: team.slots[selection.position].assignment
              ? "replace"
              : "fill",
          })
        }
        onStyle={(form) => pick(selection.position, form)}
        onMove={(to, method) => void move(selection.position, to, method)}
        onReorder={(to) => void move(selection.position, to, "reorder")}
        onRemove={() => void remove(selection.position)}
        onIntent={(value, snap) =>
          run(
            {
              kind: "intent",
              args: [
                (selection as { position: Position }).position,
                value || undefined,
              ],
            },
            { snap: snap as Snapshot, quiet: true, follow: true },
          )
        }
        onBuild={(field, value, snap) => {
          const position = (selection as { position: Position }).position;
          const expected = (snap as Snapshot).team.slots[position].assignment;
          if (!expected)
            return Promise.resolve<TeamResult>({
              status: "stale",
              message: undefined,
            });
          let build;
          try {
            build = withTypedLines(expected.build, field, value);
          } catch (error) {
            return Promise.resolve<TeamResult>({
              status: "invalid",
              message:
                error instanceof Error
                  ? error.message
                  : "This build could not be saved.",
            });
          }
          return run(
            { kind: "build", args: [position, expected, build] },
            { snap: snap as Snapshot, quiet: true },
          );
        }}
        onBuildCatalog={(field, edit, snap) => {
          const position = (selection as { position: Position }).position;
          const expected = (snap as Snapshot).team.slots[position].assignment;
          if (!expected)
            return Promise.resolve<TeamResult>({
              status: "stale",
              message: undefined,
            });
          let build;
          try {
            build = withCatalogEdit(expected.build, field, edit);
          } catch (error) {
            return Promise.resolve<TeamResult>({
              status: "invalid",
              message:
                error instanceof Error
                  ? error.message
                  : "This build could not be saved.",
            });
          }
          return run(
            { kind: "build", args: [position, expected, build] },
            { snap: snap as Snapshot, quiet: true },
          );
        }}
        onGrastaOre={(index, edit, snap) => {
          const position = (selection as { position: Position }).position;
          const expected = (snap as Snapshot).team.slots[position].assignment;
          if (!expected)
            return Promise.resolve<TeamResult>({
              status: "stale",
              message: undefined,
            });
          let build;
          try {
            build = withGrastaOre(expected.build, index, edit);
          } catch (error) {
            return Promise.resolve<TeamResult>({
              status: "invalid",
              message:
                error instanceof Error
                  ? error.message
                  : "This build could not be saved.",
            });
          }
          return run(
            { kind: "build", args: [position, expected, build] },
            { snap: snap as Snapshot, quiet: true },
          );
        }}
        onUnsaved={unsaved}
        onNote={(value, snap) => {
          const position = (selection as { position: Position }).position;
          const expected = (snap as Snapshot).team.slots[position].assignment;
          if (!expected)
            return Promise.resolve<TeamResult>({
              status: "stale",
              message: undefined,
            });
          return run(
            { kind: "notes", args: [position, expected, value || undefined] },
            { snap: snap as Snapshot, quiet: true },
          );
        }}
      />
    ) : selection?.kind === "sidekick" ? (
      <SidekickConsole
        bare={!wide}
        position={selection.position}
        reference={team.sidekicks[selection.position]}
        writable={writable}
        onClose={() => closeConsole()}
        onSet={(reference) => void setSidekick(selection.position, reference)}
        onRemove={() => {
          const snap = snapshot();
          const position = (selection as { position: SidekickPosition })
            .position;
          void run(
            {
              kind: "sidekick",
              args: [position, null, snap.team.sidekicks[position]],
            },
            { snap, message: `${sidekickLabels[position]} removed.` },
          );
        }}
      />
    ) : null;

  const consoleTitle =
    selection?.kind === "seat"
      ? (nameOf(selection.position) ?? "Empty position")
      : selection?.kind === "sidekick"
        ? sidekickLabels[selection.position]
        : "";
  const consoleEyebrow =
    selection?.kind === "seat"
      ? positionLabels[selection.position]
      : selection?.kind === "sidekick"
        ? "Sidekick"
        : "";

  const status =
    summary.filledFrontline === 4 && summary.filledReserves === 2
      ? "Complete"
      : summary.filledFrontline === 4
        ? "Frontline set"
        : summary.filledFrontline + summary.filledReserves === 0
          ? "Empty"
          : "Draft";
  const strip = !wide;
  const roster =
    picker?.mode === "done" ? (
      <RosterComplete
        catalog={catalog}
        team={team}
        strip={strip}
        onSeat={openSeat}
        onSidekicks={() => {
          setPicker(null);
          setSelection({
            kind: "sidekick",
            position: team.sidekicks.main ? "sub" : "main",
          });
        }}
        onClose={closeRoster}
        notice={strip && recovery}
      />
    ) : picker && selection?.kind === "seat" ? (
      <RosterContent
        catalog={catalog}
        team={team}
        position={selection.position}
        source={source}
        filling={picker.mode === "fill"}
        strip={strip}
        leading={!medium && <RosterBack onClose={closeRoster} />}
        onPick={(form) => pick(selection.position, form)}
        onSeat={selectSeat}
        onIntent={openIntent}
        onClose={closeRoster}
        saving={saving}
        notice={strip && recovery}
      />
    ) : null;
  // Beside or under what the player touches, never above it: a notice must not push the formation away.
  const outcome = notice && (
    <div
      className={cn(
        "pointer-events-auto flex w-full items-center gap-x-3 rounded-md border px-3 py-1 font-sans text-[14px] shadow-ef-2",
        notice.tone === "error"
          ? "border-error bg-error-tint text-text"
          : "border-border bg-sunken text-text",
      )}
    >
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        {notice.message}
        {/* Focus stays in the search, so the move to the next position is said here. */}
        {picker?.mode === "fill" && selection?.kind === "seat" && (
          <span className="sr-only">
            {" "}
            Now choosing for position {positionNumerals[selection.position]}.
          </span>
        )}
      </span>
      {undoValid && (
        <Button
          id={undoId}
          variant="tertiary"
          className="px-3"
          onClick={() => void undo()}
          icon={<Undo2 size={16} aria-hidden="true" />}
        >
          Undo
        </Button>
      )}
      <button
        type="button"
        aria-label="Dismiss message"
        onClick={() => setNotice(null)}
        className="grid size-11 shrink-0 place-items-center rounded-sm text-text-2 hover:bg-secondary"
      >
        ×
      </button>
    </div>
  );
  const sheet = Boolean(selection && !wide && consoleBody && !picker);
  const covered = (Boolean(roster) && !wide) || sheet;
  const filled = summary.filledFrontline + summary.filledReserves > 0;
  // Nothing to sum up or explain before there is a team, unless something was already written about it.
  const about = filled || Boolean(team.purpose || team.strategyNotes);
  const docked = wide && Boolean(roster || consoleBody);
  const beside = docked || (wide && about);

  const warnings = issues;
  // Which form sits where: seats are measured and glide only when this changes.
  const seating = team.slots
    .map((slot) => slot.assignment?.formId ?? "")
    .join("|");
  const seatProps = (position: Position) => ({
    position,
    team,
    catalog,
    form: team.slots[position].assignment
      ? forms.get(team.slots[position].assignment!.formId)
      : undefined,
    ownership:
      summary.assignments.find((a) => a.position === position)?.ownership ??
      ("unknown" as const),
    selected: selection?.kind === "seat" && selection.position === position,
    points: (() => {
      const current = forms.get(team.slots[position].assignment?.formId ?? "");
      return current && source.status === "available"
        ? pointsFor(source.collection, current.identityId)
        : undefined;
    })(),
    collectionKnown: source.status === "available",
    onSelect: selectSeat,
    onOpenEquipment: openSeatEquipment,
  });
  const balance = frontlineBalance(
    frontlinePositions.map((position) => seatProps(position).form),
  );
  const purposeIsCustom =
    team.purpose !== undefined &&
    !(presetPurposes as readonly string[]).includes(team.purpose);

  return (
    <section
      aria-labelledby="team-title"
      onMouseDownCapture={settled}
      onClickCapture={settled}
      className="flex min-w-0 flex-col gap-4"
    >
      <SeatMotion teamId={team.id} seating={seating} narrowed={beside} />
      <SaveRecovery className="sticky top-2 z-20 bg-canvas">
        {recovery}
      </SaveRecovery>
      <div
        className={cn(
          "grid min-w-0 gap-4",
          beside && "grid-cols-[minmax(0,1fr)_minmax(360px,440px)] items-start",
        )}
      >
        <div className="flex min-w-0 flex-col gap-4">
          {menu ? (
            <header className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h2
                  id="team-title"
                  tabIndex={-1}
                  className="outline-none [overflow-wrap:anywhere]"
                >
                  {team.name}
                </h2>
                <p className="mt-1 font-sans text-[13px] text-text-2">
                  {status} · {place}
                </p>
              </div>
              {menu}
            </header>
          ) : (
            <header className="flex flex-wrap items-end justify-between gap-3">
              <div className="min-w-0">
                <p className="font-sans text-[13px] font-medium text-gold-ink">
                  {team.purpose ? `${team.purpose} · ` : ""}
                  {status}
                </p>
                <h2
                  id="team-title"
                  tabIndex={-1}
                  className="font-serif outline-none text-h1 [overflow-wrap:anywhere] md:text-display"
                >
                  {team.name}
                </h2>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={!writable}
                  onClick={() => onRename(entry)}
                  icon={<Pencil size={16} aria-hidden="true" />}
                  aria-label={`Rename ${team.name}`}
                >
                  Rename
                </Button>
                <Button
                  disabled={!writable}
                  onClick={() => onDuplicate(entry)}
                  icon={<Copy size={16} aria-hidden="true" />}
                  aria-label={`Duplicate ${team.name}`}
                >
                  Duplicate
                </Button>
                {onShare && (
                  <Button
                    disabled={!writable}
                    onClick={() => onShare(entry)}
                    icon={<Share size={16} aria-hidden="true" />}
                    aria-label={`Share team: ${team.name}`}
                  >
                    Share team
                  </Button>
                )}
                <span
                  aria-hidden="true"
                  className="mx-1 hidden w-px self-stretch bg-border sm:block"
                />
                <Button
                  variant="tertiary"
                  className="hover:bg-error-tint hover:text-error"
                  disabled={!writable}
                  onClick={() => onDelete(entry)}
                  icon={<Trash2 size={16} aria-hidden="true" />}
                  aria-label={`Delete ${team.name}`}
                >
                  Delete
                </Button>
              </div>
            </header>
          )}

          <section
            aria-labelledby="formation-title"
            data-el={balance[0]?.[0]}
            className={cn(
              "ef-formation relative",
              balance.length > 0 ? "ef-band" : "bg-sunken",
            )}
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 400 200"
              preserveAspectRatio="xMidYMax slice"
              className="pointer-events-none absolute inset-0 size-full text-gold opacity-30"
            >
              <circle
                cx="200"
                cy="260"
                r="220"
                fill="none"
                stroke="currentColor"
                strokeWidth=".6"
              />
              <circle
                cx="200"
                cy="260"
                r="170"
                fill="none"
                stroke="currentColor"
                strokeWidth=".5"
                strokeDasharray="1.5 4"
              />
              <circle
                cx="200"
                cy="260"
                r="120"
                fill="none"
                stroke="currentColor"
                strokeWidth=".5"
              />
            </svg>
            <div className="relative mb-2.5 flex items-center gap-3">
              <h3
                id="formation-title"
                className="font-sans text-[13px] font-medium text-text-2"
              >
                Frontline · order of action
              </h3>
              <span
                aria-hidden="true"
                className="h-px flex-1 bg-linear-to-r from-border-deco to-transparent opacity-60"
              />
              <span className="hidden font-sans text-[12px] text-text-3 md:inline">
                Keys 1–6 choose a position
              </span>
            </div>
            <ol className="m-0 grid list-none grid-cols-4 gap-1 p-0 md:gap-3">
              {frontlinePositions.map((position) => (
                <FrontSeat key={position} {...seatProps(position)} />
              ))}
            </ol>
            <ElementBalance balance={balance} />
          </section>

          <div className="ef-bench grid gap-5 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
            <div>
              <h3 className="mb-2.5 flex items-center gap-3 font-serif text-[19px] font-normal text-gold-ink after:h-px after:flex-1 after:bg-linear-to-r after:from-border-deco after:to-transparent after:opacity-60 after:content-['']">
                Reserve
                <span className="-ml-1 font-sans text-[13px] text-text-2">
                  optional
                </span>
              </h3>
              <ol className="m-0 grid list-none grid-cols-2 gap-2 p-0">
                {reservePositions.map((position) => (
                  <ReserveSeat key={position} {...seatProps(position)} />
                ))}
              </ol>
            </div>
            <div>
              <h3 className="mb-2.5 flex items-center gap-3 font-serif text-[19px] font-normal text-gold-ink after:h-px after:flex-1 after:bg-linear-to-r after:from-border-deco after:to-transparent after:opacity-60 after:content-['']">
                Sidekicks
                <span className="-ml-1 font-sans text-[13px] text-text-2">
                  optional
                </span>
              </h3>
              <ol className="m-0 grid list-none grid-cols-2 gap-2 p-0">
                {(["main", "sub"] as const).map((position) => (
                  <SidekickSeat
                    key={position}
                    position={position}
                    reference={team.sidekicks[position]}
                    selected={
                      selection?.kind === "sidekick" &&
                      selection.position === position
                    }
                    onSelect={(next) => {
                      setPicker(null);
                      setSelection((current) =>
                        current?.kind === "sidekick" &&
                        current.position === next
                          ? null
                          : { kind: "sidekick", position: next },
                      );
                    }}
                  />
                ))}
              </ol>
            </div>
          </div>

          {below}
          {warnings.length > 0 && (
            <InlineNotice tone="warning" title="Worth a look">
              <ul className="m-0 list-disc pl-4">
                {warnings.map((issue, index) => (
                  <li key={index}>{describeIssue(issue)}</li>
                ))}
              </ul>
            </InlineNotice>
          )}

          {/* Always the same height, and it follows the bottom of the screen while the formation is in view. */}
          <div
            role="status"
            aria-live="polite"
            className="pointer-events-none sticky bottom-3 z-20 flex h-14 flex-none items-end"
          >
            {!covered && outcome}
          </div>
        </div>

        {roster && wide && (
          <RosterDock listing={picker?.mode !== "done"}>{roster}</RosterDock>
        )}
        {wide && !roster && consoleBody && (
          <section
            ref={consoleRef}
            tabIndex={-1}
            aria-label={`${consoleEyebrow} editor`}
            // The screen without the 72px masthead and a 12px margin on each side, as in the picker.
            className={cn(
              dockClass,
              "max-h-[calc(100dvh-96px)] overflow-y-auto border-t-2 border-t-border-deco p-5 outline-none",
            )}
          >
            {consoleBody}
          </section>
        )}
        {/* Beside the formation while nothing else is, under it on smaller screens. It stays mounted behind the picker
            and the console: a note that could not be saved keeps its text and says why. */}
        {about && (
          <div
            hidden={docked}
            className={cn(
              "flex min-w-0 flex-col gap-5",
              wide &&
                "rounded-lg border border-t-2 border-border border-t-border-deco bg-surface p-5",
            )}
          >
            {filled && (
              <TeamSummary team={team} catalog={catalog} source={source} />
            )}
            <section
              aria-labelledby="purpose-title"
              data-paper={wide ? undefined : ""}
              className="flex flex-col gap-3"
            >
              <h3 id="purpose-title" className="font-serif text-[20px]">
                Purpose and strategy{" "}
                <span className="font-sans text-[13px] text-text-2">
                  optional
                </span>
              </h3>
              <div
                className={cn(
                  "grid gap-4",
                  !wide && "md:grid-cols-[minmax(220px,300px)_minmax(0,1fr)]",
                )}
              >
                <div className="flex min-w-0 flex-col gap-3">
                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor="team-purpose"
                      className="font-sans text-[13.5px] font-semibold"
                    >
                      Purpose
                    </label>
                    <select
                      id="team-purpose"
                      // Stays focusable while its own save waits for confirmation; a second change is refused with a clear message.
                      disabled={!writable && !saving}
                      value={
                        purposeIsCustom || customPurpose
                          ? "__custom"
                          : (team.purpose ?? "")
                      }
                      onChange={(event) => {
                        const value = event.target.value;
                        if (value === "__custom") {
                          setCustomPurpose(true);
                          return;
                        }
                        setCustomPurpose(false);
                        void run(
                          {
                            kind: "details",
                            args: [{ purpose: value || undefined }],
                          },
                          {
                            message: value
                              ? `Purpose set to ${value}.`
                              : "Purpose cleared.",
                          },
                        );
                      }}
                      className="h-11 rounded-md border border-border-control bg-surface px-3 font-sans text-[15px] text-text disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                    >
                      <option value="">No purpose</option>
                      {presetPurposes.map((purpose) => (
                        <option key={purpose} value={purpose}>
                          {purpose}
                        </option>
                      ))}
                      <option value="__custom">Custom…</option>
                    </select>
                  </div>
                  {(purposeIsCustom || customPurpose) && (
                    <CommitField
                      label="Custom purpose"
                      value={team.purpose}
                      maxLength={120}
                      disabled={!writable}
                      away={Boolean(selection || picker)}
                      onUnsaved={unsaved}
                      begin={begin}
                      onCommit={(value, snap) =>
                        run(
                          {
                            kind: "details",
                            args: [{ purpose: value || undefined }],
                          },
                          { snap, quiet: true },
                        )
                      }
                    />
                  )}
                </div>
                <CommitField
                  label="Strategy notes"
                  hint="Free text for the plan, the question you want answered, or reminders. Saves when you leave the field."
                  value={team.strategyNotes}
                  maxLength={4000}
                  multiline
                  disabled={!writable}
                  placeholder="What is this team for, and what would you like feedback on?"
                  away={Boolean(selection || picker)}
                  onUnsaved={unsaved}
                  begin={begin}
                  onCommit={(value, snap) =>
                    run(
                      {
                        kind: "details",
                        args: [{ strategyNotes: value || undefined }],
                      },
                      { snap, quiet: true },
                    )
                  }
                />
              </div>
            </section>
          </div>
        )}
      </div>

      {sheet && (
        <Dialog
          title={consoleTitle}
          eyebrow={consoleEyebrow}
          placement={medium ? "sheet" : "bottom"}
          onClose={() => closeConsole()}
        >
          <div
            className={
              medium
                ? "flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-[18px] pb-6 pt-1"
                : "contents"
            }
          >
            <SaveRecovery>{recovery}</SaveRecovery>
            {consoleBody}
          </div>
          {/* The page's own message is covered while this is open. Always present, so the first one is announced too. */}
          <div
            role="status"
            className={
              !outcome
                ? "sr-only"
                : medium
                  ? "flex-none border-t border-border bg-surface px-3 py-2"
                  : "sticky bottom-0 z-10"
            }
          >
            {outcome}
          </div>
        </Dialog>
      )}
      {roster && !wide && (
        <RosterModal
          variant={medium ? "drawer" : "full"}
          footer={outcome}
          onClose={closeRoster}
        >
          {roster}
        </RosterModal>
      )}
      {pending && (
        <ChoiceDialog
          title={pending.title}
          eyebrow={pending.eyebrow}
          choices={pending.choices}
          onClose={() => setPending(null)}
        >
          {pending.body}
        </ChoiceDialog>
      )}
    </section>
  );
}

/** What to do about an unconfirmed save. Focus lands here when the control that was pressed is off until it is settled. */
function SaveRecovery({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      data-save-recovery=""
      role="group"
      aria-label="Save recovery"
      tabIndex={-1}
      className={cn(
        "rounded-md outline-none empty:hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus",
        className,
      )}
    >
      {children}
    </div>
  );
}

function describeIssue(
  issue: ReturnType<typeof formationIssues>[number],
): string {
  switch (issue.code) {
    case "alter-identity":
      return `Two forms of one Alter share this party (${positionLabels[issue.positions[0]]} and ${positionLabels[issue.positions[1]]}). The in-game rule is unverified, so this is a warning, not a restriction.`;
    case "ordinary-identity":
      return `Two styles of one character are in ${positionLabels[issue.positions[0]]} and ${positionLabels[issue.positions[1]]}. A character can use only one style; replace one.`;
    case "user-defined-sidekick":
      return `The ${sidekickLabels[issue.position]} is a custom name kept only in this team.`;
    case "sidekick-assignment-unverified":
      return "This Sidekick setup is not verified: a Sub without a Main, or two styles of one Sidekick together.";
    case "character-form":
      return `${positionLabels[issue.position]} refers to ${issue.formId}, which is not in this catalog version. Replace or remove it.`;
    case "sidekick-form":
      return `The ${sidekickLabels[issue.position]} refers to ${issue.formId}, which is not in the Sidekick list.`;
    default:
      return "Review this team.";
  }
}
