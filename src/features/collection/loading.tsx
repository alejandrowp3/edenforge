import { ChevronRight, Info, RefreshCw, Share2 } from "lucide-react";
import { cn } from "../../lib/cn";
import { formCard } from "../../components/codex/forms";
import { recordCard } from "../../components/codex/record";
import { paths } from "../../components/icon-paths";
import { PathIcon, StarGlyph } from "../../components/icons";
import { Button } from "../../components/ui/button";
import {
  chosen,
  SearchField,
  SegmentedControl,
} from "../../components/ui/fields";
import { Bone, LoadingRegion } from "../../components/ui/skeleton";
import { Laurels } from "./editorial-index";
import {
  CatalogNote,
  CollectionHeading,
  collectionToolbar,
  FirstVisit,
  recordGrid,
  type CollectionVariant,
} from "./layout";

const far = (row: number) => (row < 1 ? undefined : row < 2 ? 1 : 2);
const nothing = () => {};

/** A figure still on its way, as wide as its digits. */
const Figure = ({ digits }: { digits: number }) => (
  <Bone
    kind="line"
    className="inline-block align-middle"
    style={{ width: `${digits}ch` }}
  />
);

/** A view switch. Which side is chosen is known to the page before React is, so CSS lights it (data-side). */
function Switch({
  sides,
  tall = false,
}: {
  /** As tall as the rest of the line it closes. */
  tall?: boolean;
  sides: { label: string; path: string; when: string }[];
}) {
  return (
    <span
      role="group"
      className="ef-field relative isolate flex gap-0.5 rounded-md border border-border bg-secondary p-[3px]"
    >
      {sides.map(({ label, path, when }) => (
        <span
          key={label}
          data-side={when}
          className={cn(
            "relative isolate flex items-center justify-center gap-[7px] whitespace-nowrap rounded-sm border border-transparent px-2.5 font-serif text-[14px] font-semibold leading-[1.15] text-text-2",
            tall ? "h-11 min-w-11" : "h-9 min-w-10",
          )}
        >
          <span
            data-view={when}
            className={cn(
              "ef-thumb rounded-sm",
              chosen,
              "absolute -inset-px -z-10",
            )}
          />
          <PathIcon d={path} size={17} />
          <span className="max-lg:hidden">{label}</span>
        </span>
      ))}
    </span>
  );
}

/** One form in a card: its art, its name over its stars, Details and the ownership buttons. */
function FormRow({ buttons }: { buttons: 1 | 2 }) {
  return (
    <div className={cn(formCard.frame, "border-border/50 bg-surface/55")}>
      <div className={formCard.row}>
        <div className={formCard.about}>
          <Bone kind="plate" className={formCard.art} />
          <div className={formCard.body}>
            <div className={formCard.name}>
              <Bone className="h-[19px] w-7 shrink-0 rounded-sm" />
              <Bone kind="line" className="w-24 text-[13.5px]" />
            </div>
            <div className={formCard.rarity}>
              <Bone kind="line" className="w-20 text-[12.5px]" />
            </div>
            <span className={cn(formCard.details, "ef-waiting text-gold-ink")}>
              <Info size={14} /> Details
            </span>
          </div>
        </div>
        <div className={formCard.actions}>
          <div className={formCard.buttons}>
            {Array.from({ length: buttons }, (_, i) => (
              <span
                key={i}
                className="flex h-11 items-center justify-center gap-1.5 rounded-sm border border-dashed border-border-control/70 bg-surface lg:h-[38px]"
              >
                <Bone className="size-[18px] rounded-full" />
                <Bone kind="line" className="w-16 text-[14px]" />
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** A Codex card: the name and traits over a faint crest, then its forms. */
function Card({ forms, row }: { forms: 1 | 2; row: number }) {
  return (
    <div
      data-far={far(row)}
      className={cn(recordCard.frame, recordCard.comfortable)}
    >
      <span className={recordCard.backdrop}>
        <Bone
          kind="plate"
          className="absolute inset-0 rounded-none opacity-60 before:bottom-[17%]!"
        />
        <span className="absolute inset-0 bg-gradient-to-r from-surface via-transparent to-transparent" />
        <span className="absolute inset-x-0 bottom-0 h-2/5 bg-gradient-to-t from-surface to-transparent" />
      </span>
      <div className="relative flex min-w-0 flex-col gap-1">
        <div className="flex min-h-7 items-center gap-2">
          <Bone
            kind="line"
            className="w-28 text-[20px] leading-[1.5] md:text-[22px]"
          />
          <Bone kind="line" className="ml-auto w-6 text-[13px]" />
        </div>
        <span className="flex items-center gap-1.5 text-[13px]">
          <Bone className="size-3.5 rounded-full" />
          <Bone kind="line" className="w-9" />
          <Bone className="ml-2 size-3.5 rounded-full" />
          <Bone kind="line" className="w-12" />
          <Bone className="ml-2 size-3.5 rounded-full" />
        </span>
      </div>
      <div className="relative grid grid-cols-1 items-start gap-2">
        {forms === 2 && <FormRow buttons={2} />}
        <FormRow buttons={1} />
      </div>
    </div>
  );
}

/** A row of the Codex list. */
function Entry({ row }: { row: number }) {
  return (
    <div
      className="ef-entry"
      data-far={far(row / 3)}
      data-tall={row > 7 ? "" : undefined}
    >
      <div className="ef-selection">
        <Bone kind="plate" />
        <span className="min-w-0">
          <Bone kind="line" className="w-20 text-[16px] md:text-lg" />
          <Bone kind="line" className="w-24 text-[13px]" />
        </span>
        <span className="flex items-center gap-1">
          <Bone className="size-[15px] rounded-full" />
          <Bone kind="line" className="w-10 text-[14px]" />
        </span>
        <span className="flex items-center gap-1">
          <Bone className="size-[15px] rounded-full" />
          <Bone kind="line" className="w-5 text-[14px]" />
        </span>
      </div>
      <span className="size-11 shrink-0 max-[21rem]:hidden" />
      <span className="ef-register ef-waiting" />
      <span className="ef-waiting grid size-11 place-items-center">
        <ChevronRight size={17} />
      </span>
    </div>
  );
}

/**
 * The Collection before its catalog, account or saved view is ready: the page as it will be, with its real title,
 * search, tabs and buttons asleep in place, and bones only for what is still on its way. Nothing in it depends on the
 * data (no counts, names or number of forms), so a shared or not-yet-authorised view reveals nothing. The three roster
 * views are all present; CSS shows the one the reader last chose (see skeleton.css), so server and client render the
 * same markup and the placeholder never switches after hydration.
 *
 * At least a screen tall: on a large display the placeholder rows end above the fold, and the policy footer shown below
 * them would be pushed out when the collection arrived, a layout shift on every load.
 */
export function CollectionLoading({
  message,
  variant = "mine",
}: {
  message: string;
  variant?: CollectionVariant;
}) {
  const mine = variant === "mine";
  return (
    <LoadingRegion message={message} className="ef-volume min-h-dvh">
      {!mine && (
        <div className="flex min-h-[62px] flex-wrap items-center gap-2.5 rounded-md border border-[color-mix(in_oklab,var(--ef-info)_35%,transparent)] bg-info-tint px-3 py-2.5">
          <Bone className="size-[17px] rounded-full" />
          <Bone kind="line" className="w-[min(420px,70%)] text-[14px]" />
        </div>
      )}
      <div className="ef-title">
        <header className="contents">
          <CollectionHeading variant={variant} />
          {mine && (
            <div className="ef-tools ef-waiting flex flex-wrap gap-2">
              <Button className="max-md:w-11 max-md:px-0 md:px-3.5">
                <PathIcon d={paths.importExport} size={18} />
                <span className="max-md:sr-only">Import / Export</span>
              </Button>
              <Button variant="primary">
                <Share2 size={17} strokeWidth={1.8} />
                Share
              </Button>
              <span data-when="collection-cloud" className="contents">
                <Button className="w-11 px-0" icon={<RefreshCw size={16} />} />
              </span>
            </div>
          )}
        </header>
        <div className="ef-counts">
          <span>
            <b>
              <Figure digits={3} />
            </b>{" "}
            / <Figure digits={3} /> <small>Forms owned</small>
          </span>
          <span>
            <b>
              <Figure digits={2} />
            </b>{" "}
            / <Figure digits={3} /> <small>Companions complete</small>
          </span>
          <span className="ef-meter" />
          <span>
            <StarGlyph size={17} />{" "}
            <b>
              <Figure digits={2} />
            </b>{" "}
            <small>Awakened</small>
          </span>
        </div>
      </div>
      <CatalogNote />
      {mine && (
        <div data-when="collection-first" className="ef-waiting">
          <FirstVisit action={<Button>Import a backup</Button>} />
        </div>
      )}

      <div className={collectionToolbar}>
        <SearchField
          label="Search companions"
          placeholder="Name or alias"
          value=""
          onChange={nothing}
          className="ef-waiting min-w-0 flex-1"
        />
        <SegmentedControl
          label="Ownership"
          value="all"
          height={38}
          onChange={nothing}
          options={[
            { value: "all", label: "All", count: <Figure digits={3} /> },
            { value: "owned", label: "Owned", count: <Figure digits={2} /> },
            {
              value: "missing",
              label: mine ? "Missing" : "Not listed",
              count: <Figure digits={3} />,
            },
          ]}
          className="ef-status ef-waiting"
        />
        <Button className="ef-waiting min-w-11 flex-none px-3">
          <PathIcon d={paths.sliders} size={18} />
          <span className="max-[365px]:sr-only">Filters</span>
        </Button>
        <span className="ef-waiting">
          <Switch
            sides={[
              { label: "Grid", path: paths.grid, when: "grid" },
              {
                label: "Codex",
                path: paths.book,
                when: "codex-compact codex-comfortable",
              },
            ]}
          />
        </span>
      </div>
      <div className="ef-index">
        <Bone kind="line" className="w-[172px] text-[13px]" />
        <button type="button" className="ef-waiting">
          A–Z
        </button>
        <span
          data-view="codex-compact codex-comfortable"
          className="ef-waiting order-2"
        >
          <Switch
            tall
            sides={[
              { label: "List", path: paths.list, when: "codex-compact" },
              {
                label: "Cards",
                path: paths.cardStack,
                when: "codex-comfortable",
              },
            ]}
          />
        </span>
      </div>

      <ul data-view="grid" className="ef-gallery">
        {Array.from({ length: 24 }, (_, i) => (
          <li key={i} data-tall={i > 15 ? "" : undefined}>
            <span className="ef-proof">
              <Bone kind="plate" />
              <span className="ef-ribbon">&nbsp;</span>
              <span className="ef-seal" />
              <span className="ef-caption">
                <Bone kind="line" className="w-[58%]" />
                <Bone kind="line" className="w-[72%]" />
              </span>
            </span>
          </li>
        ))}
      </ul>

      <div data-view="codex-compact" className="ef-index-layout">
        <div>
          {Array.from({ length: 12 }, (_, i) => (
            <Entry key={i} row={i} />
          ))}
        </div>
        <div className="ef-plate">
          <div className="flex w-full items-center justify-between text-sm">
            <Bone kind="line" className="w-20" />
            <Bone kind="line" className="w-12" />
          </div>
          <div className="ef-engraving">
            <Laurels />
            <Bone kind="plate" />
          </div>
          <Bone kind="line" className="w-32 text-[32px] leading-tight" />
          <Bone kind="line" className="w-48" />
          <span className="flex h-11 items-center">
            <Bone kind="line" className="w-12" />
          </span>
          <div className="ef-waiting flex gap-2">
            <span className="ef-register w-[104px]" />
            <Button>Details ›</Button>
          </div>
        </div>
      </div>

      <div data-view="codex-comfortable" className="@container">
        <div className={recordGrid("comfortable")}>
          {[0, 1, 2].map((row) => [
            <Card key={"a" + row} row={row} forms={1} />,
            <Card key={"b" + row} row={row} forms={2} />,
          ])}
        </div>
      </div>
    </LoadingRegion>
  );
}
