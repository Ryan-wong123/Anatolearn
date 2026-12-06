// Presigned-link policy for S3 delivery: which assets may be fetched straight from S3 and for how long.
// Pure functions (environment passed in) so the rules can be unit tested without S3.
const path = require('path');

const MIN_TTL_SECONDS = 10;
const MAX_TTL_SECONDS = 3600;          // hard ceiling, whatever the configuration says
const DEFAULT_TTL_SECONDS = 120;       // models and captions
const DEFAULT_VIDEO_TTL_SECONDS = 900; // video: the player makes later Range requests while it plays
const PRESIGNED_FOLDERS = ['models', 'videos', 'captions'];
const VIDEO_EXTENSIONS = new Set(['.mp4', '.webm']);

function parseTtl(value, fallback) {
  if (value === undefined || value === '') return fallback;
  const number = Number(value);
  return Number.isInteger(number) ? number : NaN;
}

// Returns the lifetime in seconds for an asset, clamped to [MIN_TTL_SECONDS, MAX_TTL_SECONDS].
function linkTtlSeconds(assetPath, env = process.env) {
  const video = VIDEO_EXTENSIONS.has(path.extname(String(assetPath)).toLowerCase());
  const configured = video ? parseTtl(env.ASSET_VIDEO_URL_TTL_SECONDS, DEFAULT_VIDEO_TTL_SECONDS) : parseTtl(env.ASSET_URL_TTL_SECONDS, DEFAULT_TTL_SECONDS);
  const base = Number.isFinite(configured) ? configured : (video ? DEFAULT_VIDEO_TTL_SECONDS : DEFAULT_TTL_SECONDS);
  return Math.min(MAX_TTL_SECONDS, Math.max(MIN_TTL_SECONDS, base));
}

// Only models, videos and captions are delivered by presigned link; thumbnails, materials and downloads keep API streaming.
function canPresign(assetPath) {
  const folder = String(assetPath).split('/')[1];
  return PRESIGNED_FOLDERS.includes(folder);
}

// Startup validation messages for the two lifetime settings (empty when valid).
function checkLinkConfig(env = process.env) {
  const errors = [];
  for (const name of ['ASSET_URL_TTL_SECONDS', 'ASSET_VIDEO_URL_TTL_SECONDS']) {
    const value = parseTtl(env[name], MIN_TTL_SECONDS);
    if (!Number.isInteger(value) || value < MIN_TTL_SECONDS || value > MAX_TTL_SECONDS)
      errors.push(`${name} must be a whole number of seconds from ${MIN_TTL_SECONDS} to ${MAX_TTL_SECONDS}`);
  }
  return errors;
}

module.exports = { linkTtlSeconds, canPresign, checkLinkConfig, MIN_TTL_SECONDS, MAX_TTL_SECONDS, DEFAULT_TTL_SECONDS, DEFAULT_VIDEO_TTL_SECONDS };
