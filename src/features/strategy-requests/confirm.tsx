"use client";

import { Dialog } from "../../components/dialog";
import { Button } from "../../components/ui/button";
import { InlineNotice } from "../../components/ui/feedback";

/** A plain confirmation, with the consequence stated before the action. */
export function Confirm({
  title,
  confirmLabel,
  destructive,
  busy,
  failure,
  held,
  conflict,
  onDiscard,
  onConfirm,
  onClose,
  children,
}: {
  title: string;
  confirmLabel: string;
  destructive?: boolean;
  busy: boolean;
  failure?: string;
  /** This dialog's own command is out there with no answer yet. */
  held?: boolean;
  /** The request moved while this dialog was open, so nothing may be sent. */
  conflict?: string;
  onDiscard?: () => void;
  onConfirm: () => void;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <Dialog title={title} serif={false} closeDisabled={busy} onClose={onClose}>
      <div className="flex flex-col gap-3 font-sans text-[14.5px] text-text-2">
        {conflict && (
          <InlineNotice tone="warning" title="This request has changed">
            {conflict}
          </InlineNotice>
        )}
        {held && (
          <InlineNotice
            tone="warning"
            title="The outcome of your last attempt is unknown"
            live={false}
          >
            Retry the same attempt — the server answers with the original result
            rather than running it twice — or reload the current state.
          </InlineNotice>
        )}
        {failure && <InlineNotice tone="error">{failure}</InlineNotice>}
        {children}
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        {held && onDiscard && (
          <Button onClick={onDiscard} disabled={busy}>
            Reload the current state
          </Button>
        )}
        <Button
          variant={destructive ? "destructive" : "primary"}
          loading={busy}
          disabled={!!conflict}
          onClick={onConfirm}
        >
          {held ? "Retry the same attempt" : confirmLabel}
        </Button>
      </div>
    </Dialog>
  );
}
