import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  buildReleaseSummary,
  compareSemver,
  determineNextVersion,
  EXTENSION_DIR,
  formatSemver,
  TAG_PREFIX,
} from "./lib/extensionRelease.mjs";

function parseArgs(argv) {
  const args = {
    bump: "auto",
    dryRun: false,
    outDir: "releases",
    repoSlug: process.env.GITHUB_REPOSITORY ?? "",
    baseSha: process.env.GITHUB_BEFORE_SHA ?? "",
    tag: "",
    event: process.env.GITHUB_EVENT_NAME ?? "",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--dry-run") {
      args.dryRun = true;
    } else if (token === "--bump" && argv[i + 1]) {
      args.bump = argv[++i];
    } else if (token === "--out-dir" && argv[i + 1]) {
      args.outDir = argv[++i];
    } else if (token === "--repo" && argv[i + 1]) {
      args.repoSlug = argv[++i];
    } else if (token === "--base-sha" && argv[i + 1]) {
      args.baseSha = argv[++i];
    } else if (token === "--tag" && argv[i + 1]) {
      args.tag = argv[++i];
    } else if (token === "--event" && argv[i + 1]) {
      args.event = argv[++i];
    }
  }
  return args;
}

function runGit(gitArgs, allowFailure = false) {
  try {
    return execFileSync("git", gitArgs, { encoding: "utf8" }).trim();
  } catch (err) {
    if (allowFailure) return "";
    throw err;
  }
}

function getLatestExtensionTag(excludeTag = "") {
  const output = runGit(["tag", "-l", `${TAG_PREFIX}*`, "--sort=-v:refname"], true);
  if (!output) return null;
  const tags = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((tag) => Boolean(tag) && tag !== excludeTag);
  return tags[0] ?? null;
}

function resolveFallbackBase(baseSha) {
  if (baseSha && !/^0+$/.test(baseSha)) {
    try {
      execFileSync("git", ["cat-file", "-e", `${baseSha}^{commit}`], { stdio: "ignore" });
      return baseSha;
    } catch {
      // Ignore unreachable base SHA.
    }
  }
  return runGit(["rev-parse", "--verify", "HEAD~1"], true) ? "HEAD~1" : null;
}

function getPriorBaselineVersions(releasesDir, fallbackBase) {
  const versions = new Set();

  if (existsSync(releasesDir)) {
    for (const entry of readdirSync(releasesDir)) {
      const match = /^nuvio-cors-extension-v(\d+\.\d+\.\d+)\.zip$/.exec(entry);
      if (match) versions.add(match[1]);
    }
  }

  // In CI runs where releases/ is gitignored, inspect the manifest version at fallbackBase
  // so editing extension files without bumping manifest.json still auto-increments properly.
  if (fallbackBase) {
    const priorManifestRaw = runGit(["show", `${fallbackBase}:${EXTENSION_DIR}/manifest.json`], true);
    if (priorManifestRaw) {
      try {
        const priorManifest = JSON.parse(priorManifestRaw);
        if (priorManifest?.version) {
          versions.add(formatSemver(priorManifest.version));
        }
      } catch {
        // Ignore malformed historical manifest.
      }
    }
  }

  return [...versions].sort((a, b) => compareSemver(a, b));
}

const EXTENSION_PATHSPEC = [
  "--",
  EXTENSION_DIR,
  `:!${EXTENSION_DIR}/README.md`,
  `:!${EXTENSION_DIR}/_metadata`,
];

function getCommitsForExtension(rangeSpec) {
  const format = "%H%x1f%s%x1f%b%x1e";
  const gitArgs = ["log", ...(rangeSpec ? [rangeSpec] : []), `--format=${format}`, ...EXTENSION_PATHSPEC];
  const raw = runGit(gitArgs, true);
  if (!raw) return [];

  return raw
    .split("\x1e")
    .map((record) => record.trim())
    .filter(Boolean)
    .map((record) => {
      const [sha = "", subject = "", body = ""] = record.split("\x1f");
      return { sha: sha.trim(), subject: subject.trim(), body: body.trim() };
    })
    .filter((entry) => entry.sha && entry.subject);
}

function getChangedFiles(previousTag, fallbackBase) {
  const baseRef = previousTag ?? fallbackBase;
  if (!baseRef) {
    const treeFiles = runGit(["ls-tree", "-r", "--name-only", "HEAD", EXTENSION_DIR], true);
    if (!treeFiles) return [];
    return treeFiles
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => Boolean(line) && !line.endsWith("/README.md") && !line.includes("_metadata/"))
      .map((line) => `A ${line}`);
  }
  const raw = runGit(["diff", "--name-status", baseRef, "HEAD", ...EXTENSION_PATHSPEC], true);
  if (!raw) return [];
  return raw
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

function runPackager(outDir) {
  for (const bin of ["python3", "python"]) {
    try {
      const stdout = execFileSync(bin, [".github/scripts/package_extension.py", "--out-dir", outDir, "--sha256"], {
        encoding: "utf8",
      });
      const shaMatch = /^SHA256:\s*([a-f0-9]{64})$/m.exec(stdout);
      const zipMatch = /^ZIP:\s*(.+?)\s+\(\d+\s+bytes\)$/m.exec(stdout);
      return {
        stdout: stdout.trim(),
        sha256: shaMatch ? shaMatch[1] : "",
        zipPath: zipMatch ? zipMatch[1].trim() : "",
      };
    } catch (err) {
      if (bin === "python") throw err;
    }
  }
  throw new Error("Unable to invoke Python to package extension ZIP.");
}

function writeGitHubOutputs(values) {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (!outputPath) return;
  const lines = Object.entries(values).map(([k, v]) => `${k}=${String(v)}`);
  appendFileSync(outputPath, `${lines.join("\n")}\n`, "utf8");
}

function updateExtensionVersionFiles(nextVersion) {
  const manifestPath = join(EXTENSION_DIR, "manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  if (manifest.version !== nextVersion) {
    manifest.version = nextVersion;
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  }

  const readmePath = join(EXTENSION_DIR, "README.md");
  if (existsSync(readmePath)) {
    const readme = readFileSync(readmePath, "utf8");
    const updated = readme.replace(/^Version \d+\.\d+\.\d+/m, `Version ${nextVersion}`);
    if (updated !== readme) {
      writeFileSync(readmePath, updated, "utf8");
    }
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const manifestPath = join(EXTENSION_DIR, "manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const manifestVersion = formatSemver(manifest.version);
  const extensionName = manifest.name || "Nuvio CORS Unlocker";

  const isTagRelease = Boolean(args.tag);
  const allowInitialRelease = isTagRelease || args.event === "workflow_dispatch";
  const previousTag = getLatestExtensionTag(args.tag);
  const lastTagVersion = previousTag ? formatSemver(previousTag) : null;
  const fallbackBase = previousTag || allowInitialRelease ? null : resolveFallbackBase(args.baseSha);
  const existingReleaseVersions =
    previousTag || allowInitialRelease ? [] : getPriorBaselineVersions("releases", fallbackBase);

  const rangeSpec = previousTag
    ? `${previousTag}..HEAD`
    : fallbackBase
      ? `${fallbackBase}..HEAD`
      : null;

  const commits = getCommitsForExtension(rangeSpec);
  const changedFiles = getChangedFiles(previousTag, fallbackBase);

  const plan = determineNextVersion({
    manifestVersion,
    lastTagVersion,
    existingReleaseVersions,
    commits,
    bumpOverride: args.bump,
    allowInitialRelease,
    tagVersion: args.tag || null,
  });

  if (!plan.shouldRelease) {
    console.log(`No release needed (${plan.reason}); current version stays at v${plan.nextVersion}.`);
    writeGitHubOutputs({
      should_release: "false",
      version: plan.nextVersion,
      tag_name: plan.tagName,
      version_changed: "false",
    });
    return;
  }

  const outDir = resolve(args.outDir);
  mkdirSync(outDir, { recursive: true });
  const zipName = `nuvio-cors-extension-v${plan.nextVersion}.zip`;

  let sha256 = "";
  let zipPath = join(outDir, zipName);
  const shaPath = `${zipPath}.sha256`;

  if (!args.dryRun) {
    if (!isTagRelease && plan.versionChanged) {
      updateExtensionVersionFiles(plan.nextVersion);
    }
    const packaged = runPackager(outDir);
    sha256 = packaged.sha256;
    if (packaged.zipPath) zipPath = packaged.zipPath;
  } else {
    sha256 = "<computed-on-package>";
  }

  const notes = buildReleaseSummary({
    extensionName,
    version: plan.nextVersion,
    tagName: plan.tagName,
    previousTag,
    baselineVersion: plan.baselineVersion,
    bumpType: plan.bumpType,
    reason: plan.reason,
    repoSlug: args.repoSlug,
    commits,
    changedFiles,
    zipName,
    sha256,
  });

  const notesPath = join(outDir, `release-notes-${plan.tagName}.md`);
  writeFileSync(notesPath, notes, "utf8");

  writeGitHubOutputs({
    should_release: "true",
    extension_name: extensionName,
    version: plan.nextVersion,
    tag_name: plan.tagName,
    bump_type: plan.bumpType,
    version_changed: !isTagRelease && plan.versionChanged ? "true" : "false",
    zip_name: zipName,
    zip_path: zipPath,
    sha256_path: shaPath,
    sha256,
    notes_path: notesPath,
  });

  console.log(`Planned release: ${extensionName} v${plan.nextVersion} (${plan.tagName})`);
  console.log(`Bump: ${plan.bumpType} (${plan.reason})`);
  console.log(`Notes written to: ${notesPath}`);
  if (args.dryRun) {
    console.log("\n--- Release Notes Preview ---\n" + notes);
  }
}

main();
