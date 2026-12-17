// Facts for the Sources and Credits page, read from the published catalog at build time so the page cannot drift
// from the data. Imported by the static page and its test only, so none of this reaches the browser bundle.
import manifest from "../../../data/catalog-manifest.v1.json" with { type: "json" };
import sidekickFile from "../../../data/sidekicks.candidates.v1.json" with { type: "json" };
import catalog from "../../../public/data/characters.v1.json" with { type: "json" };

export type CreditSource = {
  name: string;
  href: string;
  /** Hosts the catalog records cite for this source. A test fails when a cited host is listed nowhere. */
  hosts: string[];
  note: string;
};

export const officialSources: CreditSource[] = [
  {
    name: "In-game notices",
    href: "https://news-ap.another-eden.games/asset/notice_v2/view/899?language=en",
    hosts: ["news-ap.another-eden.games", "api-us.another-eden.games"],
    note: "version, encounter and Stellar Awakening notices",
  },
  {
    name: "Official Global site",
    href: "https://en.another-eden.jp/",
    hosts: ["en.another-eden.jp"],
    note: "character and crossover pages",
  },
  {
    name: "Steam announcements",
    href: "https://store.steampowered.com/news/app/1252600",
    hosts: [
      "store.steampowered.com",
      "steamcommunity.com",
      "steamstore-a.akamaihd.net",
    ],
    note: "releases and English names",
  },
  {
    name: "Publisher press releases",
    href: "https://www.gamespress.com/",
    hosts: ["www.gamespress.com"],
    note: "published through Games Press",
  },
  {
    name: "App Store listing",
    href: "https://apps.apple.com/us/app/another-eden/id1439565347",
    hosts: ["apps.apple.com"],
    note: "the game's listing",
  },
];

export const communitySources: CreditSource[] = [
  {
    name: "Gacha.gg",
    href: "https://www.gacha.gg/another-eden/characters",
    hosts: ["www.gacha.gg"],
    note: "character attributes and star ranks",
  },
  {
    name: "Another Eden Wiki (English)",
    href: "https://anothereden.wiki/",
    hosts: ["anothereden.wiki"],
    note: "Grasta, weapon and armor names and numbers, read from its data tables. The wiki's text is licensed CC BY-SA 4.0; EdenForge copies facts only, no descriptions or images, and marks every entry as reported, not checked in the game",
  },
  {
    name: "Altema",
    href: "https://altema.jp/anaden/charalist-2",
    hosts: ["altema.jp"],
    note: "Japanese character, equipment and personality references",
  },
  {
    name: "Another Eden game-info wiki (Japanese)",
    href: "https://anothereden.game-info.wiki/",
    hosts: ["anothereden.game-info.wiki"],
    note: "community cross-checks",
  },
  {
    name: "Gorilla Wiki",
    href: "https://anaden.gorillawiki.jp/",
    hosts: ["anaden.gorillawiki.jp"],
    note: "Japanese community reference",
  },
  {
    name: "DB Games",
    href: "https://dbgames.info/anothereden/",
    hosts: ["dbgames.info"],
    note: "character reference",
  },
  {
    name: "Anaden Style",
    href: "https://anaden-style.com/another-eden/update/",
    hosts: ["anaden-style.com"],
    note: "Japanese update history",
  },
  {
    name: "Gamer",
    href: "https://www.gamer.ne.jp/",
    hosts: ["www.gamer.ne.jp"],
    note: "Japanese games news",
  },
  {
    name: "Another Tier",
    href: "https://anothertier.com/",
    hosts: ["anothertier.com"],
    note: "community character database, also the source of the portraits",
  },
  {
    name: "Player videos, discussions and post mirrors",
    href: "https://www.reddit.com/r/AnotherEdenGlobal/",
    hosts: ["www.youtube.com", "www.reddit.com", "www.sotwe.com"],
    note: "YouTube, Reddit and Sotwe references, mostly for Sidekicks",
  },
];

/** Every address the published catalog records give as a source. Portrait sources are credited separately. */
export function citedSources(): string[] {
  const { additions, corrections, unresolved } = manifest.characters;
  return [
    ...catalog.provenance,
    ...[...additions, ...corrections, ...unresolved].flatMap(
      (entry) => entry.sources,
    ),
    ...sidekickFile.sidekicks.flatMap((form) => form.sources),
  ];
}

export function creditFacts() {
  const forms: { identityId: string; stellar?: boolean }[] = catalog.forms;
  const fields: { id: string; field?: string; checked?: string }[] =
    manifest.characters.corrections;
  const stellar = new Set(
    forms.flatMap((form) => (form.stellar === true ? [form] : [])),
  );
  return {
    gameVersion: manifest.reviewedThrough,
    catalogReviewed: manifest.reviewDate,
    latestCheck: [
      manifest.reviewDate,
      ...fields.flatMap((entry) => (entry.checked ? [entry.checked] : [])),
    ]
      .sort()
      .at(-1)!,
    forms: forms.length,
    characters: new Set(forms.map((form) => form.identityId)).size,
    sidekicks: sidekickFile.sidekicks.length,
    stellarOffered: stellar.size,
    stellarQuoted: fields.filter((entry) => entry.field === "stellar").length,
    stellarUnknown: forms.filter((form) => form.stellar === undefined).length,
  };
}

export const longDate = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(iso));
