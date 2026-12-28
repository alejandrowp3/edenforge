import { shareCard, shareCardSize } from "../../components/brand/share-card";

export const alt =
  "A player is asking for help with their team in Another Eden, on EdenForge";
export const size = shareCardSize;
export const contentType = "image/png";

// The same for every request: the link's key stays in the fragment, so the server cannot know which one it is.
export default function Image() {
  return shareCard(
    "A player is asking for help with their team",
    "See their characters and propose a team · Another Eden",
  );
}
