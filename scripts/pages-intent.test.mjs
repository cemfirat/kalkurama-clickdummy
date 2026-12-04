import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { classifyPaths, publicationIntent } from "./pages-intent.mjs";

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), "pages-intent-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.invalid");
  const write = (path, value) => {
    const target = join(cwd, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, value);
  };
  const commit = () => { git("add", "-A"); git("commit", "-qm", "fixture"); return git("rev-parse", "HEAD"); };
  write("index.html", "initial");
  const before = commit();
  const intent = (after, options = {}) => publicationIntent({ event: "push", ref: "refs/heads/main", before, after, cwd, ...options });
  return { git, write, commit, before, intent };
}

test("maintenance-only files cannot publish", (t) => {
  const f = fixture(t);
  f.write(".github/workflows/pages-preview.yml", "new workflow");
  f.write("package-lock.json", "lock");
  f.write("scripts/pages-intent.mjs", "guard");
  f.write("docs/STUDIO.md", "instructions");
  assert.equal(f.intent(f.commit()), false);
});
test("product change remains automatic even with maintenance", (t) => {
  const f = fixture(t);
  f.write("index.html", "changed");
  f.write("package-lock.json", "lock");
  assert.equal(f.intent(f.commit()), true);
});
test("identical commit or tree does not publish on push", (t) => {
  const f = fixture(t);
  assert.equal(f.intent(f.before), false);
  f.git("commit", "--allow-empty", "-qm", "empty");
  assert.equal(f.intent(f.git("rev-parse", "HEAD")), false);
});
test("manual dispatch is deliberate and main-only", (t) => {
  const f = fixture(t);
  assert.equal(f.intent(f.before, { event: "workflow_dispatch", before: "" }), true);
  assert.throws(() => f.intent(f.before, { event: "workflow_dispatch", ref: "refs/heads/studio/test" }));
});
test("unknown or malformed paths fail closed", (t) => {
  const f = fixture(t);
  f.write("new-input.txt", "unknown");
  assert.throws(() => f.intent(f.commit()));
  for (const path of ["", "/etc/passwd", "src/../file", "src/with\nnewline", "src//file", "src\\file"]) {
    assert.throws(() => classifyPaths([path]));
  }
  assert.throws(() => classifyPaths(["index.html", "new-input.txt"]));
});
test("missing prior commit, wrong checkout and invalid events fail closed", (t) => {
  const f = fixture(t);
  f.write("index.html", "changed");
  const after = f.commit();
  for (const before of ["", "0".repeat(40), "a".repeat(40)]) assert.throws(() => f.intent(after, { before }));
  assert.throws(() => f.intent(f.before));
  assert.throws(() => f.intent(after, { event: "pull_request" }));
  assert.throws(() => f.intent(after, { ref: "refs/heads/verify/test" }));
});
test("nonancestor prior main is rejected", (t) => {
  const f = fixture(t);
  f.git("switch", "-qc", "other");
  f.write("index.html", "other");
  const other = f.commit();
  f.git("switch", "-q", "main");
  f.write("index.html", "main");
  assert.throws(() => f.intent(f.commit(), { before: other }));
});
test("renaming product file into maintenance still detects removed product input", (t) => {
  const f = fixture(t);
  f.git("mv", "index.html", "README.md");
  assert.equal(f.intent(f.commit()), true);
});
