import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

export type PackageManager = "pnpm" | "bun" | "yarn" | "npm";

const lockfiles: [string, PackageManager][] = [
  ["pnpm-lock.yaml", "pnpm"],
  ["bun.lock", "bun"],
  ["bun.lockb", "bun"],
  ["yarn.lock", "yarn"],
  ["package-lock.json", "npm"],
];

const findUp = (cwd: string, test: (dir: string) => boolean) => {
  let dir = cwd;
  while (true) {
    if (test(dir)) return dir;
    const parent = dirname(dir);
    if (existsSync(join(dir, ".git")) || parent === dir) return null;
    dir = parent;
  }
};

export const detectPackageManager = (cwd: string): PackageManager => {
  const found = findUp(cwd, (dir) =>
    lockfiles.some(([file]) => existsSync(join(dir, file))),
  );
  if (!found) return "npm";
  return (
    lockfiles.find(([file]) => existsSync(join(found, file)))?.[1] ?? "npm"
  );
};

export const findBin = (cwd: string, name: string) => {
  const found = findUp(cwd, (dir) =>
    existsSync(join(dir, "node_modules", ".bin", name)),
  );
  return found ? join(found, "node_modules", ".bin", name) : null;
};

export const readScripts = (cwd: string): Record<string, string> => {
  try {
    const pkg = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8"));
    return pkg.scripts ?? {};
  } catch {
    return {};
  }
};

export const describeProject = (cwd: string): string[] => {
  let pkg: {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  try {
    pkg = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8"));
  } catch {
    return ["There is no package.json in this folder."];
  }
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  if (!deps.next) return ["This folder is not a Next.js app."];

  const appDir = ["app", "src/app"].find((dir) => existsSync(join(cwd, dir)));
  const pagesDir = ["pages", "src/pages"].find((dir) =>
    existsSync(join(cwd, dir)),
  );
  const router = appDir
    ? `App Router in ${appDir}/`
    : pagesDir
      ? `Pages Router in ${pagesDir}/`
      : "no app/ or pages/ folder yet";
  const typescript = existsSync(join(cwd, "tsconfig.json"))
    ? "TypeScript"
    : "JavaScript";

  const linkFile = join(cwd, ".sprat.json");
  const link = existsSync(linkFile)
    ? `.sprat.json links this app to: ${readFileSync(linkFile, "utf8").trim()}`
    : "No .sprat.json yet: no provider project is linked to this app.";

  return [
    `Next.js ${deps.next}, ${router}, ${typescript}, ${detectPackageManager(cwd)}.`,
    link,
    `Installed: ${Object.keys(deps).sort().join(", ")}.`,
  ];
};
