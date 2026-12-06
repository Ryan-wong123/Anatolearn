// Usage: node scripts/optimize-models.js [--force]
// Builds the compressed delivery copy for GLB models that do not have one (all GLB models with --force), measuring both sizes.
// Needed once after upgrading so existing models get a copy; new uploads are optimised automatically. Safe to repeat: without
// --force it skips models that already have a copy. The original file is never changed. MODEL_OPTIMIZE=false disables it.
const pool = require('../src/db');
const repository = require('../src/modules/models/models.repository');
const { buildDeliveryCopy } = require('../src/modules/models/models.delivery');

const mb = (bytes) => (bytes / 1048576).toFixed(2);
(async () => {
  const force = process.argv.includes('--force');
  const { rows } = await repository.listForOptimization([force]);
  let made = 0, skipped = 0, before = 0, after = 0;
  for (const model of rows) {
    const result = await buildDeliveryCopy(model);
    if (!result) { skipped += 1; console.log(`model ${model.id}: no copy (not smaller, too large, or failed)`); continue; }
    made += 1; before += result.originalSize; after += result.deliverySize;
    console.log(`model ${model.id}: ${mb(result.originalSize)} MB -> ${mb(result.deliverySize)} MB`);
  }
  console.log(`${made} delivery copies built, ${skipped} skipped${made ? `; ${mb(before)} MB -> ${mb(after)} MB (${Math.round((1 - after / before) * 100)}% smaller)` : ''}`);
})().catch((error) => { console.error(error.message); process.exitCode = 1; }).finally(() => pool.end());
