import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { StrategyRequestsLab } from "./lab";

// Verification harness for the Strategy Requests UI foundation. It is not a product route: without
// EDENFORGE_UI_LAB=1 at request time it answers 404, so a Production deployment never serves it.
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "UI lab",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ scenario?: string; mode?: string }>;
}) {
  if (process.env.EDENFORGE_UI_LAB !== "1") notFound();
  const { scenario, mode } = await searchParams;
  return (
    <StrategyRequestsLab
      scenario={scenario ?? "detailed"}
      mode={mode === "read" ? "read" : "edit"}
    />
  );
}
