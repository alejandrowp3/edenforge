# Equipment pilot: how to add a record

The pilot file is `data/equipment.pilot.v1.json`. It starts empty on purpose. Every value in it must come from something a person checked, not from an assistant's memory. The schema is `src/features/catalog/equipment.ts`.

## Rules

- **Omitted means unknown.** Leave a field out when you did not check it. `false`, `[]` and `0` are claims and need evidence.
- **Every record has at least one `evidence` entry.** Use `kind: "client"` for something seen in the Global game client (no URL, but a note and the game version are required), `official` for a WFS page, `community` for any other page (a URL is required for both).
- **`verified`** needs a `client` or `official` entry. A record backed only by a community page is `reported`.
- **Write short text in your own words.** No pasted page text, no skill prose, no images.
- **IDs** are lowercase letters, digits and hyphens, up to 80 characters, and never change once published.
- A Manifest weapon sets `formId` to a character form ID from `public/data/characters.v1.json`, and `manifest` to `manifest` or `true-manifest`. A test checks that the form exists.

## Example (invented, not a real item)

```json
{
  "id": "example-grasta",
  "name": "Example Grasta",
  "verification": "verified",
  "evidence": [
    {
      "kind": "client",
      "observedOn": "2026-12-16",
      "gameVersion": "3.18.0",
      "note": "Which screen, what was seen"
    }
  ],
  "category": "attack",
  "tier": 1,
  "stats": [{ "stat": "example-stat", "value": 1 }],
  "restrictions": { "weapons": ["staff"] }
}
```

After editing, run `pnpm test`. Nothing here is published until the pilot's coverage is agreed.
