import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildReleaseSummary,
  categorizeCommits,
  classifyCommitBump,
  compareSemver,
  determineNextVersion,
  incrementSemver,
  parseSemver,
} from "../.github/scripts/lib/extensionRelease.mjs";

test("parseSemver, compareSemver, and incrementSemver handle extension tags and versions", () => {
  assert.deepEqual(parseSemver("extension-v1.1.2"), { major: 1, minor: 1, patch: 2 });
  assert.equal(compareSemver("1.1.2", "1.1.10"), -1);
  assert.equal(compareSemver("1.2.0", "1.1.9"), 1);
  assert.equal(compareSemver("v1.1.2", "1.1.2"), 0);
  assert.equal(incrementSemver("1.1.2", "patch"), "1.1.3");
  assert.equal(incrementSemver("1.1.2", "minor"), "1.2.0");
  assert.equal(incrementSemver("1.1.2", "major"), "2.0.0");
});

test("classifyCommitBump maps conventional commits and breaking changes accurately", () => {
  assert.equal(classifyCommitBump({ subject: "fix(extension): normalize byte-range header", body: "" }), "patch");
  assert.equal(classifyCommitBump({ subject: "feat(extension): support additional CDN host", body: "" }), "minor");
  assert.equal(classifyCommitBump({ subject: "feat(extension)!: drop legacy MV2 permissions", body: "" }), "major");
  assert.equal(
    classifyCommitBump({
      subject: "refactor(extension): update rule ids",
      body: "BREAKING CHANGE: rule id mapping changed",
    }),
    "major",
  );
  assert.equal(classifyCommitBump({ subject: "Update rules.json hosts", body: "" }), "patch");
});

test("determineNextVersion auto-increments based on extension commits and tagless baselines", () => {
  const patchPlan = determineNextVersion({
    manifestVersion: "1.1.2",
    lastTagVersion: "1.1.2",
    commits: [{ sha: "1111111", subject: "fix(extension): add tb-cdn host rule", body: "" }],
  });
  assert.equal(patchPlan.shouldRelease, true);
  assert.equal(patchPlan.nextVersion, "1.1.3");
  assert.equal(patchPlan.tagName, "extension-v1.1.3");
  assert.equal(patchPlan.bumpType, "patch");
  assert.equal(patchPlan.versionChanged, true);

  const minorPlan = determineNextVersion({
    manifestVersion: "1.1.2",
    lastTagVersion: null,
    existingReleaseVersions: ["1.0.0", "1.1.0", "1.1.2"],
    commits: [
      { sha: "2222222", subject: "fix(extension): tighten CORS match", body: "" },
      { sha: "3333333", subject: "feat(extension): add Real-Debrid mirror rule", body: "" },
    ],
  });
  assert.equal(minorPlan.shouldRelease, true);
  assert.equal(minorPlan.nextVersion, "1.2.0");
  assert.equal(minorPlan.tagName, "extension-v1.2.0");
  assert.equal(minorPlan.bumpType, "minor");
});

test("determineNextVersion respects manual manifest bumps and skips release bot commits", () => {
  const manualManifestPlan = determineNextVersion({
    manifestVersion: "1.2.0",
    lastTagVersion: "1.1.2",
    commits: [{ sha: "4444444", subject: "feat(extension): bump to 1.2.0 and add host", body: "" }],
  });
  assert.equal(manualManifestPlan.shouldRelease, true);
  assert.equal(manualManifestPlan.nextVersion, "1.2.0");
  assert.equal(manualManifestPlan.versionChanged, false);
  assert.equal(manualManifestPlan.reason, "manifest_bump");

  const botOnlyPlan = determineNextVersion({
    manifestVersion: "1.1.2",
    lastTagVersion: "1.1.2",
    commits: [{ sha: "5555555", subject: "chore(extension): release Nuvio CORS Unlocker v1.1.2 [skip ci]", body: "" }],
  });
  assert.equal(botOnlyPlan.shouldRelease, false);
  assert.equal(botOnlyPlan.reason, "no_extension_changes");

  const initialDispatchPlan = determineNextVersion({
    manifestVersion: "1.1.2",
    lastTagVersion: null,
    allowInitialRelease: true,
  });
  assert.equal(initialDispatchPlan.shouldRelease, true);
  assert.equal(initialDispatchPlan.nextVersion, "1.1.2");
  assert.equal(initialDispatchPlan.tagName, "extension-v1.1.2");
  assert.equal(initialDispatchPlan.reason, "initial_release");

  const tagPushPlan = determineNextVersion({
    manifestVersion: "1.1.2",
    lastTagVersion: null,
    tagVersion: "extension-v1.1.2",
  });
  assert.equal(tagPushPlan.shouldRelease, true);
  assert.equal(tagPushPlan.nextVersion, "1.1.2");
  assert.equal(tagPushPlan.tagName, "extension-v1.1.2");
  assert.equal(tagPushPlan.reason, "tag_push");
});

test("categorizeCommits and buildReleaseSummary format grouped Markdown release notes", () => {
  const commits = [
    { sha: "aaaa1111", subject: "feat(extension): add wildcard cdn origin rule", body: "" },
    { sha: "bbbb2222", subject: "fix(rules): expose content-range header", body: "" },
    { sha: "cccc3333", subject: "docs(extension): clarify developer mode steps", body: "" },
  ];
  const categorized = categorizeCommits(commits);
  assert.equal(categorized.features.length, 1);
  assert.equal(categorized.fixes.length, 1);
  assert.equal(categorized.other.length, 1);

  const summary = buildReleaseSummary({
    extensionName: "Nuvio CORS Unlocker",
    version: "1.2.0",
    tagName: "extension-v1.2.0",
    previousTag: "extension-v1.1.2",
    baselineVersion: "1.1.2",
    bumpType: "minor",
    reason: "commit_auto_increment",
    repoSlug: "Biraj2004/nuvio-web-enhanced",
    commits,
    changedFiles: ["M NuvioCorsExtension/rules.json", "M NuvioCorsExtension/manifest.json"],
    zipName: "nuvio-cors-extension-v1.2.0.zip",
    sha256: "deadbeef".repeat(8),
  });

  assert.match(summary, /## Nuvio CORS Unlocker `v1\.2\.0`/);
  assert.match(summary, /- \*\*Tag:\*\* `extension-v1\.2\.0`/);
  assert.match(summary, /### Features/);
  assert.match(summary, /Add wildcard cdn origin rule \(`aaaa111`\)/);
  assert.match(summary, /### Bug Fixes & Security/);
  assert.match(summary, /\*\*rules:\*\* Expose content-range header \(`bbbb222`\)/);
  assert.match(summary, /`M NuvioCorsExtension\/rules\.json`/);
  assert.match(summary, /`nuvio-cors-extension-v1\.2\.0\.zip`/);
  assert.match(summary, /compare\/extension-v1\.1\.2\.\.\.extension-v1\.2\.0/);
});
