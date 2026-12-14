// The aggregate document of edenforge.admin_overview() (drizzle/0016), accepted only in exactly this shape.
import { z } from "zod";

const count = z.number().int().nonnegative();
const states = z.strictObject({
  active: count,
  revoked: count,
  expired: count,
});

export const overviewSchema = z.strictObject({
  version: z.literal(1),
  generatedAt: z.iso.datetime(),
  registrations: z.discriminatedUnion("available", [
    z.strictObject({
      available: z.literal(true),
      total: count,
      today: count,
      // Null when nobody had registered by then.
      yesterday: count.nullable(),
      last7: count,
      last30: count,
      daily: z.array(z.strictObject({ day: z.iso.date(), count })).max(30),
    }),
    z.strictObject({
      available: z.literal(false),
      reason: z.literal("user-table-unavailable"),
    }),
  ]),
  cloudCollections: z.strictObject({ accounts: count }),
  teams: z.strictObject({ teams: count, accounts: count }),
  collectionLinks: states,
  teamLinks: states,
  strategyRequests: z.strictObject({
    open: count,
    closed: count,
    expired: count,
  }),
  proposals: z.strictObject({
    total: count,
    active: count,
    withdrawn: count,
    hidden: count,
  }),
  activePublicLinks: count,
  database: z.strictObject({ logicalBytes: count }),
});

export type Overview = z.infer<typeof overviewSchema>;
export type Registrations = Extract<
  Overview["registrations"],
  { available: true }
>;
