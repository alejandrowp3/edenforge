import { notFound } from "next/navigation";
import { AdminDashboard } from "../../features/admin/dashboard";
import { fixtures } from "../../features/admin/fixtures";

// Development only: every state of the administration view from invented figures. It reaches no database, session or
// provider, and a production build answers 404.
export default async function AdminPreview({
  searchParams,
}: {
  searchParams: Promise<{ state?: string }>;
}) {
  if (process.env.NODE_ENV !== "development") notFound();
  const { state = "loaded" } = await searchParams;
  if (state === "loading")
    return <AdminDashboard overview={fixtures.loaded} loading />;
  if (state === "error") return <AdminDashboard overview={null} />;
  if (!Object.hasOwn(fixtures, state)) notFound();
  return <AdminDashboard overview={fixtures[state as keyof typeof fixtures]} />;
}
