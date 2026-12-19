/**
 * The Collection placeholder follows the reader's saved roster view (grid, Codex compact, Codex comfortable); with
 * nothing saved the view is Codex comfortable. The view
 * lives in localStorage, which the server cannot read, so `viewAttributeScript` copies it to `<html data-ef-view>`
 * while the document is parsed, before the first paint, and `syncViewAttribute` keeps it current after a change.
 * See Next.js › Guides › Preventing flash before hydration. Only the three known values are ever written.
 */
export const viewStorageKey = "edenforge-view";

export function viewAttribute(view: unknown, density: unknown) {
  return view === "codex"
    ? density === "comfortable"
      ? "codex-comfortable"
      : "codex-compact"
    : "grid";
}

export function syncViewAttribute(view: unknown, density: unknown) {
  document.documentElement.dataset.efView = viewAttribute(view, density);
}

export const viewAttributeScript = `try{var j=JSON.parse(localStorage.getItem(${JSON.stringify(viewStorageKey)})||"null"),s=j&&j.version===1&&j.state,a="codex-comfortable";if(s&&s.view==="grid")a="grid";else if(s&&s.view==="codex"&&s.density!=="comfortable")a="codex-compact";document.documentElement.dataset.efView=a}catch(e){document.documentElement.dataset.efView="codex-comfortable"}`;
