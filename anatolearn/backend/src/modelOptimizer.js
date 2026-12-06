// Builds a smaller "delivery copy" of a GLB model for viewing, leaving the uploaded original untouched for downloads (FR-19, FR-47).
//
// What it does: removes duplicate and unused data, welds vertices, quantises attributes (KHR_mesh_quantization) and compresses
// the mesh with EXT_meshopt_compression. It does NOT recompress textures: texture compression needs native tools (toktx for
// KTX2, or an image library), so models whose weight is mostly texture shrink little. The copy is kept only when it is at least
// MIN_SAVING smaller; otherwise the model keeps being viewed from the original.
//
// The work is CPU-bound WebAssembly, so `optimizeInWorker` runs it in a worker thread, one job at a time per process, and never
// blocks the API's event loop while students are loading models.
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');

const FORMAT = 'glb-meshopt';
const MIN_SAVING = 0.05;

// The meshes a viewer would create, in scene traversal order: triangle count of every primitive (primitives become separate meshes).
function layout(document) {
  const out = [];
  for (const scene of document.getRoot().listScenes()) scene.traverse((node) => {
    for (const primitive of node.getMesh()?.listPrimitives() || [])
      out.push((primitive.getIndices() || primitive.getAttribute('POSITION'))?.getCount() / 3);
  });
  return out;
}
async function optimizeGlb(bytes) {
  const { NodeIO, Logger } = require('@gltf-transform/core');
  const { EXTMeshoptCompression, KHRMeshQuantization, KHRTextureTransform } = require('@gltf-transform/extensions');
  const { dedup, prune, weld, quantize, meshopt } = require('@gltf-transform/functions');
  const { MeshoptEncoder, MeshoptDecoder } = require('meshoptimizer');
  await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
  const io = new NodeIO().setLogger(new Logger(Logger.Verbosity.SILENT)).registerExtensions([EXTMeshoptCompression, KHRMeshQuantization, KHRTextureTransform])
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
  const document = await io.readBinary(new Uint8Array(bytes));
  const before = layout(document);
  // weld merges only identical vertices (tolerance 0): the library default merges vertices within 0.0001 units, which could
  // blur fine detail on a model measured in metres.
  await document.transform(dedup(), prune(), weld({ tolerance: 0, toleranceNormal: 0 }), quantize(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  // Saved annotations refer to meshes by their position in the scene, so the copy must have the same meshes in the same order
  // with the same triangle counts. If anything differs, there is no copy and the original is viewed instead.
  if (JSON.stringify(layout(document)) !== JSON.stringify(before)) throw new Error('optimisation changed the mesh layout');
  const out = Buffer.from(await io.writeBinary(document));
  return { bytes: out, originalSize: bytes.length, deliverySize: out.length, format: FORMAT };
}

// Worker thread entry: the main thread passes the file bytes in and gets the optimised bytes (or an error message) back.
if (!isMainThread && workerData?.job === 'optimize-glb') {
  optimizeGlb(Buffer.from(workerData.bytes))
    .then((result) => parentPort.postMessage({ ok: true, result: { ...result, bytes: result.bytes } }, [result.bytes.buffer]))
    .catch((error) => parentPort.postMessage({ ok: false, message: error.message }));
}

let queue = Promise.resolve();
// Returns { bytes, originalSize, deliverySize, format } when a worthwhile copy was made, or null (not smaller, or optional step
// failed). Never throws: a model that cannot be optimised is simply viewed from its original.
function optimizeInWorker(bytes, { timeoutMs = Number(process.env.MODEL_OPTIMIZE_TIMEOUT_MS) || 120000 } = {}) {
  const job = queue.then(() => new Promise((resolve) => {
    const worker = new Worker(__filename, { workerData: { job: 'optimize-glb', bytes } });
    const timer = setTimeout(() => { worker.terminate(); console.warn('Model optimisation timed out; the original will be used.'); resolve(null); }, timeoutMs);
    worker.once('message', (message) => {
      clearTimeout(timer);
      if (!message.ok) { console.warn(`Model optimisation failed (${message.message}); the original will be used.`); return resolve(null); }
      const { result } = message;
      resolve(result.deliverySize <= result.originalSize * (1 - MIN_SAVING) ? { ...result, bytes: Buffer.from(result.bytes) } : null);
    });
    worker.once('error', (error) => { clearTimeout(timer); console.warn(`Model optimisation failed (${error.message}); the original will be used.`); resolve(null); });
  }));
  queue = job.catch(() => {});
  return job;
}

const enabled = (env = process.env) => env.MODEL_OPTIMIZE !== 'false';
const maxBytes = (env = process.env) => (Number(env.MODEL_OPTIMIZE_MAX_MB) > 0 ? Number(env.MODEL_OPTIMIZE_MAX_MB) : 100) * 1024 * 1024;
// Only self-contained binary glTF is optimised; other formats are viewed from the original.
const canOptimize = (assetPath, size, env = process.env) => enabled(env) && /\.glb$/i.test(assetPath) && size > 0 && size <= maxBytes(env);
const deliveryPathFor = (assetPath) => assetPath.replace(/\.glb$/i, '.delivery.glb');

module.exports = { optimizeGlb, optimizeInWorker, canOptimize, deliveryPathFor, FORMAT, MIN_SAVING };
