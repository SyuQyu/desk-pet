"""Builds Desk Pet's props (tv, bed, pouf) as soft, stylized low-poly models and exports each as a GLB.
Rebuild: "C:/Program Files/Blender Foundation/Blender 5.0/blender.exe" -b --factory-startup --python scripts/make-props.py -- models/props
All geometry is made here (no downloaded assets). Units: metres, Blender Z up (glTF export turns -Y into +Z, so fronts face -Y here)."""
import bpy, sys, math, os

out = sys.argv[sys.argv.index('--') + 1]
os.makedirs(out, exist_ok=True)

def hexcol(h):
    h = h.lstrip('#'); c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return [((x + 0.055) / 1.055) ** 2.4 if x > 0.04045 else x / 12.92 for x in c] + [1]

PAL = dict(ink='#3b2a46', inkSoft='#6a5677', lavender='#c9a8d6', lavDeep='#9d7fae', blossom='#e8a0b8',
           blossomDeep='#9c4467', cream='#f6ecdf', paper='#fbf5ec', teal='#5f8fa8', wood='#b08f8a', woodDeep='#8a6c70')
MATS = {}
def mat(name):
    if name in MATS: return MATS[name]
    m = bpy.data.materials.new(name if name != 'screen' else 'Screen')
    m.use_nodes = True
    bsdf = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Base Color'].default_value = hexcol(PAL.get(name, '#202020'))
    bsdf.inputs['Roughness'].default_value = 0.8
    MATS[name] = m
    return m

def finish(o, m, bevel=0.0, seg=3, sub=0, smooth=True):
    o.data.materials.append(mat(m))
    if bevel:
        b = o.modifiers.new('bev', 'BEVEL'); b.width = bevel; b.segments = seg; b.limit_method = 'ANGLE'
    if sub:
        s = o.modifiers.new('sub', 'SUBSURF'); s.levels = sub; s.render_levels = sub
    if smooth:
        for p in o.data.polygons: p.use_smooth = True
    return o

def cube(name, size, loc, m, **kw):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc)
    o = bpy.context.object; o.name = name; o.scale = size
    bpy.ops.object.transform_apply(scale=True)
    return finish(o, m, **kw)

def cyl(name, r, depth, loc, m, rot=(0, 0, 0), verts=24, **kw):
    bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=depth, location=loc, rotation=rot, vertices=verts)
    o = bpy.context.object; o.name = name
    return finish(o, m, **kw)

def sphere(name, r, loc, m, scale=(1, 1, 1)):
    bpy.ops.mesh.primitive_uv_sphere_add(radius=r, location=loc, segments=16, ring_count=10)
    o = bpy.context.object; o.name = name; o.scale = scale
    bpy.ops.object.transform_apply(scale=True)
    return finish(o, m)

def torus(name, R, r, loc, m):
    bpy.ops.mesh.primitive_torus_add(major_radius=R, minor_radius=r, location=loc, major_segments=32, minor_segments=8)
    o = bpy.context.object; o.name = name
    return finish(o, m)

def export(name):
    path = os.path.join(out, name + '.glb')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_apply=True, export_yup=True,
                              export_materials='EXPORT', export_texcoords=True, export_normals=True)
    tris = sum(len(p.vertices) - 2 for o in bpy.context.scene.objects if o.type == 'MESH'
               for p in o.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh().polygons)
    print('[props] wrote', path, 'tris~', tris)

def clear():
    for o in list(bpy.data.objects): bpy.data.objects.remove(o, do_unlink=True)

# ---------------- TV: a chubby retro CRT with rabbit ears (front faces -Y, sits on z=0) ----------------
clear()
W, H, D = 0.46, 0.36, 0.32
cube('cabinet', (W, D, H), (0, 0, H / 2 + 0.02), 'lavender', bevel=0.05, seg=4)
cube('back', (W * 0.7, 0.12, H * 0.7), (0, D / 2 + 0.03, H / 2 + 0.02), 'lavDeep', bevel=0.035, seg=3)
cube('bezel', (0.34, 0.03, 0.27), (-0.04, -D / 2 + 0.004, H / 2 + 0.02), 'ink', bevel=0.03, seg=3)
bpy.ops.mesh.primitive_plane_add(size=1, location=(-0.04, -D / 2 - 0.012, H / 2 + 0.02), rotation=(math.pi / 2, 0, 0))
scr = bpy.context.object; scr.name = 'Screen'; scr.scale = (0.29, 0.22, 1)
bpy.ops.object.transform_apply(scale=True); finish(scr, 'screen', smooth=False)
cyl('knob1', 0.022, 0.025, (0.175, -D / 2 - 0.005, 0.26), 'blossom', rot=(math.pi / 2, 0, 0), bevel=0.006)
cyl('knob2', 0.022, 0.025, (0.175, -D / 2 - 0.005, 0.18), 'teal', rot=(math.pi / 2, 0, 0), bevel=0.006)
for i in range(4):
    cube('grille%d' % i, (0.045, 0.01, 0.008), (0.175, -D / 2 - 0.002, 0.09 + i * 0.018), 'inkSoft', bevel=0.003, seg=1)
for sx in (-1, 1):
    cyl('foot%d' % sx, 0.025, 0.03, (sx * 0.16, 0, 0.012), 'woodDeep', bevel=0.008)
    a = cyl('ear%d' % sx, 0.006, 0.24, (0, 0, 0), 'inkSoft', verts=8, smooth=False)
    a.rotation_euler = (0, sx * 0.5, 0); a.location = (sx * 0.06, 0.04, H + 0.02 + 0.1)
    sphere('tip%d' % sx, 0.02, (sx * 0.12, 0.04, H + 0.02 + 0.205), 'blossom')
sphere('earbase', 0.04, (0, 0.04, H + 0.02), 'lavDeep', scale=(1.4, 1, 0.6))
export('tv')

# ---------------- bed: along X, head end at -X, mattress top at z=0.28, total length ~1.72 ----------------
clear()
L, Wd = 1.62, 0.56
for x in (-1, 1):
    for y in (-1, 1):
        cyl('leg', 0.03, 0.09, (x * (L / 2 - 0.06), y * (Wd / 2 - 0.06), 0.045), 'woodDeep', bevel=0.01)
cube('frame', (L, Wd, 0.1), (0, 0, 0.13), 'wood', bevel=0.025, seg=3)
cube('mattress', (L - 0.06, Wd - 0.05, 0.11), (0, 0, 0.225), 'cream', bevel=0.04, seg=4)
# headboard: rounded slab with an arched top, plus two round posts
cube('headboard', (0.06, Wd + 0.04, 0.34), (-L / 2 - 0.02, 0, 0.27), 'lavender', bevel=0.025, seg=3)
arch = cyl('arch', (Wd + 0.04) / 2, 0.06, (-L / 2 - 0.02, 0, 0.42), 'lavender', rot=(0, math.pi / 2, 0), verts=32, bevel=0.02)
bpy.ops.object.select_all(action='DESELECT'); arch.select_set(True); bpy.context.view_layer.objects.active = arch
bpy.ops.object.transform_apply(rotation=True); arch.scale = (1, 1, 0.32); bpy.ops.object.transform_apply(scale=True)
for y in (-1, 1):
    cyl('post', 0.035, 0.52, (-L / 2 - 0.02, y * (Wd / 2 + 0.02), 0.26), 'lavDeep', bevel=0.01)
    sphere('postball', 0.045, (-L / 2 - 0.02, y * (Wd / 2 + 0.02), 0.54), 'blossom')
    cyl('fpost', 0.03, 0.32, (L / 2 + 0.02, y * (Wd / 2 + 0.02), 0.16), 'lavDeep', bevel=0.01)
    sphere('fball', 0.038, (L / 2 + 0.02, y * (Wd / 2 + 0.02), 0.33), 'blossom')
cube('footboard', (0.05, Wd, 0.2), (L / 2 + 0.02, 0, 0.2), 'lavender', bevel=0.02, seg=3)
# quilt over the foot end, folded over the sides, with a cream turned-down cuff
cube('quilt', (0.66, Wd + 0.02, 0.035), (0.44, 0, 0.29), 'blossom', bevel=0.016, seg=3)
for y in (-1, 1):
    cube('quiltside', (0.66, 0.02, 0.09), (0.44, y * (Wd / 2 + 0.005), 0.25), 'blossom', bevel=0.008, seg=2)
cube('cuff', (0.08, Wd + 0.03, 0.04), (0.11, 0, 0.297), 'paper', bevel=0.018, seg=3)
# a puffy pillow (subdivided box)
cube('pillow', (0.26, 0.4, 0.11), (-0.62, 0, 0.33), 'paper', sub=2, smooth=True)
pl = bpy.data.objects['pillow']; pl.scale = (1.0, 1.0, 1.0)
export('bed')

# ---------------- pouf: a tufted round cushion, top at z=0.38 ----------------
clear()
cyl('body', 0.16, 0.3, (0, 0, 0.17), 'blossomDeep', verts=32, bevel=0.06, seg=4)
cyl('top', 0.165, 0.06, (0, 0, 0.345), 'blossom', verts=32, bevel=0.028, seg=4)
torus('piping', 0.162, 0.012, (0, 0, 0.318), 'paper')
sphere('button', 0.018, (0, 0, 0.377), 'paper', scale=(1, 1, 0.5))
for i in range(4):
    a = i * math.pi / 2 + math.pi / 4
    sphere('tuft%d' % i, 0.012, (math.cos(a) * 0.08, math.sin(a) * 0.08, 0.374), 'paper', scale=(1, 1, 0.5))
for i in range(3):
    a = i * 2 * math.pi / 3
    cyl('leg%d' % i, 0.016, 0.03, (math.cos(a) * 0.11, math.sin(a) * 0.11, 0.012), 'woodDeep', bevel=0.005)
export('pouf')
