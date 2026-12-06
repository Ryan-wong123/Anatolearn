import test from 'node:test';
import assert from 'node:assert/strict';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { USDLoader } from 'three/addons/loaders/USDLoader.js';
import { zipSync, strToU8 } from 'three/addons/libs/fflate.module.js';
test('OBJ models produce a renderable triangle',()=>{
  const model=new OBJLoader().parse('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n');
  assert.equal(model.children[0].geometry.getAttribute('position').count,3);
});
test('USDZ archive loads its embedded USDA mesh without external files',()=>{
  const source=`#usda 1.0
def Xform "Root"
{
  def Mesh "Triangle"
  {
    int[] faceVertexCounts = [3]
    int[] faceVertexIndices = [0, 1, 2]
    point3f[] points = [(0, 0, 0), (1, 0, 0), (0, 1, 0)]
  }
}
`;
  const archive=zipSync({'model.usda':strToU8(source)},{level:0});
  const model=new USDLoader().parse(archive.buffer);
  const meshes=[];model.traverse((object)=>{if(object.isMesh)meshes.push(object);});
  assert.equal(meshes.length,1);
  assert.equal(meshes[0].geometry.getAttribute('position').count,3);
});

// --- T029: compressed delivery copies ---
import { readFileSync } from 'node:fs';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { Box3 } from 'three';
import { modelSources, loadFirstAvailable } from '../src/api/modelSource.ts';

const fixture = (name) => { const b = readFileSync(new URL(`./fixtures/${name}`, import.meta.url)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const parseGlb = (data, decoder) => new Promise((resolve, reject) => { const loader = new GLTFLoader(); if (decoder) loader.setMeshoptDecoder(MeshoptDecoder); loader.parse(data, '', resolve, reject); });
const meshesOf = (scene) => { const meshes = []; scene.traverse((o) => { if (o.isMesh) meshes.push(o); }); return meshes; };
const triangles = (mesh) => (mesh.geometry.index ? mesh.geometry.index.count : mesh.geometry.getAttribute('position').count) / 3;

test('the compressed delivery copy loads with the viewer loader and matches the original mesh for mesh', async () => {
  const original = await parseGlb(fixture('sphere.glb'), false);
  const copy = await parseGlb(fixture('sphere.delivery.glb'), true);
  const a = meshesOf(original.scene), b = meshesOf(copy.scene);
  assert.equal(b.length, a.length, 'same number of meshes (annotations refer to meshes by position)');
  assert.deepEqual(b.map(triangles), a.map(triangles), 'same triangle counts in the same order');
  const boxA = new Box3().setFromObject(original.scene), boxB = new Box3().setFromObject(copy.scene);
  const size = boxA.getSize(new boxA.min.constructor()).length();
  for (const key of ['min', 'max']) for (const axis of ['x', 'y', 'z'])
    assert.ok(Math.abs(boxA[key][axis] - boxB[key][axis]) < size * 1e-3, `bounding box ${key}.${axis} within 0.1% of the model size`);
});

test('without the Meshopt decoder the copy cannot be read, which is why the viewer sets it and falls back to the original', async () => {
  await assert.rejects(() => parseGlb(fixture('sphere.delivery.glb'), false));
});

test('modelSources prefers a usable delivery copy and always ends with the original', () => {
  const base = { file_path: '/models/anatomy/a.glb' };
  assert.deepEqual(modelSources(base), ['/models/anatomy/a.glb']);
  assert.deepEqual(modelSources({ ...base, delivery_path: '/models/anatomy/a.delivery.glb', delivery_format: 'glb-meshopt' }), ['/models/anatomy/a.delivery.glb', '/models/anatomy/a.glb']);
  assert.deepEqual(modelSources({ ...base, delivery_path: '/models/anatomy/a.delivery.glb', delivery_format: 'something-new' }), ['/models/anatomy/a.glb'], 'unknown formats are not used');
  assert.deepEqual(modelSources({ ...base, delivery_path: null, delivery_format: null }), ['/models/anatomy/a.glb']);
  assert.deepEqual(modelSources({ file_path: '/models/anatomy/a.obj', delivery_path: '/models/anatomy/a.delivery.obj', delivery_format: 'glb-meshopt' }), ['/models/anatomy/a.obj'], 'only GLB copies');
});

test('loadFirstAvailable falls back to the next source and reports the last error when all fail', async () => {
  const tried = [];
  assert.equal(await loadFirstAvailable(['copy', 'original'], async (p) => { tried.push(p); if (p === 'copy') throw new Error('bad copy'); return 'loaded ' + p; }), 'loaded original');
  assert.deepEqual(tried, ['copy', 'original']);
  const only = []; assert.equal(await loadFirstAvailable(['copy', 'original'], async (p) => { only.push(p); return p; }), 'copy'); assert.deepEqual(only, ['copy'], 'the original is not fetched when the copy works');
  await assert.rejects(() => loadFirstAvailable(['a', 'b'], async (p) => { throw new Error('fail ' + p); }), /fail b/);
});
