import { currentUser } from "@/lib/auth";
import { getReceipt, loadFile } from "@/lib/receipts/store";

export const dynamic = "force-dynamic";

// A dropped receipt's file, for the two logins. Tokens never reach it. It is always shown as what it is: a
// PDF or a JPEG the app saved itself.
export function GET(_req: Request, { params }: { params: { id: string } }): Response {
  if (!currentUser()) return new Response("Sign in first.", { status: 401 });
  const file = /^\d{1,9}$/.test(params.id) ? getReceipt(Number(params.id))?.file : null;
  const data = file ? loadFile(file) : null;
  if (!data) return new Response("Not found.", { status: 404 });
  return new Response(new Uint8Array(data), {
    headers: { "Content-Type": file!.endsWith(".pdf") ? "application/pdf" : "image/jpeg", "Content-Disposition": "inline", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" },
  });
}
