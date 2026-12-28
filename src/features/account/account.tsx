"use client";

import { createAuthClient } from "@neon/auth/next";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { LogOut, UserRound, UsersRound } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Dialog } from "../../components/dialog";
import { Button } from "../../components/ui/button";
import { InlineNotice } from "../../components/ui/feedback";
import { InAppBrowserNotice } from "./in-app-notice";
import { cloudTeamsKey, cloudTeamWorkKey } from "../team-builder/cloud-key";
import { accountHeader, cloudCollectionKey } from "../collection/cloud-model";
import { clearStrategyAccount } from "../strategy-requests/keys";
import {
  clearAccountDrafts,
  draftStore,
} from "../strategy-requests/builder/storage";
import { readCopyReturn } from "../team-sharing/copy-return";
import {
  clearRequestReturn,
  readRequestReturn,
  rememberRequestWelcome,
  requestLinkFor,
  sessionStore,
} from "../strategy-requests/public-return";
import { readShareReturn } from "../team-sharing/device-source";
import { recordUsage } from "../usage/record";

const auth = createAuthClient();
const AccountTriggerContext = createContext<{
  label: string;
  open: () => void;
} | null>(null);
const subscribe = () => () => {};

type Account = { id: string; name: string; email: string; expiresAt: string };
type Session =
  | { state: "loading" | "guest" | "offline" | "unavailable" | "expired" }
  | { state: "signed-in"; account: Account; cloud: boolean };
type Action = "google" | "discord" | "sign-out" | "switch";
type SaveScope = "collection" | "teams";
const sessionSignal = "edenforge-auth-change";
const AccountSessionContext = createContext<{
  session: Session;
  expire: () => void;
  guest: () => void;
  trackSave: (
    account: string,
    save: Promise<boolean>,
    scope?: SaveScope,
  ) => void;
  confirmReconciled: (account: string, scope?: SaveScope) => void;
  /** Opens the account dialog, for flows that need the player to sign in first. */
  openAccount: () => void;
  /**
   * The same, for a flow that remembers its way back. `onAuthStart` runs once, only if the player then chooses a
   * provider (the point of no return), and is forgotten if the dialog is closed first, so no marker is left behind for
   * a dialog that was cancelled.
   */
  openAccountFor: (onAuthStart: () => void) => void;
}>({
  session: { state: "guest" },
  expire: () => {},
  guest: () => {},
  trackSave: () => {},
  confirmReconciled: () => {},
  openAccount: () => {},
  openAccountFor: () => {},
});

export const useAccountSession = () => useContext(AccountSessionContext);

function notifyOtherTabs() {
  try {
    localStorage.setItem(sessionSignal, crypto.randomUUID());
  } catch {
    /* Requests still verify the expected account. */
  }
}

export function AccountTrigger({ compact = false }: { compact?: boolean }) {
  const trigger = useContext(AccountTriggerContext);
  if (!trigger) return null;
  return (
    <Button
      variant="tertiary"
      aria-label={`Account · ${trigger.label}`}
      aria-haspopup="dialog"
      onClick={trigger.open}
      className={
        compact
          ? "size-11 px-0 text-text-2"
          : "w-full justify-start text-text-2"
      }
      icon={<UserRound size={18} aria-hidden="true" />}
    >
      {!compact && trigger.label}
    </Button>
  );
}

export function AccountProvider({
  discord,
  children,
}: {
  discord: boolean;
  children: ReactNode;
}) {
  const [session, setSession] = useState<Session>({ state: "loading" });
  const client = useQueryClient();
  const router = useRouter();
  const cloudAccount =
    session.state === "signed-in" ? session.account.id : null;
  useLayoutEffect(() => {
    if (cloudAccount === null) return;
    return () => {
      client
        .getQueryData<{ controller?: AbortController }>(
          cloudTeamWorkKey(cloudAccount),
        )
        ?.controller?.abort();
      client.removeQueries({ queryKey: cloudTeamsKey(cloudAccount) });
      // Teams can load ownership without ever mounting the Collection controller.
      client.removeQueries({
        queryKey: cloudCollectionKey(cloudAccount),
        exact: true,
      });
      // Requests are private to the account, and the navigation badge reads
      // them from anywhere in the application, so they are dropped here rather
      // than when the workspace happens to be mounted.
      clearStrategyAccount(client, cloudAccount);
    };
  }, [client, cloudAccount]);
  const [open, setOpen] = useState(false);
  const [callbackDismissed, setCallbackDismissed] = useState(false);
  const [busy, setBusy] = useState<Action | null>(null);
  const [error, setError] = useState("");
  const [switching, setSwitching] = useState(false);
  const check = useRef<AbortController | null>(null);
  const sessionChanging = useRef(false);
  const generation = useRef(0);
  const saves = useRef(new Map<Promise<boolean>, string>());
  const unconfirmed = useRef(new Map<string, Set<SaveScope>>());
  // Set by openAccount, run by the first provider choice, dropped when the dialog closes.
  const authStart = useRef<(() => void) | null>(null);
  const callbackFailed = useSyncExternalStore(
    subscribe,
    () => new URLSearchParams(window.location.search).get("auth") === "error",
    () => false,
  );

  const expire = useCallback(() => {
    generation.current++;
    sessionChanging.current = false;
    setBusy(null);
    check.current?.abort();
    setSession({ state: "expired" });
  }, []);

  const trackSave = useCallback(
    (
      account: string,
      save: Promise<boolean>,
      scope: SaveScope = "collection",
    ) => {
      saves.current.set(save, account);
      void save.then((saved) => {
        if (!saved) {
          const scopes =
            unconfirmed.current.get(account) ?? new Set<SaveScope>();
          scopes.add(scope);
          unconfirmed.current.set(account, scopes);
        }
        saves.current.delete(save);
      });
    },
    [],
  );
  const confirmReconciled = useCallback(
    (account: string, scope: SaveScope = "collection") => {
      const scopes = unconfirmed.current.get(account);
      scopes?.delete(scope);
      if (!scopes?.size) unconfirmed.current.delete(account);
    },
    [],
  );

  const loadSession = useCallback(() => {
    if (sessionChanging.current) return;
    check.current?.abort();
    if (!navigator.onLine) {
      setSession((previous) =>
        previous.state === "loading" || previous.state === "unavailable"
          ? { state: "offline" }
          : previous,
      );
      return;
    }
    const controller = new AbortController();
    check.current = controller;
    void fetch("/api/auth/session", {
      cache: "no-store",
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]),
    })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const { account, cloud }: { account: Account | null; cloud: boolean } =
          await response.json();
        if (!controller.signal.aborted)
          setSession((previous) =>
            account
              ? { state: "signed-in", account, cloud }
              : {
                  state:
                    previous.state === "signed-in" ||
                    previous.state === "expired"
                      ? "expired"
                      : "guest",
                },
          );
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setSession((previous) =>
            previous.state === "signed-in" || previous.state === "expired"
              ? previous
              : { state: navigator.onLine ? "unavailable" : "offline" },
          );
      });
  }, []);

  useEffect(() => {
    const initialCheck = window.setTimeout(loadSession, 0);
    const url = new URL(window.location.href);
    if (url.searchParams.get("auth") === "complete") {
      notifyOtherTabs();
      recordUsage("signed in");
      url.searchParams.delete("auth");
      window.history.replaceState(window.history.state, "", url);
      // Sign-in always returns to the start page. A request being viewed is the freshest intent when its marker is
      // here (it is written only when a provider is chosen and cleared by every page load that is not this return), so
      // it goes first. Nothing is sent by signing in.
      const requesting = readRequestReturn(sessionStore());
      // The marker is consumed here, once: whatever happens next, it is never read again.
      clearRequestReturn(sessionStore());
      if (requesting) {
        // A one-shot, short-lived note for the request page to say "welcome back"; it carries the same validated token.
        rememberRequestWelcome(sessionStore(), requesting);
        // A full navigation, not a client transition: the request page is served with its own Content-Security-Policy
        // and Referrer-Policy, which only a fresh document gets.
        window.location.replace(requestLinkFor(requesting));
      } else if (readShareReturn(sessionStore())) router.replace("/teams");
      else {
        // Back to the shared team being copied. Nothing is copied by signing in.
        const copying = readCopyReturn(sessionStore());
        if (copying) router.replace(`/t#s=${copying}`);
      }
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key !== sessionSignal) return;
      expire();
      loadSession();
    };
    window.addEventListener("focus", loadSession);
    window.addEventListener("online", loadSession);
    window.addEventListener("offline", loadSession);
    window.addEventListener("storage", onStorage);
    return () => {
      check.current?.abort();
      window.clearTimeout(initialCheck);
      window.removeEventListener("focus", loadSession);
      window.removeEventListener("online", loadSession);
      window.removeEventListener("offline", loadSession);
      window.removeEventListener("storage", onStorage);
    };
  }, [expire, loadSession, router]);

  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => {
      if (session.state !== "signed-in") return;
      const account = session.account.id;
      if (
        ![...saves.current.values()].includes(account) &&
        !unconfirmed.current.has(account)
      )
        return;
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [session]);

  useEffect(() => {
    if (session.state !== "signed-in") return;
    const remaining = Date.parse(session.account.expiresAt) - Date.now();
    const timer = window.setTimeout(
      expire,
      Math.max(0, Math.min(remaining, 2147483647)),
    );
    return () => window.clearTimeout(timer);
  }, [expire, session]);

  function dismissCallback() {
    if (!callbackFailed) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("auth");
    window.history.replaceState(window.history.state, "", url);
    setCallbackDismissed(true);
  }

  async function changeSession(action: Action) {
    if (sessionChanging.current) return;
    sessionChanging.current = true;
    const current = ++generation.current;
    check.current?.abort();
    setBusy(action);
    setError("");
    dismissCallback();
    try {
      if (action === "google" || action === "discord") {
        // The provider is chosen: only now does a flow remember its way back.
        try {
          authStart.current?.();
        } catch {
          /* Without it the player reopens the link after signing in. */
        }
        authStart.current = null;
        const result = await auth.signIn.social({ provider: action });
        if (result.error || !result.data?.url) throw new Error();
        // The SDK performs the OAuth redirect. Keep the pending state until navigation.
        return;
      }
      if (session.state !== "signed-in") return;
      const account = session.account.id;
      for (;;) {
        const pending = [...saves.current].filter(
          ([, owner]) => owner === account,
        );
        if (!pending.length) break;
        await Promise.all(pending.map(([save]) => save));
        if (generation.current !== current) return;
      }
      if (unconfirmed.current.has(account)) {
        const confirmed = window.confirm(
          "Some cloud saves could not be confirmed and may have reached the server. Stay to review the pending saves, or continue leaving this account?",
        );
        if (!confirmed) {
          return;
        }
        unconfirmed.current.delete(account);
      }
      setSession({ state: "loading" });
      const result = await fetch("/api/auth/sign-out", {
        method: "POST",
        headers: { [accountHeader]: account },
        signal: AbortSignal.timeout(12_000),
      });
      if (generation.current !== current) return;
      if (!result.ok) throw new Error();
      // Proposal drafts kept on this device belong to the account that left; a
      // shared device must not hand them to whoever signs in next.
      clearAccountDrafts(draftStore(), account);
      setSession({ state: "guest" });
      notifyOtherTabs();
      setSwitching(action === "switch");
      if (action === "sign-out") setOpen(false);
    } catch {
      if (generation.current !== current) return;
      setError(
        action === "google" || action === "discord"
          ? "Sign-in couldn’t start. Try again in a moment."
          : "Sign-out couldn’t complete. Try again in a moment.",
      );
    } finally {
      if (
        generation.current === current &&
        (action === "sign-out" || action === "switch")
      ) {
        sessionChanging.current = false;
        setBusy(null);
        loadSession();
      }
    }
    if (action === "google" || action === "discord") {
      sessionChanging.current = false;
      setBusy(null);
    }
  }

  const signedIn = session.state === "signed-in";
  const label = signedIn
    ? "Signed in"
    : session.state === "guest"
      ? "Guest"
      : "Account";
  return (
    <AccountSessionContext.Provider
      value={{
        session,
        expire,
        trackSave,
        confirmReconciled,
        openAccount: () => {
          authStart.current = null;
          setOpen(true);
          void loadSession();
        },
        openAccountFor: (onAuthStart) => {
          authStart.current = onAuthStart;
          setOpen(true);
          void loadSession();
        },
        guest: () => setSession({ state: "guest" }),
      }}
    >
      <AccountTriggerContext.Provider
        value={{
          label,
          open: () => {
            authStart.current = null;
            setOpen(true);
            void loadSession();
          },
        }}
      >
        {children}
        {(open || (callbackFailed && !callbackDismissed)) && (
          <Dialog
            title={switching && !signedIn ? "Switch account" : "Account"}
            narrow
            onClose={() => {
              authStart.current = null;
              setOpen(false);
              dismissCallback();
            }}
          >
            {signedIn ? (
              <div className="min-w-0 rounded-md border border-border bg-surface px-4 py-3">
                <p className="break-words font-semibold text-text">
                  {session.account.name || "Signed in"}
                </p>
                <p className="break-all text-sm text-text-2">
                  {session.account.email}
                </p>
              </div>
            ) : session.state === "loading" ? (
              <p role="status" className="text-text-2">
                Checking your account…
              </p>
            ) : (
              <p className="text-text-2">
                {switching
                  ? "Choose a sign-in provider for your other account."
                  : "You’re using EdenForge as a guest."}
              </p>
            )}
            <p className="text-sm text-text-2">
              {signedIn && session.cloud
                ? "Your cloud collection belongs to this account. The guest collection remains in this browser."
                : "Your guest collection stays in this browser. You choose whether to import it after signing in."}
            </p>
            {(error || (callbackFailed && !callbackDismissed)) && (
              <InlineNotice tone="error">
                {error || "Sign-in couldn’t complete. Try again."}
              </InlineNotice>
            )}
            {session.state === "unavailable" || session.state === "offline" ? (
              <InlineNotice
                tone="error"
                actions={
                  <Button
                    onClick={() => {
                      setSession({ state: "loading" });
                      void loadSession();
                    }}
                  >
                    Retry
                  </Button>
                }
              >
                {session.state === "offline"
                  ? "You’re offline. "
                  : "Account service is unavailable. "}
                Your local collection is still available.
              </InlineNotice>
            ) : signedIn ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  icon={<UsersRound size={17} aria-hidden="true" />}
                  loading={busy === "switch"}
                  disabled={!!busy}
                  onClick={() => void changeSession("switch")}
                >
                  Switch account
                </Button>
                <Button
                  variant="tertiary"
                  icon={<LogOut size={17} aria-hidden="true" />}
                  loading={busy === "sign-out"}
                  disabled={!!busy}
                  onClick={() => void changeSession("sign-out")}
                >
                  Sign out
                </Button>
              </div>
            ) : session.state === "guest" || session.state === "expired" ? (
              <div className="grid gap-2">
                <InAppBrowserNotice />
                <Button
                  variant="primary"
                  loading={busy === "google"}
                  disabled={!!busy}
                  onClick={() => void changeSession("google")}
                >
                  Continue with Google
                </Button>
                {discord && (
                  <Button
                    loading={busy === "discord"}
                    disabled={!!busy}
                    onClick={() => void changeSession("discord")}
                  >
                    Continue with Discord
                  </Button>
                )}
                <p className="pt-1 font-sans text-[13px] text-text-3">
                  You don’t need an account to use the Collection or the Team
                  Builder. Signing in is for saving to the Cloud, revocable
                  links and Strategy Requests. We keep your account ID, not your
                  name or email. See the{" "}
                  <a
                    href="/privacy"
                    className="font-medium text-gold-ink underline underline-offset-2"
                  >
                    Privacy notice
                  </a>{" "}
                  and{" "}
                  <a
                    href="/guidelines"
                    className="font-medium text-gold-ink underline underline-offset-2"
                  >
                    Community guidelines
                  </a>
                  .
                </p>
              </div>
            ) : null}
          </Dialog>
        )}
      </AccountTriggerContext.Provider>
    </AccountSessionContext.Provider>
  );
}
