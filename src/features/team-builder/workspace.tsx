"use client";

import { useMemo, useState } from "react";
import { Library, Plus } from "lucide-react";
import { Button } from "../../components/ui/button";
import { InlineNotice } from "../../components/ui/feedback";
import { cn } from "../../lib/cn";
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

function WorkspaceSkeleton() {
  return (
    <div
      role="status"
      aria-label="Opening guest teams"
      className="flex flex-col gap-3"
    >
      <div className="h-9 w-56 animate-pulse rounded-md bg-skeleton motion-reduce:animate-none" />
      <div className="h-64 animate-pulse rounded-lg bg-skeleton motion-reduce:animate-none" />
    </div>
  );
}

function Workspace({ catalog }: { catalog: Catalog }) {
  const store = useTeamStoreApi();
  const status = useTeamStore((state) => state.status);
  const library = useTeamStore((state) => state.library);
  const issue = useTeamStore((state) => state.issue);
  const recovery = useTeamStore((state) => state.recovery);
  const canLock = useCanWrite();
  const source = useCollectionSource();
  const [view, setView] = useState<"team" | "library">("team");
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [viewId, setViewId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const writable = status === "ready" && canLock;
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
    const result = await store.getState().select(library.id, next.team.id);
    if (result.status !== "saved") setMessage(explainResult(result));
  }

  async function duplicate(target: GuestTeamEntry) {
    if (!library) return;
    const name = `${target.team.name} copy`.slice(0, 120);
    const result = await store
      .getState()
      .duplicate(teamVersion(library, target), name);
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
  const storageProblem = status === "protected" || status === "unavailable";

  return (
    <div className={pageWidth}>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.14em] text-gold-ink">
            Team Builder · guest
          </p>
          <h1 className="font-serif text-h1 md:text-display">Teams</h1>
          <p className="mt-1 max-w-[62ch] font-sans text-[14px] text-text-2 [@media(max-height:480px)]:hidden">
            Teams are saved in this browser only. Signing in does not move or
            sync them, and planning a team never changes your collection.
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

      {status === "loading" && <WorkspaceSkeleton />}

      {empty && (
        <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-border-control p-6">
          <h2 className="font-serif text-[22px]">Start your first team</h2>
          <p className="max-w-[56ch] font-sans text-[14.5px] text-text-2">
            Arrange four frontline positions and two optional reserves, add Main
            and Sub Sidekicks, and keep notes. Everything stays on this device.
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
              onExport={exportLibrary}
            />
          ) : (
            <TeamEditor
              key={entry.team.id}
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
          eyebrow="Guest team"
          submitLabel="Create team"
          initial="New team"
          onClose={() => setDialog(null)}
          onSubmit={async (name) => {
            const result = await store.getState().create(name);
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
            store.getState().edit(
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
                const result = await store.getState().delete({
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
            The team and its notes are removed from this device. Your collection
            is not affected. Back up the library first if you may want it again.
          </p>
        </ChoiceDialog>
      )}
    </div>
  );
}

/** The guest Team Builder. Loaded on demand by the /teams route so the Collection bundle stays unchanged. */
export default function TeamWorkspace({ catalog }: { catalog: Catalog }) {
  return (
    <GuestTeamsProvider>
      <Workspace catalog={catalog} />
    </GuestTeamsProvider>
  );
}
