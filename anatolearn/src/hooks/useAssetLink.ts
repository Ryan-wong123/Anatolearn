import { useCallback, useEffect, useState } from 'react';
import { resolveAssetLink } from '../api/assetLink';
import type { AssetLink } from '../api/assetLink';

// The URL to give a <video>, <track> or loader for a teaching file, or null while it is being resolved.
// `refresh` fetches a new link (for a presigned link that expired during playback).
export function useAssetLink(path: string | null | undefined) {
  const [state, setState] = useState<{ path: string; link: AssetLink } | null>(null);
  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    void resolveAssetLink(path).then((link) => { if (!cancelled) setState({ path, link }); });
    return () => { cancelled = true; };
  }, [path]);
  const link = path && state?.path === path ? state.link : null;
  const refresh = useCallback(async () => {
    if (!path) return null;
    const next = await resolveAssetLink(path, { force: true });
    setState({ path, link: next });
    return next;
  }, [path]);
  return { url: link?.url ?? null, presigned: link?.presigned ?? false, refresh };
}
