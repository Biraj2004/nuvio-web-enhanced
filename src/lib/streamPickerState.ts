import type { StreamItem } from "./addonService";

export type StreamSource = {
  id: string;
  name: string;
  status: "loading" | "ready" | "empty" | "failed";
  streams: StreamItem[];
};

export function orderStreamAddons<T extends { sort_order: number }>(addons: T[]) {
  return [...addons].sort((a, b) => (a.sort_order ?? Infinity) - (b.sort_order ?? Infinity));
}

export function settleStreamSource(sources: StreamSource[], id: string, streams: StreamItem[] | null): StreamSource[] {
  return sources.map((source) => source.id === id
    ? { ...source, status: streams === null ? "failed" : streams.length ? "ready" : "empty", streams: streams ?? [] }
    : source);
}
