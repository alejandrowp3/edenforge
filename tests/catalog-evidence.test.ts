import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { checkPinnedStellarLines } from "../scripts/catalog-lib.ts";

type Entry = {
  id: string;
  field?: string;
  excerpts?: { source: string; text: string }[];
};

async function corrections(): Promise<Entry[]> {
  const manifest = JSON.parse(
    await readFile("data/catalog-manifest.v1.json", "utf8"),
  );
  return manifest.characters.corrections;
}

test("Laclair and Zeviro Stellar evidence quotes the line for that exact form", async () => {
  const entries = await corrections();
  checkPinnedStellarLines(entries);
  const line = (id: string) =>
    entries
      .find((e) => e.id === id && e.field === "stellar")
      ?.excerpts?.find(({ text }) =>
        text.startsWith("Stellar Awakening Characters:"),
      )?.text;
  assert.equal(
    line("laclair"),
    "Stellar Awakening Characters: Laclair (Minstrel)",
  );
  assert.equal(
    line("zeviro"),
    "Stellar Awakening Characters: Zeviro (Demon Reaper)",
  );
});

test("swapped Laclair and Zeviro evidence does not pass", async () => {
  const entries = structuredClone(await corrections());
  const laclair = entries.find(
    (e) => e.id === "laclair" && e.field === "stellar",
  )!;
  const zeviro = entries.find(
    (e) => e.id === "zeviro" && e.field === "stellar",
  )!;
  [laclair.excerpts, zeviro.excerpts] = [zeviro.excerpts, laclair.excerpts];
  assert.throws(() => checkPinnedStellarLines(entries), /Laclair \(Minstrel\)/);
});

test("evidence that quotes only the class mapping does not pass", async () => {
  const entries = structuredClone(await corrections());
  const zeviro = entries.find(
    (e) => e.id === "zeviro" && e.field === "stellar",
  )!;
  zeviro.excerpts = zeviro.excerpts!.filter(
    ({ text }) => !text.startsWith("Stellar Awakening Characters:"),
  );
  assert.throws(
    () => checkPinnedStellarLines(entries),
    /Zeviro \(Demon Reaper\)/,
  );
});
