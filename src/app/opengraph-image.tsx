import { shareCard, shareCardSize } from "../components/brand/share-card";

export const alt =
  "EdenForge: a free, unofficial collection tracker and team builder for Another Eden";
export const size = shareCardSize;
export const contentType = "image/png";

export default function Image() {
  return shareCard(
    "Collection tracker and team builder",
    "for Another Eden · free, unofficial fan project",
  );
}
