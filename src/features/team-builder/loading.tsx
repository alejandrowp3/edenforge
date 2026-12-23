import { Bone, LoadingRegion } from "../../components/ui/skeleton";

const arch = { borderRadius: "50% 50% 2px 2px / 40% 40% 2px 2px" };

/**
 * A team before its library has been read: the formation's four frontline seats, the reserve and Sidekick rows and the
 * team heading, as frames. Seats here are tinted plates carrying the passing light; a real empty seat is a dashed arch
 * with a +, so the two are never confused. Nothing shows names, a team count or ownership.
 */
export function TeamFormationSkeleton() {
  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(360px,440px)]">
      <FormationSkeleton />
      <Bone kind="outline" className="h-[520px] max-xl:hidden" />
    </div>
  );
}

function FormationSkeleton() {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <span className="grid min-w-0 flex-1 gap-1">
          <Bone kind="line" className="w-16 text-[12px]" />
          <Bone
            kind="line"
            className="w-[min(320px,80%)] text-[clamp(30px,3vw,46px)] leading-[1.1]"
          />
        </span>
        <span className="flex gap-2">
          <Bone kind="outline" className="h-11 w-[104px]" />
          <Bone kind="outline" className="h-11 w-[112px] max-md:hidden" />
        </span>
      </div>
      <div>
        <Bone kind="line" className="mb-2.5 w-44 text-[11.5px]" />
        <ol className="m-0 grid list-none grid-cols-4 gap-1 p-0 md:gap-3">
          {[0, 1, 2, 3].map((i) => (
            <li key={i} className="grid gap-2">
              <span className="grid gap-1.5 rounded-xl border border-border bg-surface p-[clamp(5px,0.7vw,12px)]">
                <Bone
                  kind="plate"
                  style={arch}
                  className="aspect-[5/7] w-full lg:aspect-auto lg:h-[clamp(9rem,17vh,16rem)]"
                />
                <Bone kind="line" className="mx-auto w-[46%] text-[18px]" />
              </span>
              <Bone kind="line" className="mx-auto w-[40%] text-[11px]" />
            </li>
          ))}
        </ol>
      </div>
      <div className="grid gap-5 border-y border-border py-3.5 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        {[0, 1].map((group) => (
          <div key={group} className="grid gap-2.5">
            <Bone kind="line" className="w-24 text-[15px]" />
            <div className="grid grid-cols-2 gap-2">
              {[0, 1].map((i) => (
                <Bone
                  key={i}
                  kind="outline"
                  className={group ? "h-[72px] rounded-full" : "h-[72px]"}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Team Builder before the route, catalog or account is ready: the page head, then the formation. */
export function TeamsLoading({ message }: { message: string }) {
  return (
    <LoadingRegion
      message={message}
      className="ef-volume ef-teams min-h-dvh pb-16 pt-5"
    >
      <div className="ef-team-head mb-4 flex flex-wrap items-end justify-between gap-3 max-md:hidden">
        <span className="grid gap-1">
          <Bone kind="line" className="w-52 text-[12px]" />
          <Bone kind="line" className="w-32 text-[14px]" />
        </span>
        <span className="flex gap-2">
          <Bone kind="outline" className="h-11 w-[104px]" />
          <Bone kind="outline" className="h-11 w-[120px]" />
        </span>
      </div>
      <TeamFormationSkeleton />
    </LoadingRegion>
  );
}
