class_name CrouchPose
extends SkeletonModifier3D
## A crouched walk made from an upright one. Rocketbox captured walking and
## crouching still, but not walking crouched -- the one gait a stealth game
## needs most. This bends the hips, knees and ankles and leans the spine on
## top of whatever the walk capture is doing, and drops the pelvis so the feet
## stay on the floor. `amount` (0..1) blends it in and out.

@export var amount := 0.0
# Measured on the Rocketbox "Bip01" rig by rendering every axis side on:
# local +Z bends a biped's hip, knee and ankle the way a body bends, and a
# positive spine angle leans forward.
var axis := Vector3(0, 0, 1)
var hip := 0.6                      # radians at full amount
var knee := -1.1
var ankle := 0.45
var lean := 0.35
var drop := 0.24                    # metres the pelvis comes down

var _bones := {}


func _setup() -> void:
	var sk := get_skeleton()
	if sk == null:
		return
	for b in ["Bip01 Pelvis", "Bip01 Spine1", "Bip01 L Thigh", "Bip01 R Thigh", "Bip01 L Calf", "Bip01 R Calf", "Bip01 L Foot", "Bip01 R Foot"]:
		_bones[b] = sk.find_bone(b)


func _process_modification() -> void:
	if amount <= 0.001:
		return
	var sk := get_skeleton()
	if sk == null:
		return
	if _bones.is_empty():
		_setup()
	var k := clampf(amount, 0.0, 1.0)
	_bend("Bip01 L Thigh", hip * k)
	_bend("Bip01 R Thigh", hip * k)
	_bend("Bip01 L Calf", knee * k)
	_bend("Bip01 R Calf", knee * k)
	_bend("Bip01 L Foot", ankle * k)
	_bend("Bip01 R Foot", ankle * k)
	_bend("Bip01 Spine1", lean * k)
	var p: int = _bones.get("Bip01 Pelvis", -1)
	if p >= 0:
		var pose := sk.get_bone_pose(p)
		# the pelvis moves in its parent's space: straight down in the world
		var parent := sk.get_bone_parent(p)
		var down := Vector3(0, -drop * k, 0)
		if parent >= 0:
			down = sk.get_bone_global_pose(parent).basis.inverse() * down
		pose.origin += down
		sk.set_bone_pose(p, pose)


func _bend(bone: String, angle: float) -> void:
	var i: int = _bones.get(bone, -1)
	if i < 0:
		return
	var sk := get_skeleton()
	var pose := sk.get_bone_pose(i)
	pose.basis = pose.basis * Basis(axis, angle)
	sk.set_bone_pose(i, pose)
