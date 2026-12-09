// S2 experiment server. Isolated, synthetic data, no database, no auth, never deployed.
// node --experimental-strip-types is not needed on Node 24: .ts imports run natively.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseYouTubeReference } from "../../src/features/strategy-requests/video.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
export const port = Number(process.env.S2_PORT ?? 4180);
export const reports = [];

// Synthetic inputs run through the merged P1 parser, exactly as production would.
export const inputs = [
  { label: "Embeddable, plain watch URL", url: "https://www.youtube.com/watch?v=jNQXAC9IVRw", note: "Short clip, starts at 0" },
  { label: "Embeddable, with timestamp", url: "https://youtu.be/aqz-KE-bpKQ", start: "1:30", note: "Long clip, starts at 1:30" },
  { label: "Nonexistent id", url: "https://www.youtube.com/watch?v=zzzzzzzzzzz", note: "Valid shape, no such video" },
  { label: "Embedding refused", url: "https://www.youtube.com/watch?v=kJQP7kiw5Fk", note: "Observed unavailable inside the embed from this network" },
];

const csp = {
  enforce:
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-src https://www.youtube-nocookie.com; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  nofame:
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  reportonly:
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-src 'none'; report-uri /csp-report",
};

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function cards() {
  return inputs
    .map((item, index) => {
      const parsed = parseYouTubeReference(item.url, item.start ? { startOverride: item.start } : {});
      if (!parsed.ok) return `<li class="vc"><p>Invalid: ${esc(item.url)}</p></li>`;
      const { id, start } = parsed.video;
      const watch = `https://www.youtube.com/watch?v=${id}${start ? `&t=${start}s` : ""}`;
      return `<li class="vc" data-id="${id}" ${start ? `data-start="${start}"` : ""}>
  <div class="vc-frame" id="slot-${index}"><div class="vc-poster" aria-hidden="true">Video</div></div>
  <p class="vc-note">${esc(item.note)}${start ? ` · from ${start}s` : ""}</p>
  <div class="vc-actions">
    <button type="button" class="btn play" data-slot="slot-${index}">Play here</button>
    <button type="button" class="btn close" data-slot="slot-${index}" hidden>Close player</button>
    <a class="btn link" href="${watch}" target="_blank" rel="noopener noreferrer">Open on YouTube</a>
  </div></li>`;
    })
    .join("\n");
}

function page(url) {
  const q = url.searchParams;
  const cfg = {
    iref: q.get("iref") ?? "none", // none | origin | swoc (strict-origin-when-cross-origin) | omit
    sandbox: q.get("sandbox") ?? "scripts-same-origin",
    allow: q.get("allow") ?? "fullscreen",
  };
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>S2 lab</title>
<link rel="stylesheet" href="/tokens.css"><link rel="stylesheet" href="/lab.css"></head>
<body class="${q.get("theme") === "dark" ? "dark" : "light"}"><main>
<h1>Strategy Request (synthetic)</h1>
<p class="ctx" id="synthetic">SYNTH-COLLECTION-MARKER-4f7a: Superboss "Ashen Colossus" (fictional). Link holders see this text.</p>
<ul class="vlist">${cards()}</ul>
</main>
<script src="/lab.js" data-iref="${esc(cfg.iref)}" data-sandbox="${esc(cfg.sandbox)}" data-allow="${esc(cfg.allow)}"></script>
</body></html>`;
}

const types = { ".css": "text/css", ".js": "text/javascript" };
export function start() {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    const base = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };
    if (url.pathname === "/csp-report" && req.method === "POST") {
      let body = "";
      for await (const c of req) body += c;
      reports.push(body);
      res.writeHead(204).end();
      return;
    }
    if (url.pathname === "/tokens.css") {
      res.writeHead(200, { ...base, "Content-Type": "text/css" });
      res.end(fs.readFileSync(path.join(root, "src/styles/tokens.css")));
      return;
    }
    if (url.pathname === "/lab.css" || url.pathname === "/lab.js") {
      res.writeHead(200, { ...base, "Content-Type": types[path.extname(url.pathname)] });
      res.end(fs.readFileSync(path.join(here, url.pathname.slice(1))));
      return;
    }
    if (url.pathname === "/lab") {
      const mode = url.searchParams.get("csp") ?? "off";
      const headers = {
        ...base,
        "Content-Type": "text/html; charset=utf-8",
        // Parity with the existing /s and /t share pages. Never loosened globally.
        "Referrer-Policy": "no-referrer",
      };
      if (mode === "enforce") headers["Content-Security-Policy"] = csp.enforce;
      if (mode === "nofame") headers["Content-Security-Policy"] = csp.nofame;
      if (mode === "report") headers["Content-Security-Policy-Report-Only"] = csp.reportonly;
      res.writeHead(200, headers).end(page(url));
      return;
    }
    res.writeHead(404, base).end("not found");
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)));
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await start();
  console.log(`S2 lab on http://${process.env.S2_HOST ?? "127.0.0.1"}:${port}/lab`);
}
