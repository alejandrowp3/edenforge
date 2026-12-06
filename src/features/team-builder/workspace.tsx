"use client";

import { useId, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { Library, Plus } from "lucide-react";
import { Button, buttonClass } from "../../components/ui/button";
import { InlineNotice } from "../../components/ui/feedback";
import { cn } from "../../lib/cn";
import { useAccountSession } from "../account/account";
import { readOnlyReason, useCloudWorkspace } from "./cloud-workspace";
import { CopyDeviceTeams } from "./cloud-copy";
import type { Catalog } from "../catalog/schema";
import { TeamEditor } from "./editor";
import { ChoiceDialog, NameDialog } from "./fields";
import {
  encodeGuestTeamLibrary,
  maxGuestTeams,
  selectedGuestTeam,
  teamVersion,
  type GuestTeamEntry,
} from "./library";
import { TeamLibrary } from "./library-view";
import { downloadText, StorageProblem } from "./recovery";
import {
  explainResult,
  GuestTeamsProvider,
  useCanWrite,
  useCollectionSource,
  useTeamStore,
  useTeamStoreApi,
  type TeamResult,
} from "./runtime";

type Dialog =
  | { kind: "create" }
  | { kind: "rename"; entry: GuestTeamEntry; libraryId: string }
  | { kind: "delete"; entry: GuestTeamEntry; libraryId: string };

const pageWidth =
  "mx-auto w-full max-w-[1280px] px-4 pb-16 pt-5 md:px-6 lg:px-8";

function WorkspaceSkeleton({ cloud }: { cloud: boolean }) {
  return (
    <div
      role="status"
      aria-label={cloud ? "Opening Cloud teams" : "Opening guest teams"}
      className="flex flex-col gap-3"
    >
      <div className="h-9 w-56 animate-pulse rounded-md bg-skeleton motion-reduce:animate-none" />
      <div className="h-64 animate-pulse rounded-lg bg-skeleton motion-reduce:animate-none" />
    </div>
  );
}

function OwnershipStatus({
  source,
  session,
  cloud,
}: ReturnType<typeof useCollectionSource>) {
  if (session.state === "guest")
    return (
      <p className="text-sm text-text-2">
        {source.status === "available"
          ? "Ownership source: Guest collection on this device."
          : "Guest collection unavailable. Ownership is unknown."}
      </p>
    );
  if (session.state === "expired")
    return (
      <InlineNotice tone="warning" title="Your session expired">
        Sign in again to use your Cloud ownership.
      </InlineNotice>
    );
  if (session.state !== "signed-in")
    return (
      <p role="status" className="text-sm text-text-2">
        {session.state === "loading"
          ? "Checking your account…"
          : "Account unavailable. Ownership is unknown."}
      </p>
    );
  if (!session.cloud)
    return (
      <p className="text-sm text-text-2">
        Cloud collection unavailable. Ownership is unknown.
      </p>
    );
  if (source.status === "available")
    return (
      <p role="status" className="text-sm text-text-2">
        Ownership source: Last confirmed Cloud collection.
      </p>
    );
  const waiting = cloud.fetchStatus !== "idle";
  return (
    <InlineNotice
      tone={cloud.failed ? "warning" : "info"}
      title={
        cloud.fetchStatus === "paused"
          ? "Waiting for a network connection"
          : waiting
            ? "Loading Cloud ownership…"
            : cloud.failed
              ? "Cloud ownership unavailable"
              : "Cloud ownership is ready to load"
      }
      actions={
        cloud.failed && cloud.collection ? (
          <Link href="/" className={buttonClass("secondary")}>
            Open Collection
          </Link>
        ) : (
          <Button onClick={cloud.load} disabled={waiting}>
            {cloud.failed ? "Retry ownership" : "Load ownership"}
          </Button>
        )
      }
    >
      {cloud.failed
        ? "The Cloud collection could not be verified. Ownership is unknown."
        : "Read ownership and recorded progression from your Cloud collection."}
    </InlineNotice>
  );
}

type GuestState = ReturnType<ReturnType<typeof useTeamStoreApi>["getState"]>;
type Backend = Pick<
  GuestState,
  "library" | "status" | "create" | "duplicate" | "delete" | "edit" | "select"
>;
function Workspace({
  catalog,
  backend,
  writable,
  cloud = false,
  storage,
  controls,
  readOnlyMessage,
  saveRecovery,
}: {
  catalog: Catalog;
  backend: Backend;
  writable: boolean;
  cloud?: boolean;
  readOnlyMessage?: string;
  saveRecovery?: ReactNode;
  storage?: Pick<GuestState, "issue" | "recovery"> & { canLock: boolean };
  controls?: ReactNode;
}) {
  const { status, library } = backend;
  const { canLock, issue, recovery } = storage ?? {
    canLock: true,
    issue: null,
    recovery: null,
  };
  const ownership = useCollectionSource();
  const { source } = ownership;
  const [view, setView] = useState<"team" | "library">("team");
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [viewId, setViewId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const teams = useMemo(() => library?.teams ?? [], [library]);
  // Persisted selection is a write. Without Web Locks the player can still browse with a temporary selection.
  const browseOnly = !canLock;
  const entry = useMemo(
    () =>
      (browseOnly && viewId
        ? teams.find(({ team }) => team.id === viewId)
        : undefined) ?? selectedGuestTeam(library),
    [browseOnly, viewId, teams, library],
  );

  async function open(next: GuestTeamEntry) {
    setView("team");
    setMessage(null);
    if (!library) return;
    if (browseOnly) {
      setViewId(next.team.id);
      return;
    }
    const result = await backend.select(library.id, next.team.id);
    if (result.status !== "saved") setMessage(explainResult(result));
  }

  async function duplicate(target: GuestTeamEntry) {
    if (!library) return;
    const name = `${target.team.name} copy`.slice(0, 120);
    const result = await backend.duplicate(teamVersion(library, target), name);
    if (result.status === "saved") {
      setView("team");
      setMessage(`Duplicated as “${name}”. The copy is independent.`);
    } else setMessage(explainResult(result));
  }

  function exportLibrary() {
    if (!library) return;
    try {
      downloadText(
        "edenforge-guest-teams.json",
        encodeGuestTeamLibrary(library),
      );
      setMessage("Backup downloaded. It is a private file on this device.");
    } catch {
      setMessage("The library could not be exported.");
    }
  }

  const empty = status === "ready" && teams.length === 0;
  const storageProblem =
    !cloud && (status === "protected" || status === "unavailable");

  return (
    <div className={pageWidth}>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.14em] text-gold-ink">
            {cloud ? "Team Builder · Cloud" : "Team Builder · on this device"}
          </p>
          <h1 className="font-serif text-h1 md:text-display">Teams</h1>
          <p className="mt-1 max-w-[62ch] font-sans text-[14px] text-text-2 [@media(max-height:480px)]:hidden">
            {cloud
              ? "Teams are saved to this account and can open on other devices."
              : "Teams are saved in this browser only. Signing in does not move or sync them, and planning a team never changes your collection."}
          </p>
        </div>
        {teams.length > 0 && (
          <div className="flex flex-wrap gap-2">
            <Button
              aria-pressed={view === "library"}
              onClick={() => setView(view === "library" ? "team" : "library")}
              icon={<Library size={16} aria-hidden="true" />}
            >
              {view === "library" ? "Back to team" : "Library"}
            </Button>
            {view === "team" && (
              <Button
                variant="primary"
                disabled={!writable || teams.length >= maxGuestTeams}
                onClick={() => setDialog({ kind: "create" })}
                icon={<Plus size={16} aria-hidden="true" />}
              >
                New team
              </Button>
            )}
          </div>
        )}
      </div>

      <div className="mb-4 flex flex-col gap-3">
        {controls}
        <OwnershipStatus {...ownership} />
        {storageProblem && (
          <StorageProblem status={status} issue={issue} recovery={recovery} />
        )}
        {!storageProblem && issue && (
          <InlineNotice tone="error" title="The last change was not saved">
            {issue}
          </InlineNotice>
        )}
        {status !== "loading" && !canLock && !storageProblem && (
          <InlineNotice tone="warning" title="Guest teams are read-only here">
            This browser cannot coordinate safe writes across tabs (Web Locks
            are unavailable), so editing is turned off. You can still view teams
            and download a backup.
          </InlineNotice>
        )}
        {message && (
          <p role="status" className="font-sans text-[13.5px] text-text-2">
            {message}
          </p>
        )}
      </div>

      {status === "loading" && <WorkspaceSkeleton cloud={cloud} />}

      {empty && (
        <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-border-control p-6">
          <h2 className="font-serif text-[22px]">Start your first team</h2>
          <p className="max-w-[56ch] font-sans text-[14.5px] text-text-2">
            Arrange four frontline positions and two optional reserves, add Main
            and Sub Sidekicks, and keep notes.
          </p>
          <Button
            variant="primary"
            disabled={!writable}
            onClick={() => setDialog({ kind: "create" })}
            icon={<Plus size={16} aria-hidden="true" />}
          >
            Create a team
          </Button>
        </div>
      )}

      {teams.length > 0 && (
        <>
          <nav
            aria-label="Teams"
            className={cn("mb-4", view === "library" && "hidden")}
          >
            <ul className="m-0 flex list-none gap-2 overflow-x-auto p-0 pb-1">
              {teams.map((candidate) => {
                const current = candidate.team.id === entry?.team.id;
                return (
                  <li key={candidate.team.id} className="shrink-0">
                    <button
                      type="button"
                      aria-current={
                        current && view === "team" ? "true" : undefined
                      }
                      onClick={() => void open(candidate)}
                      className={cn(
                        "h-11 max-w-[220px] truncate rounded-full border px-4 font-sans text-[14px] transition-colors duration-fast",
                        current && view === "team"
                          ? "border-selected-border bg-selected font-semibold"
                          : "border-border-control bg-surface text-text-2 hover:bg-secondary",
                      )}
                    >
                      {candidate.team.name}
                    </button>
                  </li>
                );
              })}
            </ul>
          </nav>
          {view === "library" || !entry || !library ? (
            <TeamLibrary
              teams={teams}
              selectedId={entry?.team.id ?? null}
              catalog={catalog}
              writable={writable}
              onOpen={(next) => void open(next)}
              onCreate={() => setDialog({ kind: "create" })}
              onDuplicate={(next) => void duplicate(next)}
              onDelete={(next) =>
                library &&
                setDialog({
                  kind: "delete",
                  entry: next,
                  libraryId: library.id,
                })
              }
              onExport={cloud ? undefined : exportLibrary}
              cloud={cloud}
            />
          ) : (
            <TeamEditor
              key={library.id + ":" + entry.team.id}
              editTeam={backend.edit}
              cloud={cloud}
              readOnlyMessage={readOnlyMessage}
              recovery={saveRecovery}
              catalog={catalog}
              entry={entry}
              library={library}
              source={source}
              writable={writable}
              onRename={(target) =>
                setDialog({
                  kind: "rename",
                  entry: target,
                  libraryId: library.id,
                })
              }
              onDuplicate={(target) => void duplicate(target)}
              onDelete={(target) =>
                setDialog({
                  kind: "delete",
                  entry: target,
                  libraryId: library.id,
                })
              }
            />
          )}
        </>
      )}

      {dialog?.kind === "create" && (
        <NameDialog
          title="New team"
          eyebrow={cloud ? "Cloud team" : "Guest team"}
          submitLabel="Create team"
          initial="New team"
          onClose={() => setDialog(null)}
          onSubmit={async (name) => {
            const result = await backend.create(name);
            if (result.status === "saved") {
              setView("team");
              setViewId(null);
            }
            return result;
          }}
        />
      )}
      {dialog?.kind === "rename" && (
        <NameDialog
          title="Rename team"
          eyebrow={dialog.entry.team.name}
          submitLabel="Save name"
          initial={dialog.entry.team.name}
          onClose={() => setDialog(null)}
          onSubmit={(name): Promise<TeamResult> =>
            backend.edit(
              {
                libraryId: dialog.libraryId,
                teamId: dialog.entry.team.id,
                revision: dialog.entry.revision,
              },
              { kind: "details", args: [{ name }] },
            )
          }
        />
      )}
      {dialog?.kind === "delete" && (
        <ChoiceDialog
          title={`Delete “${dialog.entry.team.name}”?`}
          eyebrow="Cannot be undone"
          onClose={() => setDialog(null)}
          choices={[
            {
              label: "Delete team",
              variant: "destructive",
              onChoose: async () => {
                const result = await backend.delete({
                  libraryId: dialog.libraryId,
                  teamId: dialog.entry.team.id,
                  revision: dialog.entry.revision,
                });
                setDialog(null);
                setMessage(
                  result.status === "saved"
                    ? `Deleted “${dialog.entry.team.name}”.`
                    : explainResult(result),
                );
              },
            },
          ]}
        >
          <p>
            {cloud
              ? "Delete this team and its notes from your Cloud library."
              : "The team and its notes are removed from this device. Your collection is not affected. Back up the library first if you may want it again."}
          </p>
        </ChoiceDialog>
      )}
    </div>
  );
}

function GuestWorkspace({
  catalog,
  controls,
}: {
  catalog: Catalog;
  controls?: ReactNode;
}) {
  const state = useTeamStore((value) => value);
  const canLock = useCanWrite();
  return (
    <Workspace
      catalog={catalog}
      backend={state}
      storage={{ issue: state.issue, recovery: state.recovery, canLock }}
      writable={state.status === "ready" && canLock}
      controls={controls}
    />
  );
}

/** Every retry control calls the one exact-command retry in the Cloud workspace; none re-sends anything itself. */
function RecoveryActions({
  cloud,
  focusAfter,
  refresh = true,
}: {
  cloud: ReturnType<typeof useCloudWorkspace>;
  focusAfter: () => HTMLElement | null;
  refresh?: boolean;
}) {
  const { work, online } = cloud;
  // Activated buttons unmount; keep keyboard focus nearby instead of dropping it to the page.
  const keepFocus = (run: () => unknown) => () => {
    focusAfter()?.focus({ preventScroll: true });
    void run();
  };
  return (
    <>
      {refresh && online && work?.phase !== "saving" && (
        <Button variant="tertiary" onClick={() => void cloud.refresh()}>
          Refresh Cloud teams
        </Button>
      )}
      {work?.phase === "unknown" && cloud.canRetry && online && (
        <Button onClick={keepFocus(() => cloud.retry())}>
          Retry exact save
        </Button>
      )}
      {work?.phase === "unknown" && work.refreshed && (
        <Button onClick={keepFocus(() => cloud.acceptRefreshed())}>
          Use refreshed teams
        </Button>
      )}
    </>
  );
}

/** Recovery beside the editor, so an unconfirmed save never needs a long scroll back to the top strip. */
function CloudRecovery({
  cloud,
}: {
  cloud: ReturnType<typeof useCloudWorkspace>;
}) {
  if (cloud.work?.phase !== "unknown") return null;
  return (
    <InlineNotice
      tone="warning"
      live={false}
      className="shadow-ef-2"
      actions={
        <RecoveryActions
          cloud={cloud}
          focusAfter={() =>
            document.querySelector<HTMLElement>(
              'dialog[aria-label="Roster"][open] #roster-search',
            ) ?? document.getElementById("team-title")
          }
        />
      }
    >
      {cloud.work.message}
    </InlineNotice>
  );
}

function CloudStatus({
  cloud,
}: {
  cloud: ReturnType<typeof useCloudWorkspace>;
}) {
  const { work, online } = cloud;
  const anchorId = useId();
  const notice =
    work?.phase === "unknown" ||
    work?.phase === "saving" ||
    work?.phase === "unverified"
      ? work.message
      : cloud.status === "unavailable"
        ? "Cloud teams are unavailable."
        : !online
          ? "Offline. Cloud teams are read-only."
          : work?.message;
  const tone =
    work?.phase === "saving" || (!online && work?.phase !== "unknown")
      ? "info"
      : work?.phase === "unknown" ||
          work?.phase === "unverified" ||
          work?.phase === "stale" ||
          work?.phase === "rejected" ||
          cloud.status === "unavailable"
        ? "warning"
        : undefined;
  const actions = (
    <RecoveryActions
      cloud={cloud}
      focusAfter={() => document.getElementById(anchorId)}
    />
  );
  return (
    <div id={anchorId} tabIndex={-1} className="min-h-[51px] outline-none">
      {tone && notice ? (
        <InlineNotice tone={tone} actions={actions}>
          {notice}
        </InlineNotice>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {notice && (
            <p role="status" className="text-sm text-text-2">
              {notice}
            </p>
          )}
          {actions}
        </div>
      )}
    </div>
  );
}

const pressed = (on: boolean) =>
  on ? "border-selected-border bg-selected font-semibold" : undefined;

function SignedInWorkspace({
  catalog,
  account,
  destination,
}: {
  catalog: Catalog;
  account: string;
  destination: string;
}) {
  const [device, setDevice] = useState(false);
  const [copyOpen, setCopyOpen] = useState(false);
  const cloud = useCloudWorkspace(account, !device);
  const tabs = (
    <div
      className="flex flex-wrap items-center gap-2"
      role="group"
      aria-label="Team storage"
    >
      <Button
        aria-pressed={!device}
        className={pressed(!device)}
        onClick={() => setDevice(false)}
      >
        Cloud teams
      </Button>
      <Button
        aria-pressed={device}
        className={pressed(device)}
        onClick={() => setDevice(true)}
      >
        Teams on this device
      </Button>
      {!device && (
        <Button
          variant="tertiary"
          disabled={
            !cloud.writable || cloud.library?.teams.length === maxGuestTeams
          }
          onClick={() => setCopyOpen(true)}
        >
          Copy device teams to Cloud
        </Button>
      )}
    </div>
  );
  if (device)
    return (
      <GuestTeamsProvider>
        <GuestWorkspace
          catalog={catalog}
          controls={
            <>
              {tabs}
              {cloud.work?.phase === "unknown" && (
                <p role="status">{cloud.work.message}</p>
              )}
            </>
          }
        />
      </GuestTeamsProvider>
    );
  return (
    <>
      <Workspace
        catalog={catalog}
        backend={cloud}
        writable={cloud.writable}
        cloud
        readOnlyMessage={readOnlyReason({
          online: cloud.online,
          phase: cloud.work?.phase,
        })}
        saveRecovery={<CloudRecovery cloud={cloud} />}
        controls={
          <>
            {tabs}
            <CloudStatus cloud={cloud} />
          </>
        }
      />
      {copyOpen && (
        <CopyDeviceTeams
          cloud={cloud}
          catalog={catalog}
          destination={destination}
          onClose={() => setCopyOpen(false)}
        />
      )}
    </>
  );
}

function EnabledWorkspace({ catalog }: { catalog: Catalog }) {
  const { session } = useAccountSession();
  const [device, setDevice] = useState(false);
  if (session.state === "signed-in")
    return (
      <SignedInWorkspace
        key={session.account.id}
        catalog={catalog}
        account={session.account.id}
        destination={
          session.account.email || session.account.name || "Signed-in account"
        }
      />
    );
  if (session.state === "guest" || device)
    return (
      <GuestTeamsProvider>
        <GuestWorkspace
          catalog={catalog}
          controls={
            session.state === "expired" ? (
              <InlineNotice tone="warning">
                Your session expired. Sign in again to reopen Cloud teams.
              </InlineNotice>
            ) : undefined
          }
        />
      </GuestTeamsProvider>
    );
  return (
    <div className={pageWidth}>
      <h1 className="font-serif text-h1">Teams</h1>
      {session.state === "loading" ? (
        <WorkspaceSkeleton cloud />
      ) : (
        <InlineNotice
          tone="warning"
          title={
            session.state === "expired"
              ? "Your session expired"
              : "Cloud teams are unavailable"
          }
          actions={
            <Button onClick={() => setDevice(true)}>
              Teams on this device
            </Button>
          }
        >
          Use the account controls to reconnect to Cloud teams.
        </InlineNotice>
      )}
    </div>
  );
}

/** Loaded on demand by /teams so Collection does not load the workspace. */
export default function TeamWorkspace({
  catalog,
  cloudTeams = false,
}: {
  catalog: Catalog;
  cloudTeams?: boolean;
}) {
  return cloudTeams ? (
    <EnabledWorkspace catalog={catalog} />
  ) : (
    <GuestTeamsProvider>
      <GuestWorkspace catalog={catalog} />
    </GuestTeamsProvider>
  );
}
