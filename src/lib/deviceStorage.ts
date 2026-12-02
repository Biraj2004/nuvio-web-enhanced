export function deviceStorageKey(name: string, scope: string | null, profile?: number) {
  if (!scope) return null;
  const owner = scope.slice(0, scope.lastIndexOf(":"));
  return profile == null ? `${name}:owner:${owner}` : `${name}:owner:${owner}:${profile}`;
}

export function readDeviceList<T>(storage: Pick<Storage, "getItem">, key: string | null): T[] | null {
  if (!key) return null;
  try {
    const raw: unknown = JSON.parse(storage.getItem(key) || "null");
    return Array.isArray(raw) ? raw : null;
  } catch {
    return null;
  }
}
