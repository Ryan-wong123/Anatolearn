import { api } from './api';
import { createAssetLinkResolver } from './assetLinkResolver';
import type { AssetLink } from './assetLinkResolver';

// One resolver for the whole app, so the viewer, quiz questions and video pages share cached links.
const resolver = createAssetLinkResolver((path) => api.getAssetLink(path));

export type { AssetLink };
export const resolveAssetLink = (path: string, options?: { force?: boolean }) => resolver.resolve(path, options);
export const clearAssetLinks = () => resolver.clear();
