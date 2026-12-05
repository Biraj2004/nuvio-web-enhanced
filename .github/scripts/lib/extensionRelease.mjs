export const EXTENSION_DIR = "NuvioCorsExtension";
export const EXTENSION_PATHSPEC = [
  "--",
  `${EXTENSION_DIR}/manifest.json`,
  `${EXTENSION_DIR}/rules.json`,
  `${EXTENSION_DIR}/status.js`,
  `:(glob)${EXTENSION_DIR}/icons/*.png`,
];
export const TAG_PREFIX = "extension-v";
export const RELEASE_COMMIT_PREFIX = "chore(extension): release ";

const BUMP_RANK = {
  patch: 1,
  minor: 2,
  major: 3,
};

const CONVENTIONAL_RE = /^([a-z]+)(?:\(([^)]+)\))?(!)?:\s*(.+)$/i;
const RELEASE_COMMIT_RE = /^chore\(extension\): release /i;

/**
 * Parse a semantic version string such as "1.1.2", "v1.1.2", or "extension-v1.1.2".
 */
export function parseSemver(versionStr) {
  if (typeof versionStr !== "string") {
    throw new TypeError(`Invalid semver input: ${String(versionStr)}`);
  }
  const normalized = versionStr.trim().replace(/^extension-v/, "").replace(/^v/, "");
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(normalized);
  if (!match) {
    throw new Error(`Invalid semantic version "${versionStr}". Expected MAJOR.MINOR.PATCH.`);
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
}

/**
 * Format a semver string or object into canonical "MAJOR.MINOR.PATCH".
 */
export function formatSemver(version) {
  const parsed = typeof version === "string" ? parseSemver(version) : version;
  return `${parsed.major}.${parsed.minor}.${parsed.patch}`;
}

/**
 * Compare two semantic versions. Returns -1, 0, or 1.
 */
export function compareSemver(a, b) {
  const pa = typeof a === "string" ? parseSemver(a) : a;
  const pb = typeof b === "string" ? parseSemver(b) : b;
  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;
  return 0;
}

/**
 * Increment a semantic version by "major", "minor", or "patch".
 */
export function incrementSemver(version, bumpType) {
  const { major, minor, patch } = parseSemver(version);
  if (bumpType === "major") return `${major + 1}.0.0`;
  if (bumpType === "minor") return `${major}.${minor + 1}.0`;
  if (bumpType === "patch") return `${major}.${minor}.${patch + 1}`;
  throw new Error(`Unsupported bump type "${bumpType}".`);
}

export function isReleaseCommit(commit) {
  return RELEASE_COMMIT_RE.test((commit?.subject ?? "").trim());
}

/**
 * Classify a commit touching NuvioCorsExtension/ into major | minor | patch.
 */
export function classifyCommitBump(commit) {
  const subject = (commit?.subject ?? "").trim();
  const body = commit?.body ?? "";
  const match = CONVENTIONAL_RE.exec(subject);

  if ((match && match[3] === "!") || /^BREAKING[ -]CHANGE:/im.test(body)) {
    return "major";
  }
  if (match && match[1].toLowerCase() === "feat") {
    return "minor";
  }
  return "patch";
}

export function pickHighestBump(commits) {
  let highest = null;
  for (const commit of commits) {
    if (isReleaseCommit(commit)) continue;
    const candidate = classifyCommitBump(commit);
    if (!highest || BUMP_RANK[candidate] > BUMP_RANK[highest]) {
      highest = candidate;
    }
  }
  return highest;
}

export function inferBumpType(fromVersion, toVersion) {
  const from = parseSemver(fromVersion);
  const to = parseSemver(toVersion);
  if (to.major > from.major) return "major";
  if (to.minor > from.minor) return "minor";
  return "patch";
}

/**
 * Determine the next release version based on manifest.json, existing release tags/baselines,
 * commits touching NuvioCorsExtension/, and an optional manual bump override.
 */
export function determineNextVersion({
  manifestVersion,
  lastTagVersion = null,
  existingReleaseVersions = [],
  commits = [],
  bumpOverride = "auto",
  allowInitialRelease = false,
  tagVersion = null,
}) {
  const current = formatSemver(manifestVersion);

  if (tagVersion) {
    const target = formatSemver(tagVersion);
    return {
      shouldRelease: true,
      nextVersion: target,
      tagName: `${TAG_PREFIX}${target}`,
      bumpType: lastTagVersion ? inferBumpType(lastTagVersion, target) : "initial",
      reason: "tag_push",
      versionChanged: target !== current,
      baselineVersion: lastTagVersion ? formatSemver(lastTagVersion) : target,
    };
  }

  const normalizedTags = [
    ...(lastTagVersion ? [formatSemver(lastTagVersion)] : []),
    ...existingReleaseVersions.map(formatSemver),
  ];

  const highestReleased =
    normalizedTags.length > 0
      ? normalizedTags.reduce((best, candidate) =>
          compareSemver(candidate, best) > 0 ? candidate : best,
        )
      : null;

  const meaningfulCommits = commits.filter((c) => !isReleaseCommit(c));

  if (bumpOverride === "major" || bumpOverride === "minor" || bumpOverride === "patch") {
    const baseline =
      highestReleased && compareSemver(highestReleased, current) > 0 ? highestReleased : current;
    const nextVersion = incrementSemver(baseline, bumpOverride);
    return {
      shouldRelease: true,
      nextVersion,
      tagName: `${TAG_PREFIX}${nextVersion}`,
      bumpType: bumpOverride,
      reason: "manual_override",
      versionChanged: nextVersion !== current,
      baselineVersion: baseline,
    };
  }

  if (!lastTagVersion && allowInitialRelease) {
    return {
      shouldRelease: true,
      nextVersion: current,
      tagName: `${TAG_PREFIX}${current}`,
      bumpType: "initial",
      reason: "initial_release",
      versionChanged: false,
      baselineVersion: current,
    };
  }

  if (highestReleased) {
    if (compareSemver(current, highestReleased) > 0) {
      return {
        shouldRelease: true,
        nextVersion: current,
        tagName: `${TAG_PREFIX}${current}`,
        bumpType: inferBumpType(highestReleased, current),
        reason: "manifest_bump",
        versionChanged: false,
        baselineVersion: highestReleased,
      };
    }

    if (meaningfulCommits.length === 0) {
      return {
        shouldRelease: false,
        nextVersion: highestReleased,
        tagName: `${TAG_PREFIX}${highestReleased}`,
        bumpType: "none",
        reason: "no_extension_changes",
        versionChanged: false,
        baselineVersion: highestReleased,
      };
    }

    const bumpType = pickHighestBump(meaningfulCommits) ?? "patch";
    const nextVersion = incrementSemver(highestReleased, bumpType);
    return {
      shouldRelease: true,
      nextVersion,
      tagName: `${TAG_PREFIX}${nextVersion}`,
      bumpType,
      reason: "commit_auto_increment",
      versionChanged: nextVersion !== current,
      baselineVersion: highestReleased,
    };
  }

  return {
    shouldRelease: true,
    nextVersion: current,
    tagName: `${TAG_PREFIX}${current}`,
    bumpType: "initial",
    reason: "initial_release",
    versionChanged: false,
    baselineVersion: current,
  };
}

function formatBulletText(commit) {
  const subject = (commit?.subject ?? "").trim();
  const match = CONVENTIONAL_RE.exec(subject);
  const shortSha = (commit?.sha ?? "").slice(0, 7);
  const shaSuffix = shortSha ? ` (\`${shortSha}\`)` : "";

  if (!match) {
    return `${subject}${shaSuffix}`;
  }
  const scope = match[2] && match[2].toLowerCase() !== "extension" ? `**${match[2]}:** ` : "";
  const desc = match[4].trim();
  const capitalized = desc.charAt(0).toUpperCase() + desc.slice(1);
  return `${scope}${capitalized}${shaSuffix}`;
}

/**
 * Group commits touching the extension folder into human-readable changelog sections.
 */
export function categorizeCommits(commits) {
  const sections = {
    breaking: [],
    features: [],
    fixes: [],
    improvements: [],
    other: [],
  };

  for (const commit of commits) {
    if (isReleaseCommit(commit)) continue;
    const subject = (commit?.subject ?? "").trim();
    const match = CONVENTIONAL_RE.exec(subject);
    const type = match ? match[1].toLowerCase() : "";
    const bump = classifyCommitBump(commit);
    const entry = formatBulletText(commit);

    if (bump === "major") {
      sections.breaking.push(entry);
    } else if (type === "feat") {
      sections.features.push(entry);
    } else if (type === "fix" || type === "security" || type === "sec") {
      sections.fixes.push(entry);
    } else if (type === "perf" || type === "refactor") {
      sections.improvements.push(entry);
    } else {
      sections.other.push(entry);
    }
  }

  return sections;
}

const REASON_LABELS = {
  commit_auto_increment: "auto-incremented from commits touching `NuvioCorsExtension/`",
  manifest_bump: "version bumped manually in `NuvioCorsExtension/manifest.json`",
  manual_override: "triggered manually via workflow dispatch",
  initial_release: "initial tagged release",
  tag_push: "published from extension version tag",
};

/**
 * Render structured Markdown release notes for a Nuvio CORS Unlocker release.
 */
export function buildReleaseSummary({
  extensionName = "Nuvio CORS Unlocker",
  version,
  tagName,
  previousTag = null,
  baselineVersion = null,
  bumpType = "patch",
  reason = "commit_auto_increment",
  repoSlug = "",
  commits = [],
  changedFiles = [],
  zipName,
  sha256 = "",
}) {
  const lines = [];
  lines.push(`## ${extensionName} \`v${version}\``);
  lines.push("");

  const bumpNote = REASON_LABELS[reason] ?? reason;
  const fromNote = baselineVersion && baselineVersion !== version ? ` (\`v${baselineVersion}\` -> \`v${version}\`)` : "";
  lines.push(`- **Tag:** \`${tagName}\``);
  lines.push(`- **Version bump:** \`${bumpType}\`${fromNote} — ${bumpNote}`);
  if (zipName) {
    lines.push(`- **Package:** \`${zipName}\``);
  }
  if (sha256) {
    lines.push(`- **SHA-256:** \`${sha256}\``);
  }
  lines.push("");

  const grouped = categorizeCommits(commits);
  const sectionSpecs = [
    ["Breaking Changes", grouped.breaking],
    ["Features", grouped.features],
    ["Bug Fixes & Security", grouped.fixes],
    ["Performance & Improvements", grouped.improvements],
    ["Maintenance & Documentation", grouped.other],
  ];

  const hasChanges = sectionSpecs.some(([, items]) => items.length > 0);
  lines.push("### What's Changed");
  lines.push("");
  if (hasChanges) {
    for (const [title, items] of sectionSpecs) {
      if (items.length === 0) continue;
      lines.push(`#### ${title}`);
      for (const item of items) {
        lines.push(`- ${item}`);
      }
      lines.push("");
    }
  } else {
    lines.push("- Extension package maintenance build.");
    lines.push("");
  }

  if (changedFiles.length > 0) {
    lines.push("### Modified Extension Files");
    lines.push("");
    for (const file of changedFiles) {
      lines.push(`- \`${file}\``);
    }
    lines.push("");
  }

  lines.push("### Install on Chromium");
  lines.push("");
  lines.push(`1. Download and extract \`${zipName || `nuvio-cors-extension-v${version}.zip`}\`.`);
  lines.push("2. Open `chrome://extensions` (or Edge/Brave equivalents) and enable **Developer mode**.");
  lines.push("3. Click **Load unpacked** and select the extracted folder containing `manifest.json` (Manifest V3).");

  if (repoSlug && previousTag && previousTag !== tagName) {
    lines.push("");
    lines.push(`**Full Extension Changelog:** https://github.com/${repoSlug}/compare/${previousTag}...${tagName}`);
  }

  return `${lines.join("\n")}\n`;
}
