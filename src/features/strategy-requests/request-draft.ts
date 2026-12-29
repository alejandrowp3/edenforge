"use client";

import { useState } from "react";
import { newStrategyCommandId } from "./api";
import {
  draftReducer,
  emptyDraft,
  filledCount,
  type Draft,
  type DraftAction,
} from "./builder/draft";
import {
  draftStore,
  readDraft,
  removeDraft,
  restoreDraft,
  writeDraft,
} from "./builder/storage";
import { takeOver } from "./guest-client";

/** Whose picks are kept here before anyone signs in. No account id looks like this. */
const guest = "guest";

type Picks = { owner: string | undefined; touched: boolean; draft: Draft };

/**
 * The team being picked on a request page. A guest's picks are kept in this browser, so signing in, which leaves the
 * page, does not lose them; they follow the visitor into the account they sign in with. An account's picks belong to
 * that account alone and never pass to a guest or to another account.
 */
export function useRequestDraft(
  requestId: string,
  version: number,
  /** Undefined while it is not known yet, null for a guest. */
  account: string | null | undefined,
) {
  const [identity] = useState(newStrategyCommandId);
  const scope = { kind: "request", requestId } as const;
  const stored = (owner: string) => readDraft(draftStore(), owner, scope);
  const kept = (owner: string) => {
    const draft = stored(owner);
    return draft ? restoreDraft(draft) : null;
  };
  const [picks, setPicks] = useState<Picks>(() => ({
    owner: undefined,
    touched: false,
    draft: kept(guest) ?? emptyDraft(version),
  }));
  /** A guest's picks were waiting here when the page opened. */
  const [resumed] = useState(filledCount(picks.draft) > 0);
  const owner = account === undefined ? undefined : (account ?? guest);
  if (owner !== undefined && picks.owner !== owner) {
    const theirs = kept(owner);
    const signingIn =
      owner !== guest && (picks.owner === undefined || picks.owner === guest);
    // What was picked last wins: here just now, or as a guest since the account last touched its own draft. Nobody
    // picked is not a team, so it never takes the place of one.
    const later =
      !theirs ||
      (filledCount(picks.draft) > 0 &&
        (picks.touched ||
          (stored(guest)?.savedAt ?? 0) > (stored(owner)?.savedAt ?? 0)));
    const stays = signingIn ? later : picks.owner === undefined;
    setPicks({
      owner,
      touched: picks.touched && stays,
      draft: stays
        ? signingIn
          ? takeOver(picks.draft, theirs)
          : picks.draft
        : (theirs ?? emptyDraft(version)),
    });
  }

  /** What changed is returned as well, for the caller to describe. */
  function edit(action: DraftAction): Draft {
    const draft = draftReducer(picks.draft, action);
    setPicks({ ...picks, touched: true, draft });
    const who = picks.owner ?? guest;
    // The full builder keeps the same entry, and the identity its proposal will be sent under stays the same.
    writeDraft(draftStore(), who, scope, draft, {
      proposalId: stored(who)?.proposalId ?? identity,
    });
    return draft;
  }
  return {
    draft: picks.draft,
    resumed,
    edit,
    /** The guest's copy is spent: the team was sent or left as it was, or an account took it over. */
    spend: () => removeDraft(draftStore(), guest, scope),
    /** Back from the full builder, which keeps its own copy as the author works. */
    reload: () =>
      setPicks({
        ...picks,
        touched: false,
        draft: kept(picks.owner ?? guest) ?? emptyDraft(version),
      }),
  };
}
