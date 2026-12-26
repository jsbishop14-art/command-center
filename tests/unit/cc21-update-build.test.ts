// The 3:00 AM update of 2026-12-26 failed: a screen had been removed, the build being served still listed it in
// .next/types, and the staged build type checked that list too. A staged build now has its own list of files.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { STAGING_DIR } from "../../scripts/updater/build";

const REPO = path.resolve(__dirname, "../..");
let dir = "";

const put = (file: string) => {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), "export {};\n");
};

// The files a build type checks when it reads this settings file.
const checked = (config: string): string[] => {
  const { config: json } = ts.readConfigFile(path.join(dir, config), ts.sys.readFile);
  return ts.parseJsonConfigFileContent(json, ts.sys, dir).fileNames.map((f) => path.relative(dir, f)).sort();
};

const tsconfigFor = (distDir: string | undefined): string => {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.CC_DIST_DIR;
  if (distDir) env.CC_DIST_DIR = distDir;
  const say = "import('./next.config.mjs').then((m) => console.log(m.default.typescript?.tsconfigPath ?? 'tsconfig.json'))";
  return execFileSync(process.execPath, ["-e", say], { cwd: REPO, env, encoding: "utf8" }).trim();
};

describe("an update that removes a screen", () => {
  beforeEach(() => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cc-update-build-")));
    for (const f of ["tsconfig.json", "tsconfig.staging.json"]) fs.copyFileSync(path.join(REPO, f), path.join(dir, f));
    put("src/app/home/page.tsx");
    put(".next/types/app/removed/page.ts");
    put(`${STAGING_DIR}/types/app/home/page.ts`);
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("the staged build checks the app and its own list, never the one being served", () => {
    expect(checked(tsconfigFor(STAGING_DIR))).toEqual([`${STAGING_DIR}/types/app/home/page.ts`, "src/app/home/page.tsx"]);
  });

  it("control: an ordinary build reads the list in .next, which is what broke the update", () => {
    expect(checked(tsconfigFor(undefined))).toContain(".next/types/app/removed/page.ts");
  });
});
