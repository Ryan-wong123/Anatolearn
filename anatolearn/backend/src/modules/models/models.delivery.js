// Builds and records the compressed delivery copy of a model (see ../../modelOptimizer.js). Shared by the upload route and
// scripts/optimize-models.js. Every failure leaves the model viewable from its original.
const repository = require('./models.repository');
const storage = require('../../storage');
const optimizer = require('../../modelOptimizer');
const { removeFiles } = require('../../assetCleanup');

const pending = new Set();   // jobs still running in this process; tests and shutdown can wait on idle()

// Returns { deliveryPath, originalSize, deliverySize } or null when no copy was made.
async function buildDeliveryCopy(model) {
  if (!optimizer.canOptimize(model.file_path, Number(model.file_size) || 0)) return null;
  try {
    const original = await storage.readAsset(model.file_path);
    const result = await optimizer.optimizeInWorker(original);
    if (!result) return null;
    const deliveryPath = optimizer.deliveryPathFor(model.file_path);
    await storage.writeAsset(deliveryPath, result.bytes);
    const saved = await repository.setDeliveryCopy([deliveryPath, result.deliverySize, result.format, model.id, model.file_path]);
    if (!saved.rows.length) { await removeFiles([deliveryPath]); return null; }   // deleted or replaced while optimising
    return { deliveryPath, originalSize: result.originalSize, deliverySize: result.deliverySize };
  } catch (error) {
    console.warn(`Could not build a delivery copy for model ${model.id}: ${error.message}`);
    return null;
  }
}
// Fire and forget after the upload response; the model is already usable from its original.
function scheduleDeliveryCopy(model) {
  const job = buildDeliveryCopy(model).finally(() => pending.delete(job));
  pending.add(job);
  return job;
}
const idle = async () => { while (pending.size) await Promise.allSettled([...pending]); };

module.exports = { buildDeliveryCopy, scheduleDeliveryCopy, idle };
