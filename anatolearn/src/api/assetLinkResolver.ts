// Where should the browser fetch a teaching file from? With S3 storage the API answers with a short-lived presigned link
// (checked once per load); otherwise, or if the request fails, the API path itself, which the backend streams after the same
// checks. This module has no browser or network dependencies so it can be unit tested.
export interface AssetLink {
  url: string;
  presigned: boolean;
  expiresAt: number | null;
}
export interface AssetLinkReply {
  url: string;
  presigned: boolean;
  expires_at: string | null;
}
export type AssetLinkFetcher = (path: string) => Promise<AssetLinkReply>;

// A cached link is reused only while it has at least this long left, so it cannot expire between request and download.
export const LINK_SAFETY_MS = 20_000;

export function createAssetLinkResolver(fetchLink: AssetLinkFetcher, now: () => number = Date.now) {
  const cache = new Map<string, AssetLink>();
  const pending = new Map<string, Promise<AssetLink>>();
  const fallback = (path: string): AssetLink => ({ url: path, presigned: false, expiresAt: null });

  async function load(path: string): Promise<AssetLink> {
    try {
      const reply = await fetchWithShape(fetchLink, path);
      const link: AssetLink = { url: reply.url, presigned: reply.presigned, expiresAt: reply.expires_at ? Date.parse(reply.expires_at) : null };
      if (link.presigned && link.expiresAt !== null && Number.isFinite(link.expiresAt)) cache.set(path, link);
      return link;
    } catch {
      // A refused or failed request falls back to the API path: the backend applies the same checks there, so nothing is bypassed.
      return fallback(path);
    }
  }

  return {
    // `force` skips the cache, used when a link has already expired (for example during long video playback).
    resolve(path: string, { force = false }: { force?: boolean } = {}): Promise<AssetLink> {
      const cached = cache.get(path);
      if (!force && cached && cached.expiresAt !== null && cached.expiresAt - now() > LINK_SAFETY_MS) return Promise.resolve(cached);
      if (force) cache.delete(path);
      const inFlight = pending.get(path);
      if (inFlight && !force) return inFlight;
      const request = load(path).finally(() => { if (pending.get(path) === request) pending.delete(path); });
      pending.set(path, request);
      return request;
    },
    clear() { cache.clear(); pending.clear(); },
  };
}

async function fetchWithShape(fetchLink: AssetLinkFetcher, path: string): Promise<AssetLinkReply> {
  const reply = await fetchLink(path);
  if (!reply || typeof reply.url !== 'string' || reply.url === '') throw new Error('Unexpected link response');
  return { url: reply.url, presigned: reply.presigned === true, expires_at: typeof reply.expires_at === 'string' ? reply.expires_at : null };
}
