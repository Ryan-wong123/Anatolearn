// A GLB with one uncompressed sphere mesh (segments x segments quads), for optimiser tests. About 48 bytes per quad.
const { Document, NodeIO } = require('@gltf-transform/core');
async function makeGlb(segments = 200, meshCount = 1) {
  const pos = [], nor = [], idx = [];
  for (let i = 0; i <= segments; i += 1) {
    const t = (i / segments) * Math.PI;
    for (let j = 0; j <= segments; j += 1) {
      const p = (j / segments) * 2 * Math.PI;
      const x = Math.sin(t) * Math.cos(p), y = Math.cos(t), z = Math.sin(t) * Math.sin(p);
      pos.push(x * (1 + 0.01 * Math.sin(40 * x * y)), y, z); nor.push(x, y, z);
    }
  }
  for (let i = 0; i < segments; i += 1) for (let j = 0; j < segments; j += 1) { const a = i * (segments + 1) + j, b = a + segments + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  const doc = new Document(); const buffer = doc.createBuffer();
  const acc = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const scene = doc.createScene();
  // Several separate meshes with identical content: the optimiser merges duplicates, but the viewer must still see them all.
  for (let m = 0; m < meshCount; m += 1) {
    const mesh = doc.createMesh().addPrimitive(doc.createPrimitive().setAttribute('POSITION', acc('VEC3', new Float32Array(pos))).setAttribute('NORMAL', acc('VEC3', new Float32Array(nor))).setIndices(acc('SCALAR', new Uint32Array(idx))));
    scene.addChild(doc.createNode().setMesh(mesh).setTranslation([m * 1.2, 0, 0]));
  }
  return Buffer.from(await new NodeIO().writeBinary(doc));
}
module.exports = { makeGlb };
