// Builds a valid binary glTF 2.0 file of roughly the requested size: one non-indexed triangle mesh
// (positions + normals, 24 bytes per vertex). Synthetic geometry, used only for load-time benchmarking.
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function buildGlb(targetBytes) {
  const vertices = Math.max(3, Math.floor(targetBytes / 24 / 3) * 3);
  const positions = new Float32Array(vertices * 3), normals = new Float32Array(vertices * 3);
  // A dense sphere-like surface: each triangle is a small sliver around a point on the sphere.
  for (let i = 0; i < vertices; i += 3) {
    const u = (i / vertices) * Math.PI * 2 * 40, v = Math.acos(1 - 2 * ((i * 0.6180339887) % 1));
    const cx = Math.sin(v) * Math.cos(u), cy = Math.cos(v), cz = Math.sin(v) * Math.sin(u);
    for (let k = 0; k < 3; k++) {
      const o = (i + k) * 3, d = 0.002 * k;
      positions.set([cx + d, cy + d * 0.5, cz - d], o);
      normals.set([cx, cy, cz], o);
    }
  }
  const bin = Buffer.concat([Buffer.from(positions.buffer), Buffer.from(normals.buffer)]);
  const json = {
    asset: { version: '2.0', generator: 'anatolearn-perf' },
    scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, mode: 4 }] }],
    buffers: [{ byteLength: bin.length }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: positions.byteLength }, { buffer: 0, byteOffset: positions.byteLength, byteLength: normals.byteLength }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: vertices, type: 'VEC3', min: [-1.1, -1.1, -1.1], max: [1.1, 1.1, 1.1] },
      { bufferView: 1, componentType: 5126, count: vertices, type: 'VEC3' },
    ],
  };
  let jsonBuf = Buffer.from(JSON.stringify(json));
  jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc((4 - (jsonBuf.length % 4)) % 4, 0x20)]);
  const total = 12 + 8 + jsonBuf.length + 8 + bin.length;
  const header = Buffer.alloc(12); header.write('glTF', 0); header.writeUInt32LE(2, 4); header.writeUInt32LE(total, 8);
  const jh = Buffer.alloc(8); jh.writeUInt32LE(jsonBuf.length, 0); jh.write('JSON', 4);
  const bh = Buffer.alloc(8); bh.writeUInt32LE(bin.length, 0); bh.write('BIN\0', 4);
  return Buffer.concat([header, jh, jsonBuf, bh, bin]);
}

export function writeGlb(path, targetBytes) {
  mkdirSync(dirname(path), { recursive: true });
  const glb = buildGlb(targetBytes);
  writeFileSync(path, glb);
  return glb.length;
}
