/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // The build output directory. Defaults to .next for `next start` and ordinary builds. The Mac
  // mini updater builds the new version into a staging dir (CC_DIST_DIR=.next-staging) so it never
  // replaces the .next being served, then switches and restarts (CC11 spec §1, updater).
  distDir: process.env.CC_DIST_DIR || ".next",
  // A staged build must not type check what the last build left in .next: a screen removed since then is still
  // listed there, and the build fails (the update of 2026-12-26). It has its own list of files instead.
  ...(process.env.CC_DIST_DIR === ".next-staging" ? { typescript: { tsconfigPath: "tsconfig.staging.json" } } : {}),
  // The installed app's own files (CC21): asked for again each time, so an update is never held back by a kept copy.
  headers: async () => ["/sw.js", "/app.webmanifest"].map((source) => ({ source, headers: [{ key: "Cache-Control", value: "no-cache" }] })),
  // better-sqlite3 is a native module; keep it external to the server bundle.
  experimental: {
    serverComponentsExternalPackages: ["better-sqlite3"],
    // Runs src/instrumentation.ts when the server starts (the Assistant's timer, CC13).
    instrumentationHook: true,
    // Photos and PDFs of receipts, and statements, are dropped on a screen (CC16). Ten at most at a time.
    serverActions: { bodySizeLimit: "30mb" },
  },
};

export default nextConfig;
