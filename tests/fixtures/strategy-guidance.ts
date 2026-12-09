import { limits } from "../../src/features/strategy-requests/limits.ts";
import type {
  ActorOption,
  Phase,
} from "../../src/features/strategy-requests/guidance/operations.ts";

/** Synthetic data only: invented names, no catalog content. */
export const slots: ActorOption[] = [
  { slot: 0, name: "Vanguard Alpha" },
  { slot: 1, name: "Vanguard Beta" },
  { slot: 2, name: "Vanguard Gamma" },
  { slot: 3, name: "Vanguard Delta" },
  { slot: 4, name: "Reserve Epsilon" },
  { slot: 5, empty: true },
];

export const shortRecommendation: Phase[] = [
  {
    title: "Quick plan",
    steps: [
      {
        text: "Open with a buff, then attack with the whole front line.",
        actors: [0, 1],
      },
    ],
  },
];

export const detailedStrategy: Phase[] = [
  {
    title: "Opening",
    steps: [
      {
        turn: 1,
        text: "Raise the party's defense before the boss acts.",
        actors: [2],
      },
      {
        turn: 1,
        text: "Apply the break effect on the first target.",
        actors: [0, 1],
      },
      { turn: 2, text: "Hold the gauge for the next phase.", actors: [3, 4] },
    ],
  },
  {
    title: "Transition",
    steps: [
      {
        turn: 3,
        text: "Use Another Force to chain after the boss phase change.",
        anotherForce: true,
        actors: [0],
      },
      { turn: 3, text: "Follow with the finisher.", actors: [1, 2, 3] },
      { text: "No fixed turn: adapt to the boss pattern.", actors: [5] },
      { turn: 3, text: "Turn 3 again, after a different step: a new group." },
    ],
  },
  { title: "Enrage", steps: [] },
];

const jp =
  "第二フェーズでは全体攻撃が来るので、先に防御バフを重ねてからブレイクを狙います。長い説明文でも折り返して表示されることを確認します。";
const en =
  "Supercalifragilisticexpialidocious-unbreakable-sequence-without-spaces-to-test-wrapping-of-extremely-long-tokens-in-narrow-layouts. ";
export const longContent: Phase[] = [
  {
    title: "非常に長いフェーズ名をここに書いて折り返しを確認する(六十文字まで)",
    steps: [
      {
        turn: 12,
        text: (jp + en).repeat(2).slice(0, limits.stepText),
        actors: [0, 1, 2, 3, 4, 5],
        anotherForce: true,
      },
      { text: en.repeat(3).slice(0, limits.stepText) },
    ],
  },
];

export const maximumStrategy: Phase[] = Array.from(
  { length: limits.phases },
  (_, p) => ({
    title: `Phase ${p + 1} ${"X".repeat(limits.phaseTitle - 10)}`,
    steps: Array.from(
      {
        length:
          p === limits.phases - 1
            ? limits.stepsTotal - 7 * (limits.phases - 1)
            : 7,
      },
      (_, s) => ({
        turn: 1 + Math.floor(s / 2),
        text: `Step ${s + 1} of phase ${p + 1}. ${jp}`.slice(
          0,
          limits.stepText,
        ),
        actors: [s % 6],
        ...(s % 4 === 0 ? { anotherForce: true } : {}),
      }),
    ),
  }),
);

export const emptyOptionals: Phase[] = [
  {
    steps: [
      { anotherForce: true },
      { actors: [5] },
      { turn: 4, text: "Only a turn and text." },
    ],
  },
  { steps: [] },
];
