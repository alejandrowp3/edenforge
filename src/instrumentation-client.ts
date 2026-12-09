import { config } from "zod";
import {
  clearRequestReturn,
  sessionStore,
} from "./features/strategy-requests/session-marker";

// The public request page (/r) is served with a strict Content-Security-Policy (technical plan §22.1). zod probes for
// `new Function` to enable its schema compiler, and a strict policy reports that caught probe as a violation even
// though the failure is swallowed. Turning the compiler off before any schema exists removes the probe, so the policy
// can stay free of `'unsafe-eval'`. It is decided per document: only a page loaded at /r is affected, no other route
// changes behaviour, and the schemas validate identically (only the compiled fast path is skipped).
if (location.pathname === "/r") config({ jitless: true });

// A request-return marker is the intent of one sign-in attempt (public-return.ts). Every document load that is not that
// attempt's return (a failed or abandoned attempt, a later visit, a reload, any page with or without an account
// provider) retires it before anything can read it, so an unrelated sign-in never reopens an abandoned request.
if (new URLSearchParams(location.search).get("auth") !== "complete")
  clearRequestReturn(sessionStore());
