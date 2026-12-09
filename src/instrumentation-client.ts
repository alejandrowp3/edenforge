import { config } from "zod";

// The public request page (/r) is served with a strict Content-Security-Policy (technical plan §22.1). zod probes for
// `new Function` to enable its schema compiler, and a strict policy reports that caught probe as a violation even
// though the failure is swallowed. Turning the compiler off before any schema exists removes the probe, so the policy
// can stay free of `'unsafe-eval'`. It is decided per document: only a page loaded at /r is affected, no other route
// changes behaviour, and the schemas validate identically (only the compiled fast path is skipped).
if (location.pathname === "/r") config({ jitless: true });
