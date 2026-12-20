// Character controller: plays the baked skeletal clips from the GLB, walks / runs, collides with props.
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

export const WALK_SPEED = 2.0;   // units / second, matches the 1.0s walk clip stride
export const RUN_SPEED = 4.8;    // matches the 0.64s run clip stride
const CHAR_R = 0.36;

export class Character {
  constructor(key, gltf, chairTemplate) {
    this.key = key;
    this.root = new THREE.Group();
    this.root.name = 'char_' + key;
    this.model = cloneSkinned(gltf.scene);
    this.root.add(this.model);
    this.meshes = [];
    this.model.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true; o.frustumCulled = false; o.userData.pickRoot = this;
        this.meshes.push(o);
      }
    });
    this.mixer = new THREE.AnimationMixer(this.model);
    this.actions = {};
    for (const clip of gltf.animations) this.actions[clip.name] = this.mixer.clipAction(clip);
    this.clipNames = Object.keys(this.actions);
    this.current = null;
    this.currentName = '';
    this.pose = 'idle';
    this.path = [];
    this.patrol = null;
    this.input = null;        // {x,z,len,run} world-space direction while exploring
    this.runMode = false;
    this.walkSpeed = WALK_SPEED;
    this.moving = false;
    this.face = 0;
    this.chair = chairTemplate ? chairTemplate.clone(true) : null;
    if (this.chair) { this.chair.position.set(0, 0, -0.40); this.chair.visible = false; this.root.add(this.chair); }
    this.play('idle', 0);
  }

  play(name, fade = 0.3, timeScale = 1) {
    const next = this.actions[name];
    if (!next) return;
    next.timeScale = timeScale;
    if (this.current === next) return;
    next.reset().setEffectiveWeight(1).play();
    if (this.current) this.current.crossFadeTo(next, fade, false);
    this.current = next;
    this.currentName = name;
    if (this.chair) this.chair.visible = name === 'sit';
  }

  setPose(name) {
    if (!this.actions[name]) return false;
    this.pose = name;
    this.path.length = 0;
    this.patrol = null;
    this.input = null;
    this.moving = false;
    this.play(name);
    return true;
  }

  place(x, z, ry = 0) {
    this.root.position.set(x, 0, z);
    this.face = ry;
    this.root.rotation.y = ry;
    this.path.length = 0;
    this.moving = false;
  }

  walkTo(x, z, run = this.runMode) {
    if (this.pose === 'sit' || this.pose === 'squat') this.pose = 'idle';
    this.patrol = null;
    this.runMode = run;
    this.path = [new THREE.Vector3(x, 0, z)];
  }

  setPatrol(points, speed = 1.4) {
    this.patrol = { pts: points, i: 0, wait: 0.3 };
    this.walkSpeed = speed;
  }

  update(dt, room) {
    const p = this.root.position;
    let dx = 0, dz = 0, spd = 0, moving = false;
    if (this.input && this.input.len > 0.12) {
      dx = this.input.x; dz = this.input.z;
      spd = this.input.run ? RUN_SPEED : WALK_SPEED;
      moving = true; this.path.length = 0; this.patrol = null;
      if (this.pose === 'sit' || this.pose === 'squat') this.pose = 'idle';
    } else if (this.path.length) {
      const t = this.path[0];
      const ex = t.x - p.x, ez = t.z - p.z, d = Math.hypot(ex, ez);
      if (d < 0.12) this.path.shift();
      else { dx = ex / d; dz = ez / d; spd = this.runMode ? RUN_SPEED : this.walkSpeed; moving = true; }
    } else if (this.patrol) {
      this.patrol.wait -= dt;
      if (this.patrol.wait <= 0) {
        this.path = [this.patrol.pts[this.patrol.i].clone()];
        this.patrol.i = (this.patrol.i + 1) % this.patrol.pts.length;
        this.patrol.wait = 1.0;
      }
    }

    if (moving) {
      const step = spd * dt;
      p.x += dx * step; p.z += dz * step;
      if (room) resolve(p, room);
      this.face = Math.atan2(dx, dz);
      const run = spd >= RUN_SPEED - 0.01;
      this.play(run ? 'run' : 'walk', 0.2, spd / (run ? RUN_SPEED : WALK_SPEED));
    } else if (this.moving) {
      this.play(this.pose, 0.25);
    }
    this.moving = moving;

    // smooth turning (shortest way round)
    let diff = this.face - this.root.rotation.y;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    this.root.rotation.y += diff * Math.min(1, dt * 10);
    this.mixer.update(dt);
  }
}

function resolve(p, room) {
  const b = room.bounds;
  for (let it = 0; it < 3; it++) {
    for (const c of room.colliders) {
      const dx = p.x - c.x, dz = p.z - c.z;
      const d = Math.hypot(dx, dz), min = c.r + CHAR_R;
      if (d < min) {
        const nx = d > 1e-5 ? dx / d : 1, nz = d > 1e-5 ? dz / d : 0;
        p.x = c.x + nx * min; p.z = c.z + nz * min;
      }
    }
  }
  p.x = Math.min(b.maxX, Math.max(b.minX, p.x));
  p.z = Math.min(b.maxZ, Math.max(b.minZ, p.z));
}
