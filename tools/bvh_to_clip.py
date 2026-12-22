"""Turns motion capture from the Bandai Namco Research Motiondataset (BVH, CC BY-NC 4.0, not shipped with this repo)
into small clips for the VRM characters: animations/<name>.json, picked up like the Mixamo .fbx ones.

    python tools/bvh_to_clip.py <folder with the .bvh files> animations tools/clips.json

clips.json: { "<name>": { "file": "dataset-1_bye_feminine_001", "from": 0.5, "to": 4.2, "loop": false } }  (seconds)

The dataset's skeleton points every bone along its own x and has no T-pose, so which way each bone faces is read
from the recording itself: elbows bend forward, knees bend back, hands, feet and shoulders are straight on average.
"""
import base64, json, os, sys
import numpy as np

BONES = {'Hips': 'hips', 'Spine': 'spine', 'Chest': 'chest', 'Neck': 'neck', 'Head': 'head'}
for S, side in (('L', 'left'), ('R', 'right')):
    for b in ('Shoulder', 'UpperArm', 'LowerArm', 'Hand', 'UpperLeg', 'LowerLeg', 'Foot'):
        BONES[f'{b}_{S}'] = side + b

def rot(axis, deg):
    a = np.radians(deg); c, s, o, i = np.cos(a), np.sin(a), np.zeros_like(a), np.ones_like(a)
    m = {'X': [[i, o, o], [o, c, -s], [o, s, c]], 'Y': [[c, o, s], [o, i, o], [-s, o, c]], 'Z': [[c, -s, o], [s, c, o], [o, o, i]]}[axis]
    return np.moveaxis(np.array(m), -1, 0)

def read(path):
    head, motion = open(path, encoding='ascii', errors='ignore').read().split('MOTION')
    names, parents, chans, stack = [], [], [], []
    end = False
    for line in head.splitlines():
        w = line.split()
        if not w: continue
        if w[0] in ('ROOT', 'JOINT'): names.append(w[1]); parents.append(stack[-1] if stack else -1); chans.append([])
        elif w[0] == 'End': end = True
        elif w[0] == '{': stack.append(-9 if end else len(names) - 1); end = False
        elif w[0] == '}': stack.pop()
        elif w[0] == 'CHANNELS': chans[-1] = w[2:]
    rows = motion.strip().splitlines(); dt = float(rows[1].split(':')[1])
    data = np.array([[float(x) for x in r.split()] for r in rows[2:] if r.strip()])
    local, pos, at = {}, {}, 0
    for n, c in zip(names, chans):
        d = data[:, at:at + len(c)]; at += len(c); r = np.tile(np.eye(3), (len(d), 1, 1))
        for k, ch in enumerate(c):
            if ch.endswith('rotation'): r = r @ rot(ch[0], d[:, k])
        local[n] = r; pos[n] = d[:, :3]
    W, P = {}, {}
    for n, p in zip(names, parents):
        if p < 0: W[n], P[n] = local[n], pos[n]
        else: q = names[p]; W[n] = W[q] @ local[n]; P[n] = P[q] + np.einsum('nij,nj->ni', W[q], pos[n])
    return local, W, P, 1 / dt

def ortho(m):
    u, _, v = np.linalg.svd(m); r = u @ v
    return r if np.linalg.det(r) > 0 else u @ np.diag([1, 1, -1]) @ v
unit = lambda v: v / np.linalg.norm(v)
def frame(left, up, fwd): return np.stack([left, up, fwd])  # rows: the T-pose world axes in the bone's own axes; also bone -> world in T-pose

def references(files):
    """A[bone]: rotation of the bone in a T-pose facing +z (x = her left, y up)."""
    X, Y, Z = np.eye(3); A = {}
    A['Hips'] = frame(-Y, X, Z)
    for b in ('Spine', 'Chest', 'Neck', 'Head'): A[b] = frame(Z, X, Y)
    loc = {}
    for f in files:
        l = read(f)[0]
        for k, v in l.items(): loc.setdefault(k, []).append(v)
    loc = {k: np.concatenate(v) for k, v in loc.items()}
    for S, s in (('L', 1), ('R', -1)):
        out = X * s                                   # along the limb, away from the body
        bend = (loc[f'LowerArm_{S}'] @ out).mean(0); bend = unit(bend - out * (bend @ out))
        left = out * s                                # her left hand points left, the right one right
        A[f'UpperArm_{S}'] = A[f'LowerArm_{S}'] = frame(left, np.cross(bend, left), bend)
        bend = (loc[f'LowerLeg_{S}'] @ out).mean(0); back = unit(bend - out * (bend @ out))
        A[f'UpperLeg_{S}'] = A[f'LowerLeg_{S}'] = frame(np.cross(-out, -back), -out, -back)
        for b, par in ((f'Hand_{S}', f'LowerArm_{S}'), (f'Shoulder_{S}', 'Chest'), (f'Foot_{S}', f'LowerLeg_{S}')):
            A[b] = A[par] @ ortho(loc[b].mean(0))
    return A

def quat(m):
    q = np.zeros((len(m), 4)); t = np.trace(m, axis1=1, axis2=2)
    for i, r in enumerate(m):
        k = np.argmax([t[i], r[0, 0], r[1, 1], r[2, 2]])
        if k == 0: s = np.sqrt(max(t[i] + 1, 1e-9)) * 2; q[i] = [(r[2, 1] - r[1, 2]) / s, (r[0, 2] - r[2, 0]) / s, (r[1, 0] - r[0, 1]) / s, s / 4]
        else:
            a = k - 1; b, c = (a + 1) % 3, (a + 2) % 3; s = np.sqrt(max(1 + r[a, a] - r[b, b] - r[c, c], 1e-9)) * 2
            q[i, a] = s / 4; q[i, b] = (r[b, a] + r[a, b]) / s; q[i, c] = (r[c, a] + r[a, c]) / s; q[i, 3] = (r[c, b] - r[b, c]) / s
        if i and q[i] @ q[i - 1] < 0: q[i] *= -1
    return q
def smooth(x, sigma):
    if sigma <= 0 or len(x) < 3: return x
    r = int(np.ceil(sigma * 3)); k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2); k /= k.sum()
    p = np.pad(x, ((r, r), (0, 0)), mode='edge')
    return np.stack([np.convolve(p[:, i], k, mode='valid') for i in range(x.shape[1])], 1)
norm = lambda q: q / np.linalg.norm(q, axis=1, keepdims=True)

def convert(path, A, spec):
    local, W, P, fps = read(path); n = len(W['Hips'])
    a = int(spec.get('from', 0) * fps); b = min(n, int(spec.get('to', n / fps) * fps)); sl = slice(a, b)
    G = {b_: W[b_][sl] @ A[b_].T for b_ in BONES}
    # Face the camera: take out which way the hips point (on average, or at the start of a walk).
    f = G['Hips'][:, :, 2].mean(0); yaw = np.arctan2(f[0], f[2]) + np.radians(spec.get('turn', 0)); c, s = np.cos(-yaw), np.sin(-yaw)
    R = np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]]); G = {k: R @ v for k, v in G.items()}
    hips = P['Hips'][sl] @ R.T / 93.9241; drift = hips.copy()
    if spec.get('loop'): x = np.linspace(0, 1, len(hips)); drift[:, [0, 2]] = hips[0, [0, 2]] + np.outer(x, hips[-1, [0, 2]] - hips[0, [0, 2]])
    elif 'hold' in spec: drift = smooth(hips, spec['hold'] * fps)  # a dance that travels: brought back slowly
    else: drift[:] = (hips.max(0) + hips.min(0)) / 2              # on the spot: her feet stay where they are
    hips[:, 0] -= drift[:, 0]; hips[:, 2] -= drift[:, 2]
    par = {'spine': 'Hips', 'chest': 'Spine', 'neck': 'Chest', 'head': 'Neck'}
    tracks = {}
    for src, dst in BONES.items():
        S = src[-2:]; p = {'Hips': None, 'Spine': 'Hips', 'Chest': 'Spine', 'Neck': 'Chest', 'Head': 'Neck'}.get(src) if src in ('Hips', 'Spine', 'Chest', 'Neck', 'Head') \
            else {'Shoulder': 'Chest', 'UpperArm': 'Shoulder' + S, 'LowerArm': 'UpperArm' + S, 'Hand': 'LowerArm' + S, 'UpperLeg': 'Hips', 'LowerLeg': 'UpperLeg' + S, 'Foot': 'LowerLeg' + S}[src[:-2]]
        m = G[src] if p is None else np.swapaxes(G[p], 1, 2) @ G[src]
        tracks[dst] = norm(smooth(quat(m), 0.9))
    hips = smooth(hips, 0.9)
    if spec.get('loop'):  # the last stretch eases into the start, so the end meets the beginning
        k = max(2, int(len(hips) * 0.2)); w = (np.arange(k) + 1) / k; w = w * w * (3 - 2 * w)
        pre = max(0, a - k)
        for d in tracks:
            q = tracks[d]; delta = q[0] if q[0] @ q[-1] >= 0 else -q[0]; off = delta - q[-1]
            q[-k:] += w[:, None] * off; tracks[d] = norm(q)
        hips[-k:] += w[:, None] * (hips[0] - hips[-1])
    pack = lambda x: base64.b64encode(np.round(np.clip(x, -1.99, 1.99) * 16384).astype('<i2').tobytes()).decode()
    return {'fps': round(fps, 3), 'frames': len(hips), 'loop': bool(spec.get('loop')), 'hips': pack(hips), 'bones': {k: pack(v) for k, v in tracks.items()}}

if __name__ == '__main__':
    src, out, spec = sys.argv[1], sys.argv[2], json.load(open(sys.argv[3], encoding='utf8'))
    files = [os.path.join(src, f) for f in sorted(os.listdir(src)) if f.endswith('.bvh') and 'dance-long' not in f]
    A = references(files)
    for name, s in spec.items():
        c = convert(os.path.join(src, s['file'] + '.bvh'), A, s)
        json.dump(c, open(os.path.join(out, name + '.json'), 'w'))
        h = np.frombuffer(base64.b64decode(c['hips']), '<i2').reshape(-1, 3) / 16384
        print(name, round(c['frames'] / c['fps'], 1), 's, hips move', (h.max(0) - h.min(0)).round(2), 'hip heights')
