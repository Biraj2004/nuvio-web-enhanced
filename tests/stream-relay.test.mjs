import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { Readable } from "node:stream";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import axios from "axios";

// Node --experimental-strip-types requires explicit .ts extensions for relative imports.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith(".") && !/\.[a-z0-9]+$/i.test(specifier) && context.parentURL?.endsWith(".ts")) {
      const candidate = new URL(`${specifier}.ts`, context.parentURL);
      if (existsSync(fileURLToPath(candidate))) {
        return nextResolve(candidate.href, context);
      }
    }
    return nextResolve(specifier, context);
  },
});

const {
  invalidateRelayTarget,
  readMediaMetadata,
  resolveRelayTarget,
  resolveStreamSourceWithMeta,
} = await import("../src/lib/mediaUpstream.ts");

test("resolveStreamSourceWithMeta flags TorBox CDN URLs that embed an account token for server-side relay", async (t) => {
  const addonSource = "https://hdhub.thevolecitor.qzz.io/tb/play?id=synthetic-test";
  const secretToken = "synthetic-account-token-123";
  const torboxTicket = `https://api.torbox.app/v1/api/webdl/requestdl?token=${secretToken}&web_id=99&redirect=true`;
  const cdnWithToken = `https://nexus-008.indi.tb-cdn.pw/dld/movie.mkv?token=${secretToken}`;

  t.mock.method(axios, "request", async ({ url }) => {
    if (String(url).startsWith("https://hdhub.thevolecitor.qzz.io/")) {
      return { status: 307, headers: { location: torboxTicket }, data: Readable.from([]) };
    }
    if (String(url).startsWith("https://api.torbox.app/v1/api/webdl/requestdl")) {
      return {
        status: 200,
        headers: { "content-type": "application/json" },
        data: Readable.from([Buffer.from(JSON.stringify({ success: true, data: cdnWithToken }))]),
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  });

  const resolved = await resolveStreamSourceWithMeta(addonSource);
  assert.equal(resolved.url.href, cdnWithToken);
  assert.equal(resolved.sensitiveToken, true);
});

test("resolveRelayTarget caches approved CDN URLs and readMediaMetadata preserves >8 GiB 4K content-length", async (t) => {
  const addonSource = "https://torrentio.strem.fun/resolve/torbox/synthetic-4k-test";
  const secretToken = "synthetic-account-token-456";
  const torboxTicket = `https://api.torbox.app/v1/api/torrents/requestdl?token=${secretToken}&torrent_id=1&file_id=0`;
  const cdnUrl = `https://nexus-009.indi.tb-cdn.pw/dld/4k-remux.mkv?token=${secretToken}`;
  t.after(() => invalidateRelayTarget(addonSource));

  let resolveCalls = 0;
  t.mock.method(axios, "request", async ({ url, method }) => {
    if (String(url).startsWith("https://torrentio.strem.fun/")) {
      resolveCalls += 1;
      return { status: 302, headers: { location: torboxTicket }, data: Readable.from([]) };
    }
    if (String(url).startsWith("https://api.torbox.app/v1/api/torrents/requestdl")) {
      return {
        status: 200,
        headers: { "content-type": "application/json" },
        data: Readable.from([Buffer.from(JSON.stringify({ success: true, data: cdnUrl }))]),
      };
    }
    if (String(url) === cdnUrl && method === "HEAD") {
      return {
        status: 200,
        headers: {
          "content-type": "application/octet-stream",
          "content-length": "26626087839",
          "accept-ranges": "bytes",
        },
        data: Readable.from([]),
      };
    }
    throw new Error(`Unexpected ${method} URL: ${url}`);
  });

  const first = await resolveRelayTarget(addonSource);
  const second = await resolveRelayTarget(addonSource);
  assert.equal(first.href, cdnUrl);
  assert.equal(second.href, cdnUrl);
  assert.equal(resolveCalls, 1);

  const metadata = await readMediaMetadata(first.href);
  assert.equal(metadata.response.status, 200);
  assert.equal(metadata.response.headers["content-length"], "26626087839");
});
