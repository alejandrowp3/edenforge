import type { Form } from "../catalog/schema.ts";
import {
  points,
  pointsFor,
  sameForm,
  progressFor,
  type Collection,
  type FormProgress,
} from "./model.ts";

export type ProgressEdit =
  | { kind: "toggle"; id: string }
  | { kind: "awaken"; id: string; awakened: boolean }
  | { kind: "bulk"; ids: string[] }
  | DetailEdit;

export type DetailEdit =
  | {
      kind: "details";
      id: string;
      patch: Partial<Pick<FormProgress, "rarity" | "stellar">>;
    }
  | {
      kind: "points";
      identityId: string;
      siblings: readonly Pick<Form, "id" | "identityId">[];
      points: number | undefined;
    };

export type ProgressPatch = {
  forms?: Record<string, FormProgress | undefined>;
  points?: Record<string, number | undefined>;
};

/**
 * Refuse a new Stellar Awakening record on a form the catalog does not confirm as eligible.
 * A record the player already has is left alone and can still be cleared.
 */
export function guardEdit(
  collection: Collection,
  edit: ProgressEdit,
  eligible: (id: string) => boolean,
): ProgressEdit | null {
  if (edit.kind !== "awaken" && edit.kind !== "details") return edit;
  const recorded = progressFor(collection, edit.id)?.stellar === true;
  if (recorded || eligible(edit.id)) return edit;
  if (edit.kind === "awaken") return edit.awakened ? null : edit;
  if (edit.patch.stellar !== true) return edit;
  const patch = { ...edit.patch };
  delete patch.stellar;
  return { ...edit, patch };
}

export function planEdit(
  collection: Collection,
  edit: ProgressEdit,
): ProgressPatch | null {
  if (edit.kind === "bulk") {
    const forms: NonNullable<ProgressPatch["forms"]> = {};
    for (const id of edit.ids) {
      const previous = progressFor(collection, id);
      if (!previous?.owned) forms[id] = { ...previous, owned: true };
    }
    return Object.keys(forms).length ? { forms } : null;
  }

  // Resolve ownership against the current local or optimistic collection at commit time.
  if (edit.kind === "points") {
    const { identityId, points: value, siblings } = edit;
    if (
      pointsFor(collection, identityId) === value ||
      (value !== undefined && !points.safeParse(value).success) ||
      !siblings.some(
        (f) =>
          f.identityId === identityId && progressFor(collection, f.id)?.owned,
      )
    )
      return null;
    return { points: { [identityId]: value } };
  }
  const old = progressFor(collection, edit.id);
  if (edit.kind === "toggle") {
    const next =
      old?.owned && old.rarity === undefined && old.stellar === undefined
        ? undefined
        : { ...old, owned: !old?.owned };
    return { forms: { [edit.id]: next } };
  }
  if (edit.kind === "awaken") {
    const next = { ...old, owned: edit.awakened || (old?.owned ?? false) };
    if (
      (!edit.awakened && old?.stellar === undefined) ||
      (edit.awakened && old?.owned && old.stellar && old.rarity === 5)
    )
      return null;
    if (edit.awakened) {
      next.stellar = true;
      next.rarity = 5;
    } else delete next.stellar;
    return { forms: { [edit.id]: next } };
  }
  if (!old?.owned) return null;
  if (
    old.stellar === true &&
    edit.patch.stellar !== false &&
    Object.hasOwn(edit.patch, "rarity") &&
    edit.patch.rarity !== 5
  )
    return null;
  const next = { ...old, ...edit.patch };
  if (edit.patch.stellar === true) next.rarity = 5;
  if (sameForm(old, next)) return null;
  if (next.rarity === undefined) delete next.rarity;
  if (next.stellar === undefined) delete next.stellar;
  return { forms: { [edit.id]: next } };
}
