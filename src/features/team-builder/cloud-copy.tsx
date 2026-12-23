"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Dialog } from "../../components/dialog";
import { Button } from "../../components/ui/button";
import { InlineNotice } from "../../components/ui/feedback";
import {
  decodeGuestTeamLibrary,
  guestTeamStorageKey,
  maxGuestTeams,
  type GuestTeamLibrary,
} from "./library";
import type { useCloudWorkspace } from "./cloud-workspace";
import type { Catalog } from "../catalog/schema";
import { formTitle } from "./present";
import { sidekickName } from "./sidekicks";

type Cloud = ReturnType<typeof useCloudWorkspace>;
type Preview = { raw: string; library: GuestTeamLibrary };

export function CopyDeviceTeams({
  cloud,
  catalog,
  destination,
  onClose,
}: {
  cloud: Cloud;
  catalog: Catalog;
  destination: string;
  onClose: () => void;
}) {
  const [opened] = useState(() => {
    try {
      if (!navigator.locks)
        return {
          error: "This browser cannot verify a consistent device library.",
        };
      const raw = localStorage.getItem(guestTeamStorageKey);
      return raw === null
        ? {}
        : {
            preview: {
              raw,
              library: decodeGuestTeamLibrary(raw),
            } satisfies Preview,
          };
    } catch {
      return {
        error:
          "The device library could not be read. Recover it on this device before copying.",
      };
    }
  });
  const [selected, setSelected] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [confirmation, setConfirmation] =
    useState<Awaited<ReturnType<Cloud["copy"]>>["duplicate"]>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  useEffect(() => {
    // The pressed button is disabled while the save waits; keep focus inside the dialog, on the pending status.
    if (busy) statusRef.current?.focus({ preventScroll: true });
  }, [busy]);
  const preview = opened.preview;
  const entries =
    preview?.library.teams.filter(({ team }) => selected.has(team.id)) ?? [];
  const capacity =
    maxGuestTeams - (cloud.library?.teams.length ?? maxGuestTeams);

  async function copy(retry = false) {
    if (busy || !preview) return;
    setBusy(true);
    setMessage("");
    try {
      if (!retry) {
        const unchanged = await navigator.locks.request(
          guestTeamStorageKey,
          { mode: "shared" },
          () => localStorage.getItem(guestTeamStorageKey) === preview.raw,
        );
        if (!active.current) return;
        if (!unchanged) {
          setConfirmation(undefined);
          setMessage(
            "Device teams changed after this preview. Close and reopen it before copying.",
          );
          return;
        }
      }
      const result = retry
        ? await cloud.retry()
        : await cloud.copy({
            kind: "copy-guest",
            libraryId: preview.library.id,
            teams: entries,
            confirmation: confirmation?.confirmation,
          });
      if (!active.current) return;
      if (result.status === "saved") {
        onClose();
        return;
      }
      setConfirmation(result.duplicate);
      setMessage(result.message ?? "The copy could not be confirmed.");
    } catch {
      if (active.current)
        setMessage(
          "Unable to verify the device library. Reopen the preview and try again.",
        );
    } finally {
      if (active.current) {
        setBusy(false);
        // Hand focus to the next available action once the save has an outcome.
        requestAnimationFrame(() =>
          actionsRef.current
            ?.querySelector<HTMLElement>("button:not(:disabled)")
            ?.focus({ preventScroll: true }),
        );
      }
    }
  }

  return (
    <Dialog
      title="Copy device teams to Cloud"
      onClose={onClose}
      closeDisabled={busy}
    >
      <p className="break-words text-text-2">
        Destination <strong>{destination}</strong> · {capacity} slots available.
        Device teams will stay in this browser.
      </p>
      {opened.error && <InlineNotice tone="error">{opened.error}</InlineNotice>}
      {!opened.error && !preview?.library.teams.length && (
        <p>No device teams are available to copy.</p>
      )}
      {!!preview?.library.teams.length && (
        <fieldset className="my-3 flex max-h-72 shrink-0 flex-col gap-2 overflow-y-auto">
          <legend className="mb-2 font-semibold">Select teams to copy</legend>
          {preview.library.teams.map(({ team }) => (
            <label
              key={team.id}
              className="flex min-h-11 shrink-0 gap-3 rounded-md border border-border p-2"
            >
              <input
                type="checkbox"
                checked={selected.has(team.id)}
                disabled={busy || cloud.work?.phase === "unknown"}
                onChange={(event) => {
                  const next = new Set(selected);
                  if (event.target.checked) next.add(team.id);
                  else next.delete(team.id);
                  setSelected(next);
                  setConfirmation(undefined);
                  setMessage("");
                }}
              />
              <span className="min-w-0 break-words">
                <strong>{team.name}</strong>
                <span className="block font-sans text-sm text-text-2">
                  {team.slots.filter((slot) => slot.assignment).length}{" "}
                  travellers · {team.purpose ?? "No purpose"}
                </span>
                {selected.has(team.id) && (
                  <>
                    <span className="block font-sans text-sm text-text-2">
                      {team.slots
                        .flatMap(({ assignment }) => {
                          if (!assignment) return [];
                          const form = catalog.forms.find(
                            ({ id }) => id === assignment.formId,
                          );
                          return [
                            form
                              ? formTitle(form)
                              : `Unavailable form (${assignment.formId})`,
                          ];
                        })
                        .join(" · ") || "No assigned travellers"}
                    </span>
                    {(team.sidekicks.main || team.sidekicks.sub) && (
                      <span className="block font-sans text-sm text-text-2">
                        Main {sidekickName(team.sidekicks.main) ?? "Not set"} ·
                        Sub {sidekickName(team.sidekicks.sub) ?? "Not set"}
                      </span>
                    )}
                    {team.strategyNotes && (
                      <span className="block whitespace-pre-wrap font-sans text-sm text-text-2">
                        {team.strategyNotes}
                      </span>
                    )}
                  </>
                )}
              </span>
            </label>
          ))}
        </fieldset>
      )}
      {confirmation && (
        <InlineNotice
          tone="warning"
          title="Confirm additional copies"
          className="shrink-0"
        >
          {confirmation.findings.map((finding) => (
            <p key={finding.sourceId}>
              {
                preview?.library.teams.find(
                  ({ team }) => team.id === finding.sourceId,
                )?.team.name
              }
              {finding.previous
                ? " was copied and deleted before."
                : " matches an existing or selected team."}
            </p>
          ))}
          New copies receive their own IDs and leave existing teams unchanged.
        </InlineNotice>
      )}
      <p
        ref={statusRef}
        role="status"
        tabIndex={-1}
        className="my-2 text-text-2 empty:hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        {busy ? "Saving to Cloud… Waiting for confirmation." : message}
      </p>
      <div ref={actionsRef} className="mt-3 flex flex-wrap gap-2">
        {cloud.work?.phase === "unknown" ? (
          <Button
            disabled={busy || !cloud.canRetry || !cloud.online}
            onClick={() => void copy(true)}
          >
            Retry exact copy
          </Button>
        ) : (
          <Button
            variant="primary"
            disabled={
              busy ||
              !cloud.writable ||
              entries.length === 0 ||
              entries.length > capacity
            }
            onClick={() => void copy()}
          >
            {confirmation ? "Confirm additional copies" : "Copy selected teams"}
          </Button>
        )}
        <Button variant="tertiary" disabled={busy} onClick={onClose}>
          Close
        </Button>
      </div>
    </Dialog>
  );
}
