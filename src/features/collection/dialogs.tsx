"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { Download, Link2 } from "lucide-react";
import { Dialog } from "../../components/dialog";
import { Button } from "../../components/ui/button";
import { InlineNotice } from "../../components/ui/feedback";
import {
  ElementLabel,
  WeaponIcon,
  titleCase,
  weaponLabels,
} from "../../components/icons";
import {
  mirrorUrl,
  styleLabels,
  type Catalog,
  type Form,
} from "../catalog/schema";
import { type Collection, type FormProgress } from "./model";
import { encodeShare } from "./share";

const inputClass =
  "min-h-11 w-full rounded-md border-[1.5px] border-border-control bg-surface px-3 font-sans text-body text-text placeholder:text-text-3";

function Facts({ children }: { children: ReactNode }) {
  return (
    <dl className="my-3 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1.5 font-sans text-small [&_dd]:[overflow-wrap:anywhere] [&_dt]:text-text-3">
      {children}
    </dl>
  );
}

export function ProgressDialog({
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
  // Unknown eligibility stays editable; only catalog-verified unavailability hides the control.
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
    <Dialog title={name} onClose={onClose} serif>
      <p className="font-sans text-label font-semibold text-gold-ink">
        {styleLabels[form.style]}
        {form.alias && form.alias !== name ? ` · ${form.alias}` : ""}
      </p>
      <Facts>
        {form.elements.length > 0 && (
          <>
            <dt>Elements</dt>
            <dd className="flex flex-wrap gap-x-3">
              {form.elements.map((element) => (
                <ElementLabel key={element} element={element} />
              ))}
            </dd>
          </>
        )}
        {form.weapon && (
          <>
            <dt>Weapon</dt>
            <dd className="inline-flex items-center gap-1.5">
              <WeaponIcon weapon={form.weapon} />{" "}
              {weaponLabels[form.weapon] ?? titleCase(form.weapon)}
            </dd>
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
            <dt>Catalog rarities</dt>
            <dd>
              {form.rarities.map((value) => `${value}★`).join(", ")} (observed)
            </dd>
          </>
        )}
        <dt>Stellar eligibility</dt>
        <dd>
          {form.stellar === true
            ? "Available"
            : form.stellar === false
              ? "Unavailable according to this catalog"
              : "Not verified in this catalog"}
        </dd>
        {form.portrait && (
          <>
            <dt>Portrait credit</dt>
            <dd>
              {form.portrait.source === "local file" ? (
                form.portrait.credit
              ) : (
                <a
                  className="text-gold-ink underline"
                  href={form.portrait.source}
                >
                  {form.portrait.credit}
                </a>
              )}
            </dd>
          </>
        )}
      </Facts>
      {editable ? (
        <form
          className="mt-4 grid gap-4 border-t border-border pt-4"
          onSubmit={submit}
        >
          <label className="grid gap-1 font-sans text-label font-semibold">
            Your rarity
            <input
              name="rarity"
              type="number"
              inputMode="numeric"
              min="2"
              max="5"
              step="1"
              defaultValue={progress?.rarity}
              placeholder="Unrecorded"
              className={inputClass}
            />
            <span className="text-small font-normal text-text-3">
              {form.rarities
                ? "Enter the star rank shown in your game. It is separate from the catalog ranks above."
                : "The catalog rarity is unverified. Enter the star rank shown in your game."}
            </span>
          </label>
          <label className="grid gap-1 font-sans text-label font-semibold">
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
              className={inputClass}
            />
            <span className="text-small font-normal text-text-3">
              Shared by every form of this character.
            </span>
          </label>
          {canRecordStellar && (
            <label className="flex min-h-11 items-center gap-3 font-sans text-body">
              <input
                name="stellar"
                type="checkbox"
                defaultChecked={progress?.stellar}
                className="size-5 accent-[var(--ef-owned)]"
              />
              Stellar Awakened in my game
            </label>
          )}
          <div className="flex justify-end">
            <Button type="submit" variant="primary">
              Save progression
            </Button>
          </div>
        </form>
      ) : (
        <>
          {progress?.owned && (
            <Facts>
              <dt>Your rarity</dt>
              <dd>{progress.rarity ? `${progress.rarity}★` : "Unrecorded"}</dd>
              <dt>{pointLabel}</dt>
              <dd>{points ?? "Unrecorded"}</dd>
              <dt>Recorded awakening</dt>
              <dd>
                {progress.stellar ? "Awakened (player-reported)" : "Unrecorded"}
              </dd>
            </Facts>
          )}
          {onSave && !progress?.owned && (
            <p className="text-text-2">
              Add this form to your collection to record progression.
            </p>
          )}
        </>
      )}
    </Dialog>
  );
}

export function ReplaceDialog({
  mode,
  recovery,
  current,
  incoming,
  catalogIds,
  onCancel,
  onConfirm,
}: {
  mode: "import" | "empty";
  recovery: boolean;
  current: Collection;
  incoming: Collection;
  catalogIds: Set<string>;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const count = (collection: Collection) =>
    Object.values(collection.forms).filter((entry) => entry.owned).length;
  const unknown = Object.keys(incoming.forms).filter(
    (id) => !catalogIds.has(id),
  ).length;
  return (
    <Dialog
      title={
        mode === "empty"
          ? "Start a new collection?"
          : "Replace your collection?"
      }
      onClose={onCancel}
    >
      <p className="font-serif text-body-serif text-text-2">
        {mode === "empty"
          ? "This will replace the saved data and any progress in this tab with an empty collection."
          : recovery
            ? "This backup will replace the unreadable saved data and any progress in this tab."
            : "This backup will replace your current collection and progression."}
      </p>
      {mode === "import" && (
        <Facts>
          <dt>Owned now</dt>
          <dd>{recovery ? "Unreadable" : count(current)}</dd>
          <dt>Owned in file</dt>
          <dd>{count(incoming)}</dd>
          {unknown > 0 && (
            <>
              <dt>Not in catalog</dt>
              <dd>
                {unknown} {unknown === 1 ? "ID is" : "IDs are"} kept in your
                collection but cannot be shown yet.
              </dd>
            </>
          )}
        </Facts>
      )}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Button onClick={onCancel}>Cancel</Button>
        <Button variant="primary" onClick={onConfirm}>
          {mode === "empty" ? "Start empty collection" : "Replace collection"}
        </Button>
      </div>
    </Dialog>
  );
}

export function ShareDialog({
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
  const [feedback, setFeedback] = useState<{
    message: string;
    error?: boolean;
  } | null>(null);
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
      <p className="font-serif text-body-serif text-text-2">
        A snapshot captures your current collection. The viewer shows full
        character details for the form IDs in its catalog.
      </p>
      {loopback && (
        <InlineNotice tone="warning" className="mt-3">
          This is a local link. It opens on this device only while EdenForge is
          running here. Export JSON to send your collection to someone else.
        </InlineNotice>
      )}
      {localCatalog && (
        <p className="mt-3 text-small text-text-2">
          Some forms in your local catalog may appear only as IDs in the public
          app.
        </p>
      )}
      {link && (
        <label className="mt-4 grid gap-1 font-sans text-label font-semibold">
          Snapshot link
          <input
            type="text"
            value={link}
            readOnly
            onFocus={(event) => event.target.select()}
            className={inputClass}
          />
        </label>
      )}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Button
          onClick={onExport}
          icon={<Download size={16} aria-hidden="true" />}
        >
          Export JSON
        </Button>
        <Button
          variant="primary"
          onClick={() => void createLink()}
          loading={busy}
          icon={<Link2 size={16} aria-hidden="true" />}
        >
          {busy ? "Creating…" : link ? "Copy link" : "Create link"}
        </Button>
      </div>
      <div role="status" className="mt-3 empty:hidden">
        {feedback && (
          <InlineNotice tone={feedback.error ? "error" : "success"}>
            {feedback.message}
          </InlineNotice>
        )}
      </div>
    </Dialog>
  );
}

export function Credits({ catalog }: { catalog?: Catalog }) {
  return (
    <details
      className="group mt-8 rounded-xl border border-border bg-surface px-4 py-1 font-sans text-small text-text-2"
      id="credits"
      tabIndex={-1}
    >
      <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-text">
        Credits &amp; sources
      </summary>
      <div className="grid gap-3 pb-3">
        <p>
          EdenForge is a free, independent, non-commercial companion for{" "}
          <a
            className="text-gold-ink underline"
            href="https://en.another-eden.jp/"
          >
            Another Eden: The Cat Beyond Time and Space
          </a>{" "}
          by WFS. It does not use the game&apos;s typefaces.
        </p>
        <p>
          {catalog?.scope === "local" ? (
            <>
              The private catalog is adapted from{" "}
              <a className="text-gold-ink underline" href={mirrorUrl}>
                the Chinese community mirror
              </a>{" "}
              of{" "}
              <a
                className="text-gold-ink underline"
                href="https://anothertier.com/"
              >
                Another Tier
              </a>
              .
            </>
          ) : (
            <>
              The public catalog uses official WFS encounter and crossover pages
              for character and rank references.{" "}
              <a
                className="text-gold-ink underline"
                href="https://www.gacha.gg/another-eden/characters"
              >
                Gacha.gg
              </a>{" "}
              and{" "}
              <a
                className="text-gold-ink underline"
                href="https://altema.jp/anaden/charalist-2"
              >
                Altema
              </a>{" "}
              provide independent references for character attributes and
              personality tags.
            </>
          )}
        </p>
        {catalog?.provenance.length ? (
          <ul className="flex flex-wrap gap-x-4 gap-y-1">
            {catalog.provenance.map((url) => (
              <li key={url}>
                <a className="text-gold-ink underline" href={url}>
                  {new URL(url).hostname}
                </a>
              </li>
            ))}
          </ul>
        ) : null}
        <p>
          Typefaces: Source Serif 4 and Source Sans 3 by Adobe, licensed under
          the SIL Open Font License 1.1.
        </p>
      </div>
    </details>
  );
}
