# Blender headless: GLB → FBX for Mixamo upload (mesh only; textures are re-attached after rigging).
# blender -b --factory-startup --python tools/to_fbx.py -- in.glb out.fbx
import bpy, sys

argv = sys.argv[sys.argv.index("--") + 1:]
src, dst = argv[0], argv[1]
ratio = float(argv[2]) if len(argv) > 2 else 1.0  # optional decimate ratio for heavy meshes
join = '--join' in argv  # merge all parts into one clean mesh (helps Mixamo's auto-rigger)
height = next((float(a.split('=')[1]) for a in argv if a.startswith('--height=')), None)  # rescale to this height

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)

# Bake any armature deformation into the mesh, then drop the old skeleton:
# Mixamo auto-rigs a plain mesh far better than it adopts an unknown rig.
meshes = [o for o in bpy.data.objects if o.type == "MESH"]
for o in meshes:
    bpy.context.view_layer.objects.active = o
    for m in list(o.modifiers):
        if m.type == "ARMATURE":
            bpy.ops.object.modifier_apply(modifier=m.name)
    o.parent = None if o.parent and o.parent.type == "ARMATURE" else o.parent
for o in [o for o in bpy.data.objects if o.type in ("ARMATURE", "EMPTY", "CAMERA", "LIGHT")]:
    for c in o.children:
        mw = c.matrix_world.copy(); c.parent = None; c.matrix_world = mw
    bpy.data.objects.remove(o)

# Apply transforms so the model stands upright at real scale.
bpy.ops.object.select_all(action="SELECT")
bpy.context.view_layer.objects.active = meshes[0]
bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

if ratio < 1.0:
    for o in meshes:
        if len(o.data.polygons) > 20000:
            d = o.modifiers.new("dec", "DECIMATE"); d.ratio = ratio; d.use_collapse_triangulate = False
            bpy.context.view_layer.objects.active = o
            bpy.ops.object.modifier_apply(modifier=d.name)

if join and len(meshes) > 1:
    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes: o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    bpy.ops.object.join()
    meshes = [bpy.context.view_layer.objects.active]
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.remove_doubles(threshold=0.0001)
    bpy.ops.mesh.delete_loose()
    bpy.ops.object.mode_set(mode="OBJECT")

if height:
    zs = [ (o.matrix_world @ v.co).z for o in meshes for v in o.data.vertices ]
    k = height / (max(zs) - min(zs))
    for o in meshes:
        o.scale = [c * k for c in o.scale]
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    print(f"[to_fbx] rescaled x{k:.2f}")

faces = sum(len(o.data.polygons) for o in meshes)
dims = [max(o.dimensions[i] for o in meshes) for i in range(3)]
print(f"[to_fbx] meshes={len(meshes)} faces={faces} dims={[round(d,2) for d in dims]}")

bpy.ops.export_scene.fbx(
    filepath=dst, use_selection=False, object_types={"MESH"},
    path_mode="STRIP", embed_textures=False, apply_scale_options="FBX_SCALE_ALL",
    add_leaf_bones=False, bake_anim=False,
)
print("[to_fbx] wrote", dst)
