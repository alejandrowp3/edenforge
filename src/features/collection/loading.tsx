import { Bone, LoadingRegion } from "../../components/ui/skeleton";
import {
  CollectionHeading,
  recordGrid,
  type CollectionVariant,
} from "./layout";

const cards = Array.from({ length: 16 }, (_, i) => i);
const rows = Array.from({ length: 8 }, (_, i) => i);
const records = Array.from({ length: 6 }, (_, i) => i);

/**
 * The Collection before its catalog, account or saved view is ready: the real heading, then the counts, toolbar and
 * roster as empty frames in their final geometry. Nothing in it depends on the data still on its way (no counts, names
 * or number of forms), so a shared or not-yet-authorised view reveals nothing. All three roster views are present; CSS
 * shows the one the reader last chose (see skeleton.css), so server and client render the same markup and the
 * placeholder never switches after hydration.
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
  return (
    <LoadingRegion message={message} className="ef-volume min-h-dvh">
      <div className="ef-title">
        <header className="contents">
          <CollectionHeading variant={variant} />
          {variant === "mine" && (
            <div className="ef-tools flex gap-2">
              <Bone kind="outline" className="h-11 w-11 md:w-[154px]" />
              <Bone kind="outline" className="h-11 w-[94px]" />
            </div>
          )}
        </header>
        <div className="ef-counts">
          {[0, 1, 2].map((i) => (
            <span key={i} className="grid w-[112px] gap-0.5 max-lg:w-auto">
              <Bone kind="line" className="w-14 text-[24px] max-lg:hidden" />
              <Bone kind="line" className="w-[88px] text-[13px]" />
            </span>
          ))}
        </div>
      </div>
      <div className="ef-toolbar">
        <Bone kind="outline" className="h-11 min-w-0 flex-1" />
        <span className="ef-status flex h-11 grid-cols-3 items-center justify-items-center gap-7 px-3 max-lg:justify-around">
          {[0, 1, 2].map((i) => (
            <Bone key={i} kind="line" className="w-14 text-[14px]" />
          ))}
        </span>
        <Bone kind="outline" className="h-11 w-11 sm:w-[92px]" />
        <Bone kind="outline" className="h-11 w-[88px] md:w-[162px]" />
      </div>
      <div className="ef-index">
        <Bone kind="line" className="w-[150px] text-[13px]" />
      </div>

      <ul data-view="grid" className="ef-gallery">
        {cards.map((i) => (
          <li key={i}>
            <span className="ef-proof">
              <Bone kind="plate" />
              <span>
                <Bone kind="line" className="w-[58%]" />
                <Bone kind="line" className="w-[42%]" />
              </span>
            </span>
          </li>
        ))}
      </ul>

      <div data-view="codex-compact" className="ef-index-layout">
        <div>
          {rows.map((i) => (
            <div key={i} className="ef-entry">
              <Bone kind="plate" />
              <span className="grid min-w-0 flex-1 gap-0.5">
                <Bone kind="line" className="w-[38%] text-[18px]" />
                <Bone kind="line" className="w-[26%] text-[13px]" />
              </span>
              <Bone kind="line" className="w-[14%] text-[14px]" />
              <Bone kind="outline" className="size-11 flex-none rounded-full" />
            </div>
          ))}
        </div>
        <aside>
          <Bone kind="line" className="w-24 justify-self-start text-[12px]" />
          <Bone kind="plate" className="aspect-square w-[72%] rounded-full" />
          <Bone kind="line" className="w-[38%] text-[32px]" />
          <Bone kind="line" className="w-[52%] text-[14px]" />
        </aside>
      </div>

      <div data-view="codex-comfortable" className={recordGrid("comfortable")}>
        {records.map((i) => (
          <div
            key={i}
            className="grid grid-cols-[84px_minmax(0,1fr)] items-start gap-3 rounded-[14px] border border-border bg-surface p-3 md:grid-cols-[96px_minmax(0,1fr)] md:p-4 lg:grid-cols-[112px_minmax(0,1fr)]"
          >
            <Bone kind="plate" className="aspect-square" />
            <span className="grid gap-1">
              <Bone kind="line" className="w-[44%] text-[22px]" />
              <Bone kind="line" className="w-[30%] text-[14px]" />
              <Bone kind="line" className="w-[62%] text-[13px]" />
            </span>
          </div>
        ))}
      </div>
    </LoadingRegion>
  );
}
