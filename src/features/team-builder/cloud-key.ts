export const cloudTeamsKey = (account: string) =>
  ["private-teams", account] as const;
export const cloudTeamWorkKey = (account: string) =>
  [...cloudTeamsKey(account), "work"] as const;
