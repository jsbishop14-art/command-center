import { currentUser } from "@/lib/auth";
import { listMonths, summaryCsv } from "@/lib/audit/store";

export const dynamic = "force-dynamic";

// The month's audit as a file, for the two logins. Tokens never reach it.
export function GET(_req: Request, { params }: { params: { month: string } }): Response {
  if (!currentUser()) return new Response("Sign in first.", { status: 401 });
  if (!listMonths().some((m) => m.month === params.month)) return new Response("Not found.", { status: 404 });
  return new Response(summaryCsv(params.month), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="statement_audit_${params.month.replace("-", "_")}.csv"`, "Cache-Control": "private, no-store" },
  });
}
