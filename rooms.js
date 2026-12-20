// Builds the six therapy rooms. Equipment comes from equipment.glb; simple decor is built from primitives.
import * as THREE from 'three';
import { ROOMS } from './data.js';

const W = 14, D = 12, H = 5.2;                  // room size (x, z, height)
const BOUNDS = { minX: -6.4, maxX: 6.4, minZ: -5.4, maxZ: 6.6 };
const FONT = "'Noto Sans Thai','Prompt','Sarabun','Tahoma',system-ui,sans-serif";

const THEMES = {
  reception: { f1: '#efe3cf', f2: '#e6d6bb', wall: '#e0f4f1', trim: '#4fc3b0', acc: '#4fc3b0' },
  gait:      { f1: '#e3ecf2', f2: '#d8e3eb', wall: '#e3f0fb', trim: '#65bce8', acc: '#65bce8' },
  treatment: { f1: '#e9f1ee', f2: '#dfeae6', wall: '#e6f6f0', trim: '#5bbfae', acc: '#5bbfae' },
  exercise:  { f1: '#e6e1f1', f2: '#dcd5ec', wall: '#efe9fb', trim: '#9b86e0', acc: '#9b86e0' },
  balance:   { f1: '#e2f1e8', f2: '#d6eadd', wall: '#e8f7ee', trim: '#7fd8a8', acc: '#7fd8a8' },
  pediatric: { f1: '#fbeacb', f2: '#f7dfb4', wall: '#fff1f4', trim: '#ff9eae', acc: '#ff9eae' },
};

const matCache = new Map();
function mat(hex, o = {}) {
  const k = hex + JSON.stringify(o);
  if (!matCache.has(k)) {
    matCache.set(k, new THREE.MeshStandardMaterial({ color: hex, roughness: o.r ?? 0.7, metalness: o.m ?? 0, envMapIntensity: 0.4,
      emissive: o.e || 0x000000, emissiveIntensity: o.ei ?? 0, transparent: !!o.t, opacity: o.o ?? 1, side: o.side ?? THREE.FrontSide }));
  }
  return matCache.get(k);
}

const geoCache = new Map();
function boxGeo(w, h, d) {
  const k = w + ',' + h + ',' + d;
  if (!geoCache.has(k)) geoCache.set(k, new THREE.BoxGeometry(w, h, d));
  return geoCache.get(k);
}

function checkerTexture(c1, c2) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const g = cv.getContext('2d');
  g.fillStyle = c1; g.fillRect(0, 0, 128, 128);
  g.fillStyle = c2; g.fillRect(0, 0, 64, 64); g.fillRect(64, 64, 64, 64);
  g.strokeStyle = 'rgba(0,0,0,0.05)'; g.lineWidth = 2; g.strokeRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(W / 2, D / 2);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

export function labelTexture(text, { bg = '#ffffff', fg = '#24364b', size = 64, pad = 28, border = null } = {}) {
  const cv = document.createElement('canvas'); const g = cv.getContext('2d');
  g.font = `700 ${size}px ${FONT}`;
  const w = Math.ceil(g.measureText(text).width) + pad * 2, h = size + pad * 1.2;
  cv.width = w; cv.height = h;
  g.font = `700 ${size}px ${FONT}`; g.textBaseline = 'middle'; g.textAlign = 'center';
  const r = h / 2;
  g.fillStyle = bg; g.beginPath(); g.moveTo(r, 0); g.arcTo(w, 0, w, h, r); g.arcTo(w, h, 0, h, r); g.arcTo(0, h, 0, 0, r); g.arcTo(0, 0, w, 0, r); g.fill();
  if (border) { g.lineWidth = 6; g.strokeStyle = border; g.stroke(); }
  g.fillStyle = fg; g.fillText(text, w / 2, h / 2 + 2);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  t.userData = { aspect: w / h };
  return t;
}

function signPlane(text, height, opts) {
  const t = labelTexture(text, opts);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(height * t.userData.aspect, height),
    new THREE.MeshBasicMaterial({ map: t, transparent: true }));
  return m;
}

export class RoomFactory {
  constructor(assets) { this.assets = assets; this.cache = new Map(); }

  get(id) {
    if (!this.cache.has(id)) this.cache.set(id, this.build(id));
    return this.cache.get(id);
  }

  build(id) {
    const idx = ROOMS.findIndex((r) => r.id === id);
    const meta = ROOMS[idx];
    const th = THEMES[id];
    const group = new THREE.Group(); group.name = 'room_' + id;
    const room = { id, meta, group, colliders: [], pickMeshes: [], bounds: BOUNDS, doors: [], tick: [], spawn: {}, objects: [] };
    const self = this;

    // ---------- helpers bound to this room ----------
    const add = (o, parent = group) => { parent.add(o); return o; };
    const bx = (w, h, d, color, x, y, z, parent = group, o = {}) => {
      const m = new THREE.Mesh(boxGeo(w, h, d), mat(color, o));
      m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; parent.add(m); return m;
    };
    const pickable = (obj, key, extra = {}) => {
      obj.userData.key = key; Object.assign(obj.userData, extra);
      obj.traverse((m) => { if (m.isMesh || m.isInstancedMesh) { m.userData.pickRoot = obj; room.pickMeshes.push(m); } });
      room.objects.push(obj);
      return obj;
    };
    const circle = (x, z, r) => room.colliders.push({ x, z, r });
    const autoCollide = (o) => {
      const b = new THREE.Box3().setFromObject(o); const s = b.getSize(new THREE.Vector3()); const c = b.getCenter(new THREE.Vector3());
      const long = Math.max(s.x, s.z), short = Math.min(s.x, s.z);
      if (long / short > 1.5) {
        const n = Math.max(2, Math.round(long / short)), r = short / 2 * 0.9;
        for (let i = 0; i < n; i++) {
          const t = n === 1 ? 0 : (i / (n - 1) - 0.5) * (long - short);
          if (s.x >= s.z) circle(c.x + t, c.z, r); else circle(c.x, c.z + t, r);
        }
      } else circle(c.x, c.z, Math.max(s.x, s.z) / 2 * 0.9);
    };
    const keyOf = (n) => (n.startsWith('ball_') ? 'exercise_ball' : n.startsWith('dumbbell') && n !== 'dumbbell_rack' ? 'dumbbell' : n);
    const place = (name, x, z, o = {}) => {
      const e = self.assets.cloneEquip(name);
      e.position.set(x, o.y || 0, z); e.rotation.y = o.ry || 0;
      if (o.s) e.scale.setScalar(o.s);
      e.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
      group.add(e); e.updateMatrixWorld(true);
      pickable(e, keyOf(name), { equipName: name });
      // invisible click proxy so hollow items (bars, walker, wheelchair...) are easy to hit, also with a finger
      const bb = new THREE.Box3().setFromObject(e), bs = bb.getSize(new THREE.Vector3()), bc = bb.getCenter(new THREE.Vector3());
      const px = new THREE.Mesh(boxGeo(bs.x, bs.y, bs.z), new THREE.MeshBasicMaterial({ visible: false }));
      px.position.copy(bc); px.userData.pickRoot = e; px.userData.proxy = true; group.add(px); room.pickMeshes.push(px);
      if (o.collide === 'auto') autoCollide(e); else if (o.collide) o.collide.forEach(([cx, cz, r]) => circle(cx, cz, r));
      return e;
    };

    // ---------- shell: floor, walls, skirting, windows ----------
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshStandardMaterial({ map: checkerTexture(th.f1, th.f2), roughness: 0.85, envMapIntensity: 0.3 }));
    floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; group.add(floor);
    room.floor = floor;

    const wallMat = mat(th.wall, { r: 0.95 });
    const wain = mat(th.trim, { r: 0.8 });
    const mkWall = (w, ry, x, z) => {
      const wl = new THREE.Mesh(new THREE.PlaneGeometry(w, H), wallMat);
      wl.position.set(x, H / 2, z); wl.rotation.y = ry; wl.receiveShadow = true; group.add(wl);
      const lo = new THREE.Mesh(new THREE.PlaneGeometry(w, 1.1), wain);
      const nx = Math.sin(ry), nz = Math.cos(ry);
      lo.position.set(x + nx * 0.01, 0.55, z + nz * 0.01); lo.rotation.y = ry; group.add(lo);
      return wl;
    };
    mkWall(W, 0, 0, -D / 2);
    mkWall(D, Math.PI / 2, -W / 2, 0);
    mkWall(D, -Math.PI / 2, W / 2, 0);
    bx(W, 0.18, 0.12, '#ffffff', 0, 1.15, -D / 2 + 0.06);
    bx(0.12, 0.18, D, '#ffffff', -W / 2 + 0.06, 1.15, 0);
    bx(0.12, 0.18, D, '#ffffff', W / 2 - 0.06, 1.15, 0);
    bx(W, 0.25, 0.2, '#ffffff', 0, 0.12, -D / 2 + 0.1);

    const sky = new THREE.MeshBasicMaterial({ color: '#bfe6ff' });
    const windowAt = (wall, p) => {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.8), sky));
      for (const [w, h, x, y] of [[2.6, .12, 0, .96], [2.6, .12, 0, -.96], [.12, 2.04, -1.26, 0], [.12, 2.04, 1.26, 0], [.08, 1.8, 0, 0], [2.4, .08, 0, 0]]) {
        const f = new THREE.Mesh(boxGeo(w, h, .1), mat('#ffffff')); f.position.set(x, y, .03); g.add(f);
      }
      if (wall === 'back') { g.position.set(p, 3.0, -D / 2 + 0.02); }
      if (wall === 'left') { g.position.set(-W / 2 + 0.02, 3.0, p); g.rotation.y = Math.PI / 2; }
      if (wall === 'right') { g.position.set(W / 2 - 0.02, 3.0, p); g.rotation.y = -Math.PI / 2; }
      group.add(g);
    };
    windowAt('back', -4.2); windowAt('back', 4.2);
    windowAt('left', 3.0); windowAt('right', 3.0);

    const title = signPlane(meta.icon + ' ' + meta.title, 0.7, { bg: th.trim, fg: '#ffffff', size: 70 });
    title.position.set(0, 4.35, -D / 2 + 0.03); group.add(title);

    // ---------- doors to neighbouring rooms ----------
    const mkDoor = (side, toId) => {
      const to = ROOMS.find((r) => r.id === toId);
      const g = new THREE.Group(); const sx = side === 'right' ? 1 : -1;
      g.position.set(sx * (W / 2 - 0.03), 0, -2); g.rotation.y = side === 'right' ? -Math.PI / 2 : Math.PI / 2;
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 3.3), mat('#bff3e4', { e: '#7fe8cc', ei: 0.55, r: 0.4 }));
      panel.position.y = 1.65; g.add(panel);
      for (const [w, h, x, y] of [[2.2, .2, 0, 3.4], [.2, 3.5, -1.05, 1.75], [.2, 3.5, 1.05, 1.75]]) {
        const f = new THREE.Mesh(boxGeo(w, h, .14), mat('#ffffff')); f.position.set(x, y, .04); g.add(f);
      }
      const knob = new THREE.Mesh(new THREE.SphereGeometry(.08, 10, 8), mat('#b8c4cc', { m: .5, r: .3 })); knob.position.set(.7, 1.6, .06); g.add(knob);
      const lab = signPlane((side === 'right' ? '→ ' : '← ') + to.title, 0.46, { bg: '#ffffff', fg: '#24364b', size: 56, border: th.trim });
      lab.position.set(0, 3.9, .08); g.add(lab);
      group.add(g);
      panel.userData.pickRoot = g; room.pickMeshes.push(panel);
      g.userData.door = { to: toId, side };
      room.doors.push({ to: toId, side, x: sx * 6.15, z: -2, r: 0.95, obj: g });
    };
    if (idx < ROOMS.length - 1) mkDoor('right', ROOMS[idx + 1].id);
    if (idx > 0) mkDoor('left', ROOMS[idx - 1].id);

    // ---------- small primitive builders used by several rooms ----------
    const rug = (x, z, w, d, color, round = false) => {
      const m = round ? new THREE.Mesh(new THREE.CircleGeometry(w / 2, 40), mat(color, { r: 1 })) : new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat(color, { r: 1 }));
      m.rotation.x = -Math.PI / 2; m.position.set(x, 0.012, z); m.receiveShadow = true; group.add(m); return m;
    };
    const exMat = (x, z, color, ry = 0) => {
      const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = ry; group.add(g);
      bx(2.0, 0.07, 0.9, color, 0, 0.035, 0, g, { r: 0.95 });
      pickable(g, 'mat');
    };
    const mirror = (x) => {
      const g = new THREE.Group(); g.position.set(x, 2.35, -D / 2 + 0.06); group.add(g);
      bx(4.2, 2.8, 0.08, '#ffffff', 0, 0, 0, g);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(3.9, 2.5), mat('#cfeaf7', { r: 0.1, m: 0.6, e: '#9fd3ea', ei: 0.25 }));
      m.position.z = 0.05; g.add(m);
      pickable(g, 'mirror');
    };
    const plant = (x, z) => place('plant', x, z, { collide: [[x, z, 0.35]] });
    const cones = (pts) => pts.forEach(([x, z]) => place('cone', x, z, { collide: [[x, z, 0.2]] }));

    // ---------- room specific content ----------
    if (id === 'reception') {
      const c = new THREE.Group(); c.position.set(-3.2, 0, -4.6); group.add(c);
      bx(5.0, 1.1, 1.2, '#4fc3b0', 0, 0.55, 0, c); bx(5.2, 0.12, 1.4, '#ffffff', 0, 1.14, 0.05, c);
      bx(1.4, 0.9, 0.08, '#2c3e50', -1.2, 1.7, -0.2, c); bx(0.6, 0.08, 0.4, '#b8c4cc', -1.2, 1.2, -0.2, c);
      const bell = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), mat('#ffd66b', { m: 0.5, r: 0.3 })); bell.position.set(1.4, 1.2, 0.2); c.add(bell);
      pickable(c, 'counter'); circle(-5.0, -4.6, 0.7); circle(-3.2, -4.6, 0.7); circle(-1.4, -4.6, 0.7);
      rug(0.5, 1.5, 6.5, 4.5, '#b8e8de', true);
      const cross = new THREE.Group(); cross.position.set(0.5, 0.02, 1.5); cross.rotation.x = -Math.PI / 2; group.add(cross);
      for (const [w, h] of [[1.7, 0.5], [0.5, 1.7]]) { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat('#ffffff', { r: 1 })); cross.add(m); }
      for (let i = 0; i < 4; i++) place('chair', 6.2, -3.6 + i * 1.5, { ry: -Math.PI / 2, collide: [[6.0, -3.6 + i * 1.5, 0.45]] });
      plant(-6.0, -5.0); plant(6.0, 5.2); plant(-6.0, 5.4); plant(3.2, -5.0);
      place('wheelchair', 4.4, 1.2, { ry: -Math.PI / 2 + 0.3, collide: 'auto' });
      place('walker', -5.0, 1.6, { ry: 0.5, collide: 'auto' });
      room.spawn = { male: { x: -0.8, z: 1.8, ry: 0.4, pose: 'wave' }, female: { x: 1.9, z: 1.8, ry: -0.4, pose: 'wave' } };
    }

    if (id === 'gait') {
      rug(0, -2.2, 10, 2.4, '#cfe3f3');
      for (let i = -4; i <= 4; i++) bx(0.5, 0.012, 0.12, '#ffffff', i * 1.1, 0.016, -2.2, group, { r: 1 });
      place('parallel_bars', 0, -2.2, { collide: [[-2.1, -2.82, 0.2], [-2.1, -1.58, 0.2], [2.1, -2.82, 0.2], [2.1, -1.58, 0.2]] });
      const st = new THREE.Group(); st.position.set(4.7, 0, -4.7); group.add(st);
      for (let i = 0; i < 3; i++) { const h = 0.35 * (i + 1); bx(2.6, h, 0.9, i % 2 ? '#e6b887' : '#c99762', 0, h / 2, 0.9 - i * 0.9, st); }
      pickable(st, 'steps'); circle(4.1, -4.4, 1.0); circle(5.3, -4.4, 1.0); circle(4.7, -3.6, 0.9);
      cones([[-4, 3.4], [-2, 2.6], [0, 3.4], [2, 2.6], [4, 3.4]]);
      place('walker', -5.4, -0.2, { ry: 0.3, collide: 'auto' });
      place('wheelchair', 5.3, 1.4, { ry: -Math.PI / 2 - 0.2, collide: 'auto' });
      mirror(-3.2); plant(-6.0, 5.2); plant(6.0, -5.0); place('chair', -5.9, -3.8, { ry: Math.PI / 2, collide: [[-5.7, -3.8, 0.45]] });
      room.spawn = { male: { x: -3.0, z: -2.2, ry: Math.PI / 2, pose: 'idle', patrol: [[3.0, -2.2], [-3.0, -2.2]] },
        female: { x: 1.2, z: 0.8, ry: 0.2, pose: 'idle' } };
    }

    if (id === 'treatment') {
      place('treatment_bed', -3.6, -3.7, { collide: 'auto' });
      place('treatment_bed', 3.6, -3.7, { collide: 'auto' });
      place('stool', -3.6, -2.2, { collide: [[-3.6, -2.2, 0.38]] });
      place('stool', 3.6, -2.2, { collide: [[3.6, -2.2, 0.38]] });
      const cab = new THREE.Group(); cab.position.set(6.2, 0, -2.2); group.add(cab);
      bx(1.0, 2.2, 2.4, '#ffffff', 0, 1.1, 0, cab); bx(0.04, 1.8, 2.0, '#bfeee4', -0.52, 1.1, 0, cab);
      circle(6.2, -3.0, 0.7); circle(6.2, -1.4, 0.7);
      place('ball_blue', 5.0, 1.8, { collide: [[5.0, 1.8, 0.6]] });
      place('balance_pad', -5.0, 2.4, { collide: 'auto' });
      exMat(0.0, 2.6, '#a8dccf', 0.0); plant(-6.0, -5.0); plant(6.0, 5.2);
      room.spawn = { male: { x: -2.0, z: -1.0, ry: -0.3, pose: 'idle' }, female: { x: 2.0, z: -1.0, ry: 0.3, pose: 'idle' } };
    }

    if (id === 'exercise') {
      place('ball_blue', -4.8, -2.8, { collide: [[-4.8, -2.8, 0.6]] });
      place('ball_pink', -3.0, -3.8, { collide: [[-3.0, -3.8, 0.6]] });
      place('ball_green', 5.6, 0.4, { collide: [[5.6, 0.4, 0.6]] });
      const rack = place('dumbbell_rack', 3.2, -5.0, { collide: 'auto' });
      place('dumbbell', 2.5, -5.0, { y: 0.99, ry: Math.PI / 2, s: 0.9 });
      place('dumbbell_blue', 3.2, -5.0, { y: 0.99, ry: Math.PI / 2, s: 0.9 });
      place('dumbbell', 3.9, -5.0, { y: 0.99, ry: Math.PI / 2, s: 0.9 });
      place('dumbbell_blue', 2.6, -5.0, { y: 0.54, ry: Math.PI / 2, s: 0.9 });
      place('dumbbell', 3.8, -5.0, { y: 0.54, ry: Math.PI / 2, s: 0.9 });
      place('dumbbell', 4.8, -2.2, { ry: 0.4, collide: [[4.8, -2.2, 0.4]] });
      exMat(-2.0, 1.6, '#c9b9f0', 0); exMat(2.0, 1.6, '#ffc9d6', 0); exMat(-5.0, 3.6, '#a8e6c3', Math.PI / 2);
      place('stool', 5.4, 4.0, { collide: [[5.4, 4.0, 0.38]] }); mirror(-3.2); plant(-6.0, 5.2); plant(6.0, -5.2);
      room.spawn = { male: { x: -2.0, z: 1.6, ry: 0, pose: 'march' }, female: { x: 2.0, z: 1.6, ry: 0, pose: 'squat' } };
    }

    if (id === 'balance') {
      const boards = [place('balance_board', -4.0, -1.5, { collide: [[-4.0, -1.5, 0.75]] }), place('balance_board', 0, -3.4, { collide: [[0, -3.4, 0.75]] }), place('balance_board', 4.0, -1.5, { collide: [[4.0, -1.5, 0.75]] })];
      boards.forEach((b, i) => { const part = b.getObjectByName('board'); if (part) room.tick.push((t) => { part.rotation.x = Math.sin(t * 1.3 + i) * 0.16; part.rotation.z = Math.cos(t * 1.1 + i * 2) * 0.16; }); });
      place('balance_pad', -5.0, 3.0, { collide: 'auto' }); place('balance_pad', 5.0, 3.0, { collide: 'auto' });
      cones([[-1.4, 3.8], [0, 4.5], [1.4, 3.8]]);
      place('chair', 6.0, -4.2, { ry: -Math.PI / 2, collide: [[5.8, -4.2, 0.45]] });
      place('ball_pink', -5.8, -4.4, { collide: [[-5.8, -4.4, 0.6]] });
      rug(0, 1.8, 5.5, 3.2, '#c9efd9'); plant(-6.0, 5.4); plant(6.0, 5.4);
      room.spawn = { male: { x: -1.6, z: 1.6, ry: 0, pose: 'arm_raise' }, female: { x: 1.6, z: 1.6, ry: 0, pose: 'side_stretch' } };
    }

    if (id === 'pediatric') {
      // ball pit
      const pit = new THREE.Group(); pit.position.set(4.3, 0, -3.5); group.add(pit);
      bx(4.4, 0.7, 0.3, '#ff9eae', 0, 0.35, -1.65, pit); bx(4.4, 0.7, 0.3, '#ff9eae', 0, 0.35, 1.65, pit);
      bx(0.3, 0.7, 3.0, '#ffd66b', -2.05, 0.35, 0, pit); bx(0.3, 0.7, 3.0, '#ffd66b', 2.05, 0.35, 0, pit);
      const n = 170, colors = ['#ff7a7a', '#ffd66b', '#65bce8', '#7fd8a8', '#c9b9f0', '#ffb6c7'];
      const balls = new THREE.InstancedMesh(new THREE.SphereGeometry(0.2, 10, 8), new THREE.MeshStandardMaterial({ roughness: 0.4, envMapIntensity: 0.5 }), n);
      const dm = new THREE.Object3D(), col = new THREE.Color(); let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      for (let i = 0; i < n; i++) { dm.position.set((rnd() - 0.5) * 3.6, 0.22 + rnd() * 0.32, (rnd() - 0.5) * 2.6); dm.updateMatrix(); balls.setMatrixAt(i, dm.matrix); balls.setColorAt(i, col.set(colors[i % colors.length])); }
      balls.castShadow = true; pit.add(balls);
      pickable(pit, 'ball_pit'); circle(4.3, -3.5, 1.0); circle(2.8, -3.5, 0.9); circle(5.8, -3.5, 0.9);
      // soft blocks
      const bl = new THREE.Group(); bl.position.set(-4.6, 0, -3.2); group.add(bl);
      bx(0.9, 0.9, 0.9, '#ff7a7a', -0.5, 0.45, 0, bl); bx(0.9, 0.9, 0.9, '#65bce8', 0.5, 0.45, 0.1, bl); bx(0.9, 0.9, 0.9, '#ffd66b', 0, 1.35, 0.05, bl);
      bx(0.9, 0.9, 0.9, '#7fd8a8', 1.5, 0.45, 0.4, bl); pickable(bl, 'blocks'); circle(-4.6, -3.2, 1.2);
      // rings
      const rg = new THREE.Group(); rg.position.set(-1.0, 0, -3.0); group.add(rg);
      [['#ff7a7a', 0, 0], ['#ffd66b', 1.0, 0.5], ['#65bce8', 2.0, -0.2]].forEach(([c, x, z]) => { const t = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.1, 10, 28), mat(c)); t.rotation.x = -Math.PI / 2; t.position.set(x, 0.1, z); t.castShadow = true; rg.add(t); });
      pickable(rg, 'rings');
      // plush bear
      const bear = new THREE.Group(); bear.position.set(-5.6, 0, 2.6); group.add(bear);
      const fur = mat('#c8935a', { r: 1 }), lite = mat('#e8c9a0', { r: 1 });
      const sp = (r, x, y, z, m) => { const s = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 10), m); s.position.set(x, y, z); s.castShadow = true; bear.add(s); };
      sp(0.5, 0, 0.5, 0, fur); sp(0.38, 0, 1.12, 0.05, fur); sp(0.14, -0.28, 1.45, 0.0, fur); sp(0.14, 0.28, 1.45, 0.0, fur); sp(0.16, 0, 1.06, 0.34, lite); sp(0.05, -0.13, 1.18, 0.34, mat('#3b2f2f')); sp(0.05, 0.13, 1.18, 0.34, mat('#3b2f2f'));
      sp(0.17, -0.5, 0.65, 0.1, fur); sp(0.17, 0.5, 0.65, 0.1, fur); sp(0.2, -0.25, 0.1, 0.3, fur); sp(0.2, 0.25, 0.1, 0.3, fur);
      pickable(bear, 'bear'); circle(-5.6, 2.6, 0.6);
      // rainbow arch on the wall
      ['#ff7a7a', '#ffb347', '#ffd66b', '#7fd8a8', '#65bce8'].forEach((c, i) => { const t = new THREE.Mesh(new THREE.TorusGeometry(2.2 - i * 0.2, 0.1, 8, 36, Math.PI), mat(c, { e: c, ei: 0.1 })); t.position.set(0, 0.9, -D / 2 + 0.1); group.add(t); });
      place('ball_pink', -2.4, -4.4, { collide: [[-2.4, -4.4, 0.6]] }); place('ball_blue', 0.9, -4.7, { collide: [[0.9, -4.7, 0.6]] });
      place('ball_green', 6.0, 3.6, { s: 0.8, collide: [[6.0, 3.6, 0.5]] });
      place('balance_pad', -4.6, 4.8, { collide: 'auto' }); cones([[3.5, 3.0], [4.7, 3.8]]);
      rug(0, 1.8, 7, 3.8, '#ffe0e7', true);
      room.spawn = { male: { x: 1.6, z: 1.8, ry: -0.3, pose: 'wave' }, female: { x: -1.5, z: 1.8, ry: 0.3, pose: 'cheer' } };
    }

    // door colliders are not needed: doors are in the walls. Group is ready.
    return room;
  }
}
