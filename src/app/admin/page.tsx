import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { AdminDashboard } from "../../features/admin/dashboard";
import { loadAdminOverview } from "../../server/admin/overview";

export const dynamic = "force-dynamic";

// The administration layout is rendered here, not in a layout.tsx: a layout would wrap the 404 of a visitor who has
// no authority. For the same reason there is no loading.tsx (it would stream a 200 before the check) and no metadata.
export default async function AdminPage() {
  await connection();
  const access = await loadAdminOverview(await headers());
  if (!access) notFound();
  return <AdminDashboard overview={access.overview} />;
}
