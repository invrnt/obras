import { Library } from "@/components/public/app/library";
import { PlayApp } from "@/components/public/app/play-app";
import { getActivePublicPlay, getPublishedPlayList } from "@/lib/plays";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const activePlay = await getActivePublicPlay();

  if (activePlay) {
    return <PlayApp key={activePlay.id} initialPlay={activePlay} />;
  }

  return <Library plays={await getPublishedPlayList()} />;
}
