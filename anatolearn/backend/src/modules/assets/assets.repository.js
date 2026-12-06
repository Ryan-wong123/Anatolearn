const pool = require('../../db');
const { cachedRead } = require('../../cache');
async function findAssetOwners(parameters) {
    return pool.query(`SELECT program_id, is_published, owner_id FROM models WHERE file_path = $1 OR thumbnail_path = $1 OR delivery_path = $1
    UNION ALL SELECT program_id, is_published, owner_id FROM videos WHERE video_path = $1 OR thumbnail_path = $1 OR captions_path = $1
    UNION ALL SELECT program_id, is_published, owner_id FROM resources WHERE file_path = $1`, parameters);
}
async function listGltfModels() {
    return pool.query("SELECT * FROM models WHERE file_path ILIKE '%.gltf'");
}
// Who owns a stored file (programme, publish state, owner) is the same for every viewer, so it is cached; canRead() still runs
// per user on every request. Models, videos and resources all bump the 'catalog' cache version in the transaction that changes
// them, so unpublishing or reassigning content takes effect at commit, not after the TTL (which only bounds Redis memory).
module.exports = {
    findAssetOwners: cachedRead('catalog', 'assets.findAssetOwners', 300, findAssetOwners),
    listGltfModels: cachedRead('catalog', 'assets.listGltfModels', 300, listGltfModels),
};
