// Click-to-load player. The iframe URL is rebuilt from id and start only; no other parameter.
const cfg = document.currentScript.dataset;
const policy = { none: null, origin: "origin", swoc: "strict-origin-when-cross-origin", omit: "" }[cfg.iref];
const sandbox = { "scripts-same-origin": "allow-scripts allow-same-origin", "plus-presentation": "allow-scripts allow-same-origin allow-presentation", "plus-popups": "allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox", none: null, scripts: "allow-scripts", recommended: "allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox" }[cfg.sandbox];
function embedUrl(id, start) {
  const u = new URL(`https://www.youtube-nocookie.com/embed/${id}`);
  if (start) u.searchParams.set("start", String(start));
  u.searchParams.set("rel", "0");
  return u.toString();
}
for (const play of document.querySelectorAll(".play")) {
  const li = play.closest(".vc");
  const slot = document.getElementById(play.dataset.slot);
  const close = li.querySelector(".close");
  play.addEventListener("click", () => {
    const f = document.createElement("iframe");
    f.title = "YouTube video player";
    f.loading = "lazy";
    f.src = embedUrl(li.dataset.id, li.dataset.start);
    if (sandbox !== null) f.setAttribute("sandbox", sandbox);
    if (cfg.allow) f.setAttribute("allow", cfg.allow);
    if (cfg.allow.includes("fullscreen")) f.setAttribute("allowfullscreen", "");
    if (policy !== null) f.setAttribute("referrerpolicy", policy === "" ? "" : policy);
    slot.replaceChildren(f);
    play.hidden = true;
    close.hidden = false;
    close.focus();
  });
  close.addEventListener("click", () => {
    slot.replaceChildren(Object.assign(document.createElement("div"), { className: "vc-poster", textContent: "Video" }));
    close.hidden = true;
    play.hidden = false;
    play.focus();
  });
}
