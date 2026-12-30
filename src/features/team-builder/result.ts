import type { createGuestTeamStore } from "./store";

type State = ReturnType<ReturnType<typeof createGuestTeamStore>["getState"]>;
/** The answer to a change to a team, wherever the team is kept. */
export type TeamResult = Awaited<ReturnType<State["create"]>>;

export function explainResult(result: TeamResult) {
  // Cloud conflicts carry their own wording; guest conflicts can only come from another tab or window.
  if (result.status === "stale")
    return result.message?.includes("another device")
      ? `${result.message.split(" Review ")[0]} The latest version is shown. Review it, then try again.`
      : "This team changed in another tab or window. The latest version is shown. Review it, then try again.";
  return result.message ?? "The change could not be saved.";
}
