// Writes a model's labels into a GLB's own JSON (the glTF `extras` of the root object) without touching the binary data:
// geometry, textures, names and every extra the file already had are kept exactly (FR-48). The new JSON chunk is padded to a
// multiple of four bytes as GLB requires. Returns null when the bytes are not a GLB this can safely rewrite, and the caller then
// serves the original unchanged.
const MAGIC = 0x46546c67, VERSION = 2, JSON_CHUNK = 0x4e4f534a;
const FORMAT = 'anatolearn-labels';

function labelRecord(row) {
  // The projected mask's cached geometry is a rebuildable copy of the mesh and can be large; the rest is the label's own data.
  const data = row.annotation_data && typeof row.annotation_data === 'object' ? { ...row.annotation_data } : {};
  if (data.projectedMask && typeof data.projectedMask === 'object') { const { cachedGeometry, ...mask } = data.projectedMask; data.projectedMask = mask; }
  return { id: row.id, type: row.annotation_type, label: row.label, description: row.description ?? null, color: row.color ?? null, data };
}

function embedLabels(bytes, { title, labels }) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 20 || bytes.readUInt32LE(0) !== MAGIC || bytes.readUInt32LE(4) !== VERSION) return null;
  if (bytes.readUInt32LE(8) !== bytes.length) return null;
  const jsonLength = bytes.readUInt32LE(12);
  if (bytes.readUInt32LE(16) !== JSON_CHUNK || 20 + jsonLength > bytes.length) return null;
  let json;
  try { json = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString('utf8')); } catch { return null; }
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null;
  json.extras = { ...(json.extras && typeof json.extras === 'object' ? json.extras : {}), anatolearn: { format: FORMAT, version: 1, model: title, labels: labels.map(labelRecord) } };
  let text = Buffer.from(JSON.stringify(json), 'utf8');
  const padded = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const rest = bytes.subarray(20 + jsonLength);
  const header = Buffer.alloc(20);
  header.writeUInt32LE(MAGIC, 0); header.writeUInt32LE(VERSION, 4);
  header.writeUInt32LE(20 + padded.length + rest.length, 8);
  header.writeUInt32LE(padded.length, 12); header.writeUInt32LE(JSON_CHUNK, 16);
  return Buffer.concat([header, padded, rest]);
}
module.exports = { embedLabels, FORMAT };
