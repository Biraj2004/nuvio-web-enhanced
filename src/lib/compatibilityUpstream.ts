import { Agent as HttpAgent } from "node:http";
import { Agent as HttpsAgent } from "node:https";
import type { AxiosRequestConfig } from "axios";
import { lookupMediaAddress, resolvableSourceUrl } from "./mediaPolicy";

export const compatibilityUpstream: AxiosRequestConfig = {
  httpAgent: new HttpAgent({ lookup: lookupMediaAddress }),
  httpsAgent: new HttpsAgent({ lookup: lookupMediaAddress, minVersion: "TLSv1.2" }),
  proxy: false,
  maxRedirects: 5,
  timeout: 12_000,
  maxContentLength: 8 * 1024 * 1024,
  maxBodyLength: 1024 * 1024,
  beforeRedirect(options) {
    const url = `${options.protocol}//${options.hostname}${options.port ? `:${options.port}` : ""}/`;
    if (!resolvableSourceUrl(url) || options.auth) throw new Error("Unsupported proxy redirect");
  },
};

export async function readBoundedJson(request: Request, limit: number): Promise<unknown> {
  if (!request.body || Number(request.headers.get("content-length")) > limit) throw new Error("Invalid request body");
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let body = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(body + decoder.decode());
      size += value.byteLength;
      if (size > limit) throw new Error("Request body too large");
      body += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
