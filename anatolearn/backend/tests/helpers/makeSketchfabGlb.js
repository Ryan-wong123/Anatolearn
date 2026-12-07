// A GLB shaped like the ones Sketchfab hands out: a generator string and licence in the asset block, a rotated and scaled root
// ("Sketchfab_model" turning a Y-up export into the scene), nested nodes, several meshes sharing one textured material that uses
// KHR_texture_transform, node and mesh extras, and an embedded PNG. Built with glTF-Transform so the bytes are a valid GLB.
const { Document, NodeIO } = require('@gltf-transform/core');
const { KHRTextureTransform, KHRMaterialsEmissiveStrength } = require('@gltf-transform/extensions');
const png = Buffer.from('89504e470d0a1a0a0000000d494844520000000200000002080600000072b60d240000001649444154789c63b87362d5ff281b8dff0c2002c4010058a00a1556412e630000000049454e44ae426082', 'hex');
async function makeSketchfabGlb({ copyright = 'author: Anatomy Dept (CC-BY-4.0)', segments = 0 } = {}) {
  const doc = new Document(); const buffer = doc.createBuffer();
  doc.getRoot().getAsset().generator = 'Sketchfab-12.68.0'; doc.getRoot().getAsset().copyright = copyright;
  const texture = doc.createTexture('base').setImage(new Uint8Array(png)).setMimeType('image/png');
  const material = doc.createMaterial('bone').setBaseColorTexture(texture).setRoughnessFactor(0.8).setMetallicFactor(0).setEmissiveFactor([0.1, 0.1, 0.1]);
  material.getBaseColorTextureInfo().setExtension('KHR_texture_transform', doc.createExtension(KHRTextureTransform).createTransform().setScale([2, 2]));
  material.setExtension('KHR_materials_emissive_strength', doc.createExtension(KHRMaterialsEmissiveStrength).createEmissiveStrength().setEmissiveStrength(1.5));
  const acc = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const quad = (z) => doc.createPrimitive().setMaterial(material)
    .setAttribute('POSITION', acc('VEC3', new Float32Array([-1, -1, z, 1, -1, z, 1, 1, z, -1, 1, z])))
    .setAttribute('NORMAL', acc('VEC3', new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1])))
    .setAttribute('TEXCOORD_0', acc('VEC2', new Float32Array([0, 0, 1, 0, 1, 1, 0, 1])))
    .setIndices(acc('SCALAR', new Uint16Array([0, 1, 2, 0, 2, 3])));
  // With `segments`, the femur is a textured sphere of that many segments (a few hundred KB), like a scanned bone; otherwise a quad.
  const sphere = () => {
    const pos = [], nor = [], uv = [], idx = [];
    for (let i = 0; i <= segments; i += 1) for (let j = 0; j <= segments; j += 1) {
      const t = (i / segments) * Math.PI, p = (j / segments) * 2 * Math.PI, x = Math.sin(t) * Math.cos(p), y = Math.cos(t), z = Math.sin(t) * Math.sin(p);
      pos.push(x * (1 + 0.01 * Math.sin(40 * x * y)), y, z); nor.push(x, y, z); uv.push(j / segments, i / segments);
    }
    for (let i = 0; i < segments; i += 1) for (let j = 0; j < segments; j += 1) { const a = i * (segments + 1) + j, b = a + segments + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
    return doc.createPrimitive().setMaterial(material).setAttribute('POSITION', acc('VEC3', new Float32Array(pos))).setAttribute('NORMAL', acc('VEC3', new Float32Array(nor)))
      .setAttribute('TEXCOORD_0', acc('VEC2', new Float32Array(uv))).setIndices(acc('SCALAR', new Uint32Array(idx)));
  };
  const femur = doc.createMesh('femur_low').addPrimitive(segments ? sphere() : quad(0)).setExtras({ source: 'sketchfab' });
  const tibia = doc.createMesh('tibia_low').addPrimitive(quad(0.5));
  const root = doc.createNode('Sketchfab_model').setRotation([-0.7071068, 0, 0, 0.7071068]).setExtras({ uid: 'abc123' });
  const group = doc.createNode('root').setScale([0.01, 0.01, 0.01]);
  const a = doc.createNode('femur').setMesh(femur).setScale([100, 100, 100]);
  const b = doc.createNode('tibia').setMesh(tibia).setTranslation([0, -150, 0]).setScale([100, 100, 100]);
  group.addChild(a); group.addChild(b); root.addChild(group);
  doc.createScene('Sketchfab_Scene').addChild(root);
  return Buffer.from(await new NodeIO().registerExtensions([KHRTextureTransform, KHRMaterialsEmissiveStrength]).writeBinary(doc));
}
module.exports = { makeSketchfabGlb, png };
