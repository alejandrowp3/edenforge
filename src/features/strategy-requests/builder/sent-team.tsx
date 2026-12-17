import { PortraitArt } from "../../../components/codex/portrait";
import type { Position } from "../../team-builder/model";
import { positionLabels } from "../../team-builder/picks";
import type { FormView } from "./present";

/**
 * The formation that was just sent, read-only. It is the one thing the helper
 * made, so the confirmation shows it instead of leaving an empty page.
 */
export function SentTeam({
  slots,
  views,
  name,
}: {
  slots: readonly (string | null)[];
  views: ReadonlyMap<string, FormView>;
  name: string;
}) {
  return (
    <section
      aria-label="The team you sent"
      className="flex w-full flex-col gap-2 rounded-lg border border-border bg-surface p-3 text-left"
    >
      {name.trim() && (
        <h2 className="font-serif text-[18px] leading-tight [overflow-wrap:anywhere]">
          {name.trim()}
        </h2>
      )}
      <ul className="m-0 grid list-none grid-cols-3 gap-2 p-0 sm:grid-cols-6">
        {slots.map((formId, index) => {
          const view = formId ? views.get(formId) : undefined;
          const label = positionLabels[index as Position];
          return (
            <li
              key={index}
              aria-label={`${label}: ${view ? view.full : "empty"}`}
              className="flex min-w-0 flex-col gap-1"
            >
              <span
                aria-hidden="true"
                className={`relative block aspect-[5/6] overflow-hidden rounded-md border border-border-control ${view ? "" : "border-dashed"}`}
              >
                {view ? (
                  <PortraitArt
                    name={view.name}
                    element={view.element}
                    src={view.portrait}
                    initialSize={22}
                    glyphSize={10}
                    frameOpacity={0}
                    className="absolute inset-0 aspect-auto h-full rounded-none"
                  />
                ) : null}
              </span>
              <span
                aria-hidden="true"
                className="truncate font-sans text-[12px] text-text-2"
              >
                {view ? view.name : label}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
