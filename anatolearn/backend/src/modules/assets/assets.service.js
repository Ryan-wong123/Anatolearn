const repository = require('./assets.repository');
const path = require('path');
const { canRead } = require('../../access');
const storage = require('../../storage');
const { linkTtlSeconds, canPresign } = require('../../assetLinks');

// Shared access decision for streaming and for link issuing. `direct` is true when the path itself is a stored file of a
// readable model, video or resource; legacy glTF companion files are readable only through their model and are not direct.
async function authorize(user, assetPath) {
    const candidates = await repository.findAssetOwners([assetPath]);
    if (candidates.rows.some((row) => canRead(user, row))) return { allowed: true, direct: true };
    if (assetPath.startsWith('/models/')) {
        for (const model of (await repository.listGltfModels()).rows)
            if (canRead(user, model) && await storage.referencesAsset(model, assetPath)) return { allowed: true, direct: false };
    }
    return { allowed: false, direct: false };
}
// Authorised bytes may be kept by the browser that asked for them but never by a shared cache. `no-cache` makes the browser
// ask again every time: the API re-runs the access checks (now one cached lookup) and answers 304 from the ETag/Last-Modified
// validators, so the file is not re-sent but access that was removed is refused at the next request. A max-age would let a
// browser keep showing content after it was unpublished.
const REVALIDATE = 'private, no-cache';
async function getTeachingAsset(input) {
    const outcomeMeta = { headers: {}, cookies: [] };
    const assetPath = decodeURIComponent(input.path);
    const { allowed } = await authorize(input.user, assetPath);
    if (!allowed)
        return ({ ...outcomeMeta, status: 404, kind: 'json', body: { message: 'Asset not found' } });
    if (storage.REMOTE) {
        (outcomeMeta.headers['Cache-Control'] = REVALIDATE);
        (outcomeMeta.headers['X-Content-Type-Options'] = 'nosniff');
        if (/\.(docx?|usdz)$/i.test(assetPath))
            outcomeMeta.headers['Content-Disposition'] = 'attachment';
        return ({ ...outcomeMeta, status: 200, kind: 'object', assetPath, conditional: { ifNoneMatch: input.headers?.['if-none-match'], ifModifiedSince: input.headers?.['if-modified-since'] } });
    }
    const root = path.resolve(storage.ROOT);
    const absolute = path.resolve(root, '.' + assetPath);
    if (!absolute.startsWith(root + path.sep))
        return ({ ...outcomeMeta, status: 400, kind: 'json', body: { message: 'Invalid asset path' } });
    (outcomeMeta.headers['Cache-Control'] = REVALIDATE);
    (outcomeMeta.headers['X-Content-Type-Options'] = 'nosniff');
    if (/\.(docx?|usdz)$/i.test(absolute))
        outcomeMeta.headers['Content-Disposition'] = 'attachment';
    return ({ ...outcomeMeta, status: 200, kind: 'file', path: absolute });
}
// Where should the browser fetch this asset from? With S3 storage and a model, video or caption it is a short-lived
// presigned link for exactly this object, issued only after the same checks as streaming. Everything else (local storage,
// thumbnails, materials, legacy glTF companions) returns the API path, which streams as before.
async function getAssetLink(input) {
    const outcomeMeta = { headers: { 'Cache-Control': 'no-store' }, cookies: [] };
    const requested = typeof input.query?.path === 'string' ? input.query.path : '';
    if (!requested.startsWith('/') || requested.includes('..') || requested.includes('\\') || requested.length > 500)
        return ({ ...outcomeMeta, status: 400, kind: 'json', body: { message: 'A valid asset path is required' } });
    const { allowed, direct } = await authorize(input.user, requested);
    if (!allowed)
        return ({ ...outcomeMeta, status: 404, kind: 'json', body: { message: 'Asset not found' } });
    if (!storage.REMOTE || !direct || !canPresign(requested))
        return ({ ...outcomeMeta, status: 200, kind: 'json', body: { url: requested, presigned: false, expires_at: null } });
    const ttlSeconds = linkTtlSeconds(requested);
    const link = await storage.presignGet(requested, { ttlSeconds });
    return ({ ...outcomeMeta, status: 200, kind: 'json', body: { url: link.url, presigned: true, expires_at: link.expiresAt } });
}
module.exports = { getTeachingAsset, getAssetLink };
