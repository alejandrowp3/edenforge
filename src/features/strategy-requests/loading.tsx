import { Plus } from "lucide-react";
import { Button } from "../../components/ui/button";
import { LoadingRegion, SealedSheet } from "../../components/ui/skeleton";

/** As tall as the first sheet of the list, whatever it turns out to hold. */
const sheet = "min-h-[min(46vh,340px)]";
const title =
  "font-serif text-[clamp(30px,3vw,46px)] leading-[1.1] tracking-[-0.015em] text-text";
const tab = "flex h-11 items-center px-3.5 font-serif text-[14px]";

/**
 * Where the list of requests will be. One sealed sheet, not rows: before the account's requests are read, nothing may
 * suggest how many there are, or that there are any.
 */
export function RequestListSkeleton({ message }: { message: string }) {
  return <SealedSheet className={sheet}>{message}</SealedSheet>;
}

/**
 * Requests before the route or the account is ready, in the shape this device last showed: an account's own page, with
 * its heading, button and tabs asleep over the sheet above, or the invitation to sign in. No request, proposal or
 * permission is implied.
 */
export function RequestsLoading({ message }: { message: string }) {
  return (
    <LoadingRegion
      message={message}
      className="ef-volume ef-mail min-h-dvh py-6"
    >
      <div data-when="requests-account" className="flex flex-col gap-5">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border pb-4">
          <div className="flex min-w-0 flex-col gap-1.5">
            <span className="font-sans text-[12px] font-semibold uppercase tracking-[0.14em] text-gold-ink">
              Letters from the road
            </span>
            <span className={title}>Requests</span>
            <span className="max-w-[62ch] font-sans text-[14px] text-text-2">
              Ask for help with a boss or challenge, and read the teams other
              players propose. Proposals stay private to you and their authors.
            </span>
          </div>
          <Button
            variant="primary"
            className="ef-waiting"
            icon={<Plus size={16} strokeWidth={2} />}
          >
            New request
          </Button>
        </div>
        <div className="ef-waiting flex flex-wrap gap-1 border-b border-border">
          <span
            className={
              tab +
              " bg-owned-tint font-semibold text-owned-ink shadow-[inset_0_-2px_var(--ef-owned)]"
            }
          >
            My requests
          </span>
          <span className={tab + " font-medium text-text-2"}>
            My contributions
          </span>
        </div>
        <RequestListSkeleton message={message} />
      </div>
      <div data-when="requests-guest" className="flex flex-col gap-5">
        <span className={title}>Requests</span>
        <SealedSheet>{message}</SealedSheet>
      </div>
    </LoadingRegion>
  );
}
