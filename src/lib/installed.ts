// True only in the installed copy on the Mac mini: scripts/install-mac.sh sets CC_INSTALLED=1 in the
// app's launchd job and nowhere else. Tests, check-all.sh and build sessions never have it, so the
// parts that reach outside the app (the outage-alert call, the EZ Binder connector, Pause, starting
// the updater) stay stubbed there. The other live switches (CC_LIVE_AI, CC_LIVE_FEEDS) are separate.
export function isInstalled(): boolean {
  return process.env.CC_INSTALLED === "1";
}
