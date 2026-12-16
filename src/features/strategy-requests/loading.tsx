import { Bone, LoadingRegion } from "../../components/ui/skeleton";

/**
 * Where the list of requests will be. One quiet sheet, not rows: before the account's requests are read, nothing may
 * suggest how many there are, or that there are any.
 */
export function RequestListSkeleton() {
  return (
    <div className="grid gap-3 rounded-lg border border-border bg-surface p-5">
      <Bone kind="line" className="w-[min(260px,60%)] text-[18px]" />
      <Bone kind="plate" className="h-[min(38vh,280px)] rounded-md" />
    </div>
  );
}

/**
 * Requests before the route or the account is ready: the page's own heading (it is the same for every reader), the
 * view switch as a frame, then the sheet above. No request, proposal or permission is implied.
 */
export function RequestsLoading({ message }: { message: string }) {
  return (
    <LoadingRegion
      message={message}
      className="ef-volume ef-mail flex min-h-dvh flex-col gap-5 py-6"
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1.5">
          <span className="font-sans text-[12px] font-semibold uppercase tracking-[0.14em] text-gold-ink">
            Letters from the road
          </span>
          <span className="font-serif text-[26px] font-semibold leading-[1.2] text-text">
            Requests
          </span>
          <span className="grid max-w-[62ch] font-sans text-[14px]">
            <Bone kind="line" className="w-[min(560px,92vw)]" />
          </span>
        </div>
        <Bone kind="outline" className="h-11 w-[150px]" />
      </div>
      <div className="flex gap-1 rounded-md bg-secondary p-1">
        <Bone
          kind="outline"
          className="h-11 w-[150px] rounded-sm border-transparent bg-surface"
        />
        <span className="flex h-11 w-[170px] items-center px-3.5 text-[14px]">
          <Bone kind="line" className="w-full" />
        </span>
      </div>
      <RequestListSkeleton />
    </LoadingRegion>
  );
}
