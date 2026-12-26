import { redirect } from "next/navigation";
import ProjectsGrid from "@/components/home/ProjectsGrid";
import { currentUser } from "@/lib/auth";
import { buildProjects } from "@/lib/deals/projects";
import { punchCounts } from "@/lib/jobs/punch";
import { getBoard } from "@/lib/prefs";

export const dynamic = "force-dynamic";

// Jobs and projects: the grid that was on Home until CC20, for the chosen board.
export default function ProjectsPage() {
  const user = currentUser();
  if (!user) redirect("/signin");
  return (
    <>
      <h1>Jobs and projects</h1>
      <ProjectsGrid cards={buildProjects(getBoard(user.id, user.role))} punch={Object.fromEntries(punchCounts().map((j) => [j.name.toLowerCase(), j.open]))} />
    </>
  );
}
