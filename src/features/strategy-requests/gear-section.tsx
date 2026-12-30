"use client";

import { useRef, useState, type ComponentProps, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Plus, Sword } from "lucide-react";
import { PortraitArt } from "../../components/codex/portrait";
import { InlineNotice } from "../../components/ui/feedback";
import { cn } from "../../lib/cn";
import type { Form } from "../catalog/schema";
import type { Build } from "../team-builder/build";
import { useClickMemory } from "../team-builder/double-click";
import type { FormView } from "./builder/present";
import type { SnapshotIndex } from "./builder/snapshot-index";
import type { GearDialog } from "./gear-dialog";
import { gearCount, gearOf, type Gear } from "./gear";
import { StrategySection } from "./guidance/strategy-section";
import { shortName } from "./quick-team";

const loadDialog = () => import("./gear-dialog");
const items = (count: number) => (count === 1 ? "1 item" : `${count} items`);

/**
 * What the characters of a proposal carry. It stays folded until it is asked for: six characters are a whole answer,
 * and most people send just that. The equipment screen itself is loaded when the section opens.
 */
export function GearSection({
  slots,
  views,
  forms,
  gear,
  index,
  disabled = false,
  problem,
  onChange,
}: {
  slots: readonly (string | null)[];
  views: ReadonlyMap<string, FormView>;
  forms: ReadonlyMap<string, Form>;
  gear: Gear;
  /** The requester's characters, for the points they shared. */
  index: SnapshotIndex;
  disabled?: boolean;
  problem?: ComponentProps<typeof GearDialog>["problem"];
  onChange: (formId: string, build: Build | undefined) => void;
}) {
  // The equipment screen ignores the second half of a double tap, and it has to know where the first one was.
  useClickMemory();
  const [editing, setEditing] = useState<string | null>(null);
  const [waiting, setWaiting] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [screen, setScreen] = useState<{
    Dialog: (props: ComponentProps<typeof GearDialog>) => ReactNode;
  } | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const asked = useRef<HTMLButtonElement>(null);

  async function press(formId: string, card: HTMLButtonElement) {
    // Safari does not focus a button that is pressed, and closing the screen goes back to what had it.
    card.focus({ preventScroll: true });
    asked.current = card;
    setFailed(false);
    if (screen) return setEditing(formId);
    setWaiting(formId);
    const loaded = await loadDialog().catch(() => null);
    if (loaded) setScreen({ Dialog: loaded.GearDialog });
    if (asked.current !== card) return;
    setWaiting(null);
    // On a slow connection they may have gone on to something else: the screen does not open over that.
    const here =
      card.offsetParent !== null &&
      !card.disabled &&
      (document.activeElement === card ||
        document.activeElement === document.body);
    if (!here) return;
    if (loaded) setEditing(formId);
    else setFailed(true);
  }

  const team = slots.flatMap((formId) => {
    const view = formId ? views.get(formId) : undefined;
    return view ? [view] : [];
  });
  const open = team.find((view) => view.formId === editing);
  // Someone who left the team while their gear was open does not open it by coming back.
  if (editing !== null && !open) setEditing(null);
  if (team.length === 0) return null;
  const equipped = Object.keys(gearOf(slots, gear)).length;
  return (
    <StrategySection
      title="Gear"
      closedTitle={equipped ? "Gear" : "Add gear"}
      icon={<Sword size={18} aria-hidden="true" />}
      summary={
        equipped
          ? `For ${equipped} of ${team.length} ${team.length === 1 ? "character" : "characters"}`
          : "Weapons, badges and Grastas"
      }
      onOpenChange={(next) => {
        if (!next) return;
        // On its way before anyone is pressed. If it does not arrive, the press asks again and says so.
        loadDialog().then(
          ({ GearDialog: Dialog }) => setScreen({ Dialog }),
          () => {},
        );
        // What it brings can be behind the block at the bottom of the screen.
        requestAnimationFrame(() =>
          list.current
            ?.querySelector("li:last-child button")
            ?.scrollIntoView({ block: "nearest" }),
        );
      }}
    >
      <ul
        ref={list}
        aria-label="Gear by character"
        className="m-0 grid list-none grid-cols-2 gap-1.5 p-0"
      >
        {team.map((view) => {
          const count = gearCount(gear[view.formId]);
          return (
            <li key={view.formId} className="flex min-w-0">
              <button
                type="button"
                disabled={disabled}
                data-gear={view.formId}
                aria-haspopup="dialog"
                onClick={({ currentTarget }) =>
                  void press(view.formId, currentTarget)
                }
                className={cn(
                  "flex min-h-[52px] w-full min-w-0 items-center gap-2 rounded-md border bg-surface p-1.5 text-left hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:opacity-60",
                  count
                    ? "border-border-control"
                    : "border-dashed border-border-control",
                )}
              >
                <span
                  aria-hidden="true"
                  className="relative size-9 shrink-0 overflow-hidden rounded-sm"
                >
                  <PortraitArt
                    name={view.name}
                    element={view.element}
                    src={view.portrait}
                    initialSize={16}
                    glyphSize={0}
                    frameOpacity={0}
                    className="absolute inset-0 aspect-auto h-full rounded-none"
                  />
                </span>
                <span className="flex min-w-0 flex-col gap-0.5 leading-tight">
                  <span className="font-serif text-[14px] text-text [overflow-wrap:anywhere]">
                    {shortName(view)}
                  </span>
                  <span className="flex items-center gap-1 font-sans text-[13px] text-text-2">
                    {waiting === view.formId ? (
                      "Opening…"
                    ) : count ? (
                      items(count)
                    ) : (
                      <>
                        <Plus size={13} aria-hidden="true" />
                        Add gear
                      </>
                    )}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {failed && (
        <InlineNotice tone="error" onDismiss={() => setFailed(false)}>
          The gear screen didn’t load. Check your connection, then press the
          character again. Your team is kept here.
        </InlineNotice>
      )}
      {screen &&
        open &&
        // Outside the panel: a dialog inside something that gets hidden holds the page without being seen.
        createPortal(
          <screen.Dialog
            key={open.formId}
            name={shortName(open)}
            form={forms.get(open.formId)}
            build={gear[open.formId]}
            points={index.forms.get(open.formId)?.points ?? undefined}
            problem={problem}
            onChange={(build) => onChange(open.formId, build)}
            onClose={() => setEditing(null)}
          />,
          document.body,
        )}
    </StrategySection>
  );
}
