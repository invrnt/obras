import { requireAdmin } from "@/lib/auth";
import { getAdminPlayList } from "@/lib/plays";

import { AdminDashboard } from "@/components/admin/admin-dashboard";
import { AdminShell } from "@/components/admin/admin-shell";

export const dynamic = "force-dynamic";

export default async function AdminPanelPage() {
  await requireAdmin();
  const plays = await getAdminPlayList();

  return (
    <AdminShell plays={plays}>
      <AdminDashboard plays={plays} />
    </AdminShell>
  );
}
