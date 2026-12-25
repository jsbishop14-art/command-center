import { redirect } from "next/navigation";
import GiveButton from "@/components/personal/GiveButton";
import ListsScreen from "@/components/personal/ListsScreen";
import { featureOn } from "@/lib/assistant/features";
import { currentUser } from "@/lib/auth";
import { sharedLists } from "@/lib/personal/lists";

export const dynamic = "force-dynamic";

export default function ListsPage({ searchParams }: { searchParams: { l?: string } }) {
  const user = currentUser();
  if (!user) redirect("/signin");
  if (!featureOn("shared_lists")) redirect("/home");
  const lists = sharedLists();
  return <ListsScreen initial={lists} first={searchParams.l ? Number(searchParams.l) : null} give={Object.fromEntries(lists.map((l) => [l.id, <GiveButton key={l.id} kind="list" id={l.id} viewer={user.role} />]))} />;
}
