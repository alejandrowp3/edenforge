"use client";

import {
  useDeferredValue,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  BookOpen,
  Check,
  Compass,
  Download,
  Link2,
  Search,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import { Dialog } from "../../components/dialog";
import {
  elements,
  mirrorUrl,
  styles,
  styleLabels,
  weapons,
  type Catalog,
  type Form,
} from "../catalog/schema";
import { CharacterCard, elementLabels, titleCase, weaponLabels } from "./card";
import {
  emptyCollection,
  exportCollection,
  maxCollectionBytes,
  pointsFor,
  progressFor,
  readCollection,
  type Collection,
  type FormProgress,
} from "./model";
import { encodeShare } from "./share";
import type { Replacement } from "./store";

type Props = {
  catalog: Catalog;
  collection: Collection;
  issue?: string | null;
  recoveryRequired?: boolean;
  toggle?: (id: string) => void;
  update?: (
    id: string,
    identityId: string,
    patch: Partial<FormProgress>,
    points: number | undefined,
  ) => void;
  replace?: (collection: Collection) => Replacement;
};

const statusLabels = { all: "All forms", owned: "Owned", missing: "Missing" };
type Ownership = keyof typeof statusLabels;
type Notice = { message: string; error?: boolean };

export function CollectionScreen({
  catalog,
  collection,
  issue,
  recoveryRequired = false,
  toggle,
  update,
  replace,
}: Props) {
  const [search, setSearch] = useState("");
  const [element, setElement] = useState("");
  const [weapon, setWeapon] = useState("");
  const [style, setStyle] = useState("");
  const [ownership, setOwnership] = useState<Ownership>(
    toggle ? "all" : "owned",
  );
  const [details, setDetails] = useState<Form | null>(null);
  const [replacement, setReplacement] = useState<Collection | "empty" | null>(
    null,
  );
  const [sharing, setSharing] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const term = useDeferredValue(search.trim().toLocaleLowerCase("en"));
  const reduceMotion = useReducedMotion();
  const readOnly = !toggle;
  const { forms } = catalog;
  const portraitRoot =
    catalog.scope === "local" ? "/local-catalog/portraits" : "/portraits";
  const formIds = new Set(forms.map((form) => form.id));
  const owned = forms.filter((form) => progressFor(collection, form.id)?.owned);
  const awakened = owned.filter(
    (form) => progressFor(collection, form.id)?.stellar,
  ).length;
  const unknownOwned = Object.keys(collection.forms).filter(
    (id) => !formIds.has(id) && progressFor(collection, id)?.owned,
  );
  const completion =
    owned.length === forms.length
      ? 100
      : Math.min(99.9, Math.round((owned.length / forms.length) * 1000) / 10);
  const visible = forms.filter((form) => {
    if (element && !form.elements.some((value) => value === element))
      return false;
    if (weapon && weapon !== form.weapon) return false;
    if (style && style !== form.style) return false;
    const isOwned = progressFor(collection, form.id)?.owned ?? false;
    if (
      (ownership === "owned" && !isOwned) ||
      (ownership === "missing" && isOwned)
    )
      return false;
    return (
      !term ||
      `${form.name} ${form.alias ?? ""} ${form.style}`
        .toLocaleLowerCase("en")
        .includes(term)
    );
  });
  const activeFilters = Boolean(
    search ||
    element ||
    weapon ||
    style ||
    ownership !== (readOnly ? "owned" : "all"),
  );

  function resetFilters() {
    setSearch("");
    setElement("");
    setWeapon("");
    setStyle("");
    setOwnership(readOnly ? "owned" : "all");
  }

  function download() {
    const url = URL.createObjectURL(
      new Blob([exportCollection(collection)], { type: "application/json" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "edenforge-collection.json";
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice({ message: "Collection exported." });
  }

  async function selectImport(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setNotice(null);
    try {
      if (file.size > maxCollectionBytes)
        throw new Error("This collection file is too large.");
      setReplacement(readCollection(await file.text()));
    } catch (error) {
      setNotice({
        message:
          error instanceof Error
            ? error.message
            : "The file could not be imported.",
        error: true,
      });
    }
  }

  return (
    <>
      <section className="hero" aria-labelledby="collection-title">
        <div className="hero-orbit" aria-hidden="true">
          <Compass strokeWidth={0.7} />
        </div>
        <div className="hero-content">
          <div className="eyebrow">
            <BookOpen size={15} aria-hidden="true" />{" "}
            {readOnly ? "Read-only snapshot" : "Another Eden"}
          </div>
          <h1 id="collection-title">
            {readOnly ? "Shared Collection" : "Character Collection"}
          </h1>
          <p>
            {readOnly
              ? "Explore the forms and progression captured in this snapshot."
              : "Build your roster, track progression, and share it with other players."}
          </p>
          <span className="catalog-label">
            {catalog.scope === "local" ? "Local catalog" : "Public catalog"}{" "}
            <span aria-hidden="true">·</span> {forms.length} playable forms
          </span>
        </div>
        {!readOnly && (
          <div className="actions hero-actions">
            <button
              className="button primary"
              onClick={() => {
                setNotice(null);
                setSharing(true);
              }}
            >
              <Link2 size={16} aria-hidden="true" /> Share collection
            </button>
            <button className="button" onClick={download}>
              <Download size={16} aria-hidden="true" /> Export
            </button>
            <button
              className="button"
              onClick={() => fileInput.current?.click()}
            >
              <Upload size={16} aria-hidden="true" /> Import
            </button>
            <input
              ref={fileInput}
              type="file"
              accept="application/json,.json"
              onChange={(event) => void selectImport(event)}
              hidden
            />
          </div>
        )}
        {readOnly && (
          <a className="button hero-actions" href="#roster">
            Open my collection
          </a>
        )}
      </section>

      <div aria-live="polite" className="feedback">
        <AnimatePresence initial={false}>
          {notice && (
            <motion.div
              className={notice.error ? "notice error" : "notice"}
              key={notice.message}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
            >
              <span>{notice.message}</span>
              <button
                className="icon-button"
                aria-label="Dismiss feedback"
                onClick={() => setNotice(null)}
              >
                <X size={16} />
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      {issue && (
        <p className="notice error" role="alert">
          {issue}
        </p>
      )}
      {recoveryRequired && (
        <div className="actions">
          <button className="button" onClick={() => fileInput.current?.click()}>
            Import a backup
          </button>
          <button className="button" onClick={() => setReplacement("empty")}>
            Start over
          </button>
        </div>
      )}
      {unknownOwned.length > 0 && (
        <details className="notice unknown">
          <summary>
            {unknownOwned.length} owned{" "}
            {unknownOwned.length === 1 ? "form is" : "forms are"} outside this
            catalog
          </summary>
          {readOnly && (
            <p>
              This catalog can display full character details only for the forms
              it contains. The snapshot still includes the IDs below.
            </p>
          )}
          <ul>
            {unknownOwned.map((id) => {
              const progress = progressFor(collection, id);
              return (
                <li key={id}>
                  {id}
                  {progress?.rarity ? ` · ${progress.rarity}★` : ""}
                  {progress?.stellar ? " · Stellar Awakened" : ""}
                </li>
              );
            })}
          </ul>
        </details>
      )}

      <section className="stats" aria-label="Collection statistics">
        <div className="stat completion">
          <div className="stat-header">
            <span>Collection completion</span>
            <strong>{completion}%</strong>
          </div>
          <div
            className="progress-track"
            role="progressbar"
            aria-label="Collection completion"
            aria-valuenow={completion}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <motion.div
              initial={false}
              animate={{ scaleX: completion / 100 }}
              transition={{ duration: reduceMotion ? 0 : 0.25 }}
            />
          </div>
        </div>
        <div className="stat">
          <span>
            <Check size={15} aria-hidden="true" /> Owned forms
          </span>
          <strong>
            {owned.length}
            <small> / {forms.length}</small>
          </strong>
        </div>
        <div className="stat">
          <span>
            <Sparkles size={15} aria-hidden="true" /> Stellar Awakened
          </span>
          <strong>{awakened}</strong>
        </div>
      </section>

      <section className="roster" aria-labelledby="forms-heading">
        <div className="section-heading">
          <h2 id="forms-heading">Character forms</h2>
          <span role="status">
            {visible.length} {visible.length === 1 ? "result" : "results"}
          </span>
        </div>
        <div className="filters">
          <div className="search">
            <Search size={19} aria-hidden="true" />
            <input
              type="search"
              aria-label="Search characters"
              placeholder="Search by name…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            {search && (
              <button
                type="button"
                className="icon-button"
                aria-label="Clear search"
                onClick={() => setSearch("")}
              >
                <X size={16} />
              </button>
            )}
          </div>
          <div className="select-filters">
            <Filter
              label="Element"
              value={element}
              onChange={setElement}
              options={elements
                .filter((value) =>
                  forms.some((form) => form.elements.includes(value)),
                )
                .map((value) => [
                  value,
                  elementLabels[value] ?? titleCase(value),
                ])}
            />
            <Filter
              label="Weapon"
              value={weapon}
              onChange={setWeapon}
              options={weapons
                .filter((value) => forms.some((form) => form.weapon === value))
                .map((value) => [
                  value,
                  weaponLabels[value] ?? titleCase(value),
                ])}
            />
            <Filter
              label="Style"
              value={style}
              onChange={setStyle}
              options={styles
                .filter((value) => forms.some((form) => form.style === value))
                .map((value) => [value, styleLabels[value]])}
            />
          </div>
        </div>
        <div className="filter-status">
          <div className="segmented" role="group" aria-label="Ownership filter">
            {(Object.keys(statusLabels) as Ownership[]).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={ownership === value}
                onClick={() => setOwnership(value)}
              >
                {statusLabels[value]}
              </button>
            ))}
          </div>
          {activeFilters && (
            <button
              className="text-button"
              type="button"
              onClick={resetFilters}
            >
              Reset filters
            </button>
          )}
        </div>

        {visible.length > 0 ? (
          <div className="character-grid">
            {visible.map((form) => (
              <CharacterCard
                key={form.id}
                form={form}
                progress={progressFor(collection, form.id)}
                points={pointsFor(collection, form.identityId)}
                portraitRoot={portraitRoot}
                revision={catalog.version}
                onToggle={toggle}
                onDetails={setDetails}
              />
            ))}
          </div>
        ) : (
          <div className="placeholder empty">
            <Search size={24} aria-hidden="true" />
            <h3>
              {ownership === "owned" && !term && !element && !weapon && !style
                ? "No owned forms in this catalog"
                : "No matching character forms"}
            </h3>
            <button
              className="button"
              onClick={() => {
                resetFilters();
                setOwnership("all");
              }}
            >
              Browse all forms
            </button>
          </div>
        )}
      </section>
      <Credits catalog={catalog} />

      {details && (
        <ProgressDialog
          key={details.id}
          form={details}
          progress={progressFor(collection, details.id)}
          points={pointsFor(collection, details.identityId)}
          onClose={() => setDetails(null)}
          onSave={
            update
              ? (patch, value) => {
                  update(details.id, details.identityId, patch, value);
                  setDetails(null);
                  setNotice({ message: "Progression updated." });
                }
              : undefined
          }
        />
      )}
      {replacement && replace && (
        <Dialog
          title={
            replacement === "empty"
              ? "Start a new collection?"
              : "Replace your collection?"
          }
          onClose={() => setReplacement(null)}
        >
          <p>
            {replacement === "empty"
              ? "This will replace the saved data and any progress in this tab with an empty collection."
              : recoveryRequired
                ? "This backup will replace the unreadable saved data and any progress in this tab."
                : "This backup will replace your current collection and progression."}
          </p>
          <div className="actions dialog-actions">
            <button className="button" onClick={() => setReplacement(null)}>
              Cancel
            </button>
            <button
              className="button primary"
              onClick={() => {
                const result = replace(
                  replacement === "empty" ? emptyCollection : replacement,
                );
                setReplacement(null);
                setNotice(null);
                if (result === "saved") {
                  setNotice({
                    message: recoveryRequired
                      ? "Browser storage recovered."
                      : "Collection imported.",
                  });
                } else if (result === "unsaved") {
                  setNotice({
                    message: "Collection imported into this tab only.",
                    error: true,
                  });
                }
              }}
            >
              {replacement === "empty"
                ? "Start empty collection"
                : "Replace collection"}
            </button>
          </div>
        </Dialog>
      )}
      {sharing && (
        <ShareDialog
          collection={collection}
          localCatalog={catalog.scope === "local"}
          onClose={() => setSharing(false)}
          onExport={download}
        />
      )}
    </>
  );
}

function Filter({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: [string, string][];
}) {
  return (
    <label className="filter-select">
      <span className="sr-only">{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">{label}</option>
        {options.map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}

function ProgressDialog({
  form,
  progress,
  points,
  onClose,
  onSave,
}: {
  form: Form;
  progress?: FormProgress;
  points?: number;
  onClose: () => void;
  onSave?: (patch: Partial<FormProgress>, points: number | undefined) => void;
}) {
  const name =
    form.alias && form.style.startsWith("AC") ? form.alias : form.name;
  const pointLabel = form.lightShadow
    ? titleCase(form.lightShadow) + " points"
    : "Light / Shadow points";
  const editable = onSave && progress?.owned;
  const canRecordStellar = form.stellar !== false || progress?.stellar === true;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const rarity = formData.get("rarity");
    const score = formData.get("points");
    onSave?.(
      {
        rarity: rarity ? Number(rarity) : undefined,
        stellar: canRecordStellar
          ? formData.has("stellar") || undefined
          : progress?.stellar,
      },
      score === "" || score === null ? undefined : Number(score),
    );
  }

  return (
    <Dialog title={name} onClose={onClose}>
      <p className="detail-style">
        {styleLabels[form.style]}
        {form.alias && form.alias !== name ? ` · ${form.alias}` : ""}
      </p>
      <dl className="details-list">
        {form.elements.length > 0 && (
          <>
            <dt>Elements</dt>
            <dd>
              {form.elements
                .map((element) => elementLabels[element] ?? titleCase(element))
                .join(", ")}
            </dd>
          </>
        )}
        {form.weapon && (
          <>
            <dt>Weapon</dt>
            <dd>{weaponLabels[form.weapon] ?? titleCase(form.weapon)}</dd>
          </>
        )}
        {form.armor && (
          <>
            <dt>Armor</dt>
            <dd>{titleCase(form.armor)}</dd>
          </>
        )}
        {form.personalities.length > 0 && (
          <>
            <dt>Personalities</dt>
            <dd>{form.personalities.join(", ")}</dd>
          </>
        )}
        {form.rarities && (
          <>
            <dt>Observed rarities</dt>
            <dd>{form.rarities.map((value) => `${value}★`).join(", ")}</dd>
          </>
        )}
        <dt>Stellar eligibility</dt>
        <dd>
          {form.stellar === true
            ? "Available"
            : form.stellar === false
              ? "Unavailable according to this catalog"
              : "Unverified"}
        </dd>
        {form.portrait && (
          <>
            <dt>Portrait credit</dt>
            <dd>
              {form.portrait.source === "local file" ? (
                form.portrait.credit
              ) : (
                <a href={form.portrait.source}>{form.portrait.credit}</a>
              )}
            </dd>
          </>
        )}
      </dl>
      {editable ? (
        <form className="progress-form" onSubmit={submit}>
          <label>
            Current rarity
            <input
              name="rarity"
              type="number"
              inputMode="numeric"
              min="2"
              max="5"
              step="1"
              defaultValue={progress?.rarity}
              placeholder="Unrecorded"
            />
            <span>
              {form.rarities
                ? "Enter the star rank shown in your game."
                : "Catalog rarity is unverified. Enter the star rank shown in your game."}
            </span>
          </label>
          <label>
            {pointLabel}
            <input
              name="points"
              type="number"
              inputMode="numeric"
              min="0"
              max="255"
              step="1"
              defaultValue={points}
              placeholder="Unrecorded"
            />
          </label>
          {canRecordStellar && (
            <label className="check-label">
              <input
                name="stellar"
                type="checkbox"
                defaultChecked={progress?.stellar}
              />{" "}
              Stellar Awakened in my game
            </label>
          )}
          <div className="actions dialog-actions">
            <button type="submit" className="button primary">
              Save progression
            </button>
          </div>
        </form>
      ) : (
        <>
          {progress?.owned && (
            <dl className="details-list">
              <dt>Current rarity</dt>
              <dd>{progress.rarity ? `${progress.rarity}★` : "Unrecorded"}</dd>
              <dt>{pointLabel}</dt>
              <dd>{points ?? "Unrecorded"}</dd>
              <dt>Recorded awakening</dt>
              <dd>
                {progress.stellar ? "Awakened (player-reported)" : "Unrecorded"}
              </dd>
            </dl>
          )}
          {onSave && !progress?.owned && (
            <p>Add this form to your collection to record progression.</p>
          )}
        </>
      )}
    </Dialog>
  );
}

function ShareDialog({
  collection,
  localCatalog,
  onClose,
  onExport,
}: {
  collection: Collection;
  localCatalog: boolean;
  onClose: () => void;
  onExport: () => void;
}) {
  const [link, setLink] = useState("");
  const [feedback, setFeedback] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const host = window.location.hostname;
  const loopback =
    host === "localhost" ||
    host.endsWith(".localhost") ||
    /^127(?:\.[0-9]{1,3}){3}$/.test(host) ||
    host === "[::1]";

  async function createLink() {
    setBusy(true);
    setFeedback(null);
    try {
      const url = link || (await encodeShare(collection, window.location.href));
      setLink(url);
      try {
        await navigator.clipboard.writeText(url);
        setFeedback({ message: "Snapshot link copied." });
      } catch {
        setFeedback({ message: "Select the link below to copy it." });
      }
    } catch (error) {
      setFeedback({
        message:
          error instanceof Error
            ? error.message
            : "Could not create a snapshot link.",
        error: true,
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title="Share your collection" onClose={onClose}>
      <p>
        A snapshot captures your current collection. The viewer shows full
        character details for the form IDs in its catalog.
      </p>
      {loopback && (
        <p className="notice">
          This is a local link. It opens on this device only while EdenForge is
          running here. Export JSON to send your collection to someone else.
        </p>
      )}
      {localCatalog && (
        <p>
          Some forms in your local catalog may appear only as IDs in the public
          app.
        </p>
      )}
      {link && (
        <label className="share-field">
          Snapshot link
          <input
            type="text"
            value={link}
            readOnly
            onFocus={(event) => event.target.select()}
          />
        </label>
      )}
      <div className="actions dialog-actions">
        <button className="button" onClick={onExport}>
          <Download size={16} aria-hidden="true" /> Export JSON
        </button>
        <button
          className="button primary"
          onClick={() => void createLink()}
          disabled={busy}
        >
          <Link2 size={16} aria-hidden="true" />
          {busy ? "Creating…" : link ? "Copy link" : "Create link"}
        </button>
      </div>
      <div role="status">
        {feedback && (
          <p className={feedback.error ? "notice error" : "notice"}>
            {feedback.message}
          </p>
        )}
      </div>
    </Dialog>
  );
}

export function Credits({ catalog }: { catalog?: Catalog }) {
  return (
    <details className="credits" id="credits" tabIndex={-1}>
      <summary>Credits &amp; sources</summary>
      <p>
        EdenForge is a free, independent, non-commercial companion for{" "}
        <a href="https://en.another-eden.jp/">
          Another Eden: The Cat Beyond Time and Space
        </a>{" "}
        by WFS.
      </p>
      <p>
        {catalog?.scope === "local" ? (
          <>
            The private catalog is adapted from{" "}
            <a href={mirrorUrl}>the Chinese community mirror</a> of{" "}
            <a href="https://anothertier.com/">Another Tier</a>.
          </>
        ) : (
          <>
            The public catalog uses official WFS encounter and crossover pages
            for character and rank references.{" "}
            <a href="https://www.gacha.gg/another-eden/characters">Gacha.gg</a>{" "}
            and <a href="https://altema.jp/anaden/charalist-2">Altema</a>{" "}
            provide independent references for character attributes and
            personality tags.
          </>
        )}
      </p>
      {catalog?.provenance.length && (
        <ul>
          {catalog.provenance.map((url) => (
            <li key={url}>
              <a href={url}>{new URL(url).hostname}</a>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
