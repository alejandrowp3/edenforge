"use client";

import { useClickMemory, useSettled } from "./double-click";
import { EmptyTable } from "./empty-table";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import {
  ChevronDown,
  Copy,
  Library,
  Link2,
  Pencil,
  Plus,
  Share,
  Trash2,
} from "lucide-react";
import { Dialog } from "../../components/dialog";
import { Button, buttonClass } from "../../components/ui/button";
import { InlineNotice } from "../../components/ui/feedback";
import { LoadingRegion } from "../../components/ui/skeleton";
import { TeamsLoading, TeamsSkeleton } from "./loading";
import { layoutRemembered, rememberLayout } from "../../lib/layout-hint";
import { cn } from "../../lib/cn";
import { useIsMedium } from "../../lib/hooks";
import { useAccountSession } from "../account/account";
import {
  clearShareReturn,
  readShareReturn,
  shareReturnKey,
} from "../team-sharing/device-source";
import { clearOpenTeam, readOpenTeam } from "../team-sharing/copy-return";
import { PublishedLinks } from "../team-sharing/published-links";
import { ShareSheet } from "../team-sharing/share-sheet";
import { readOnlyReason, useCloudWorkspace } from "./cloud-workspace";
import { CopyDeviceTeams } from "./cloud-copy";
import type { Catalog } from "../catalog/schema";
import { TeamEditor, type Selection } from "./editor";
import { ChoiceDialog, NameDialog } from "./fields";
import {
  encodeGuestTeamLibrary,
  teamPurposes,
  maxGuestTeams,
  provisionalTeamName,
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
import { choiceClass, FilterChip } from "../../components/ui/fields";
import { recordUsage } from "../usage/record";

type Asking =
  | { kind: "rename"; entry: GuestTeamEntry; libraryId: string }
  | { kind: "delete"; entry: GuestTeamEntry; libraryId: string };

const noSubscribe = () => () => {};
const pageWidth = "ef-volume ef-teams pb-16 pt-5";

/** Where ownership comes from when there is nothing to do about it. */
function ownershipSource({
  source,
  session,
}: ReturnType<typeof useCollectionSource>) {
  if (session.state === "guest")
    return source.status === "available"
      ? "Ownership source: Guest collection on this device."
      : "Guest collection unavailable. Ownership is unknown.";
  if (session.state === "signed-in" && !session.cloud)
    return "Cloud collection unavailable. Ownership is unknown.";
  if (session.state === "signed-in" && source.status === "available")
    return "Ownership source: Last confirmed Cloud collection.";
  if (source.status === "unavailable" && source.loading)
    return "Loading ownership from your Cloud collection…";
  if (session.state === "loading") return "Checking your account…";
  if (session.state !== "signed-in" && session.state !== "expired")
    return "Account unavailable. Ownership is unknown.";
  return null;
}

/** Once ownership is there its notice goes, and focus moves on to the open team or to the list of them. */
async function retryOwnership(retry: () => Promise<void>) {
  await retry();
  window.setTimeout(() => {
    if (document.activeElement !== document.body) return;
    (
      document.getElementById("team-title") ??
      document.getElementById("library-title") ??
      document.getElementById("teams-title")
    )?.focus({ preventScroll: true });
  }, 60);
}

/** What the player can do about ownership that could not be loaded. It stays, with its button, while a retry runs. */
function OwnershipNotice({
  session,
  cloud,
}: ReturnType<typeof useCollectionSource>) {
  if (session.state === "expired")
    return (
      <InlineNotice tone="warning" title="Your session expired">
        Sign in again to use your Cloud ownership.
      </InlineNotice>
    );
  const paused = cloud.fetchStatus === "paused";
  const retrying = cloud.fetchStatus !== "idle";
  if (!cloud.failed)
    return (
      <InlineNotice tone="info" title="Waiting for a network connection">
        Ownership and recorded progression load once you are back online.
      </InlineNotice>
    );
  return (
    <InlineNotice
      tone="warning"
      title={
        paused
          ? "Waiting for a network connection"
          : cloud.fetchStatus === "fetching"
            ? "Loading Cloud ownership…"
            : "Cloud ownership unavailable"
      }
      actions={
        cloud.collection ? (
          <Link href="/" className={buttonClass("secondary")}>
            Open Collection
          </Link>
        ) : (
          <Button
            aria-disabled={retrying || undefined}
            className={cn(retrying && "cursor-progress opacity-60")}
            onClick={() => void retryOwnership(cloud.retry)}
          >
            Retry ownership
          </Button>
        )
      }
    >
      The Cloud collection could not be verified. Ownership is unknown.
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
  tabs,
  strip,
  sync,
  place = "On this device",
  readOnlyMessage,
  saveRecovery,
  saveIssue,
  sharing = false,
  switched = false,
}: {
  catalog: Catalog;
  backend: Backend;
  /** Team sharing is switched on for this deployment. */
  sharing?: boolean;
  /** The player came here with a button of the view this one replaced. */
  switched?: boolean;
  writable: boolean;
  cloud?: boolean;
  readOnlyMessage?: string;
  saveRecovery?: ReactNode;
  saveIssue?: string;
  storage?: Pick<GuestState, "issue" | "recovery"> & { canLock: boolean };
  /** Switches between Cloud teams and the ones on this device. */
  tabs?: ReactNode;
  /** Messages about where the teams are kept. A phone has no room for the ones that ask for nothing. */
  strip?: (compact: boolean) => ReactNode;
  /** What the calm strip offers, for the phone menu. */
  sync?: ReactNode;
  /** Where the teams are kept, in the phone header. */
  place?: string;
}) {
  const { status, library } = backend;
  const { canLock, issue, recovery } = storage ?? {
    canLock: true,
    issue: null,
    recovery: null,
  };
  const ownership = useCollectionSource();
  const { source } = ownership;
  const [view, setView] = useState<"team" | "library" | "links">("team");
  const [share, setShare] = useState<{
    entry: GuestTeamEntry;
    returning: { changed: boolean } | null;
  } | null>(null);
  const { session } = useAccountSession();
  const [dialog, setDialog] = useState<Asking | null>(null);
  const [viewId, setViewId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const medium = useIsMedium();
  /** A team that was just created and what its editor should open first. */
  const [start, setStart] = useState<{
    teamId: string;
    selection: Selection;
  } | null>(null);
  const started = useCallback(() => setStart(null), []);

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

  useClickMemory();
  /** Creates a team under a provisional name and goes straight to choosing for one of its positions. */
  async function createAt(selection: Selection) {
    if (creating) return;
    const origin = document.activeElement;
    setCreating(true);
    setMessage(null);
    const result = await backend.create(provisionalTeamName(teams));
    setCreating(false);
    if (result.status !== "saved") {
      // The Cloud status strip already explains a Cloud save and holds its recovery.
      if (!cloud) setMessage(explainResult(result));
      // The button was disabled meanwhile and lost focus. It comes back within a few frames, or stays disabled until
      // an unconfirmed Cloud save is resolved: then continue at the Cloud status.
      const lost = () => {
        const now = document.activeElement;
        return !now || now === document.body || now.matches(":disabled");
      };
      const giveBack = (frames: number) =>
        window.requestAnimationFrame(() => {
          if (!lost()) return;
          if (origin instanceof HTMLElement) origin.focus();
          if (!lost()) return;
          if (frames > 0) giveBack(frames - 1);
          else
            document.querySelector<HTMLElement>("[data-cloud-status]")?.focus();
        });
      giveBack(12);
      return;
    }
    recordUsage("team created");
    setView("team");
    setViewId(null);
    if (result.createdId) setStart({ teamId: result.createdId, selection });
  }
  const createTeam = (event?: MouseEvent) => {
    // The second half of a double click would create another team.
    if (event && event.detail > 1) return;
    void createAt({ kind: "seat", position: 0 });
  };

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

  // Coming back from signing in to share a device team: reopen its review. Nothing is published automatically.
  const returnRaw = useSyncExternalStore(
    noSubscribe,
    () => window.sessionStorage.getItem(shareReturnKey),
    () => null,
  );
  const [returnClosed, setReturnClosed] = useState(false);
  const returning = useMemo(() => {
    if (!sharing || cloud || status !== "ready" || !library || returnClosed)
      return null;
    if (session.state !== "signed-in") return null;
    const marker = readShareReturn({ getItem: () => returnRaw });
    const found = marker
      ? library.teams.find(({ team }) => team.id === marker.teamId)
      : undefined;
    return marker && found && library.id === marker.libraryId
      ? { entry: found, changed: found.revision !== marker.revision }
      : null;
  }, [sharing, cloud, status, library, returnClosed, session.state, returnRaw]);
  const sheet =
    share ??
    (returning
      ? { entry: returning.entry, returning: { changed: returning.changed } }
      : null);
  // The panel follows the live team. A copy taken when Share is pressed can be one save behind: pressing it right
  // after leaving a note field captures the old revision while the save finishes, and the panel could never catch up.
  const sheetEntry = sheet
    ? (teams.find(({ team }) => team.id === sheet.entry.team.id) ?? sheet.entry)
    : null;
  function closeShare() {
    if (!share) {
      clearShareReturn(window.sessionStorage);
      setReturnClosed(true);
    }
    setShare(null);
  }

  // On a phone the team comes first: everything about the library and the team's own actions waits behind one button.
  const compact =
    !medium && view === "team" && Boolean(entry && library && teams.length);
  // The next placeholder takes the shape this page will open with, which is not always the one it has now: Cloud opens
  // on its list, with no team chosen (but for one just copied), and an account always starts on Cloud.
  const opensWith =
    status !== "ready" || (tabs && !cloud)
      ? null
      : teams.length === 0
        ? "teams-none"
        : teams.length === 1
          ? "teams-one"
          : "teams-many";
  const filtered = teamPurposes(teams).length > 1;
  useEffect(() => {
    if (opensWith)
      rememberLayout(
        opensWith,
        ...(cloud ? (["teams-cloud"] as const) : []),
        ...(cloud && opensWith !== "teams-none"
          ? (["teams-library"] as const)
          : []),
        ...(cloud && filtered ? (["teams-purposes"] as const) : []),
        ...(sharing ? (["teams-sharing"] as const) : []),
      );
  }, [opensWith, cloud, filtered, sharing]);
  // Cloud teams on their way: keep the place of the buttons that come with them.
  const expected = status === "loading" && layoutRemembered("teams-library");
  // Turning the phone can take the menu away; it must not come back by itself.
  if (menuOpen && !compact) setMenuOpen(false);
  /** Leaves the menu for one of its actions. */
  const leaveMenu = (action: () => unknown) => () => {
    setMenuOpen(false);
    void action();
  };
  /** The menu's button goes away with the team, so the library goes on from its title, as the links page does. */
  const toLibrary = leaveMenu(() => {
    setView("library");
    window.setTimeout(
      () => document.getElementById("library-title")?.focus(),
      60,
    );
  });
  // The button that brought the player here is gone. Until the teams are there, focus goes on from the same switch, or
  // from the title where there is none. A phone puts both away once a team is open, so there it is the team's name.
  const following = useRef(switched);
  useEffect(() => {
    if (!following.current) return;
    if (status !== "loading") following.current = false;
    if (document.activeElement !== document.body) return;
    const next = compact
      ? document.getElementById("team-title")
      : (document.querySelector<HTMLElement>(
          '[aria-label="Team storage"] [aria-pressed="true"]',
        ) ?? document.getElementById("teams-title"));
    next?.focus({ preventScroll: true });
  }, [status, compact]);
  // A sheet opens where its button was. The second tap of a double tap must not choose something in it, least of all
  // "Delete team".
  const settled = useSettled(
    [menuOpen, dialog?.kind, Boolean(share), view].join("|"),
  );
  const ownershipLine = ownershipSource(ownership);
  const storageText = cloud
    ? "Teams are saved to this account and can open on other devices."
    : "Teams are saved in this browser only. Signing in does not move or sync them, and planning a team never changes your collection.";

  const empty = status === "ready" && teams.length === 0;
  const storageProblem =
    !cloud && (status === "protected" || status === "unavailable");

  // This device answers at once: the page's own placeholder stays until it has. With an account the way between Cloud and
  // this device is already there.
  if (status === "loading" && !tabs)
    return <TeamsLoading message="Opening guest teams…" />;
  if (view === "links")
    return (
      <div className={pageWidth}>
        <PublishedLinks onBack={() => setView("team")} />
      </div>
    );

  return (
    <div
      className={pageWidth}
      onMouseDownCapture={settled}
      onClickCapture={settled}
    >
      {compact ? (
        <h1 className="sr-only">Teams</h1>
      ) : (
        <div className="ef-team-head mb-4 flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="font-sans text-[14px] font-medium text-gold-ink">
              {cloud ? "Team Builder · Cloud" : "Team Builder · on this device"}
            </p>
            <h1
              id="teams-title"
              tabIndex={-1}
              className="font-serif text-h1 outline-none md:text-display"
            >
              Teams
            </h1>
            <div className="flex flex-wrap items-baseline gap-x-5 text-[14px] text-text-2">
              <details className="open:basis-full">
                <summary className="cursor-pointer">Storage and sync</summary>
                <p className="mt-1 max-w-[62ch] font-sans text-[14px] text-text-2 [@media(max-height:480px)]:hidden">
                  {storageText}
                </p>
              </details>
              <p role="status" className="empty:hidden">
                {ownershipLine}
              </p>
            </div>
          </div>
          {(teams.length > 0 || expected || sharing) && (
            <div className="flex flex-wrap gap-2">
              {(teams.length > 0 || expected) && (
                <Button
                  aria-pressed={view === "library"}
                  disabled={expected}
                  onClick={() =>
                    setView(view === "library" ? "team" : "library")
                  }
                  icon={<Library size={16} aria-hidden="true" />}
                >
                  {view === "library" ? "Back to team" : "Library"}
                </Button>
              )}
              {sharing && (
                <Button
                  variant="tertiary"
                  onClick={() => setView("links")}
                  icon={<Link2 size={16} aria-hidden="true" />}
                >
                  Published links
                </Button>
              )}
              {(teams.length > 0 || expected) && view === "team" && (
                <Button
                  variant="primary"
                  disabled={
                    expected || !writable || teams.length >= maxGuestTeams
                  }
                  loading={creating}
                  onClick={createTeam}
                  icon={<Plus size={16} aria-hidden="true" />}
                >
                  New team
                </Button>
              )}
            </div>
          )}
        </div>
      )}

      <div className="mb-4 flex flex-col gap-3 empty:hidden">
        {!compact && tabs}
        {strip?.(compact)}
        {!ownershipLine &&
          (!compact || ownership.session.state === "expired") && (
            <OwnershipNotice {...ownership} />
          )}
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

      {status === "loading" && (
        <LoadingRegion
          message={cloud ? "Opening Cloud teams…" : "Opening guest teams…"}
        >
          <TeamsSkeleton />
        </LoadingRegion>
      )}

      {empty && (
        <EmptyTable
          disabled={!writable || creating}
          local={!cloud}
          onSeat={(position) => void createAt({ kind: "seat", position })}
          onSidekick={(position) =>
            void createAt({ kind: "sidekick", position })
          }
          action={
            <Button
              variant="primary"
              disabled={!writable}
              loading={creating}
              onClick={createTeam}
              icon={<Plus size={16} aria-hidden="true" />}
            >
              Create a team
            </Button>
          }
        />
      )}

      {teams.length > 0 && (
        <>
          <nav
            aria-label="Teams"
            className={cn(
              "mb-4",
              // The only team, once it is open, is already named right below. Cloud opens none by itself.
              (view === "library" ||
                compact ||
                (entry && teams.length === 1)) &&
                "hidden",
            )}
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
                        "h-11 max-w-[220px] rounded-sm border px-4 font-serif text-[14px] transition-colors duration-fast",
                        choiceClass(current && view === "team"),
                        current && view === "team" && "font-semibold",
                      )}
                    >
                      <span className="block truncate">
                        {candidate.team.name}
                      </span>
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
              collection={
                source.status === "available" ? source.collection : null
              }
              writable={writable}
              onOpen={(next) => void open(next)}
              onCreate={() => createTeam()}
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
              saveIssue={saveIssue}
              catalog={catalog}
              entry={entry}
              library={library}
              source={source}
              writable={writable}
              start={
                start?.teamId === entry.team.id ? start.selection : undefined
              }
              onStarted={started}
              place={place}
              menu={
                compact && (
                  <Button
                    aria-haspopup="dialog"
                    className="shrink-0 px-3"
                    onClick={() => setMenuOpen(true)}
                  >
                    My teams
                    <ChevronDown size={16} aria-hidden="true" />
                  </Button>
                )
              }
              below={
                compact &&
                !ownershipLine &&
                ownership.session.state !== "expired" && (
                  <OwnershipNotice {...ownership} />
                )
              }
              onRename={(target) =>
                setDialog({
                  kind: "rename",
                  entry: target,
                  libraryId: library.id,
                })
              }
              onDuplicate={(target) => void duplicate(target)}
              onShare={
                sharing
                  ? (target) => setShare({ entry: target, returning: null })
                  : undefined
              }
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

      {sheet && sheetEntry && library && (
        <ShareSheet
          catalog={catalog}
          entry={sheetEntry}
          libraryId={library.id}
          cloud={cloud}
          returning={sheet.returning}
          onClose={closeShare}
          onReviewLinks={() => {
            setView("links");
            closeShare();
          }}
        />
      )}
      {compact && menuOpen && entry && library && (
        <Dialog
          title="My teams"
          placement="bottom"
          onClose={() => setMenuOpen(false)}
        >
          <nav aria-label="Teams" className="flex flex-col gap-2">
            <ul className="m-0 flex max-h-[34dvh] list-none flex-col gap-1.5 overflow-y-auto p-0">
              {teams.map((candidate) => {
                const current = candidate.team.id === entry.team.id;
                return (
                  <li key={candidate.team.id}>
                    <button
                      type="button"
                      ref={current ? reveal : undefined}
                      aria-current={current ? "true" : undefined}
                      onClick={leaveMenu(async () => {
                        await open(candidate);
                        // The other team has a header of its own: go on from its name.
                        window.setTimeout(
                          () => document.getElementById("team-title")?.focus(),
                          60,
                        );
                      })}
                      className={cn(
                        "block min-h-11 w-full rounded-sm border px-4 py-2 text-left font-serif text-[15px] [overflow-wrap:anywhere]",
                        choiceClass(current),
                        current && "font-semibold",
                      )}
                    >
                      {candidate.team.name}
                    </button>
                  </li>
                );
              })}
            </ul>
          </nav>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              disabled={!writable || teams.length >= maxGuestTeams}
              onClick={leaveMenu(createTeam)}
              icon={<Plus size={16} aria-hidden="true" />}
            >
              New team
            </Button>
            <Button
              onClick={toLibrary}
              icon={<Library size={16} aria-hidden="true" />}
            >
              Library
            </Button>
            {sharing && (
              <Button
                variant="tertiary"
                onClick={leaveMenu(() => setView("links"))}
                icon={<Link2 size={16} aria-hidden="true" />}
              >
                Published links
              </Button>
            )}
          </div>
          <section
            aria-labelledby="menu-team"
            className="flex flex-col gap-2 border-t border-border pt-4"
          >
            <h3
              id="menu-team"
              className="font-serif text-[13.5px] font-semibold [overflow-wrap:anywhere]"
            >
              {entry.team.name}
            </h3>
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={!writable}
                onClick={leaveMenu(() =>
                  setDialog({ kind: "rename", entry, libraryId: library.id }),
                )}
                icon={<Pencil size={16} aria-hidden="true" />}
                aria-label={`Rename ${entry.team.name}`}
              >
                Rename
              </Button>
              <Button
                disabled={!writable}
                onClick={leaveMenu(() => duplicate(entry))}
                icon={<Copy size={16} aria-hidden="true" />}
                aria-label={`Duplicate ${entry.team.name}`}
              >
                Duplicate
              </Button>
              {sharing && (
                <Button
                  disabled={!writable}
                  onClick={leaveMenu(() =>
                    setShare({ entry, returning: null }),
                  )}
                  icon={<Share size={16} aria-hidden="true" />}
                  aria-label={`Share team: ${entry.team.name}`}
                >
                  Share team
                </Button>
              )}
              <Button
                variant="tertiary"
                className="hover:bg-error-tint hover:text-error"
                disabled={!writable}
                onClick={leaveMenu(() =>
                  setDialog({ kind: "delete", entry, libraryId: library.id }),
                )}
                icon={<Trash2 size={16} aria-hidden="true" />}
                aria-label={`Delete ${entry.team.name}`}
              >
                Delete
              </Button>
            </div>
          </section>
          <section
            aria-labelledby="menu-storage"
            className="flex flex-col items-start gap-2 border-t border-border pt-4 font-sans text-[14px] text-text-2"
          >
            <h3
              id="menu-storage"
              className="text-[13.5px] font-semibold text-text"
            >
              Storage and sync
            </h3>
            {tabs}
            {sync}
            <p>{storageText}</p>
            {ownershipLine && <p>{ownershipLine}</p>}
          </section>
        </Dialog>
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
  tabs,
  strip,
  sharing,
  switched,
}: {
  catalog: Catalog;
  tabs?: ReactNode;
  strip?: () => ReactNode;
  sharing: boolean;
  switched?: boolean;
}) {
  const state = useTeamStore((value) => value);
  const canLock = useCanWrite();
  return (
    <Workspace
      catalog={catalog}
      backend={state}
      storage={{ issue: state.issue, recovery: state.recovery, canLock }}
      writable={state.status === "ready" && canLock}
      tabs={tabs}
      strip={strip}
      sharing={sharing}
      switched={switched}
    />
  );
}

/**
 * Refreshing can replace the view twice: while the teams load and with the outcome. If the pressed button goes with it,
 * focus goes on from the one in the Cloud status, or from the team that is open again.
 */
async function refreshCloud(cloud: ReturnType<typeof useCloudWorkspace>) {
  const follow = () =>
    window.setTimeout(() => {
      if (document.activeElement !== document.body) return;
      const next =
        document.querySelector<HTMLElement>("[data-cloud-status] button") ??
        document.getElementById("team-title") ??
        document.querySelector<HTMLElement>("[data-cloud-status]");
      next?.focus({ preventScroll: true });
    }, 60);
  const done = cloud.refresh();
  follow();
  await done;
  follow();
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
  const keepFocus = (run: () => unknown) => async () => {
    const focus = () => focusAfter()?.focus({ preventScroll: true });
    focus();
    await run();
    // A retried creation opens its team, which replaces the title that was just focused.
    window.setTimeout(() => {
      if (document.activeElement === document.body) focus();
    }, 60);
  };
  return (
    <>
      {refresh && online && work?.phase !== "saving" && (
        <Button variant="tertiary" onClick={() => void refreshCloud(cloud)}>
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
            ) ??
            document.querySelector<HTMLElement>(
              'dialog[open] button[aria-label="Close dialog"]',
            ) ??
            document.getElementById("team-title")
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
  compact,
}: {
  cloud: ReturnType<typeof useCloudWorkspace>;
  /** On a phone only what needs the player is shown; the team's header has the rest, and this still announces it. */
  compact: boolean;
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
  // An unconfirmed save has the same notice and the same buttons right below, beside the formation.
  const quiet =
    compact && (!tone || work?.phase === "saving" || work?.phase === "unknown");
  const actions = (
    <RecoveryActions
      cloud={cloud}
      focusAfter={() => document.getElementById(anchorId)}
    />
  );
  return (
    <div
      id={anchorId}
      data-cloud-status=""
      tabIndex={-1}
      className={cn("outline-none", !compact && "min-h-[51px]")}
    >
      {quiet ? (
        <p role="status" className="sr-only">
          {notice}
        </p>
      ) : tone && notice ? (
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

/** In a long list the open team can start out of view. The sheet around it is shown in the next frame. */
const reveal = (node: HTMLElement | null) => {
  if (node)
    requestAnimationFrame(() => node.scrollIntoView({ block: "nearest" }));
};

function SignedInWorkspace({
  catalog,
  account,
  destination,
  sharing,
}: {
  catalog: Catalog;
  account: string;
  destination: string;
  sharing: boolean;
}) {
  // A player returning from signing in to share a device team lands on that device library.
  // A team just copied from a shared link opens in the library it was copied to; the handoff is used once.
  const [device, setDevice] = useState(
    () =>
      (sharing && readShareReturn(window.sessionStorage) !== null) ||
      readOpenTeam(window.sessionStorage, account)?.destination === "device",
  );
  const [switched, setSwitched] = useState(false);
  const show = (onDevice: boolean) => {
    setDevice(onDevice);
    setSwitched(true);
  };
  useEffect(() => clearOpenTeam(window.sessionStorage), []);
  const [copyOpen, setCopyOpen] = useState(false);
  const cloud = useCloudWorkspace(account, !device);
  const tabs = (
    <div
      className="flex flex-wrap items-center gap-2"
      role="group"
      aria-label="Team storage"
    >
      <FilterChip pressed={!device} onClick={() => show(false)}>
        Cloud teams
      </FilterChip>
      <FilterChip pressed={device} onClick={() => show(true)}>
        Teams on this device
      </FilterChip>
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
          sharing={sharing}
          switched={switched}
          tabs={tabs}
          strip={() =>
            cloud.work?.phase === "unknown" && (
              <p role="status">{cloud.work.message}</p>
            )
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
        saveIssue={
          ["stale", "rejected", "unverified"].includes(cloud.work?.phase ?? "")
            ? cloud.work?.message
            : undefined
        }
        sharing={sharing}
        switched={switched}
        tabs={tabs}
        sync={
          cloud.online &&
          cloud.work?.phase !== "saving" && (
            <Button variant="tertiary" onClick={() => void refreshCloud(cloud)}>
              Refresh Cloud teams
            </Button>
          )
        }
        place={
          cloud.work?.phase === "saving"
            ? "Saving to Cloud…"
            : cloud.work?.phase === "unknown" ||
                cloud.work?.phase === "unverified"
              ? "Save not confirmed"
              : !cloud.online
                ? "Offline"
                : cloud.work?.phase === "saved"
                  ? "Saved in Cloud"
                  : "In Cloud"
        }
        strip={(compact) => <CloudStatus cloud={cloud} compact={compact} />}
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

function EnabledWorkspace({
  catalog,
  sharing,
}: {
  catalog: Catalog;
  sharing: boolean;
}) {
  const { session } = useAccountSession();
  const [device, setDevice] = useState(false);
  if (session.state === "signed-in")
    return (
      <SignedInWorkspace
        key={session.account.id}
        catalog={catalog}
        sharing={sharing}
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
          sharing={sharing}
          switched={device}
          strip={() =>
            session.state === "expired" && (
              <InlineNotice tone="warning">
                Your session expired. Sign in again to reopen Cloud teams.
              </InlineNotice>
            )
          }
        />
      </GuestTeamsProvider>
    );
  if (session.state === "loading")
    return <TeamsLoading message="Checking your account…" />;
  return (
    <div className={pageWidth}>
      <h1 className="font-serif text-h1">Teams</h1>
      <InlineNotice
        tone="warning"
        title={
          session.state === "expired"
            ? "Your session expired"
            : "Cloud teams are unavailable"
        }
        actions={
          <Button onClick={() => setDevice(true)}>Teams on this device</Button>
        }
      >
        Use the account controls to reconnect to Cloud teams.
      </InlineNotice>
    </div>
  );
}

/** Loaded on demand by /teams so Collection does not load the workspace. */
export default function TeamWorkspace({
  catalog,
  cloudTeams = false,
  sharing = false,
}: {
  catalog: Catalog;
  cloudTeams?: boolean;
  sharing?: boolean;
}) {
  return cloudTeams ? (
    <EnabledWorkspace catalog={catalog} sharing={sharing} />
  ) : (
    <GuestTeamsProvider>
      <GuestWorkspace catalog={catalog} sharing={sharing} />
    </GuestTeamsProvider>
  );
}
