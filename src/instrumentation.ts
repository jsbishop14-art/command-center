// Next runs this once when the server starts. It starts the Assistant's timer, which does nothing
// while the Assistant's switches are off (CC13 spec section 4).
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NEXT_PHASE !== "phase-production-build") {
    const { startTicker } = await import("@/lib/assistant/ticker");
    startTicker();
  }
}
