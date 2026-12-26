import fs from "node:fs";
import path from "node:path";

// Which build this server is running, read once. The updater puts a new build in place and then restarts.
const read = (): string => {
  try {
    return fs.readFileSync(path.join(process.cwd(), process.env.CC_DIST_DIR || ".next", "BUILD_ID"), "utf8").trim();
  } catch {
    return "dev";
  }
};
export const VERSION = read();
