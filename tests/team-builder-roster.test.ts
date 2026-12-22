import assert from "node:assert/strict";
import { test } from "node:test";
import { formSchema, type Form } from "../src/features/catalog/schema.ts";
import {
  firstToPlace,
  matchKind,
  searchRoster,
  searchTerms,
  type Group,
} from "../src/features/team-builder/roster-search.ts";

const form = (
  id: string,
  name: string,
  extra: Partial<Record<keyof Form, unknown>> = {},
) =>
  formSchema.parse({
    id,
    identityId: id,
    sourceId: id,
    style: "NS",
    name,
    elements: ["fire"],
    weapon: "sword",
    lightShadow: "light",
    ...extra,
  });
const aldo = form("aldo", "Aldo");
const aldoAs = form("aldo-as", "Aldo", { identityId: "aldo", style: "AS" });
const akane = form("akane-ac", "Akane", {
  alias: "Blooming Blade",
  style: "AC",
  elements: ["earth"],
  weapon: "katana",
  lightShadow: "shadow",
});
const firella = form("firella", "Firella", {
  elements: ["none"],
  weapon: "ax",
});
const retainer = form("vares", "Azure Retainer", { elements: ["water"] });
const moonlight = form("hismena-ac", "Hismena", {
  alias: "Moonlight Flower",
  style: "AC",
  elements: ["water"],
  lightShadow: "shadow",
});
const groups: Group[] = [
  { id: "akane-ac", forms: [akane], head: akane },
  { id: "aldo", forms: [aldo, aldoAs], head: aldo },
  { id: "firella", forms: [firella], head: firella },
  { id: "vares", forms: [retainer], head: retainer },
];
const ids = (query: string, accepts: (form: Form) => boolean = () => true) =>
  searchRoster(groups, searchTerms(query), accepts).flatMap((group) =>
    group.forms.map(({ id }) => id),
  );

test("the roster understands names, elements, weapons, styles and Light or Shadow", () => {
  assert.deepEqual(ids("blooming"), ["akane-ac"]);
  assert.deepEqual(ids("Katana"), ["akane-ac"]);
  assert.deepEqual(ids("shadow"), ["akane-ac"]);
  assert.deepEqual(ids("another style"), ["aldo-as"]);
  assert.deepEqual(ids("water"), ["vares"]);
  assert.deepEqual(ids("axe"), ["firella"]);
  assert.deepEqual(ids("non-elemental"), ["firella"]);
  // Words combine, in any order and across kinds.
  assert.deepEqual(ids("sword aldo another"), ["aldo-as"]);
  assert.deepEqual(ids("fire katana"), []);
  // The stable identity still finds a character shown under another name.
  assert.deepEqual(ids("vares"), ["vares"]);
  // Roles are not catalog facts, so they match nobody.
  assert.deepEqual(ids("healer"), []);
  assert.equal(ids("").length, 5);
});

test("a name match comes before forms that only share the element, so Enter picks the name", () => {
  assert.deepEqual(ids("fire"), ["firella", "aldo", "aldo-as"]);
  assert.equal(matchKind(firella, ["fire"]), "name");
  assert.equal(matchKind(aldo, ["fire"]), "trait");
  assert.equal(matchKind(akane, ["fire"]), null);
});

test("a word inside a name comes after what it describes", () => {
  const found = searchRoster(
    [{ id: "hismena-ac", forms: [moonlight], head: moonlight }, ...groups],
    searchTerms("light"),
    () => true,
  );
  assert.equal(found[0].head.lightShadow, "light");
  assert.equal(found.at(-1)?.id, "hismena-ac");
  assert.equal(matchKind(moonlight, ["light"]), "inside");
  assert.equal(matchKind(moonlight, ["moon"]), "name");
});

test("Enter never moves someone who already plays, so repeating a search fills the next position", () => {
  const party = (seats: [Form, number][]) => ({
    byForm: new Map(seats.map(([item, seat]) => [item.id, seat])),
    byIdentity: new Map(seats.map(([item, seat]) => [item.identityId, seat])),
  });
  const swords = searchRoster(groups, searchTerms("sword"), () => true);
  assert.equal(firstToPlace(swords, ["sword"], party([]), 0)?.id, "aldo");
  // Aldo plays: neither his form nor his other style is offered to Enter.
  assert.equal(
    firstToPlace(swords, ["sword"], party([[aldo, 0]]), 1)?.id,
    "vares",
  );
  assert.equal(
    firstToPlace(
      swords,
      ["sword"],
      party([
        [aldo, 0],
        [retainer, 1],
      ]),
      2,
    ),
    undefined,
  );
  // Replacing Aldo offers his other style, never the form that is already there.
  assert.equal(
    firstToPlace(swords, ["sword"], party([[aldo, 0]]), 0)?.id,
    "aldo-as",
  );
});

test("a search that names someone who already plays picks nobody else", () => {
  const people = [
    form("kid", "Kid"),
    form("lokido", "Lokido"),
    form("may", "May"),
    form("mayu", "Mayu"),
    form("toova", "Toova", { alias: "Violet Lancer", weapon: "lance" }),
    form("violet", "Violet"),
    form("lancer", "Rufus", { weapon: "lance" }),
  ].map((item) => ({ id: item.identityId, forms: [item], head: item }));
  const enter = (query: string, ...playing: string[]) => {
    const seats = new Map(playing.map((id, seat) => [id, seat]));
    const found = searchRoster(people, searchTerms(query), () => true);
    return firstToPlace(
      found,
      searchTerms(query),
      { byForm: seats, byIdentity: seats },
      5,
    )?.id;
  };
  assert.equal(enter("kid"), "kid");
  assert.equal(enter("kid", "kid"), undefined);
  assert.equal(enter("ki", "kid"), undefined);
  assert.equal(enter("may", "may"), undefined);
  assert.equal(enter("ma", "may"), "mayu");
  assert.equal(enter("violet"), "violet");
  // The start of a title is still a description others can answer.
  assert.equal(enter("lance"), "toova");
  assert.equal(enter("lance", "toova"), "lancer");
});

test("ownership and filters narrow a group to its matching forms", () => {
  assert.deepEqual(
    ids("aldo", ({ style }) => style === "AS"),
    ["aldo-as"],
  );
});
