import { z } from "zod";
import { stableId, rarity } from "../catalog/schema.ts";
import { publicTeamSchema } from "../team-sharing/projection.ts";
import { limits, requestDurationDays } from "./limits.ts";
import { videosSchema } from "./video.ts";
import { hasInvalidText } from "./text.ts";

export const strategyErrorCodes = [
  "request-unavailable",
  "request-closed",
  "snapshot-stale",
  "proposal-conflict",
  "quota-exceeded",
  "limit-reached",
  "command-conflict",
  "command-expired",
  "request-exists",
  "revision-conflict",
  "expiry-required",
  "not-accepting",
  "invalid-input",
  "payload-too-large",
  "video-invalid",
] as const;
export type StrategyErrorCode = (typeof strategyErrorCodes)[number];

function checkPayload(value: unknown, ctx: z.RefinementCtx, max: number) {
  if (hasInvalidText(value))
    ctx.addIssue({ code: "custom", message: "Invalid text encoding." });
  if (new TextEncoder().encode(JSON.stringify(value)).byteLength > max)
    ctx.addIssue({ code: "custom", message: "Payload too large." });
}
const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !hasInvalidText(value), "Invalid text encoding.");
export const disclosureSchema = z.strictObject({
  stellar: z.boolean(),
  rarity: z.boolean(),
  points: z.boolean(),
});
const snapshotFormSchema = z.strictObject({
  formId: stableId,
  awakened: z.boolean().nullable(),
  rarity: rarity.nullable(),
  points: z.number().int().min(0).max(255).nullable(),
});
/** Which characters the requester accepts in a proposal: only the ones they shared, or any. */
export const charactersSchema = z.enum(["owned", "any"]);
export const snapshotSchema = z
  .strictObject({
    version: z.literal(1),
    disclosure: disclosureSchema,
    forms: z.array(snapshotFormSchema).max(limits.snapshotForms),
    /** The team the requester uses now, exactly as Team Sharing would publish it. */
    team: publicTeamSchema.optional(),
    /** Absent on requests made before the requester could choose. */
    characters: charactersSchema.optional(),
  })
  .superRefine((value, ctx) => {
    checkPayload(value, ctx, limits.snapshotBytes);
    const seen = new Set<string>();
    for (const [i, form] of value.forms.entries()) {
      if (seen.has(form.formId))
        ctx.addIssue({
          code: "custom",
          message: "Duplicate form.",
          path: ["forms", i, "formId"],
        });
      seen.add(form.formId);
      for (const [flag, field] of [
        ["stellar", "awakened"],
        ["rarity", "rarity"],
        ["points", "points"],
      ] as const)
        if (!value.disclosure[flag] && form[field] !== null)
          ctx.addIssue({
            code: "custom",
            message: "Undisclosed value must be null.",
            path: ["forms", i, field],
          });
    }
  });
export type StrategySnapshot = z.infer<typeof snapshotSchema>;
export type RequestedCharacters = z.infer<typeof charactersSchema>;
/** The fields an owner may edit after creation; the snapshot is refreshed, never edited. */
export const requestMetadataSchema = z.strictObject({
  title: text(limits.title),
  description: text(limits.description),
  constraints: z
    .array(text(limits.constraint))
    .max(limits.constraints)
    .optional(),
  videos: videosSchema.optional(),
  /** Whether people without an account may send a team. Left out, nothing changes (and a new request takes them). */
  acceptGuests: z.boolean().optional(),
});
export const requestInputSchema = requestMetadataSchema
  .extend({
    expiresInDays: z.union([
      z.literal(requestDurationDays[0]),
      z.literal(requestDurationDays[1]),
      z.literal(requestDurationDays[2]),
    ]),
    disclosure: disclosureSchema,
    source: z.enum(["cloud", "guest-published"]),
  })
  .superRefine((v, c) => checkPayload(v, c, limits.requestBytes));
const actorSchema = z.number().int().min(0).max(5);
export const stepSchema = z
  .strictObject({
    text: text(limits.stepText).optional(),
    turn: z.number().int().min(1).max(limits.turn).optional(),
    actors: z.array(actorSchema).max(limits.actors).optional(),
    anotherForce: z.boolean().optional(),
  })
  .superRefine((step, ctx) => {
    if (step.actors && new Set(step.actors).size !== step.actors.length)
      ctx.addIssue({
        code: "custom",
        message: "Duplicate actor slots.",
        path: ["actors"],
      });
    if (!step.text && !step.actors?.length && step.anotherForce !== true)
      ctx.addIssue({ code: "custom", message: "Empty step." });
  });
export const phaseSchema = z.strictObject({
  title: text(limits.phaseTitle).optional(),
  steps: z.array(stepSchema).max(limits.stepsPerPhase),
});
export const proposalEnvelopeSchema = z
  .strictObject({
    version: z.literal(1),
    team: publicTeamSchema,
    guidance: z
      .strictObject({ phases: z.array(phaseSchema).max(limits.phases) })
      .optional(),
    videos: videosSchema.optional(),
  })
  .superRefine((value, ctx) => {
    checkPayload(value, ctx, limits.proposalBytes);
    if (
      (value.guidance?.phases.reduce((n, p) => n + p.steps.length, 0) ?? 0) >
      limits.stepsTotal
    )
      ctx.addIssue({
        code: "custom",
        message: "Too many steps.",
        path: ["guidance", "phases"],
      });
  });
export type ProposalEnvelope = z.infer<typeof proposalEnvelopeSchema>;

/** Readers can hide a future envelope without interpreting it as a supported version. */
export function readProposalEnvelope(
  input: unknown,
):
  | { status: "supported"; value: ProposalEnvelope }
  | { status: "unsupported-version" }
  | { status: "invalid"; code: "invalid-input" } {
  if (input && typeof input === "object" && !Array.isArray(input)) {
    const version = (input as Record<string, unknown>).version;
    if (typeof version === "number" && Number.isInteger(version) && version > 1)
      return { status: "unsupported-version" };
  }
  const parsed = proposalEnvelopeSchema.safeParse(input);
  return parsed.success
    ? { status: "supported", value: parsed.data }
    : { status: "invalid", code: "invalid-input" };
}

/** Preserve relative order; an empty draft step is omitted before strict validation. */
export function normalizeProposalDraft(input: unknown): unknown {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const draft = input as Record<string, unknown>;
  const guidance = draft.guidance;
  if (!guidance || typeof guidance !== "object" || Array.isArray(guidance))
    return input;
  const g = guidance as Record<string, unknown>;
  if (!Array.isArray(g.phases)) return input;
  return {
    ...draft,
    guidance: {
      ...g,
      phases: g.phases.map((p: unknown) => {
        if (!p || typeof p !== "object" || Array.isArray(p)) return p;
        const phase = p as Record<string, unknown>;
        if (!Array.isArray(phase.steps)) return p;
        return {
          ...phase,
          steps: phase.steps
            .filter((step: unknown) => {
              if (!step || typeof step !== "object" || Array.isArray(step))
                return true;
              const v = step as Record<string, unknown>;
              // Keep malformed and unknown fields so strict validation can reject them.
              if (
                Object.keys(v).some(
                  (k) =>
                    !["text", "turn", "actors", "anotherForce"].includes(k),
                )
              )
                return true;
              return (
                !(
                  (typeof v.text === "string" && v.text.trim() === "") ||
                  v.text === undefined
                ) ||
                (Array.isArray(v.actors) && v.actors.length > 0) ||
                v.anotherForce === true ||
                (v.actors !== undefined && !Array.isArray(v.actors)) ||
                (v.anotherForce !== undefined &&
                  typeof v.anotherForce !== "boolean") ||
                (v.turn !== undefined &&
                  (typeof v.turn !== "number" ||
                    !Number.isInteger(v.turn) ||
                    v.turn < 1 ||
                    v.turn > limits.turn))
              );
            })
            .map((step: unknown) => {
              if (!step || typeof step !== "object" || Array.isArray(step))
                return step;
              const v = step as Record<string, unknown>;
              if (typeof v.text === "string" && !v.text.trim()) {
                const { text: _text, ...rest } = v;
                void _text;
                return rest;
              }
              return v;
            }),
        };
      }),
    },
  };
}
