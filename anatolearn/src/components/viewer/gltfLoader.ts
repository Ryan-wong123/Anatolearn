import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

// GLTFLoader that also reads the compressed delivery copies (EXT_meshopt_compression, KHR_mesh_quantization). Uncompressed
// models load exactly as before. The decoder is WebAssembly, so the page's Content-Security-Policy needs 'wasm-unsafe-eval'.
export function createGltfLoader(): GLTFLoader {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  return loader;
}
