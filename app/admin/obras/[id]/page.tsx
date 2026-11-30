import { notFound } from "next/navigation";

import { AdminShell } from "@/components/admin/admin-shell";
import { PlayEditor } from "@/components/admin/play-editor";
import { requireAdmin } from "@/lib/auth";
import { getAdminPlayById, getAdminPlayList } from "@/lib/plays";

export const dynamic = "force-dynamic";

type AdminPlayPageProps = {
  params: Promise<{
    id: string;
  }>;
};

export default async function AdminPlayPage({ params }: AdminPlayPageProps) {
  await requireAdmin();
  const { id } = await params;
  const [play, plays] = await Promise.all([getAdminPlayById(id), getAdminPlayList()]);

  if (!play) {
    notFound();
  }

  return (
    <AdminShell plays={plays} currentPlayId={play.id}>
      <PlayEditor play={play} />
    </AdminShell>
  );
}
