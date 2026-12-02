import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  compareSemver,
  determineNextVersion,
  EXTENSION_DIR,
  formatSemver,
  TAG_PREFIX,
} from "./lib/extensionRelease.mjs";

const EXTENSION_PATHSPEC = [
  "--",
  EXTENSION_DIR,
  `:!${EXTENSION_DIR}/README.md`,
  `:!${EXTENSION_DIR}/_metadata`,
];

function runGit(args, allowFailure = false) {
  try {
    return execFileSync("git", args, { encoding: "utf8" }).trim();
  } catch (err) {
    if (allowFailure) return "";
    throw err;
  }
}

function getLatestExtensionTag() {
  const output = runGit(["tag", "-l", `${TAG_PREFIX}*`, "--sort=-v:refname"], true);
  if (!output) return null;
  const tags = output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return tags[0] ?? null;
}

function getPackageCommitsSince(tag) {
  const format = "%H%x1f%s%x1f%b%x1e";
  const range = tag ? [`${tag}..HEAD`] : [];
  const raw = runGit(["log", ...range, `--format=${format}`, ...EXTENSION_PATHSPEC], true);
  if (!raw) return [];
  return raw
    .split("\x1e")
    .map((r) => r.trim())
    .filter(Boolean)
    .map((r) => {
      const [sha = "", subject = "", body = ""] = r.split("\x1f");
      return { sha: sha.trim(), subject: subject.trim(), body: body.trim() };
    })
    .filter((c) => c.sha && c.subject);
}

function main() {
  const argv = new Set(process.argv.slice(2));
  const shouldBump = argv.has("--bump");
  const isPrePush = argv.has("--pre-push");
  const skipFetch = argv.has("--no-fetch");

  if (!skipFetch) {
    runGit(["fetch", "--quiet", "--tags", "origin", "main"], true);
  }

  const manifestPath = join(EXTENSION_DIR, "manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const manifestVersion = formatSemver(manifest.version);

  const behindCount = Number(runGit(["rev-list", "--count", "HEAD..origin/main"], true) || "0");
  if (behindCount > 0) {
    console.error(
      `Local branch is ${behindCount} commit(s) behind origin/main (often a CI extension release commit).`,
    );
    console.error("Run `git pull --rebase origin main` so local manifest.json and commits stay in sync with GitHub.");
    process.exit(1);
  }

  const latestTag = getLatestExtensionTag();
  const lastTagVersion = latestTag ? formatSemver(latestTag) : null;
  const committedDiff = latestTag
    ? runGit(["diff", "--name-only", latestTag, "HEAD", ...EXTENSION_PATHSPEC], true)
    : runGit(["ls-files", ...EXTENSION_PATHSPEC], true);
  const workingDiff = runGit(["status", "--porcelain", ...EXTENSION_PATHSPEC], true);
  const commits = getPackageCommitsSince(latestTag);

  if (shouldBump) {
    const plan = determineNextVersion({
      manifestVersion,
      lastTagVersion,
      commits: commits.length ? commits : [{ sha: "working-tree", subject: "chore(extension): bump version", body: "" }],
    });
    if (!plan.shouldRelease) {
      console.log(`NuvioCorsExtension/manifest.json is already up to date at v${manifestVersion}.`);
      return;
    }
    if (manifestVersion !== plan.nextVersion) {
      manifest.version = plan.nextVersion;
      writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
      console.log(`Updated ${manifestPath}: v${manifestVersion} -> v${plan.nextVersion}`);
      console.log("Stage and commit NuvioCorsExtension/manifest.json before pushing.");
    } else {
      console.log(`NuvioCorsExtension/manifest.json already targets unreleased v${plan.nextVersion}.`);
    }
    return;
  }

  if (lastTagVersion && compareSemver(manifestVersion, lastTagVersion) <= 0 && (committedDiff || (workingDiff && !isPrePush))) {
    console.error(
      `Extension package files changed since ${latestTag}, but ${manifestPath} is still at v${manifestVersion}.`,
    );
    console.error(
      "Run `npm run extension:bump` and commit before pushing so local manifest.json stays in sync with GitHub Releases.",
    );
    process.exit(1);
  }

  const statusTag = latestTag ? ` (latest tag: ${latestTag})` : "";
  console.log(`Extension version sync OK: local ${manifestPath} is v${manifestVersion}${statusTag}.`);
}

main();
