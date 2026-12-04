import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const fullSha = /^[0-9a-f]{40}$/;
const maintenance = new Set([
  ".gitignore", "LICENSE", "README.md", "package.json", "package-lock.json",
  "scripts/check.mjs", "scripts/transfer-status.mjs",
  "scripts/pages-intent.mjs", "scripts/pages-intent.test.mjs"
]);

export function classifyPaths(paths) {
  let deploy = false;
  for (const path of paths) {
    if (!path || /[\x00-\x1f\x7f\\]/.test(path) || path.split("/").some((part) => !part || part === "." || part === "..")) {
      throw new Error("Invalid changed-path evidence");
    }
    if (maintenance.has(path) || path.startsWith(".github/") || path.startsWith("docs/")) continue;
    if (/^[^/]+\.html$/.test(path) || path.startsWith("partials/") || path.startsWith("src/") || path === "vite.config.js") {
      deploy = true;
      continue;
    }
    throw new Error("Unclassified publication input; use reviewed manual main dispatch");
  }
  return deploy;
}

export function publicationIntent({ event, ref, before, after, cwd = process.cwd() }) {
  if (ref !== "refs/heads/main" || !fullSha.test(after ?? "")) throw new Error("Expected exact main commit");
  const git = (args, encoding = "utf8") => execFileSync("git", args, {
    cwd, encoding, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 8 * 1024 * 1024
  });
  if (git(["rev-parse", "HEAD"]).trim() !== after) throw new Error("Checkout does not match event commit");
  if (event === "workflow_dispatch") return true;
  if (event !== "push" || !fullSha.test(before ?? "") || /^0+$/.test(before)) throw new Error("Missing trusted previous main commit");
  git(["merge-base", "--is-ancestor", before, after]);
  const bytes = git(["diff", "--no-renames", "--name-only", "-z", before, after, "--"], "buffer");
  if (bytes.length === 0) return false;
  if (bytes[bytes.length - 1] !== 0) throw new Error("Incomplete changed-path evidence");
  const paths = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, -1)).split("\0");
  return classifyPaths(paths);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const deploy = publicationIntent({
      event: process.env.GITHUB_EVENT_NAME, ref: process.env.GITHUB_REF,
      before: process.env.PREVIOUS_MAIN, after: process.env.GITHUB_SHA
    });
    if (!process.env.GITHUB_OUTPUT) throw new Error("Missing workflow output path");
    appendFileSync(process.env.GITHUB_OUTPUT, `deploy=${deploy}\n`);
    console.log(deploy ? "Preview publication intended" : "Maintenance-only or unchanged tree; no preview publication");
  } catch {
    console.error("Preview publication intent could not be verified; refusing deployment");
    process.exitCode = 1;
  }
}
