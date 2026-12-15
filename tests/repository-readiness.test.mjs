import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { allowsLocalCompatibilityRequest } from "../src/lib/localCompatibility.ts";
import { GET as getTraktConfiguration, POST as exchangeTraktToken } from "../src/app/api/trakt/oauth/route.ts";
import { resolveTorboxUrl } from "../src/lib/torboxPolicy.ts";
import { isSupabaseConfigured } from "../src/lib/supabase.ts";
import { optionalExternalMetadataUrl } from "../src/lib/config.ts";

test("the extension's manifest references files included in the source package", () => {
  const root = "NuvioCorsExtension";
  const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
  assert.equal(manifest.manifest_version, 3);
  for (const icon of Object.values(manifest.icons)) {
    assert.equal(readFileSync(join(root, icon)).subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  }
  for (const resource of manifest.declarative_net_request.rule_resources) {
    const rules = JSON.parse(readFileSync(join(root, resource.path), "utf8"));
    assert.ok(rules.length > 0);
    assert.equal(new Set(rules.map((rule) => rule.id)).size, rules.length);
  }
});

test("compatibility routes require opt-in and matching loopback browser origins", () => {
  const original = process.env.NUVIO_LOCAL_COMPATIBILITY;
  const local = new Request("http://localhost:3000", {
    headers: { host: "localhost:3000", origin: "http://localhost:3000", "sec-fetch-site": "same-origin" },
  });
  try {
    delete process.env.NUVIO_LOCAL_COMPATIBILITY;
    assert.equal(allowsLocalCompatibilityRequest(local), false);
    process.env.NUVIO_LOCAL_COMPATIBILITY = "true";
    assert.equal(allowsLocalCompatibilityRequest(local), true);
    const forwarded = new Request(local, { headers: { ...Object.fromEntries(local.headers), "x-forwarded-for": "203.0.113.10" } });
    assert.equal(allowsLocalCompatibilityRequest(forwarded), false);
    assert.equal(allowsLocalCompatibilityRequest(new Request("https://example.org", {
      headers: { host: "example.org", origin: "https://example.org" },
    })), false);
  } finally {
    if (original === undefined) delete process.env.NUVIO_LOCAL_COMPATIBILITY;
    else process.env.NUVIO_LOCAL_COMPATIBILITY = original;
  }
});

test("Trakt OAuth uses the server secret and returns only token fields", async (t) => {
  const values = {
    NEXT_PUBLIC_TRAKT_CLIENT_ID: "test-id",
    TRAKT_CLIENT_SECRET: "server-only-test-value",
    NEXT_PUBLIC_TRAKT_REDIRECT_URI: "http://localhost:3000/trakt/callback",
  };
  const original = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  Object.assign(process.env, values);
  t.after(() => {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const origin = "http://localhost:3000";
  t.mock.method(globalThis, "fetch", async (url, { body }) => {
    assert.equal(url, "https://api.trakt.tv/oauth/token");
    assert.equal(JSON.parse(body).client_secret, values.TRAKT_CLIENT_SECRET);
    return Response.json({ access_token: "example", client_secret: values.TRAKT_CLIENT_SECRET });
  });
  assert.deepEqual(await getTraktConfiguration().json(), { configured: true });
  const request = (from) => new Request(origin + "/api/trakt/oauth", {
    method: "POST",
    headers: { Origin: from, "Content-Type": "application/json" },
    body: JSON.stringify({ action: "exchange", value: "test-code" }),
  });
  assert.equal((await exchangeTraktToken(request("https://example.org"))).status, 403);
  const response = await exchangeTraktToken(request(origin));
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { access_token: "example" });
});

test("TorBox proxy only allows requests to api.torbox.app /v1/api/ paths", () => {
  assert.equal(
    resolveTorboxUrl("/v1/api/torrents/requestdl?token=__KEY__&torrent_id=1", "key 1")?.href,
    "https://api.torbox.app/v1/api/torrents/requestdl?token=key%201&torrent_id=1",
  );
  assert.equal(resolveTorboxUrl("@evil.example/v1/api/user/me", "secret"), null);
  assert.equal(resolveTorboxUrl("https://evil.example/v1/api/user/me", "secret"), null);
  assert.equal(resolveTorboxUrl("/other/path", "secret"), null);
});

test("Supabase client initializes safely when build environment variables are absent", () => {
  assert.equal(typeof isSupabaseConfigured, "boolean");
});

test("app icons, manifests, and route favicon configuration have no missing assets or duplicate app/favicon.ico", () => {
  assert.equal(existsSync("src/app/favicon.ico"), false);
  const layoutSource = readFileSync("src/app/layout.tsx", "utf8");
  const iconUrls = [...layoutSource.matchAll(/url:\s*"(\/[^"]+)"/g)].map((match) => match[1]);
  assert.ok(iconUrls.includes("/favicon.ico"));
  assert.ok(iconUrls.includes("/icon-192.png"));
  assert.ok(iconUrls.includes("/apple-touch-icon.png"));
  for (const url of iconUrls) {
    assert.equal(existsSync(join("public", url.slice(1))), true, `Missing public asset for ${url}`);
  }
  for (const manifestPath of ["public/site.webmanifest", "public/manifest.json"]) {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    assert.equal(manifest.start_url, "/");
    assert.equal(manifest.scope, "/");
    for (const entry of manifest.icons) {
      assert.equal(existsSync(join("public", entry.src.slice(1))), true, `Missing manifest icon ${entry.src}`);
    }
  }
});

test("optionalExternalMetadataUrl skips deprecated broken public endpoints and normalizes valid bases", () => {
  assert.equal(optionalExternalMetadataUrl(undefined), "");
  assert.equal(optionalExternalMetadataUrl("https://api.imdbapi.dev/"), "");
  assert.equal(optionalExternalMetadataUrl("https://seriesgraph.com/"), "");
  assert.equal(optionalExternalMetadataUrl("https://ratings.example.com/v1"), "https://ratings.example.com/v1/");
  assert.equal(optionalExternalMetadataUrl("not-a-url"), "");
});
