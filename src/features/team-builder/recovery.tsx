"use client";

import { useRef, useState } from "react";
import { Download, RefreshCw, Upload } from "lucide-react";
import { Button } from "../../components/ui/button";
import { InlineNotice } from "../../components/ui/feedback";
import { ChoiceDialog } from "./fields";
import { explainResult, useTeamStoreApi, type TeamResult } from "./runtime";

export function downloadText(name: string, text: string) {
  const url = URL.createObjectURL(
    new Blob([text], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** Storage could not be read or opened. The saved bytes stay untouched until the player chooses a recovery. */
export function StorageProblem({
  status,
  issue,
  recovery,
}: {
  status: "protected" | "unavailable";
  issue: string | null;
  recovery: { token: number; raw: string } | null;
}) {
  const store = useTeamStoreApi();
  const file = useRef<HTMLInputElement>(null);
  // Every destructive decision keeps the recovery token that was on screen when it began.
  const [confirm, setConfirm] = useState<
    | { kind: "start-over"; token: number }
    | { kind: "restore"; backup: string; token: number }
    | null
  >(null);
  const [message, setMessage] = useState<string | null>(null);
  const restoreToken = useRef<number | null>(null);
  const currentToken = recovery?.token ?? null;
  // A confirmation whose token is no longer current is rejected, never retargeted at newer data.
  const staleConfirm = confirm !== null && confirm.token !== currentToken;
  const shownMessage =
    message ??
    (staleConfirm
      ? "The protected saved data changed while you were deciding. Review it, then choose again."
      : null);

  if (status === "unavailable") {
    return (
      <InlineNotice
        tone="error"
        title="Browser storage could not be read"
        actions={
          <Button
            icon={<RefreshCw size={16} aria-hidden="true" />}
            onClick={() => store.getState().hydrate()}
          >
            Retry
          </Button>
        }
      >
        {issue ?? "Retry before editing guest teams. Nothing was changed."}
      </InlineNotice>
    );
  }

  async function recover(result: Promise<TeamResult>) {
    const outcome = await result;
    setMessage(outcome.status === "saved" ? null : explainResult(outcome));
    return outcome;
  }

  return (
    <>
      <InlineNotice
        tone="error"
        title="Saved teams are protected"
        actions={
          <>
            {recovery && (
              <Button
                icon={<Download size={16} aria-hidden="true" />}
                onClick={() =>
                  downloadText(
                    "edenforge-guest-teams-original.json",
                    recovery.raw,
                  )
                }
              >
                Download original
              </Button>
            )}
            <Button
              icon={<Upload size={16} aria-hidden="true" />}
              onClick={() => {
                restoreToken.current = currentToken;
                file.current?.click();
              }}
            >
              Restore a backup
            </Button>
            <Button
              variant="destructive"
              disabled={currentToken === null}
              onClick={() =>
                currentToken !== null &&
                setConfirm({ kind: "start-over", token: currentToken })
              }
            >
              Start over
            </Button>
          </>
        }
      >
        {issue} The original is kept until you restore a backup or start over.
        {shownMessage && (
          <span className="mt-1 block text-error">{shownMessage}</span>
        )}
      </InlineNotice>
      <input
        ref={file}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={async (event) => {
          const picked = event.target.files?.[0];
          event.target.value = "";
          const token = restoreToken.current;
          restoreToken.current = null;
          if (!picked || token === null) return;
          try {
            const backup = await picked.text();
            if (store.getState().recovery?.token !== token) {
              setMessage(
                "The protected saved data changed while the backup was being read. Review it, then choose again.",
              );
              return;
            }
            setConfirm({ kind: "restore", backup, token });
          } catch {
            setMessage("That file could not be read.");
          }
        }}
      />
      {confirm && !staleConfirm && (
        <ChoiceDialog
          title={
            confirm.kind === "restore" ? "Restore this backup?" : "Start over?"
          }
          eyebrow="Replaces saved guest teams"
          onClose={() => setConfirm(null)}
          choices={[
            {
              label:
                confirm.kind === "restore" ? "Restore backup" : "Start over",
              variant: "destructive",
              onChoose: async () => {
                await recover(store.getState().recover(confirm.token, confirm));
                setConfirm(null);
              },
            },
          ]}
        >
          <p>
            {confirm.kind === "restore"
              ? "The backup replaces the guest teams that could not be opened. It is checked first; an invalid file changes nothing."
              : "The unreadable guest teams are replaced with an empty library."}{" "}
            Download the original first if you may want it.
          </p>
        </ChoiceDialog>
      )}
    </>
  );
}
