import { sql } from "drizzle-orm";

export const sharingCapability = 3;
export const strategyCapability = 4;

export function isBridgeCapability(value: unknown): value is 3 | 4 {
  return value === sharingCapability || value === strategyCapability;
}

// Capability 3 ignores this transaction-local offer. Capability 4 requires it.
export const bridgeRuntime = sql`set local edenforge.runtime_capability = '4'`;
