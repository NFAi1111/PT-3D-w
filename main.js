// Physio 3D World - bootstrap, render loop, interaction.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { loadAssets } from './assets.js';
import { Character } from './characters.js';
import { RoomFactory } from './rooms.js';
import { ROOMS, INFO, CHARS } from './data.js';
import { renderEquipPanel, renderCharPanel } from './ui.js';

const $ = (s) => document.querySelector(s);
const canvas = $('#view'), stage = $('.stage');
const coarse = matchMedia('(pointer: coarse)').matches;

/* ------------------------------------------------------------------ renderer / scene */
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: !coarse, powerPreference: 'high-performance' });
} catch (e) {
  showFatal('เบราว์เซอร์หรืออุปกรณ์นี้เปิด WebGL ไม่ได้ ลองเปิดด้วย Chrome / Safari เวอร์ชันล่าสุด');
  throw e;
}
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color('#dff2ff');
scene.fog = new THREE.Fog('#dff2ff', 22, 48);
const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 120);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true; controls.dampingFactor = 0.08;
controls.maxPolarAngle = Math.PI * 0.49; controls.minDistance = 2.5; controls.maxDistance = 30;
controls.screenSpacePanning = false;

const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.add(new THREE.HemisphereLight(0xffffff, 0x9fb7c2, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 2.0);
sun.position.set(-5, 10, 7); sun.castShadow = true;
Object.assign(sun.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 1, far: 30 });
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
scene.add(sun);
const ground = new THREE.Mesh(new THREE.CircleGeometry(60, 48), new THREE.MeshStandardMaterial({ color: '#cfe9e4', roughness: 1 }));
ground.rotation.x = -Math.PI / 2; ground.position.y = -0.04; ground.receiveShadow = true; scene.add(ground);

/* ------------------------------------------------------------------ quality */
const quality = { low: false, auto: true };
function applyQuality() {
  const dpr = quality.low ? 1 : Math.min(window.devicePixelRatio || 1, coarse ? 1.75 : 2);
  renderer.setPixelRatio(dpr);
  const size = quality.low ? 0 : coarse ? 1024 : 2048;
  renderer.shadowMap.enabled = !quality.low;
  sun.castShadow = !quality.low;
  if (size && sun.shadow.mapSize.x !== size) { sun.shadow.mapSize.set(size, size); sun.shadow.map?.dispose(); sun.shadow.map = null; }
  scene.traverse((o) => { if (o.material) [].concat(o.material).forEach((m) => { m.needsUpdate = true; }); });
  resize();
  const b = $('#quality'); if (b) { b.textContent = quality.low ? '🔋 โหมดประหยัด: เปิด' : '🔋 โหมดประหยัด: ปิด'; b.setAttribute('aria-pressed', String(quality.low)); }
}
function resize() {
  const w = stage.clientWidth, h = stage.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(stage);

/* ------------------------------------------------------------------ state */
const S = {
  assets: null, factory: null, room: null, chars: {}, paused: false, explore: false, controlled: null,
  selected: null, ring: null, run: false, switching: false, time: 0, tween: null, lastPos: new THREE.Vector3(), ready: false,
};
const raycaster = new THREE.Raycaster();
const keys = new Set();
const joy = { x: 0, y: 0, active: false };

/* ------------------------------------------------------------------ loading */
const loadingEl = $('#loading'), barEl = $('#loadBar'), loadMsg = $('#loadMsg');
function showFatal(msg, retry = false) {
  loadingEl.hidden = false; loadingEl.classList.add('error');
  loadMsg.textContent = msg;
  $('#retry').hidden = !retry;
  $('#fileHint').hidden = false;
}
$('#retry').addEventListener('click', () => location.reload());

async function init() {
  if (location.protocol === 'file:') {
    showFatal('เปิดไฟล์โดยตรงไม่ได้ เบราว์เซอร์บล็อกการโหลดโมเดล 3D ต้องเปิดผ่านเซิร์ฟเวอร์ (ดูคำอธิบายด้านล่าง)', true);
    return;
  }
  try {
    await Promise.race([document.fonts ? document.fonts.ready : Promise.resolve(), new Promise((r) => setTimeout(r, 1500))]);
    S.assets = await loadAssets((p) => { barEl.style.width = Math.round(p * 100) + '%'; loadMsg.textContent = 'กำลังโหลดโมเดล 3D ' + Math.round(p * 100) + '%'; });
    S.assets.equip.scene.traverse((o) => { if (o.material) o.material.envMapIntensity = 0.45; });
    S.factory = new RoomFactory(S.assets);
    const chair = S.assets.cloneEquip('chair');
    for (const k of ['male', 'female']) {
      const c = new Character(k, S.assets[k], chair);
      S.chars[k] = c; scene.add(c.root);
      S.assets[k].scene.traverse((o) => { if (o.material) o.material.envMapIntensity = 0.5; });
    }
    S.ring = new THREE.Mesh(new THREE.RingGeometry(0.92, 1.0, 56), new THREE.MeshBasicMaterial({ color: '#16a394', transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide }));
    S.ring.rotation.x = -Math.PI / 2; S.ring.visible = false; S.ring.renderOrder = 5; scene.add(S.ring);
    applyQuality();
    await goRoom('reception', { instant: true });
    loadingEl.hidden = true;
    S.ready = true; document.body.classList.add('ready');
    toast('แตะอุปกรณ์หรือตัวละครเพื่อดูรายละเอียด • แตะพื้นเพื่อให้ตัวละครเดินไป', 5000);
    requestAnimationFrame(loop);
  } catch (e) {
    console.error(e);
    showFatal('โหลดโมเดลไม่สำเร็จ: ' + (e && e.message ? e.message : e), true);
  }
}

/* ------------------------------------------------------------------ rooms / scene switching */
function fitCamera(animate = true) {
  const asp = camera.aspect || 1.6, vf = THREE.MathUtils.degToRad(camera.fov / 2);
  const d = THREE.MathUtils.clamp(7.8 / (Math.tan(vf) * asp), 13, 30);
  const pos = new THREE.Vector3(0, d * 0.42, d * 0.92), tgt = new THREE.Vector3(0, 1.3, 0);
  if (animate) tweenCamera(pos, tgt, 0.7); else { camera.position.copy(pos); controls.target.copy(tgt); }
}
function tweenCamera(pos, tgt, dur = 0.6) {
  S.tween = { p0: camera.position.clone(), t0: controls.target.clone(), p1: pos.clone(), t1: tgt.clone(), t: 0, dur };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function goRoom(id, { instant = false, arrive = null } = {}) {
  if (S.switching) return false;
  if (S.room && S.room.id === id) return true;
  S.switching = true;
  const fade = $('#fade');
  if (!instant) { fade.classList.add('on'); await sleep(260); }
  try {
    if (S.room) scene.remove(S.room.group);
    const room = S.factory.get(id);
    S.room = room; scene.add(room.group);
    clearSelection();
    for (const k of ['male', 'female']) {
      const c = S.chars[k], sp = room.spawn[k];
      c.place(sp.x, sp.z, sp.ry); c.setPose(sp.pose);
      if (sp.patrol) c.setPatrol(sp.patrol.map(([x, z]) => new THREE.Vector3(x, 0, z))); else c.walkSpeed = 2.0;
    }
    if (arrive && S.controlled) { const c = S.controlled; c.place(arrive.x, arrive.z, arrive.ry); c.setPose('idle'); c.patrol = null; }
    const meta = ROOMS.find((r) => r.id === id);
    $('#sceneTitle').textContent = meta.title; $('#sceneDesc').textContent = meta.desc;
    document.querySelectorAll('[data-scene]').forEach((b) => { const on = b.dataset.scene === id; b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); });
    if (S.explore && S.controlled) followReset(); else fitCamera(false);
    S.lastPos.copy((S.controlled || S.chars.male).root.position);
  } finally {
    if (!instant) { fade.classList.remove('on'); await sleep(200); }
    S.switching = false;
  }
  return true;
}

/* ------------------------------------------------------------------ selection / panel */
const panel = $('#panel'), panelBody = $('#panelBody');
function openPanel(html) { panelBody.innerHTML = html; panel.hidden = false; panel.scrollTop = 0; }
function closePanel() { panel.hidden = true; }
function clearSelection() { S.selected = null; if (S.ring) S.ring.visible = false; closePanel(); }

function select(sel) {
  S.selected = sel;
  if (sel.type === 'equip') {
    const b = new THREE.Box3().setFromObject(sel.obj), sz = b.getSize(new THREE.Vector3());
    S.ring.userData.r = Math.max(0.6, Math.max(sz.x, sz.z) / 2 + 0.25);
    S.ring.userData.c = b.getCenter(new THREE.Vector3());
    openPanel(renderEquipPanel(sel.obj.userData.key));
  } else if (sel.type === 'char') {
    S.ring.userData.r = 0.62; S.ring.userData.c = null;
    refreshCharPanel();
  }
  S.ring.visible = true;
}
function refreshCharPanel() { if (S.selected && S.selected.type === 'char') openPanel(renderCharPanel(S.selected.char, { run: S.run })); }

function focusSelected() {
  if (!S.selected) return;
  let box;
  if (S.selected.type === 'equip') box = new THREE.Box3().setFromObject(S.selected.obj); else box = new THREE.Box3().setFromObject(S.selected.char.root);
  const c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
  const dir = camera.position.clone().sub(controls.target).normalize(); dir.y = Math.max(dir.y, 0.25); dir.normalize();
  const dist = Math.max(size.x, size.y, size.z) * 1.9 + 2.6;
  tweenCamera(c.clone().add(dir.multiplyScalar(dist)), c, 0.7);
}

/* ------------------------------------------------------------------ picking */
let down = null;
canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
canvas.addEventListener('pointerup', (e) => {
  if (!down || !S.ready) return;
  const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y), dt = performance.now() - down.t;
  down = null;
  if (moved < 8 && dt < 600) pick(e.clientX, e.clientY);
});

function pick(cx, cy) {
  const r = canvas.getBoundingClientRect();
  const ndc = new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  const targets = S.room.pickMeshes.concat(S.chars.male.meshes, S.chars.female.meshes);
  const hits = raycaster.intersectObjects(targets, false);
  const hit = hits.find((h) => !h.object.userData.proxy) || hits[0]; // real geometry first, invisible click proxies as fallback
  if (hit) {
    const owner = hit.object.userData.pickRoot;
    if (owner instanceof Character) { select({ type: 'char', char: owner }); return; }
    if (owner && owner.userData.door) { goRoom(owner.userData.door.to, {}); return; }
    if (owner && owner.userData.key) { select({ type: 'equip', obj: owner }); return; }
  }
  // empty floor: walk the selected character there
  const p = new THREE.Vector3();
  if (raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), p)) {
    const b = S.room.bounds;
    if (p.x > b.minX - 0.5 && p.x < b.maxX + 0.5 && p.z > b.minZ - 0.5 && p.z < b.maxZ + 0.5) {
      const ch = S.controlled || (S.selected && S.selected.type === 'char' ? S.selected.char : null);
      if (ch) { ch.walkTo(THREE.MathUtils.clamp(p.x, b.minX, b.maxX), THREE.MathUtils.clamp(p.z, b.minZ, b.maxZ), S.run); showMark(p); refreshCharPanel(); return; }
      toast('เลือกตัวละครก่อน แล้วแตะพื้นเพื่อให้เดินไป', 2200);
    }
  }
  clearSelection();
}
const mark = new THREE.Mesh(new THREE.RingGeometry(0.18, 0.28, 24), new THREE.MeshBasicMaterial({ color: '#ff7a9a', transparent: true, depthWrite: false, side: THREE.DoubleSide }));
mark.rotation.x = -Math.PI / 2; mark.visible = false; scene.add(mark);
function showMark(p) { mark.position.set(p.x, 0.03, p.z); mark.userData.t = 1.2; mark.visible = true; }

/* ------------------------------------------------------------------ explore mode */
function setExplore(on, char) {
  S.explore = on;
  document.body.classList.toggle('explore', on);
  $('#explore').classList.toggle('active', on); $('#explore').setAttribute('aria-pressed', String(on));
  if (on) {
    S.controlled = char || (S.selected && S.selected.type === 'char' ? S.selected.char : S.chars.male);
    S.controlled.patrol = null;
    followReset();
    toast('โหมดสำรวจ: ลากจอยสติ๊กหรือกด W A S D / ลูกศร (กด Shift เพื่อวิ่ง) เดินเข้าประตูเพื่อเปลี่ยนห้อง', 6000);
    closePanel();
  } else {
    if (S.controlled) S.controlled.input = null;
    S.controlled = null; joy.x = joy.y = 0; resetKnob();
  }
}
function followReset() {
  const c = S.controlled; if (!c) return;
  const head = c.root.position.clone().setY(1.5);
  const dir = camera.position.clone().sub(controls.target); dir.y = 0;
  if (dir.lengthSq() < 0.01) dir.set(0, 0, 1);
  dir.normalize().multiplyScalar(8.5); dir.y = 4.6;
  tweenCamera(head.clone().add(dir), head, 0.6);
  S.lastPos.copy(c.root.position);
}
function exploreInput() {
  const c = S.controlled; if (!c) return;
  let ix = joy.x, iy = joy.y, run = joy.active && Math.hypot(joy.x, joy.y) > 0.85;
  if (keys.has('KeyD') || keys.has('ArrowRight')) ix += 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) ix -= 1;
  if (keys.has('KeyW') || keys.has('ArrowUp')) iy += 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) iy -= 1;
  if (keys.has('ShiftLeft') || keys.has('ShiftRight')) run = true;
  const len = Math.min(1, Math.hypot(ix, iy));
  const f = new THREE.Vector3(); camera.getWorldDirection(f); f.y = 0; f.normalize();
  const right = new THREE.Vector3(-f.z, 0, f.x);
  const d = f.multiplyScalar(iy).add(right.multiplyScalar(ix));
  if (d.lengthSq() > 0) d.normalize();
  c.input = { x: d.x, z: d.z, len, run };
}
window.addEventListener('keydown', (e) => {
  if (!S.explore) return;
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  keys.add(e.code);
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => keys.clear());

// virtual joystick
const joyEl = $('#joy'), knob = $('#joyKnob');
let joyId = null;
function joyMove(e) {
  const r = joyEl.getBoundingClientRect(), R = r.width / 2;
  let dx = e.clientX - (r.left + R), dy = e.clientY - (r.top + R);
  const d = Math.hypot(dx, dy), m = Math.min(d, R * 0.8);
  if (d > 0) { dx = (dx / d) * m; dy = (dy / d) * m; }
  knob.style.transform = `translate(${dx}px,${dy}px)`;
  joy.x = dx / (R * 0.8); joy.y = -dy / (R * 0.8); joy.active = true;
}
function resetKnob() { knob.style.transform = 'translate(0,0)'; joy.x = joy.y = 0; joy.active = false; }
joyEl.addEventListener('pointerdown', (e) => { joyId = e.pointerId; joyEl.setPointerCapture(joyId); joyMove(e); e.preventDefault(); });
joyEl.addEventListener('pointermove', (e) => { if (e.pointerId === joyId) joyMove(e); });
const joyEnd = (e) => { if (e.pointerId === joyId) { joyId = null; resetKnob(); } };
joyEl.addEventListener('pointerup', joyEnd); joyEl.addEventListener('pointercancel', joyEnd);

/* ------------------------------------------------------------------ UI actions */
let toastTimer = 0;
function toast(msg, ms = 2800) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), ms);
}
function setAll(pose) { for (const c of Object.values(S.chars)) c.setPose(pose); refreshCharPanel(); }

const actions = {
  scene: (el) => goRoom(el.dataset.scene),
  wave: () => { setAll('wave'); setActiveMode('wave'); },
  dance: () => { setAll('cheer'); setActiveMode('dance'); },
  pause: (el) => { S.paused = !S.paused; el.setAttribute('aria-pressed', String(S.paused)); el.classList.toggle('active', S.paused); el.textContent = S.paused ? '▶ เล่นต่อ' : '⏸ หยุด / เล่น'; },
  explore: () => setExplore(!S.explore),
  resetcam: () => { if (S.explore && S.controlled) followReset(); else fitCamera(true); },
  quality: () => { quality.low = !quality.low; quality.auto = false; applyQuality(); },
  'close-panel': () => closePanel(), // hide the card but keep the selection so floor taps still move the character
  pose: (el) => { if (S.selected && S.selected.type === 'char') { S.selected.char.setPose(el.dataset.pose); refreshCharPanel(); } },
  speed: (el) => { S.run = el.dataset.run === '1'; refreshCharPanel(); },
  control: () => { if (S.selected && S.selected.type === 'char') setExplore(true, S.selected.char); },
  focus: () => focusSelected(),
  help: () => { $('#help').hidden = !$('#help').hidden; },
};
function setActiveMode(m) { $('#wave').classList.toggle('active', m === 'wave'); $('#dance').classList.toggle('active', m === 'dance'); }
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act],[data-scene]');
  if (!el) return;
  const act = el.dataset.act || 'scene';
  const fn = actions[act];
  if (!fn) { console.error('no handler for', act); return; }
  fn(el);
});
window.addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (!$('#help').hidden) $('#help').hidden = true; else if (S.explore) setExplore(false); else clearSelection(); } });

/* ------------------------------------------------------------------ render loop */
const clock = new THREE.Clock();
let frames = 0, fpsT = 0;
function loop() {
  requestAnimationFrame(loop);
  const dt = Math.min(clock.getDelta(), 0.05);
  if (!S.paused) {
    S.time += dt;
    if (S.explore) exploreInput();
    for (const c of Object.values(S.chars)) c.update(dt, S.room);
    for (const f of S.room.tick) f(S.time);
  }
  // doors (explore mode)
  if (S.explore && S.controlled && !S.switching) {
    const p = S.controlled.root.position;
    for (const d of S.room.doors) {
      if (Math.hypot(p.x - d.x, p.z - d.z) < d.r && S.controlled.moving) {
        const dir = d.side === 'right' ? 1 : -1;
        goRoom(d.to, { arrive: { x: -dir * 5.2, z: -2, ry: dir > 0 ? Math.PI / 2 : -Math.PI / 2 } });
        break;
      }
    }
  }
  // camera follow
  if (S.explore && S.controlled && !S.tween) {
    const p = S.controlled.root.position;
    const delta = p.clone().sub(S.lastPos);
    camera.position.add(delta); controls.target.add(delta);
    S.lastPos.copy(p);
  }
  if (S.tween) {
    const t = S.tween; t.t += dt / t.dur;
    const k = THREE.MathUtils.smootherstep(Math.min(1, t.t), 0, 1);
    camera.position.lerpVectors(t.p0, t.p1, k); controls.target.lerpVectors(t.t0, t.t1, k);
    if (t.t >= 1) { S.tween = null; if (S.controlled) S.lastPos.copy(S.controlled.root.position); }
  }
  controls.update();
  // selection ring + target mark
  if (S.selected && S.ring.visible) {
    const r = S.ring.userData.r * (1 + 0.04 * Math.sin(S.time * 4));
    S.ring.scale.set(r, r, r);
    if (S.selected.type === 'char') S.ring.position.set(S.selected.char.root.position.x, 0.03, S.selected.char.root.position.z);
    else S.ring.position.set(S.ring.userData.c.x, 0.03, S.ring.userData.c.z);
  }
  if (mark.visible) { mark.userData.t -= dt; mark.scale.setScalar(1 + 0.2 * Math.sin(S.time * 8)); if (mark.userData.t <= 0) mark.visible = false; }
  renderer.render(scene, camera);

  // automatic quality fallback
  frames++; fpsT += dt;
  if (fpsT > 3) {
    const fps = frames / fpsT; frames = 0; fpsT = 0;
    window.__fps = fps;
    if (quality.auto && !quality.low && fps < 24 && coarse) { quality.low = true; applyQuality(); toast('เครื่องทำงานหนัก เปิดโหมดประหยัดให้อัตโนมัติ', 3500); }
  }
}

/* ------------------------------------------------------------------ test / debug hook */
window.__physio = {
  state: () => ({
    ready: S.ready, room: S.room && S.room.id, paused: S.paused, explore: S.explore, switching: S.switching,
    selected: S.selected && (S.selected.type === 'char' ? 'char:' + S.selected.char.key : 'equip:' + S.selected.obj.userData.key),
    chars: Object.fromEntries(Object.entries(S.chars).map(([k, c]) => [k, { pose: c.pose, action: c.currentName, x: +c.root.position.x.toFixed(2), z: +c.root.position.z.toFixed(2), moving: c.moving, chair: c.chair && c.chair.visible }])),
    objects: S.room ? S.room.objects.map((o) => o.userData.key) : [],
    calls: renderer.info.render.calls, tris: renderer.info.render.triangles, fps: window.__fps || 0,
  }),
  screenOf(i) { const o = S.room.objects[i]; const b = new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3()); return this._proj(b); },
  charScreen(k) { const p = S.chars[k].root.position.clone(); p.y = 1.4; return this._proj(p); },
  floorScreen(x, z) { return this._proj(new THREE.Vector3(x, 0, z)); },
  doorScreen(i) { const d = S.room.doors[i]; const p = new THREE.Vector3(); d.obj.getWorldPosition(p); p.y = 1.6; return this._proj(p); },
  _proj(v) { const q = v.clone().project(camera), r = canvas.getBoundingClientRect(); return { x: r.left + (q.x + 1) / 2 * r.width, y: r.top + (1 - q.y) / 2 * r.height }; },
  rooms: () => ROOMS.map((r) => r.id),
  goRoom,
};

init();
