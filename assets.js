// Loads the GLB files (characters + equipment) and reports progress.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export const MODEL_URLS = {
  male: 'assets/models/pt_male.glb',
  female: 'assets/models/pt_female.glb',
  equip: 'assets/models/equipment.glb',
};

function loadOne(loader, url, onBytes) {
  return new Promise((resolve, reject) => {
    loader.load(url, resolve, (e) => { if (e.lengthComputable) onBytes(e.loaded, e.total); }, (err) => {
      reject(new Error('โหลดไม่สำเร็จ: ' + url + (err && err.message ? ' (' + err.message + ')' : '')));
    });
  });
}

export async function loadAssets(onProgress = () => {}) {
  const loader = new GLTFLoader();
  const seen = {};
  const report = (k) => (l, t) => {
    seen[k] = [l, t];
    let L = 0, T = 0;
    for (const v of Object.values(seen)) { L += v[0]; T += v[1]; }
    onProgress(T ? L / T : 0);
  };
  const keys = Object.keys(MODEL_URLS);
  const gltfs = await Promise.all(keys.map((k) => loadOne(loader, MODEL_URLS[k], report(k))));
  const out = {};
  keys.forEach((k, i) => { out[k] = gltfs[i]; });

  // equipment library: each top-level node of equipment.glb is one item
  const library = new Map();
  for (const n of out.equip.scene.children) library.set(n.name, n);
  out.equipLibrary = library;
  out.cloneEquip = (name) => {
    const src = library.get(name);
    if (!src) throw new Error('ไม่พบอุปกรณ์ในไฟล์ GLB: ' + name);
    return src.clone(true); // geometry + materials are shared between clones
  };
  out.equipNames = [...library.keys()];
  onProgress(1);
  return out;
}
