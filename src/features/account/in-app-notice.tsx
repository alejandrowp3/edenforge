"use client";

import { useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "../../components/ui/button";
import { InlineNotice } from "../../components/ui/feedback";
import { addressToOpen, inAppBrowser } from "./in-app-browser";

/** Shown above the sign-in buttons when the page was opened inside another app. Signing in can still be tried. */
export function InAppBrowserNotice() {
  const app = inAppBrowser(navigator.userAgent);
  const link = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);
  const [blocked, setBlocked] = useState(false);
  if (!app) return null;
  const address = addressToOpen(window.location.href);
  async function copy() {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
    } catch {
      setBlocked(true);
      requestAnimationFrame(() => link.current?.select());
    }
  }
  return (
    <InlineNotice
      tone="warning"
      live={false}
      title="Open this page in your browser first"
      actions={
        <Button
          onClick={() => void copy()}
          icon={
            copied ? (
              <Check size={16} aria-hidden="true" />
            ) : (
              <Copy size={16} aria-hidden="true" />
            )
          }
        >
          {copied ? "Link copied" : "Copy link"}
        </Button>
      }
    >
      Google usually blocks sign-in inside {app}. Use the ⋯ menu and choose
      “Open in browser”, or copy the link and paste it in Chrome or Safari.
      {blocked && (
        <input
          ref={link}
          readOnly
          aria-label="Link to this page"
          value={address}
          className="mt-2 h-11 w-full min-w-0 rounded-md border border-border-control bg-surface px-3 font-mono text-[13px] text-text"
        />
      )}
      <span role="status" className="sr-only">
        {copied ? "Link copied." : ""}
      </span>
    </InlineNotice>
  );
}
