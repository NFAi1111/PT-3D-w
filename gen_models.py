#!/usr/bin/env python3
"""
Physio 3D World - model generator.

Builds, with no external 3D tool, these binary glTF (GLB) files:
  assets/models/pt_male.glb     skinned kawaii male PT, 10 baked skeletal clips
  assets/models/pt_female.glb   skinned kawaii female PT, same rig + ponytail bones
  assets/models/equipment.glb   physio equipment (static meshes, named nodes)

Usage:  python3 tools/gen_models.py            (needs numpy)
Edit the character / equipment functions and re-run to change the models.
Units: 1 unit ~ 0.63 m (chibi, characters ~2.8 units tall). +Y up, characters face +Z.
Character's left hand side is +X (bones ending _L), right is -X (_R).
"""
import json, math, os, struct
import numpy as np

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'assets', 'models')
FPS = 30

# ---------------------------------------------------------------- colour / math helpers
def lin(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

def col(h):
    h = h.lstrip('#')
    r, g, b = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return np.array([lin(r), lin(g), lin(b), 1.0], np.float32)

def rx(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[1, 0, 0], [0, c, -s], [0, s, c]], np.float64)

def ry(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]], np.float64)

def rz(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]], np.float64)

def align_y(axis):
    """rotation matrix taking +Y to axis"""
    a = np.array([0, 1, 0], np.float64)
    b = np.array(axis, np.float64)
    b /= np.linalg.norm(b)
    v = np.cross(a, b)
    c = float(np.dot(a, b))
    if np.linalg.norm(v) < 1e-9:
        return np.eye(3) if c > 0 else rx(math.pi)
    vx = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + vx + vx @ vx * (1 / (1 + c))

def quat_euler(x, y, z):
    """quaternion (xyzw) for R = Ry * Rx * Rz"""
    def q(axis, a):
        s = math.sin(a / 2)
        v = [0, 0, 0]
        v[axis] = s
        return np.array([v[0], v[1], v[2], math.cos(a / 2)])
    def mul(a, b):
        ax, ay, az, aw = a
        bx, by, bz, bw = b
        return np.array([aw * bx + ax * bw + ay * bz - az * by,
                         aw * by - ax * bz + ay * bw + az * bx,
                         aw * bz + ax * by - ay * bx + az * bw,
                         aw * bw - ax * bx - ay * by - az * bz])
    r = mul(mul(q(1, y), q(0, x)), q(2, z))
    return r / np.linalg.norm(r)

# ---------------------------------------------------------------- mesh builder
class MB:
    """accumulates vertices for one primitive"""
    def __init__(self):
        self.P, self.N, self.C, self.J, self.W, self.I = [], [], [], [], [], []
        self.n = 0

    def add(self, P, N, C, J, W, I):
        P = np.asarray(P, np.float32)
        N = np.asarray(N, np.float32)
        I = np.asarray(I, np.uint32).reshape(-1, 3)
        # make triangle winding agree with the vertex normals
        fn = np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]])
        vn = N[I[:, 0]] + N[I[:, 1]] + N[I[:, 2]]
        agree = (np.einsum('ij,ij->i', fn, vn) >= 0)
        if agree.mean() < 0.5:
            I = I[:, [0, 2, 1]]
        keep = np.linalg.norm(np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]]), axis=1) > 1e-10
        I = I[keep]
        C = np.clip(np.asarray(C, np.float32), 0, 1)
        J = np.where(np.asarray(W) > 0, J, 0).astype(np.uint16)
        self.P.append(P); self.N.append(N); self.C.append(C)
        self.J.append(J); self.W.append(W); self.I.append(I.reshape(-1) + self.n)
        self.n += len(P)

    def empty(self):
        return self.n == 0

    def arrays(self):
        return (np.concatenate(self.P).astype(np.float32), np.concatenate(self.N).astype(np.float32),
                np.concatenate(self.C).astype(np.float32), np.concatenate(self.J).astype(np.uint16),
                np.concatenate(self.W).astype(np.float32), np.concatenate(self.I).astype(np.uint32))

def rigid(b):
    def f(p):
        n = len(p)
        J = np.zeros((n, 4), np.uint16); W = np.zeros((n, 4), np.float32)
        J[:, 0] = b; W[:, 0] = 1
        return J, W
    return f

def blend_y(items):
    items = sorted(items, key=lambda it: it[1])
    bones = np.array([i[0] for i in items]); ys = np.array([i[1] for i in items], np.float64)
    def f(p):
        y = p[:, 1]; n = len(p)
        J = np.zeros((n, 4), np.uint16); W = np.zeros((n, 4), np.float32)
        k = np.clip(np.searchsorted(ys, y) - 1, 0, len(ys) - 2)
        t = np.clip((y - ys[k]) / (ys[k + 1] - ys[k]), 0, 1); t = t * t * (3 - 2 * t)
        J[:, 0] = bones[k]; J[:, 1] = bones[k + 1]; W[:, 0] = 1 - t; W[:, 1] = t
        return J, W
    return f

def limb_w(bones, bounds, b):
    def f(s):
        n = len(s)
        J = np.zeros((n, 4), np.uint16); W = np.zeros((n, 4), np.float32)
        J[:, 0] = bones[0]; W[:, 0] = 1
        for i, bd in enumerate(bounds):
            t = np.clip((s - (bd - b)) / (2 * b), 0, 1); t = t * t * (3 - 2 * t)
            m = t > 0
            J[m, 0] = bones[i]; J[m, 1] = bones[i + 1]; W[m, 0] = (1 - t)[m]; W[m, 1] = t[m]
            W[m, 2:] = 0
        return J, W
    return f

def sphere_grid(lat, lon):
    th = np.linspace(0, np.pi, lat + 1); ph = np.linspace(0, 2 * np.pi, lon + 1)
    T, Pm = np.meshgrid(th, ph, indexing='ij')
    u = np.stack([np.sin(T) * np.cos(Pm), np.cos(T), np.sin(T) * np.sin(Pm)], -1).reshape(-1, 3)
    idx = []
    for i in range(lat):
        for j in range(lon):
            a = i * (lon + 1) + j; b = a + lon + 1
            idx += [a, a + 1, b, a + 1, b + 1, b]
    return u, np.array(idx, np.uint32)

NOWEIGHT = rigid(0)

def ellipsoid(mb, c, r, color, wfn=NOWEIGHT, lat=12, lon=20, rot=None):
    u, I = sphere_grid(lat, lon)
    r = np.array(r, np.float64)
    p = u * r; n = u / r
    if rot is not None:
        p = p @ rot.T; n = n @ rot.T
    n = n / np.linalg.norm(n, axis=1, keepdims=True)
    p = p + np.array(c)
    J, W = wfn(p)
    mb.add(p, n, np.tile(color, (len(p), 1)), J, W, I)

def superbox(mb, c, size, color, n=4.0, wfn=NOWEIGHT, lat=14, lon=24, rot=None):
    """rounded box (superellipsoid)"""
    u, I = sphere_grid(lat, lon)
    a = np.array(size, np.float64) / 2
    e = 2.0 / n
    sg = np.sign(u); ab = np.abs(u)
    p = sg * ab ** e * a
    with np.errstate(divide='ignore', invalid='ignore'):
        nn = sg * np.abs(p / a) ** (n - 1) / a
    nn = np.nan_to_num(nn)
    bad = np.linalg.norm(nn, axis=1) < 1e-8
    nn[bad] = u[bad]
    if rot is not None:
        p = p @ rot.T; nn = nn @ rot.T
    nn = nn / np.linalg.norm(nn, axis=1, keepdims=True)
    p = p + np.array(c)
    J, W = wfn(p)
    mb.add(p, nn, np.tile(color, (len(p), 1)), J, W, I)

def box(mb, c, size, color, rot=None, wfn=NOWEIGHT):
    hx, hy, hz = [s / 2 for s in size]
    faces = [((1, 0, 0), [(1, -1, -1), (1, 1, -1), (1, 1, 1), (1, -1, 1)]),
             ((-1, 0, 0), [(-1, -1, 1), (-1, 1, 1), (-1, 1, -1), (-1, -1, -1)]),
             ((0, 1, 0), [(-1, 1, -1), (-1, 1, 1), (1, 1, 1), (1, 1, -1)]),
             ((0, -1, 0), [(-1, -1, 1), (-1, -1, -1), (1, -1, -1), (1, -1, 1)]),
             ((0, 0, 1), [(-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1)]),
             ((0, 0, -1), [(1, -1, -1), (-1, -1, -1), (-1, 1, -1), (1, 1, -1)])]
    P, N, I = [], [], []
    for nrm, vs in faces:
        b = len(P)
        for v in vs:
            P.append([v[0] * hx, v[1] * hy, v[2] * hz]); N.append(nrm)
        I += [b, b + 1, b + 2, b, b + 2, b + 3]
    P = np.array(P, np.float64); N = np.array(N, np.float64)
    if rot is not None:
        P = P @ rot.T; N = N @ rot.T
    P = P + np.array(c)
    J, W = wfn(P)
    mb.add(P, N, np.tile(color, (len(P), 1)), J, W, I)

def cyl(mb, a, b, r1, color, r2=None, seg=16, caps=True, wfn=NOWEIGHT):
    a = np.array(a, np.float64); b = np.array(b, np.float64)
    r2 = r1 if r2 is None else r2
    d = b - a; L = np.linalg.norm(d)
    R = align_y(d)
    th = np.linspace(0, 2 * np.pi, seg + 1)
    P, N, I = [], [], []
    slope = (r1 - r2) / L if L > 0 else 0
    for k, (y, r) in enumerate(((0, r1), (L, r2))):
        for t in th:
            P.append([r * math.cos(t), y, r * math.sin(t)])
            N.append([math.cos(t), slope, math.sin(t)])
    for j in range(seg):
        i0 = j; i1 = j + 1; i2 = seg + 1 + j; i3 = seg + 2 + j
        I += [i0, i2, i1, i1, i2, i3]
    if caps:
        for y, r, ny in ((0, r1, -1), (L, r2, 1)):
            c0 = len(P)
            P.append([0, y, 0]); N.append([0, ny, 0])
            for t in th:
                P.append([r * math.cos(t), y, r * math.sin(t)]); N.append([0, ny, 0])
            for j in range(seg):
                I += [c0, c0 + 1 + j, c0 + 2 + j]
    P = np.array(P) @ R.T + a
    N = np.array(N); N = N / np.linalg.norm(N, axis=1, keepdims=True); N = N @ R.T
    J, W = wfn(P)
    mb.add(P, N, np.tile(color, (len(P), 1)), J, W, I)

def torus(mb, c, axis, R_, r_, color, seg=28, tseg=10, wfn=NOWEIGHT):
    Rm = align_y(axis)
    u = np.linspace(0, 2 * np.pi, seg + 1); v = np.linspace(0, 2 * np.pi, tseg + 1)
    U, V = np.meshgrid(u, v, indexing='ij')
    x = (R_ + r_ * np.cos(V)) * np.cos(U); z = (R_ + r_ * np.cos(V)) * np.sin(U); y = r_ * np.sin(V)
    nx = np.cos(V) * np.cos(U); nz = np.cos(V) * np.sin(U); ny = np.sin(V)
    P = np.stack([x, y, z], -1).reshape(-1, 3) @ Rm.T + np.array(c)
    N = np.stack([nx, ny, nz], -1).reshape(-1, 3) @ Rm.T
    I = []
    for i in range(seg):
        for j in range(tseg):
            a = i * (tseg + 1) + j; b = a + tseg + 1
            I += [a, a + 1, b, a + 1, b + 1, b]
    J, W = wfn(P)
    mb.add(P, N, np.tile(color, (len(P), 1)), J, W, I)

def tube(mb, pts, radii, color, wfn_s, seg=14, sub=6):
    pts = [np.array(p, np.float64) for p in pts]
    S, Rr, Sd = [], [], []
    dist = 0
    for i in range(len(pts) - 1):
        a, b = pts[i], pts[i + 1]; L = np.linalg.norm(b - a)
        for k in range(sub + (1 if i == len(pts) - 2 else 0)):
            t = k / sub
            S.append(a + (b - a) * t); Rr.append(radii[i] + (radii[i + 1] - radii[i]) * t); Sd.append(dist + L * t)
        dist += L
    S = np.array(S); Sd = np.array(Sd)
    tan = np.gradient(S, axis=0); tan /= np.linalg.norm(tan, axis=1, keepdims=True)
    P, N = [], []
    for k in range(len(S)):
        ref = np.array([0, 0, 1.0]) if abs(tan[k][2]) < 0.9 else np.array([1.0, 0, 0])
        side = np.cross(tan[k], ref); side /= np.linalg.norm(side)
        up = np.cross(side, tan[k])
        for j in range(seg + 1):
            a = 2 * np.pi * j / seg
            d = math.cos(a) * side + math.sin(a) * up
            P.append(S[k] + Rr[k] * d); N.append(d)
    I = []
    for k in range(len(S) - 1):
        for j in range(seg):
            a = k * (seg + 1) + j; b = a + seg + 1
            I += [a, a + 1, b, a + 1, b + 1, b]
    P = np.array(P); N = np.array(N)
    sv = np.repeat(Sd, seg + 1)
    J, W = wfn_s(sv)
    mb.add(P, N, np.tile(color, (len(P), 1)), J, W, I)

# ---------------------------------------------------------------- glTF writer
class GLB:
    def __init__(self):
        self.bin = bytearray(); self.views = []; self.acc = []
        self.nodes = []; self.meshes = []; self.skins = []; self.anims = []; self.mats = []

    def _view(self, data, target=None):
        while len(self.bin) % 4: self.bin.append(0)
        v = {'buffer': 0, 'byteOffset': len(self.bin), 'byteLength': len(data)}
        if target: v['target'] = target
        self.bin += data
        self.views.append(v)
        return len(self.views) - 1

    def accessor(self, arr, ctype, atype, target=None, minmax=False):
        arr = np.ascontiguousarray(arr)
        v = self._view(arr.tobytes(), target)
        a = {'bufferView': v, 'componentType': ctype, 'count': int(arr.shape[0]), 'type': atype}
        if minmax:
            a['min'] = [float(x) for x in arr.reshape(arr.shape[0], -1).min(0)]
            a['max'] = [float(x) for x in arr.reshape(arr.shape[0], -1).max(0)]
        self.acc.append(a)
        return len(self.acc) - 1

    def material(self, name, rough, metal):
        self.mats.append({'name': name, 'pbrMetallicRoughness': {'baseColorFactor': [1, 1, 1, 1],
                          'metallicFactor': metal, 'roughnessFactor': rough}})
        return len(self.mats) - 1

    def primitive(self, mb, mat, skinned):
        P, N, C, J, W, I = mb.arrays()
        at = {'POSITION': self.accessor(P, 5126, 'VEC3', 34962, True), 'NORMAL': self.accessor(N, 5126, 'VEC3', 34962),
              'COLOR_0': self.accessor(C, 5126, 'VEC4', 34962)}
        if skinned:
            at['JOINTS_0'] = self.accessor(J, 5123, 'VEC4', 34962)
            at['WEIGHTS_0'] = self.accessor(W, 5126, 'VEC4', 34962)
        return {'attributes': at, 'indices': self.accessor(I, 5125, 'SCALAR', 34963), 'material': mat}

    def save(self, path, scene_nodes):
        js = {'asset': {'version': '2.0', 'generator': 'physio-3d-world gen_models.py'},
              'scene': 0, 'scenes': [{'nodes': scene_nodes}], 'nodes': self.nodes, 'meshes': self.meshes,
              'materials': self.mats, 'accessors': self.acc, 'bufferViews': self.views,
              'buffers': [{'byteLength': len(self.bin)}]}
        if self.skins: js['skins'] = self.skins
        if self.anims: js['animations'] = self.anims
        j = json.dumps(js, separators=(',', ':')).encode()
        while len(j) % 4: j += b' '
        b = bytes(self.bin)
        while len(b) % 4: b += b'\0'
        total = 12 + 8 + len(j) + 8 + len(b)
        with open(path, 'wb') as f:
            f.write(struct.pack('<4sII', b'glTF', 2, total))
            f.write(struct.pack('<I4s', len(j), b'JSON')); f.write(j)
            f.write(struct.pack('<I4s', len(b), b'BIN\0')); f.write(b)
        print('wrote', os.path.relpath(path), total // 1024, 'KB')

# ---------------------------------------------------------------- character
SKIN = col('#f7cba9'); COAT = col('#f8fbff'); SCRUB = col('#4d9acb'); PANTS = col('#30394b')
SHOE = col('#ffffff'); SOLE = col('#7fb7d9'); DARK = col('#3b2f2f'); PINK = col('#ffb6c7'); GREEN = col('#29986d')
CHEEK = col('#ff9eae'); MOUTH = col('#b94d56'); WHITE = col('#ffffff')

def make_character(female):
    hair_c = col('#875332' if female else '#573923')
    scrub_c = col('#5bbfae' if female else '#4d9acb')
    names = []; parent = []; pos = []
    def bone(n, p, xyz):
        names.append(n); parent.append(p); pos.append(np.array(xyz, np.float64)); return len(names) - 1
    hips = bone('Hips', -1, (0, 1.10, 0)); spine = bone('Spine', hips, (0, 1.30, 0)); chest = bone('Chest', spine, (0, 1.62, 0))
    neck = bone('Neck', chest, (0, 1.90, 0)); head = bone('Head', neck, (0, 2.00, 0))
    eyeL = bone('Eye_L', head, (.17, 2.2, .385)); eyeR = bone('Eye_R', head, (-.17, 2.2, .385))
    ang = math.radians(18)
    B = {}
    for s, side in ((1, 'L'), (-1, 'R')):
        sh = np.array([s * .30, 1.76, 0]); dirv = np.array([s * math.sin(ang), -math.cos(ang), 0])
        el = sh + .36 * dirv; wr = el + .34 * dirv
        ua = bone('UpperArm_' + side, chest, sh); la = bone('LowerArm_' + side, ua, el); ha = bone('Hand_' + side, la, wr)
        ul = bone('UpperLeg_' + side, hips, (s * .16, 1.10, 0)); ll = bone('LowerLeg_' + side, ul, (s * .16, .70, 0))
        ft = bone('Foot_' + side, ll, (s * .16, .30, 0))
        B[side] = dict(ua=ua, la=la, ha=ha, ul=ul, ll=ll, ft=ft, sh=sh, el=el, wr=wr, dir=dirv, s=s)
    ht1 = ht2 = None
    if female:
        ht1 = bone('HairTail1', head, (.36, 2.52, -.02)); ht2 = bone('HairTail2', ht1, (.43, 2.26, -.04))

    mb = MB()
    # torso, coat, scrub
    wt = blend_y([(hips, 1.05), (spine, 1.30), (chest, 1.70)])
    bw = .28 if female else .31
    ellipsoid(mb, (0, 1.47, 0), (bw, .42, .21), scrub_c, wt)
    ellipsoid(mb, (0, 1.45, -.005), (bw + .05, .44, .245), COAT, wt, lat=14, lon=24)
    ellipsoid(mb, (0, 1.47, .10), (.17, .37, .17), scrub_c, wt)
    ellipsoid(mb, (0, 1.08, 0), (.29, .17, .22), PANTS, blend_y([(hips, 1.0), (spine, 1.3)]))
    # coat front buttons & collar
    for y in (1.62, 1.44, 1.26):
        ellipsoid(mb, (.0, y, .262), (.025, .025, .012), col('#cfd9e0'), wt, lat=6, lon=8)
    ellipsoid(mb, (-.12, 1.86, .12), (.11, .05, .09), COAT, rigid(chest), lat=8, lon=12, rot=rz(.5))
    ellipsoid(mb, (.12, 1.86, .12), (.11, .05, .09), COAT, rigid(chest), lat=8, lon=12, rot=rz(-.5))
    # badge (green cross) on chest
    ellipsoid(mb, (.17, 1.66, .245), (.075, .075, .02), GREEN, rigid(chest), lat=8, lon=14)
    ellipsoid(mb, (.17, 1.66, .262), (.045, .012, .008), WHITE, rigid(chest), lat=4, lon=8)
    ellipsoid(mb, (.17, 1.66, .262), (.012, .045, .008), WHITE, rigid(chest), lat=4, lon=8)
    # neck + head
    ellipsoid(mb, (0, 1.93, 0), (.12, .10, .12), SKIN, rigid(neck), lat=8, lon=12)
    hd = rigid(head)
    ellipsoid(mb, (0, 2.22, 0), (.48, .46, .42), SKIN, hd, lat=18, lon=28)
    for s in (1, -1):
        ellipsoid(mb, (s * .475, 2.2, 0), (.06, .10, .08), SKIN, hd, lat=8, lon=10)
        ellipsoid(mb, (s * .28, 2.07, .34), (.075, .038, .02), CHEEK, hd, lat=6, lon=10)
    ellipsoid(mb, (0, 2.03, .405), (.075, .025, .02), MOUTH, hd, lat=6, lon=10)
    ellipsoid(mb, (0, 2.14, .41), (.02, .016, .02), col('#e8a98c'), hd, lat=6, lon=8)
    # eyes (own bones so they can blink)
    for s, eb in ((1, eyeL), (-1, eyeR)):
        c = pos[eb]
        ellipsoid(mb, c, (.068, .095, .04), DARK, rigid(eb), lat=10, lon=14)
        ellipsoid(mb, c + np.array([-s * .018, .035, .028]), (.022, .026, .012), WHITE, rigid(eb), lat=6, lon=8)
        ellipsoid(mb, c + np.array([s * .02, -.03, .03]), (.012, .012, .008), WHITE, rigid(eb), lat=4, lon=6)
        if female:  # lashes
            ellipsoid(mb, c + np.array([s * .07, .09, 0]), (.045, .012, .03), DARK, hd, lat=4, lon=8, rot=rz(s * .5))
        else:       # eyebrows
            ellipsoid(mb, c + np.array([0, .14, -.005]), (.06, .014, .02), hair_c, hd, lat=4, lon=8, rot=rz(-s * .12))
    # hair
    if female:
        ellipsoid(mb, (0, 2.50, -.04), (.52, .31, .46), hair_c, hd, lat=14, lon=24)
        ellipsoid(mb, (0, 2.54, .20), (.44, .13, .24), hair_c, hd, lat=8, lon=16)
        ellipsoid(mb, (0, 2.32, -.22), (.50, .42, .26), hair_c, hd, lat=12, lon=20)
        ellipsoid(mb, (-.44, 2.16, -.02), (.10, .30, .22), hair_c, hd, lat=10, lon=12)
        for k, (x, z) in enumerate(((-.2, .36), (0.0, .40), (.2, .36))):
            ellipsoid(mb, (x, 2.5, z), (.12, .12, .07), hair_c, hd, lat=8, lon=10, rot=rz((k - 1) * -.5))
        tube(mb, [pos[ht1], pos[ht2], (.46, 2.0, -.02)], [.11, .13, .05], hair_c,
             limb_w([ht1, ht2], [np.linalg.norm(pos[ht2] - pos[ht1])], .07))
        ellipsoid(mb, (.36, 2.545, -.0), (.045, .045, .04), col('#ff7fa0'), hd, lat=6, lon=8)
        ellipsoid(mb, (.28, 2.57, .0), (.085, .06, .04), col('#ff7fa0'), hd, lat=8, lon=10, rot=rz(.4))
        ellipsoid(mb, (.44, 2.57, .0), (.085, .06, .04), col('#ff7fa0'), hd, lat=8, lon=10, rot=rz(-.4))
    else:
        ellipsoid(mb, (0, 2.50, -.04), (.51, .30, .45), hair_c, hd, lat=14, lon=24)
        ellipsoid(mb, (0, 2.54, .22), (.42, .12, .22), hair_c, hd, lat=8, lon=16)
        ellipsoid(mb, (0, 2.30, -.26), (.47, .36, .22), hair_c, hd, lat=10, lon=18)
        for x, z, a in ((-.10, .30, .35), (.12, .32, -.3), (.0, .12, 0)):
            ellipsoid(mb, (x, 2.76, z - .1), (.1, .17, .1), hair_c, hd, lat=8, lon=10, rot=rz(a))
        for s in (1, -1):
            ellipsoid(mb, (s * .44, 2.34, .02), (.08, .2, .22), hair_c, hd, lat=8, lon=10)
    # arms (white sleeves, skin mitten hands)
    for side in ('L', 'R'):
        a = B[side]; s = a['s']
        l1 = np.linalg.norm(a['el'] - a['sh']); d = a['dir']
        tube(mb, [a['sh'], a['el'], a['wr'] + d * .03], [.095, .09, .08], COAT,
             limb_w([a['ua'], a['la']], [l1], .08))
        ellipsoid(mb, a['sh'], (.115, .115, .115), COAT, rigid(a['ua']), lat=8, lon=12)
        ellipsoid(mb, a['el'], (.098, .098, .098), COAT, rigid(a['la']), lat=8, lon=12)
        hc = a['wr'] + d * .09
        ellipsoid(mb, hc, (.105, .115, .095), SKIN, rigid(a['ha']), lat=10, lon=14)
        ellipsoid(mb, hc + np.array([-s * .065, -.01, .07]), (.045, .06, .045), SKIN, rigid(a['ha']), lat=6, lon=8)
    # legs (pants), shoes
    for side in ('L', 'R'):
        a = B[side]; s = a['s']
        hip = np.array([s * .16, 1.10, 0]); kn = np.array([s * .16, .70, 0]); an = np.array([s * .16, .34, 0])
        tube(mb, [hip, kn, an], [.12, .105, .09], PANTS, limb_w([a['ul'], a['ll']], [.40], .08))
        ellipsoid(mb, hip, (.13, .13, .13), PANTS, rigid(a['ul']), lat=8, lon=12)
        ellipsoid(mb, kn, (.108, .108, .108), PANTS, rigid(a['ll']), lat=8, lon=12)
        ellipsoid(mb, (s * .16, .115, .10), (.15, .11, .26), SHOE, rigid(a['ft']), lat=10, lon=16)
        ellipsoid(mb, (s * .16, .035, .10), (.155, .04, .27), SOLE, rigid(a['ft']), lat=6, lon=16)
        ellipsoid(mb, (s * .16, .27, -.0), (.09, .08, .09), SHOE, rigid(a['ft']), lat=6, lon=10)
    return names, parent, pos, mb, dict(eyeL=eyeL, eyeR=eyeR, ht1=ht1, ht2=ht2)

# ---------------------------------------------------------------- animation
def smooth(x):
    x = min(1, max(0, x)); return x * x * (3 - 2 * x)

def blink_scale(t, T, times, dur=.18):
    for tb in times:
        u = (t - tb * T) / dur
        if 0 <= u <= 1:
            return 1 - .88 * (1 - abs(2 * u - 1))
    return 1.0

def hair_sway(d, t, T, amp, cycles=1):
    w = 2 * math.pi * cycles * t / T
    d['HairTail1'] = (amp * .5 * math.sin(w - .4), 0, amp * math.sin(w - .5))
    d['HairTail2'] = (amp * .7 * math.sin(w - 1.1), 0, amp * 1.3 * math.sin(w - 1.2))

def clip_idle(t):
    T = 2.4; w = 2 * math.pi * t / T
    d = {'Spine': (.015 * math.sin(w), 0, 0), 'Chest': (.02 * math.sin(w + .4), 0, 0),
         'Head': (.02 * math.sin(w + 1), .06 * math.sin(w * .5), .035 * math.sin(w * .5)),
         'UpperArm_L': (.03 * math.sin(w), 0, .05 + .03 * math.sin(w)), 'UpperArm_R': (.03 * math.sin(w), 0, -.05 - .03 * math.sin(w)),
         'LowerArm_L': (-.14 - .02 * math.sin(w), 0, 0), 'LowerArm_R': (-.14 - .02 * math.sin(w), 0, 0),
         'Hips': (0, .03 * math.sin(w * .5), .01 * math.sin(w * .5))}
    hair_sway(d, t, T, .05)
    return T, d, (0, .008 * math.sin(w), 0), blink_scale(t, T, [.5])

def clip_walk(t):
    T = 1.0; w = 2 * math.pi * t / T; d = {}
    for side, ph in (('L', 0), ('R', math.pi)):
        f = math.sin(w + ph); c = math.cos(w + ph)
        th = -.5 * f; kn = .12 + .85 * max(0, c)
        d['UpperLeg_' + side] = (th, 0, 0)
        d['LowerLeg_' + side] = (kn, 0, 0)
        d['Foot_' + side] = (-(th + kn) * .85 + .08, 0, 0)
        af = -f  # arm forwardness is opposite leg
        d['UpperArm_' + side] = (-.45 * af, 0, (.08 if side == 'L' else -.08))
        d['LowerArm_' + side] = (-(.3 + .35 * max(0, af)), 0, 0)
    fL = math.sin(w)
    d['Spine'] = (.04, .14 * fL, 0); d['Chest'] = (.02, .06 * fL, 0)
    d['Hips'] = (0, -.1 * fL, .03 * math.cos(w)); d['Head'] = (-.03, -.08 * fL, 0)
    hair_sway(d, t, T, .12, 2)
    return T, d, (.02 * math.sin(w), .03 * math.cos(2 * w), 0), blink_scale(t, T, [.6])

def clip_run(t):
    T = .64; w = 2 * math.pi * t / T; d = {}
    for side, ph in (('L', 0), ('R', math.pi)):
        f = math.sin(w + ph); c = math.cos(w + ph)
        th = -.85 * f - .1; kn = .25 + 1.4 * max(0, c)
        d['UpperLeg_' + side] = (th, 0, 0)
        d['LowerLeg_' + side] = (kn, 0, 0)
        d['Foot_' + side] = (-(th + kn) * .8 + .12, 0, 0)
        af = -f
        d['UpperArm_' + side] = (-.85 * af, 0, (.05 if side == 'L' else -.05))
        d['LowerArm_' + side] = (-(1.15 + .25 * af), 0, 0)
    fL = math.sin(w)
    d['Spine'] = (.2, .2 * fL, 0); d['Chest'] = (.05, .08 * fL, 0)
    d['Hips'] = (.05, -.15 * fL, .04 * math.cos(w)); d['Head'] = (-.12, -.1 * fL, 0)
    hair_sway(d, t, T, .22, 2)
    return T, d, (.015 * math.sin(w), -.05 + .07 * abs(math.cos(w)), 0), blink_scale(t, T, [.4])

def clip_wave(t):
    T = 1.8; w = 2 * math.pi * t / T; ww = 2 * math.pi * 3 * t / T
    T_, d, h, _ = clip_idle(t * 2.4 / 1.8)
    ease = 1.0
    d['UpperArm_R'] = (-.25, 0, -2.45 + .05 * math.sin(w))
    d['LowerArm_R'] = (-.1, 0, -.15 + .45 * math.sin(ww))
    d['Head'] = (.0, -.12, -.1 + .03 * math.sin(w)); d['Spine'] = (.01, -.05, .02)
    d['Hips'] = (0, .05 * math.sin(w), 0)
    hair_sway(d, t, T, .08)
    return T, d, (0, .01 * math.sin(2 * w), 0), blink_scale(t, T, [.3, .8])

def clip_cheer(t):
    T = 1.2; w = 2 * math.pi * t / T; ww = 2 * math.pi * 2 * t / T
    d = {'UpperArm_L': (-.1, 0, 2.75 + .1 * math.sin(ww)), 'UpperArm_R': (-.1, 0, -2.75 - .1 * math.sin(ww)),
         'LowerArm_L': (-.1, 0, .3 * math.sin(ww)), 'LowerArm_R': (-.1, 0, -.3 * math.sin(ww)),
         'Head': (-.12, 0, .08 * math.sin(w)), 'Spine': (-.05, 0, .05 * math.sin(w)),
         'UpperLeg_L': (-.1 * abs(math.sin(ww)), 0, .08), 'UpperLeg_R': (-.1 * abs(math.sin(ww)), 0, -.08),
         'LowerLeg_L': (.2 * abs(math.sin(ww)), 0, 0), 'LowerLeg_R': (.2 * abs(math.sin(ww)), 0, 0)}
    hair_sway(d, t, T, .18, 2)
    return T, d, (0, .09 * abs(math.sin(ww)) - .02, 0), blink_scale(t, T, [.5])

def clip_sit(t):
    T = 3.0; w = 2 * math.pi * t / T; d = {}
    for side in ('L', 'R'):
        sg = 1 if side == 'L' else -1
        d['UpperLeg_' + side] = (-1.5708, 0, .06 * sg)
        d['LowerLeg_' + side] = (1.5708, 0, 0)
        d['Foot_' + side] = (0, 0, 0)
        d['UpperArm_' + side] = (-.5, 0, .1 * sg)
        d['LowerArm_' + side] = (-.8, 0, 0)
    d['Spine'] = (-.02 + .012 * math.sin(w), 0, 0); d['Chest'] = (.02 * math.sin(w + .4), 0, 0)
    d['Head'] = (.03 * math.sin(w + 1), .12 * math.sin(w * .5), .03 * math.sin(w * .5))
    hair_sway(d, t, T, .05)
    return T, d, (0, -.40 + .006 * math.sin(w), -.40), blink_scale(t, T, [.4, .85])

def clip_squat(t):
    T = 3.2; w = 2 * math.pi * t / T; s = (1 - math.cos(w)) / 2; d = {}
    for side in ('L', 'R'):
        sg = 1 if side == 'L' else -1
        d['UpperLeg_' + side] = (-1.31 * s, 0, .1 * s * sg)
        d['LowerLeg_' + side] = (1.66 * s, 0, 0)
        d['Foot_' + side] = (-.35 * s, 0, 0)
        d['UpperArm_' + side] = (-1.45 * s, 0, .05 * sg)
        d['LowerArm_' + side] = (-.12 * s - .12 * (1 - s), 0, 0)
    d['Spine'] = (.32 * s, 0, 0); d['Chest'] = (.1 * s, 0, 0); d['Head'] = (-.4 * s, 0, 0)
    hair_sway(d, t, T, .1)
    return T, d, (0, -.32 * s, -.249 * s), blink_scale(t, T, [.12, .6])

def clip_arm_raise(t):
    T = 3.6; u = t / T
    s = smooth(u / .4) if u < .5 else smooth((1 - u) / .4)
    w = 2 * math.pi * t / T; d = {}
    for side in ('L', 'R'):
        sg = 1 if side == 'L' else -1
        d['UpperArm_' + side] = (-3.0 * s, 0, .09 * s * sg + .06 * sg)
        d['LowerArm_' + side] = (-.05 * s - .12 * (1 - s), 0, 0)
    d['Spine'] = (-.08 * s + .012 * math.sin(2 * w), 0, 0); d['Chest'] = (-.06 * s, 0, 0)
    d['Head'] = (-.14 * s, 0, 0)
    hair_sway(d, t, T, .06)
    return T, d, (0, .02 * s, 0), blink_scale(t, T, [.2, .7])

def clip_march(t):
    T = 1.2; w = 2 * math.pi * t / T; d = {}
    for side, ph in (('L', 0), ('R', math.pi)):
        f = math.sin(w + ph); lift = max(0, f)
        d['UpperLeg_' + side] = (-1.2 * lift, 0, 0)
        d['LowerLeg_' + side] = (1.4 * lift + .04, 0, 0)
        d['Foot_' + side] = (-.2 * lift, 0, 0)
        d['UpperArm_' + side] = (.55 * f, 0, (.08 if side == 'L' else -.08))
        d['LowerArm_' + side] = (-(.7 + .3 * max(0, -f)), 0, 0)
    fL = math.sin(w)
    d['Spine'] = (.03, .1 * fL, 0); d['Hips'] = (0, -.06 * fL, .03 * fL); d['Head'] = (0, -.05 * fL, 0)
    hair_sway(d, t, T, .1, 2)
    return T, d, (0, .02 * math.cos(2 * w), 0), blink_scale(t, T, [.5])

def clip_side_stretch(t):
    T = 4.0; w = 2 * math.pi * t / T; d = {}
    d['UpperArm_L'] = (-.1, 0, 2.85); d['UpperArm_R'] = (-.1, 0, -2.85)
    d['LowerArm_L'] = (-.05, 0, 0); d['LowerArm_R'] = (-.05, 0, 0)
    d['Spine'] = (0, 0, .24 * math.sin(w)); d['Chest'] = (0, 0, .18 * math.sin(w)); d['Head'] = (-.05, 0, -.12 * math.sin(w))
    d['UpperLeg_L'] = (0, 0, .13 + .04 * math.sin(w)); d['UpperLeg_R'] = (0, 0, -.13 + .04 * math.sin(w))
    d['Foot_L'] = (0, 0, -.1); d['Foot_R'] = (0, 0, .1)
    hair_sway(d, t, T, .08)
    return T, d, (.06 * math.sin(w), -.02, 0), blink_scale(t, T, [.1, .6])

CLIPS = {'idle': clip_idle, 'walk': clip_walk, 'run': clip_run, 'wave': clip_wave, 'sit': clip_sit,
         'squat': clip_squat, 'arm_raise': clip_arm_raise, 'march': clip_march,
         'side_stretch': clip_side_stretch, 'cheer': clip_cheer}

def add_animations(g, names, pos, parent, extra, node0):
    idx = {n: i for i, n in enumerate(names)}
    for cname, fn in CLIPS.items():
        T = fn(0)[0]
        nf = int(round(T * FPS)) + 1
        times = np.array([k / FPS for k in range(nf)], np.float32)
        times[-1] = T
        rot = {}; hip_t = []; eye_s = []
        for k in range(nf):
            _, d, ht, bl = fn(float(times[k]))
            for bn, e in d.items():
                if bn in idx:
                    rot.setdefault(bn, []).append(quat_euler(*e))
            hp = pos[idx['Hips']]
            hip_t.append([hp[0] + ht[0], hp[1] + ht[1], hp[2] + ht[2]])
            eye_s.append([1, bl, 1])
        # make sure each track has every frame (bones missing in a frame get identity)
        samplers, channels = [], []
        tin = g.accessor(times, 5126, 'SCALAR', None, True)
        def chan(node, path, arr, atype):
            out = g.accessor(np.array(arr, np.float32), 5126, atype)
            samplers.append({'input': tin, 'output': out, 'interpolation': 'LINEAR'})
            channels.append({'sampler': len(samplers) - 1, 'target': {'node': node0 + idx[node_name], 'path': path}})
        for node_name, arr in rot.items():
            if len(arr) != nf:
                continue
            chan(node_name, 'rotation', arr, 'VEC4')
        node_name = 'Hips'; chan(node_name, 'translation', hip_t, 'VEC3')
        for node_name in ('Eye_L', 'Eye_R'):
            chan(node_name, 'scale', eye_s, 'VEC3')
        g.anims.append({'name': cname, 'samplers': samplers, 'channels': channels})

def build_character(path, female):
    names, parent, pos, mb, extra = make_character(female)
    g = GLB()
    mat = g.material('kawaii_vertex', .72, 0.0)
    nb = len(names)
    # node 0 = Rig root, then bones 1..nb
    g.nodes.append({'name': 'Rig', 'children': [1]})
    node0 = 1
    kids = {i: [] for i in range(nb)}
    for i, p in enumerate(parent):
        if p >= 0: kids[p].append(i)
    for i in range(nb):
        pp = pos[parent[i]] if parent[i] >= 0 else np.zeros(3)
        n = {'name': names[i], 'translation': [float(x) for x in (pos[i] - pp)]}
        if kids[i]: n['children'] = [node0 + c for c in kids[i]]
        g.nodes.append(n)
    ibm = np.zeros((nb, 16), np.float32)
    for i in range(nb):
        m = np.eye(4); m[:3, 3] = -pos[i]
        ibm[i] = m.T.reshape(-1)
    ibm_acc = g.accessor(ibm, 5126, 'MAT4')
    g.skins.append({'name': 'Armature', 'joints': [node0 + i for i in range(nb)], 'inverseBindMatrices': ibm_acc, 'skeleton': 0})
    g.meshes.append({'name': 'Body', 'primitives': [g.primitive(mb, mat, True)]})
    g.nodes.append({'name': 'PT_' + ('female' if female else 'male'), 'mesh': 0, 'skin': 0})
    mesh_node = len(g.nodes) - 1
    add_animations(g, names, pos, parent, extra, node0)
    g.save(path, [0, mesh_node])

# ---------------------------------------------------------------- equipment
M_MATTE, M_METAL = 0, 1
class Part:
    """one mesh node: a MB per material"""
    def __init__(self, name, at=(0, 0, 0)):
        self.name = name; self.at = at; self.mbs = [MB(), MB()]
    @property
    def m(self): return self.mbs[M_MATTE]
    @property
    def s(self): return self.mbs[M_METAL]

class Equip:
    def __init__(self, name):
        self.name = name; self.parts = [Part('body')]
    @property
    def body(self): return self.parts[0]
    def part(self, name, at):
        p = Part(name, at); self.parts.append(p); return p

STEEL = col('#b8c4cc'); STEEL_D = col('#7f8d96'); BLUE = col('#65bce8'); TEAL = col('#4fc3b0'); WOOD = col('#c99762')
RUB = col('#3d4650'); YEL = col('#ffd66b'); RED = col('#ff7a7a')

def eq_parallel_bars():
    e = Equip('parallel_bars'); b = e.body
    for z in (-.62, .62):
        cyl(b.m, (-2.3, 1.35, z), (2.3, 1.35, z), .05, WOOD, seg=14)
        for x in (-2.3, 2.3):
            ellipsoid(b.m, (x, 1.35, z), (.05, .05, .05), WOOD, lat=6, lon=10)
        for x in (-2.1, 2.1):
            cyl(b.s, (x, .05, z), (x, 1.35, z), .055, STEEL, seg=12)
            ellipsoid(b.m, (x, .85, z), (.075, .075, .075), BLUE, lat=8, lon=12)  # height-adjust knob
    for x in (-2.1, 2.1):
        cyl(b.s, (x, .06, -.8), (x, .06, .8), .06, STEEL_D, seg=12)
        for z in (-.8, .8):
            ellipsoid(b.m, (x, .06, z), (.1, .08, .1), RUB, lat=6, lon=10)
    return e

def eq_treatment_bed():
    e = Equip('treatment_bed'); b = e.body
    superbox(b.m, (0, .97, 0), (2.6, .2, 1.1), BLUE, 6)
    superbox(b.m, (0, .84, 0), (2.5, .1, 1.0), col('#4a8fb8'), 6)
    superbox(b.m, (-.98, 1.12, 0), (.55, .15, .62), col('#fbfdff'), 3.2)
    for x in (-1.05, 1.05):
        for z in (-.38, .38):
            cyl(b.s, (x, .12, z), (x, .8, z), .055, STEEL, seg=12)
            ellipsoid(b.m, (x, .08, z), (.1, .08, .1), RUB, lat=6, lon=10)
    for z in (-.38, .38):
        cyl(b.s, (-1.05, .35, z), (1.05, .35, z), .035, STEEL_D, seg=10)
    cyl(b.s, (-1.05, .35, -.38), (-1.05, .35, .38), .035, STEEL_D, seg=10)
    cyl(b.s, (1.05, .35, -.38), (1.05, .35, .38), .035, STEEL_D, seg=10)
    cyl(b.m, (.7, 1.13, -.3), (.7, 1.13, .3), .075, col('#ffffff'), seg=14)  # towel roll
    return e

def eq_ball(name, hexc):
    e = Equip(name); b = e.body; c = col(hexc)
    ellipsoid(b.m, (0, .56, 0), (.56, .56, .56), c, lat=20, lon=32)
    torus(b.m, (0, .56, 0), (0, 1, 0), .5, .035, c * np.array([1.18, 1.18, 1.18, 1]), seg=36, tseg=8)
    torus(b.m, (0, .56, 0), (1, 0, 0), .55, .02, c * np.array([.82, .82, .82, 1]), seg=36, tseg=6)
    ellipsoid(b.m, (0, 1.12, 0), (.05, .03, .05), col('#ffffff'), lat=6, lon=8)
    return e

def eq_walker():
    e = Equip('walker'); b = e.body
    for x in (-.45, .45):
        for z in (-.38, .38):
            cyl(b.s, (x, .08, z), (x, 1.2, z), .04, STEEL, seg=12)
        cyl(b.s, (x, 1.2, -.38), (x, 1.2, .38), .04, STEEL, seg=12)
        cyl(b.m, (x, 1.22, -.36), (x, 1.22, -.02), .06, PINK, seg=14)   # grip
        ellipsoid(b.m, (x, 1.22, -.36), (.06, .06, .06), PINK, lat=6, lon=10)
        ellipsoid(b.m, (x, .06, -.38), (.07, .06, .07), RUB, lat=6, lon=10)  # rubber tips
        torus(b.m, (x, .12, .38), (1, 0, 0), .1, .04, RUB, seg=16, tseg=6)
        cyl(b.s, (x - .05, .12, .38), (x + .05, .12, .38), .03, STEEL_D, seg=8)
    cyl(b.s, (-.45, 1.15, .38), (.45, 1.15, .38), .035, STEEL, seg=12)
    cyl(b.s, (-.45, .6, .38), (.45, .6, .38), .03, STEEL, seg=10)
    cyl(b.s, (-.45, .6, -.38), (.45, .6, -.38), .03, STEEL, seg=10)
    return e

def eq_wheelchair():
    e = Equip('wheelchair'); b = e.body
    superbox(b.m, (0, .8, 0), (.95, .1, .88), BLUE, 5)
    superbox(b.m, (0, 1.22, -.44), (.95, .82, .09), BLUE, 5)
    for x in (-.5, .5):
        cyl(b.s, (x, 1.0, -.4), (x, 1.0, .35), .04, STEEL, seg=10)           # armrest
        superbox(b.m, (x, 1.04, -.02), (.11, .06, .6), RUB, 4)
        cyl(b.s, (x, .78, .4), (x, .22, .72), .035, STEEL, seg=10)           # leg rest tube
        superbox(b.m, (x, .18, .78), (.3, .06, .3), RUB, 4)                  # foot plate
        cyl(b.s, (x, 1.55, -.52), (x, 1.62, -.78), .04, STEEL, seg=10)       # push handle
        cyl(b.m, (x, 1.62, -.78), (x, 1.62, -.95), .055, RUB, seg=12)
        cyl(b.s, (x, .75, -.3), (x, 1.55, -.5), .035, STEEL, seg=10)
        cyl(b.s, (x, .45, .3), (x, .45, -.15), .035, STEEL_D, seg=10)
        torus(b.m, (x, .14, .62), (1, 0, 0), .1, .05, RUB, seg=16, tseg=6)   # caster
    cyl(b.s, (-.5, .45, -.15), (.5, .45, -.15), .03, STEEL_D, seg=10)
    cyl(b.s, (-.5, .5, .3), (.5, .5, .3), .03, STEEL_D, seg=10)
    for side, x in (('L', .62), ('R', -.62)):
        p = e.part('wheel_' + side, (x, .55, -.12))
        sgn = 1 if x > 0 else -1
        torus(p.m, (0, 0, 0), (1, 0, 0), .5, .055, RUB, seg=36, tseg=8)
        torus(p.s, (sgn * .09, 0, 0), (1, 0, 0), .42, .018, STEEL, seg=32, tseg=6)  # hand rim
        ellipsoid(p.s, (0, 0, 0), (.06, .09, .09), STEEL_D, lat=8, lon=12)
        for k in range(8):
            a = k * math.pi / 4
            cyl(p.s, (0, 0, 0), (0, .5 * math.cos(a), .5 * math.sin(a)), .012, STEEL, seg=6, caps=False)
        cyl(p.s, (sgn * .09, 0, 0), (0, 0, 0), .012, STEEL, seg=6)
    return e

def eq_dumbbell(name, hexc):
    e = Equip(name); b = e.body; c = col(hexc)
    cyl(b.s, (-.4, .2, 0), (.4, .2, 0), .05, STEEL, seg=12)
    cyl(b.m, (-.16, .2, 0), (.16, .2, 0), .065, RUB, seg=14)
    for s in (-1, 1):
        cyl(b.m, (s * .24, .2, 0), (s * .34, .2, 0), .21, c, seg=6 + 6)
        cyl(b.m, (s * .34, .2, 0), (s * .42, .2, 0), .16, c * np.array([.8, .8, .8, 1]), seg=12)
        cyl(b.s, (s * .42, .2, 0), (s * .46, .2, 0), .05, STEEL, seg=10)
    return e

def eq_dumbbell_rack():
    e = Equip('dumbbell_rack'); b = e.body
    for x in (-1.15, 1.15):
        for z in (-.2, .2):
            cyl(b.s, (x, .05, z), (x, 1.1, z), .045, STEEL, seg=10)
    for y in (.5, .95):
        superbox(b.m, (0, y, 0), (2.5, .07, .55), col('#4a5a66'), 5)
    for y in (.5, .95):
        superbox(b.m, (0, y + .12, -.24), (2.5, .22, .05), col('#4a5a66'), 4)
    return e

def eq_balance_board():
    e = Equip('balance_board'); base = e.body
    ellipsoid(base.m, (0, .28, 0), (.3, .28, .3), col('#fbfdff'), lat=14, lon=20)
    ellipsoid(base.m, (0, .04, 0), (.5, .04, .5), RUB, lat=6, lon=20)
    brd = e.part('board', (0, .32, 0))
    cyl(brd.m, (0, -.04, 0), (0, .05, 0), .78, TEAL, seg=40)
    for r in (.3, .5, .68):
        torus(brd.m, (0, .052, 0), (0, 1, 0), r, .014, col('#e8fbf6'), seg=40, tseg=6)
    torus(brd.m, (0, 0, 0), (0, 1, 0), .78, .04, col('#2e9b8a'), seg=40, tseg=8)
    for s in (-1, 1):
        ellipsoid(brd.m, (s * .3, .08, 0), (.1, .04, .22), col('#ffffff'), lat=6, lon=10)  # foot markers
    return e

def eq_stool():
    e = Equip('stool'); b = e.body
    cyl(b.m, (0, .46, 0), (0, .54, 0), .4, TEAL, seg=28)
    cyl(b.m, (0, .54, 0), (0, .55, 0), .37, col('#7fdcc9'), seg=28)
    for a in (0, 2.094, 4.189):
        x, z = .26 * math.cos(a), .26 * math.sin(a)
        cyl(b.s, (x * .9, .06, z * .9), (x * .6, .47, z * .6), .04, STEEL, seg=10)
    torus(b.s, (0, .22, 0), (0, 1, 0), .2, .018, STEEL_D, seg=24, tseg=6)
    return e

def eq_balance_pad():
    e = Equip('balance_pad'); b = e.body
    superbox(b.m, (0, .09, 0), (1.15, .18, .85), PINK, 5)
    superbox(b.m, (0, .14, 0), (.98, .06, .7), col('#ffd1dc'), 5)
    return e

def eq_cone():
    e = Equip('cone'); b = e.body
    cyl(b.m, (0, .02, 0), (0, .55, 0), .22, YEL, r2=.04, seg=20)
    cyl(b.m, (0, .24, 0), (0, .30, 0), .155, WHITE, r2=.14, seg=20, caps=False)
    superbox(b.m, (0, .02, 0), (.5, .04, .5), YEL, 5)
    return e

def eq_chair():
    e = Equip('chair'); b = e.body
    superbox(b.m, (0, .55, 0), (.85, .1, .8), TEAL, 5)
    superbox(b.m, (0, .98, -.37), (.85, .8, .09), TEAL, 5)
    for x in (-.35, .35):
        for z in (-.32, .32):
            cyl(b.s, (x, .04, z), (x, .5, z), .04, STEEL, seg=10)
        cyl(b.s, (x, .5, -.34), (x, .85, -.34), .04, STEEL, seg=10)
    return e

def eq_plant():
    e = Equip('plant'); b = e.body
    cyl(b.m, (0, .04, 0), (0, .5, 0), .28, col('#fbfdff'), r2=.36, seg=20)
    cyl(b.m, (0, .5, 0), (0, .53, 0), .34, col('#5a4636'), seg=20)
    g1, g2 = col('#4cae7a'), col('#7fd8a8')
    for i, (x, y, z, r, c) in enumerate(((0, .95, 0, .34, g1), (.22, .75, .1, .24, g2), (-.22, .8, -.05, .26, g2),
                                         (.05, 1.2, .05, .22, g1), (-.1, .7, .2, .2, g1))):
        ellipsoid(b.m, (x, y, z), (r, r * 1.2, r), c, lat=10, lon=14)
    return e

def build_equipment(path):
    g = GLB()
    m_matte = g.material('matte', .7, 0.0); m_metal = g.material('metal', .38, .25)
    equips = [eq_parallel_bars(), eq_treatment_bed(), eq_ball('ball_blue', '#69c5ec'), eq_ball('ball_pink', '#ff9eae'),
              eq_ball('ball_green', '#7fd8a8'), eq_walker(), eq_wheelchair(), eq_dumbbell('dumbbell', '#ff7fa0'),
              eq_dumbbell('dumbbell_blue', '#69c5ec'), eq_dumbbell_rack(), eq_balance_board(), eq_stool(),
              eq_balance_pad(), eq_cone(), eq_chair(), eq_plant()]
    roots = []
    for e in equips:
        root = {'name': e.name, 'children': []}
        g.nodes.append(root); ri = len(g.nodes) - 1; roots.append(ri)
        for pi, p in enumerate(e.parts):
            prims = []
            for mi, mb in enumerate(p.mbs):
                if not mb.empty():
                    prims.append(g.primitive(mb, (m_matte, m_metal)[mi], False))
            if not prims: continue
            g.meshes.append({'name': e.name + '_' + p.name, 'primitives': prims})
            n = {'name': e.name if pi == 0 else p.name, 'mesh': len(g.meshes) - 1}
            if pi > 0 or any(p.at):
                n['translation'] = [float(x) for x in p.at]
            if pi == 0:
                n['name'] = e.name + '_mesh'
            g.nodes.append(n); root['children'].append(len(g.nodes) - 1)
    g.save(path, roots)

if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    build_character(os.path.join(OUT, 'pt_male.glb'), False)
    build_character(os.path.join(OUT, 'pt_female.glb'), True)
    build_equipment(os.path.join(OUT, 'equipment.glb'))
