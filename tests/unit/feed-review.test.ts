import { test } from "node:test";
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reviewFeed } from "../../scripts/review-feed.mjs";

function setup() {
  const root = mkdtempSync(join(tmpdir(), "feed-review-"));
  const cwd = join(root, "work");
  mkdirSync(cwd);
  const run = (...args: string[]) => execFileSync("git", args,
    { cwd, encoding:"utf8", stdio:["ignore","pipe","pipe"] }).trim();
  run("init", "-q", "--initial-branch=main");
  // Git for Windows invokes MSYS even for a local bare remote. Use a
  // separate ref namespace there. Ubuntu exercises actual receive-pack.
  const localRefs = process.platform === "win32";
  if (!localRefs) {
    run("init", "-q", "--bare", join(root, "remote.git"));
    run("remote", "add", "origin", join(root, "remote.git"));
  }
  const transport = (...args:string[]) => {
    if (!localRefs) return run(...args);
    const ref = (name:string) => "refs/fixture/" + name.replace(/^refs\/heads\//, "");
    if (args[0] === "fetch") return "";
    if (args[0] === "ls-remote") return run("for-each-ref", "--format=%(objectname)", ref(args.at(-1)!));
    assert.deepEqual(args.slice(0,2), ["push","origin"]);
    assert.equal(args.length, 3);
    const [commit, target] = args[2].split(":");
    const key = ref(target ?? commit);
    const old = run("for-each-ref", "--format=%(objectname)", key);
    if (old) run("merge-base", "--is-ancestor", old, commit);
    return run("update-ref", key, commit, old || "0".repeat(40));
  };
  const dataset = "public/data/top-games.json";
  mkdirSync(join(cwd, "public/data"), { recursive:true });
  const change = (value: number) => writeFileSync(join(cwd, dataset), JSON.stringify({ value }));
  change(0);
  run("add", dataset);
  run("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false",
    "commit", "-qm", "base");
  transport("push", "origin", "main");
  const revision = run("rev-parse", "HEAD");
  const branch = "chore/feed-main-" + revision.slice(0, 12);
  const head = () => transport("ls-remote", "origin", "refs/heads/" + branch).split(/\s/)[0];
  const summary: string[] = [];
  const review = (gh: (...args:string[]) => string) => reviewFeed({
    sleep: async () => {}, base:"main", repository:"example/test", revision, cwd, gh, transport:localRefs ? transport : undefined, summary:(message:string) => summary.push(message),
  });
  const open = (sha: string) => JSON.stringify([{ headRefOid:sha, isCrossRepository:false, url:"https://github.com/example/test/pull/1" }]);
  return { change, run, transport, review, open, summary, head, revision, cwd, branch };
}

test("unchanged refresh has no review side effects and a refused PR exposes only a comparison", async () => {
  const { change, review, head, summary, transport, run, revision } = setup();
  await review(() => assert.fail("unexpected GitHub request"));
  assert.equal(head(), "");
  change(1);
  await assert.rejects(() => review((_, command) => {
    if (command === "create") throw Error("PR creation denied");
    return "[]";
  }), /creation denied/);
  assert.match(summary.at(-1)!, /compare\/main\.\.\.chore\/feed-main-/);
  assert.equal(run("rev-parse", head() + "^"), revision);
  assert.equal(transport("ls-remote", "origin", "refs/heads/main").split(/\s/)[0], revision);
  assert.ok(!summary.join("").includes("awaiting review"));
});

test("review follows the exact commit, retains prior updates and rejects a stale PR head", async () => {
  const { change, review, head, run, open, summary, revision } = setup();
  change(1);
  let created = false;
  await review((_, command) => {
    if (command === "create") { created = true; return ""; }
    return created ? open(head()) : "[]";
  });
  assert.match(summary.at(-1)!, /pull\/1/);
  const first = head();
  change(2);
  await assert.rejects(() => review(() => open(first)), /exact refreshed commit/);
  const second = head();
  assert.equal(run("rev-parse", second + "^"), first);
  assert.equal(run("diff", "--name-only", revision, second), "public/data/top-games.json");
  await review(() => open(head()));
  assert.equal(head(), second);
  assert.match(summary.at(-1)!, /pull\/1/);
});

test("review waits for GitHub to report the pushed head without creating a duplicate", async () => {
  const { change, review, head, open, summary } = setup();
  change(1);
  await review(() => open(head()));
  const old = head();
  change(2);
  let reads = 0;
  await review((_, command) => {
    assert.equal(command, "list");
    return open(++reads <= 2 ? old : head());
  });
  assert.notEqual(head(), old);
  assert.equal(reads, 3);
  assert.match(summary.at(-1)!, /awaiting review/);
});

test("review refuses unrelated staged changes or a human edit on its review branch", async () => {
  const { change, review, head, run, open, cwd, branch, transport } = setup();
  change(1);
  await review(() => open(head()));
  const first = head();
  writeFileSync(join(cwd, "other.txt"), "leave this alone");
  run("add", "other.txt");
  await assert.rejects(() => review(() => open(head())), /unrelated staged/);
  run("restore", "--staged", "other.txt");
  change(2);
  run("add", "public/data/top-games.json");
  const human = run("-c", "user.name=Test", "-c", "user.email=test@example.invalid",
    "commit-tree", run("write-tree"), "-p", first, "-m", "manual change");
  transport("push", "origin", human + ":refs/heads/" + branch);
  change(3);
  await assert.rejects(() => review(() => open(head())), /other work/);
  assert.equal(head(), human);
});
