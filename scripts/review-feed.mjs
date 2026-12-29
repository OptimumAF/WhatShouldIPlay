import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const feed = "public/data/top-games.json";
const bot = "41898282+github-actions[bot]@users.noreply.github.com";
const title = "chore(data): refresh top game feeds";

// Use one review branch per base commit. Keep successive refreshes on that
// base linear, without checking out or executing code from the review branch.
export async function reviewFeed({ base, revision, repository, cwd, gh, summary, transport, sleep = wait }) {
  if (!["master", "main"].includes(base) || !/^[0-9a-f]{40}$/.test(revision)
      || !/^[\w.-]+\/[\w.-]+$/.test(repository)) throw Error("Invalid refresh target.");
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  const remote = transport ?? git;
  const tip = ref => remote("ls-remote", "--heads", "origin", "refs/heads/" + ref).split(/\s/)[0];
  if (git("rev-parse", "HEAD") !== revision || tip(base) !== revision) {
    throw Error("Base moved. Run a new refresh from the current integration commit.");
  }
  git("add", "--", feed);
  const changed = git("diff", "--cached", "--name-only", revision);
  if (!changed) return summary("Validated refresh produced no data changes.");
  if (changed !== feed) throw Error("Refusing to include unrelated staged changes.");

  const branch = "chore/feed-" + base + "-" + revision.slice(0, 12);
  const ref = "refs/heads/" + branch;
  const existing = tip(branch);
  const parent = existing || revision;
  if (existing) {
    remote("fetch", "--no-tags", "origin", ref);
    git("merge-base", "--is-ancestor", revision, parent);
    const authors = git("log", "--format=%ae", revision + ".." + parent).split("\n");
    if (authors.some(author => author !== bot) || git("diff", "--name-only", revision, parent) !== feed) {
      throw Error("Review branch contains other work. Inspect it before refreshing.");
    }
  }
  const tree = git("write-tree");
  let commit = parent;
  if (git("rev-parse", parent + "^{tree}") !== tree) {
    commit = git("-c", "user.name=github-actions[bot]", "-c", "user.email=" + bot,
      "commit-tree", tree, "-p", parent, "-m", title);
    remote("push", "origin", commit + ":" + ref);
  }
  const root = "https://github.com/" + repository;
  const compare = root + "/compare/" + base + "..." + branch + "?expand=1";
  summary("Feed commit [" + commit + "](" + root + "/commit/" + commit + "). [Review the data diff](" + compare + ").");
  const find = () => JSON.parse(gh("pr", "list", "--repo", repository, "--state", "open",
    "--base", base, "--head", branch, "--json", "headRefOid,isCrossRepository,url"))
    .find(pr => !pr.isCrossRepository);
  let pr = find();
  if (!pr) {
    gh("pr", "create", "--repo", repository, "--head", branch, "--base", base,
      "--title", title, "--body", "Review provider observation times, fallbacks and the data-only diff before integration.");
    pr = find();
  }
  // The PR index can still report the previous head just after a push.
  // Only repeat the read. Never push again or open a second review.
  for (const delay of [1000, 2000, 4000, 8000, 15000]) {
    if (pr?.headRefOid === commit) break;
    await sleep(delay);
    pr = find();
  }
  if (!pr?.url?.startsWith(root + "/pull/") || pr.headRefOid !== commit) {
    throw Error("No open review matches the exact refreshed commit. Inspect the comparison link.");
  }
  summary("Validated feed awaiting review at " + pr.url);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await reviewFeed({
    base: process.env.GITHUB_REF_NAME, revision: process.env.GITHUB_SHA,
    repository: process.env.GITHUB_REPOSITORY, cwd: process.cwd(),
    gh: (...args) => execFileSync("gh", args, { encoding: "utf8" }),
    summary: line => appendFileSync(process.env.GITHUB_STEP_SUMMARY, line + "\n\n"),
  });
}
