import { readFile } from "node:fs/promises";
import path from "node:path";

export const runtime = "nodejs";
export const dynamic = "force-static";

export async function GET() {
  const crypto = await readFile(path.join(process.cwd(), "node_modules/crypto-js/crypto-js.js"), "utf8");
  return new Response(`<!doctype html><meta charset="utf-8"><title>Scraper runtime</title><script>${crypto.replace(/<\/script/gi, "<\\/script")}</script><script>
    addEventListener("message", ({ data, ports, source }) => {
      if (source !== parent || data?.type !== "nuvio-scraper" || !ports[0]) return;
      const port = ports[0];
      const send = port.postMessage.bind(port);
      const requests = new Map();
      let sequence = 0;
      port.onmessage = ({ data }) => {
        const pending = requests.get(data?.id);
        if (!pending) return;
        requests.delete(data.id);
        if (!data.response) return pending.reject(new Error("Scraper request failed"));
        const { body, headers, ...metadata } = data.response;
        const result = { ...metadata, headers: new Headers(headers), text: async () => body,
          json: async () => { try { return JSON.parse(body); } catch { return null; } },
          clone: () => result };
        pending.resolve(result);
      };
      const fetch = (url, options = {}) => new Promise((resolve, reject) => {
        const id = ++sequence;
        const headers = [...new Headers(options.headers)];
        requests.set(id, { resolve, reject });
        send({ type: "fetch", id, url: String(url), method: options.method, headers, body: options.body });
      });
      async function run() {
        const cheerio = { load: new Function("return (" + data.cheerioLoad + ")")() };
        const globals = { CryptoJS, cheerio, fetch, console, URL, URLSearchParams, AbortController, AbortSignal,
          atob: atob.bind(window), btoa: btoa.bind(window), TextEncoder, TextDecoder,
          SCRAPER_ID: data.scraperId || "", SCRAPER_SETTINGS: data.settings || {},
          require(name) {
            if (["cheerio", "cheerio-without-node-native", "react-native-cheerio"].includes(name)) return cheerio;
            if (name === "crypto-js") return CryptoJS;
            throw new Error("Unsupported scraper module");
          } };
        Object.assign(globals, { globalThis: globals, global: globals, window: globals, self: globals });
        const execute = new Function("args", "const {" + Object.keys(globals).join(",") + "} = this;" +
          "const module = { exports: {} }; const exports = module.exports; (function(){" + data.code +
          "\\n})(); const task = module.exports[args.entry] || globalThis[args.entry];" +
          "return typeof task === 'function' ? task(...args.params) : null;");
        return execute.call(globals, data);
      }
      run().then(result => send({ type: "result", result: Array.isArray(result) ? result : null }))
        .catch(() => send({ type: "result", result: null }));
    });
  </script>`, { headers: {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
    "Referrer-Policy": "no-referrer",
  } });
}
