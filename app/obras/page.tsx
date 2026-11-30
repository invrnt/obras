import { Library } from "@/components/public/app/library";
import { getPublishedPlayList } from "@/lib/plays";

export const dynamic = "force-dynamic";

export default async function PlaysPage() {
  return <Library plays={await getPublishedPlayList()} />;
}
