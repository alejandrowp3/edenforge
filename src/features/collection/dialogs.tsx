"use client";

import {
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { Download, Link2, Upload } from "lucide-react";
import { cn } from "../../lib/cn";
import { Dialog } from "../../components/dialog";
import { Button } from "../../components/ui/button";
import { InlineNotice } from "../../components/ui/feedback";
import {
  ElementLabel,
  WeaponIcon,
  elementKey,
  elementLabels,
  titleCase,
  weaponName,
} from "../../components/icons";
import { ArtworkStage } from "../../components/codex/portrait";
import {
  mirrorUrl,
  styleLabels,
  type Catalog,
  type Form,
} from "../catalog/schema";
import { type Collection, type FormProgress } from "./model";
import { encodeShare, publishShareLink } from "./share";
import { count } from "../../lib/plural";
import type { SharePrivacy } from "./hosted-share";

const inputClass =
  "min-h-11 w-full rounded-md border border-border-control bg-surface px-3 font-sans text-body text-text placeholder:text-text-3";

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
  shared = false,
  sharedPrivacy,
  portraitSrc,
}: {
  form: Form;
  progress?: FormProgress;
  points?: number;
  onClose: () => void;
  onSave?: (patch: Partial<FormProgress>, points: number | undefined) => void;
  shared?: boolean;
  sharedPrivacy?: SharePrivacy;
  /** Large artwork for the presentation beside the record. */
  portraitSrc?: string | null;
}) {
  const name =
    form.alias && form.style.startsWith("AC") ? form.alias : form.name;
  const pointLabel = form.lightShadow
    ? titleCase(form.lightShadow) + " points"
    : "Light / Shadow points";
  const editable = onSave && progress?.owned;
  // Unknown eligibility stays editable; only catalog-verified unavailability hides the control.
  const canRecordStellar = form.stellar !== false || progress?.stellar === true;
  const touched = useRef(new Set<string>());
  const absent = (field: keyof SharePrivacy) =>
    !shared || sharedPrivacy?.[field] === true
      ? "Unrecorded"
      : sharedPrivacy?.[field] === false
        ? "Not shared"
        : "Unrecorded or not shared";

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const rarity = formData.get("rarity");
    const score = formData.get("points");
    const patch: Partial<FormProgress> = {};
    if (touched.current.has("rarity"))
      patch.rarity = rarity ? Number(rarity) : undefined;
    if (canRecordStellar && touched.current.has("stellar")) {
      const awakening = formData.get("stellar");
      patch.stellar =
        awakening === "true" ? true : awakening === "false" ? false : undefined;
    }
    const nextPoints = touched.current.has("points")
      ? score === "" || score === null
        ? undefined
        : Number(score)
      : points;
    onSave?.(patch, nextPoints);
  }

  return (
    <Dialog
      title={name}
      eyebrow={`${elementLabels[elementKey(form.elements.find((value) => value !== "none") ?? form.elements[0])]} · ${styleLabels[form.style]}`}
      onClose={onClose}
      serif
      hero={
        <ArtworkStage
          name={form.name}
          element={
            form.elements.find((value) => value !== "none") ?? form.elements[0]
          }
          src={portraitSrc}
          dim={!progress?.owned}
          className="absolute inset-0"
        >
          {form.rarities && (
            <span className="absolute bottom-5 left-5 inline-flex h-[26px] items-center rounded-full bg-plate px-2.5 font-sans text-[12.5px] font-semibold tabular-nums text-gold-ink">
              {form.rarities.length > 1
                ? `${Math.min(...form.rarities)}★ to ${Math.max(...form.rarities)}★`
                : `${form.rarities[0]}★`}
            </span>
          )}
        </ArtworkStage>
      }
    >
      {form.alias && form.alias !== name && (
        <p className="-mt-2 font-sans text-label font-semibold text-gold-ink">
          {form.alias}
        </p>
      )}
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
              <WeaponIcon weapon={form.weapon} /> {weaponName(form.weapon)}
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
              onChange={() => touched.current.add("rarity")}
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
              onChange={() => touched.current.add("points")}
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
            <label className="flex flex-col gap-2 font-sans text-body">
              Stellar Awakening in my game
              <select
                name="stellar"
                onChange={() => touched.current.add("stellar")}
                defaultValue={
                  progress?.stellar === undefined
                    ? ""
                    : String(progress.stellar)
                }
                className={inputClass}
              >
                <option value="">Unrecorded</option>
                <option value="false">Not awakened</option>
                <option value="true">Awakened</option>
              </select>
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
              <dd>
                {progress.rarity ? `${progress.rarity}★` : absent("rarity")}
              </dd>
              <dt>{pointLabel}</dt>
              <dd>{points ?? absent("points")}</dd>
              <dt>Recorded awakening</dt>
              <dd>
                {progress.stellar === true
                  ? "Awakened (player-reported)"
                  : progress.stellar === false
                    ? "Not awakened (player-reported)"
                    : absent("stellar")}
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

const sectionButton =
  "flex min-h-16 w-full items-center gap-3.5 rounded-md border border-border-control bg-surface px-3.5 py-3 text-left transition-colors duration-fast hover:bg-secondary";

/** Consolidated Import / Export entry point. */
export function ImportExportDialog({
  owned,
  awakened,
  confirmedOnly,
  onExport,
  onImport,
  onClose,
}: {
  owned: number;
  awakened: number;
  confirmedOnly?: boolean;
  onExport: () => void;
  onImport: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog title="Import & export" serif={false} onClose={onClose}>
      <p className="font-sans text-[15px] leading-normal text-text-2">
        {confirmedOnly
          ? "Backups include changes already saved to cloud."
          : "Backups are versioned JSON files. Keep one before switching devices or clearing your browser."}
      </p>
      <button type="button" onClick={onExport} className={sectionButton}>
        <Download
          size={22}
          strokeWidth={1.8}
          aria-hidden="true"
          className="shrink-0 text-gold-ink"
        />
        <span className="flex flex-col gap-0.5">
          <span className="font-sans text-[15px] font-semibold">
            Export backup
          </span>
          <span className="font-sans text-[13.5px] text-text-3">
            {count(owned, "form")} · {count(awakened, "awakening")}
          </span>
        </span>
      </button>
      <button type="button" onClick={onImport} className={sectionButton}>
        <Upload
          size={22}
          strokeWidth={1.8}
          aria-hidden="true"
          className="shrink-0 text-gold-ink"
        />
        <span className="flex flex-col gap-0.5">
          <span className="font-sans text-[15px] font-semibold">
            Import backup
          </span>
          <span className="font-sans text-[13.5px] text-text-3">
            Review before anything is replaced
          </span>
        </span>
      </button>
    </Dialog>
  );
}

const countOwned = (collection: Collection) =>
  Object.values(collection.forms).filter((entry) => entry.owned).length;
const countAwakened = (collection: Collection) =>
  Object.values(collection.forms).filter(
    (entry) => entry.owned && entry.stellar,
  ).length;

export function ReplaceDialog({
  mode,
  recovery,
  current,
  incoming,
  fileName,
  catalogIds,
  onCancel,
  onConfirm,
  busy = false,
  blocked = false,
  onReviewLatest,
}: {
  mode: "import" | "empty";
  recovery: boolean;
  current: Collection;
  incoming: Collection;
  fileName: string;
  catalogIds: Set<string>;
  onCancel: () => void;
  onConfirm: () => void;
  busy?: boolean;
  blocked?: boolean;
  onReviewLatest?: () => void;
}) {
  const unknown = Object.keys(incoming.forms).filter(
    (id) => !catalogIds.has(id),
  ).length;
  const cell = "flex flex-col gap-1 bg-surface px-3.5 py-3";
  return (
    <Dialog
      eyebrow={mode === "empty" ? "Start over" : "Import backup"}
      title={
        mode === "empty"
          ? "Start a new collection?"
          : recovery
            ? "Replace the unreadable data with this backup?"
            : "Replace your collection with this backup?"
      }
      onClose={onCancel}
    >
      {mode === "empty" ? (
        <p className="font-sans text-[15px] leading-normal text-text-2">
          This will replace the saved data and any progress in this tab with an
          empty collection.
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border">
            <div className={cell}>
              <span className="font-sans text-[13px] text-text-3">Current</span>
              <span className="font-serif text-[26px] font-normal tabular-nums">
                {recovery ? "—" : countOwned(current)}
              </span>
              <span className="font-sans text-[13px] text-text-2">
                {recovery
                  ? "unreadable"
                  : `forms · ${countAwakened(current)} SA`}
              </span>
            </div>
            <div className={cell}>
              <span className="truncate font-sans text-[13px] text-text-3">
                {fileName}
              </span>
              <span className="font-serif text-[26px] font-normal tabular-nums">
                {countOwned(incoming)}
              </span>
              <span className="font-sans text-[13px] text-text-2">
                forms · {countAwakened(incoming)} SA · v1
              </span>
            </div>
          </div>
          {unknown > 0 && (
            <InlineNotice tone="warning">
              {unknown}{" "}
              {unknown === 1
                ? "ID in this file isn’t"
                : "IDs in this file aren’t"}{" "}
              in the current catalog and will be kept aside, not discarded.
            </InlineNotice>
          )}
        </>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button
          variant="primary"
          loading={busy}
          disabled={blocked}
          onClick={onReviewLatest ?? onConfirm}
        >
          {onReviewLatest
            ? "Review latest collection"
            : mode === "empty"
              ? "Start empty collection"
              : "Replace collection"}
        </Button>
      </div>
      {onReviewLatest && (
        <InlineNotice>
          Your cloud collection changed. Review it again before replacing it.
        </InlineNotice>
      )}
      <p className="font-sans text-[12.5px] text-text-3">
        Replacing is a confirmed step and cannot be undone. Export a backup
        first if unsure.
      </p>
    </Dialog>
  );
}

export function ShareDialog({
  snapshot,
  confirmedOnly,
  localCatalog,
  includeAwakenings,
  onIncludeAwakenings,
  onClose,
  onExport,
  onPreview,
}: {
  /** Exactly what the link will carry; the same object the preview shows. */
  snapshot: Collection;
  confirmedOnly?: boolean;
  localCatalog: boolean;
  includeAwakenings: boolean;
  onIncludeAwakenings: (value: boolean) => void;
  onClose: () => void;
  onExport: () => void;
  onPreview: () => void;
}) {
  const [generated, setGenerated] = useState<{
    snapshot: Collection;
    url: string;
  } | null>(null);
  const [feedback, setFeedback] = useState<{
    message: string;
    error?: boolean;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  const closing = useRef(false);
  const link = generated?.snapshot === snapshot ? generated.url : "";
  useLayoutEffect(() => () => request.current?.abort(), [snapshot]);
  const host = window.location.hostname;
  const loopback =
    host === "localhost" ||
    host.endsWith(".localhost") ||
    /^127(?:\.[0-9]{1,3}){3}$/.test(host) ||
    host === "[::1]";

  async function createLink() {
    if (closing.current || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setFeedback(null);
    try {
      await publishShareLink(
        encodeShare(snapshot, window.location.href),
        controller.signal,
        async (url) => {
          setGenerated({ snapshot, url });
          let message: string;
          try {
            await navigator.clipboard.writeText(url);
            message = "Link copied.";
          } catch {
            message = "Select the link below to copy it.";
          }
          if (!controller.signal.aborted) setFeedback({ message });
        },
      );
    } catch (error) {
      if (controller.signal.aborted) return;
      setFeedback({
        message:
          error instanceof Error
            ? error.message
            : "Could not create a snapshot link.",
        error: true,
      });
    } finally {
      request.current = null;
      setBusy(false);
    }
  }

  function cancelGeneration() {
    closing.current = true;
    request.current?.abort();
  }

  return (
    <Dialog
      title="Share your codex"
      onClose={onClose}
      onCloseStart={cancelGeneration}
    >
      <p className="font-sans text-[15px] leading-normal text-text-2">
        Creates a read-only snapshot of your collection as it is now. Later
        changes won’t appear until you share again. The snapshot includes the
        forms you own, the rarity you recorded and the Light/Shadow points of
        those characters. Anyone with this guest snapshot link can open it.
        Guest links cannot be revoked.
      </p>
      {confirmedOnly && (
        <p className="text-sm text-text-2">
          The snapshot includes changes already saved to cloud.
        </p>
      )}
      <button
        type="button"
        role="switch"
        aria-checked={includeAwakenings}
        disabled={busy}
        onClick={() => {
          request.current?.abort();
          onIncludeAwakenings(!includeAwakenings);
          setGenerated(null);
          setFeedback(null);
        }}
        className="flex min-h-[52px] items-center justify-between gap-3 rounded-md border border-border bg-surface px-3.5 text-left font-sans text-[15px] font-semibold disabled:opacity-60"
      >
        Include Stellar Awakenings
        <span
          aria-hidden="true"
          className={cn(
            "relative h-5 w-[38px] shrink-0 rounded-[10px] transition-colors duration-fast",
            includeAwakenings ? "bg-owned" : "bg-secondary",
          )}
        >
          <span
            className={cn(
              "absolute left-0.5 top-0.5 size-4 rounded-full transition-transform duration-fast ease-out",
              includeAwakenings
                ? "translate-x-[18px] bg-on-owned"
                : "bg-text-3",
            )}
          />
        </span>
      </button>
      {loopback && (
        <InlineNotice tone="warning">
          This is a local link. It opens on this device only while EdenForge is
          running here. Export JSON to send your collection to someone else.
        </InlineNotice>
      )}
      {localCatalog && (
        <p className="font-sans text-[13.5px] text-text-2">
          Some forms in your local catalog may appear only as IDs in the public
          app.
        </p>
      )}
      <div className="flex items-stretch gap-2">
        <input
          readOnly
          aria-label="Snapshot link"
          value={link}
          placeholder="Your link appears here"
          onFocus={(event) => event.target.select()}
          className="h-11 min-w-0 flex-1 truncate rounded-md border border-border-control bg-secondary px-3 font-sans text-[14px] text-text-2 placeholder:text-text-3"
        />
        <Button
          variant="primary"
          onClick={() => void createLink()}
          loading={busy}
          icon={<Link2 size={16} aria-hidden="true" />}
        >
          {link ? "Copy link" : "Create link"}
        </Button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => {
            cancelGeneration();
            onPreview();
          }}
          className="h-10 px-1 font-sans text-[14px] font-semibold text-gold-ink underline underline-offset-[3px]"
        >
          Preview what others will see
        </button>
        <Button
          variant="tertiary"
          onClick={onExport}
          icon={<Download size={16} aria-hidden="true" />}
        >
          Export JSON
        </Button>
      </div>
      <div role="status" className="empty:hidden">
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
          Typefaces: Marcellus by Astigmatic and Source Sans 3 by Adobe, both
          licensed under the SIL Open Font License 1.1.
        </p>
      </div>
    </details>
  );
}
