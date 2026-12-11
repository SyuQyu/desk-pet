# Blender headless: Mixamo rigged character + animation clips + original textures → one GLB.
#
# blender -b --factory-startup --python tools/merge_mixamo.py -- \
#     original.glb rigged.fbx out.glb idle=Idle.fbx walk=Walking.fbx wave=Waving.fbx ...
#
# - original.glb : the model as downloaded (source of the textures/materials)
# - rigged.fbx   : Mixamo download "With Skin" (T-pose, mixamorig skeleton)
# - name=file    : Mixamo animation downloads "Without Skin"; the name becomes the clip name
import bpy, sys, os

argv = sys.argv[sys.argv.index("--") + 1:]
orig_glb, rigged_fbx, out_glb = argv[:3]
clips = [a.split("=", 1) for a in argv[3:]]

bpy.ops.wm.read_factory_settings(use_empty=True)

# 1) Original model first, so its materials keep their clean names.
bpy.ops.import_scene.gltf(filepath=orig_glb)
orig_objs = list(bpy.data.objects)


# 2) The rigged character.
before = set(bpy.data.objects)
bpy.ops.import_scene.fbx(filepath=rigged_fbx, automatic_bone_orientation=False)
char_objs = [o for o in bpy.data.objects if o not in before]
arm = next(o for o in char_objs if o.type == "ARMATURE")
arm.name = "Character"

# Re-attach original materials: FBX copies arrive as "Name.001" or with no textures.
def base(n):
    return n.rsplit(".", 1)[0] if n.rsplit(".", 1)[-1].isdigit() else n
char_mats = {s.material for o in char_objs if o.type == "MESH" for s in o.material_slots if s.material}
orig_mats = {base(m.name): m for m in bpy.data.materials if m not in char_mats}
swapped = 0
for o in char_objs:
    if o.type != "MESH":
        continue
    for slot in o.material_slots:
        if slot.material and base(slot.material.name) in orig_mats and slot.material is not orig_mats[base(slot.material.name)]:
            slot.material = orig_mats[base(slot.material.name)]
            swapped += 1
print(f"[merge] materials re-attached: {swapped}")

# Drop helper meshes with no material (stray spheres etc. from the source file).
for o in [o for o in char_objs if o.type == "MESH" and not any(sl.material for sl in o.material_slots)]:
    print("[merge] removing helper mesh", o.name)
    char_objs.remove(o); bpy.data.objects.remove(o, do_unlink=True)

# Drop the original (unrigged) model.
for o in orig_objs:
    bpy.data.objects.remove(o, do_unlink=True)

# 3) Animation clips → NLA tracks on the character armature (one glTF animation each).
arm.animation_data_create()
for name, path in clips:
    before = set(bpy.data.objects)
    acts_before = set(bpy.data.actions)
    bpy.ops.import_scene.fbx(filepath=path, automatic_bone_orientation=False)
    new_objs = [o for o in bpy.data.objects if o not in before]
    new_acts = [a for a in bpy.data.actions if a not in acts_before]
    if not new_acts:
        print(f"[merge] WARNING no action in {path}")
    else:
        act = new_acts[0]
        act.name = name
        act.use_fake_user = True
        # Blender 4.4+/5.x layered actions: bind the action's slot to the target armature.
        track = arm.animation_data.nla_tracks.new()
        track.name = name
        strip = track.strips.new(name, int(act.frame_range[0]), act)
        if hasattr(strip, "action_slot") and act.slots:
            strip.action_slot = act.slots[0]
        track.mute = False
        print(f"[merge] clip {name}: frames {tuple(int(f) for f in act.frame_range)}")
    for o in new_objs:
        bpy.data.objects.remove(o, do_unlink=True)
arm.animation_data.action = None

bpy.ops.export_scene.gltf(
    filepath=out_glb, export_format="GLB",
    export_animations=True, export_animation_mode="NLA_TRACKS",
    export_force_sampling=True, export_skins=True, export_yup=True,
    export_image_format="JPEG", export_jpeg_quality=88,
)
print("[merge] wrote", out_glb, os.path.getsize(out_glb), "bytes")
