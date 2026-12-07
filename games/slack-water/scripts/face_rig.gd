class_name FaceRig
extends SkeletonModifier3D
## The face, after the body's animation: a jaw and lips that follow the voice,
## eyes that blink, brows and mouth corners that carry a mood. Rocketbox heads
## have the bones for all of it (Bip01 MJaw, the lip and eyelid bones, the
## brows); the motion-capture clips leave them still, which is what makes a
## face look like a mask.
##
## `open` is set every frame by whoever is speaking (cutscene.gd, from the
## voice's loudness at that moment). Nothing here guesses phonemes: the jaw
## follows the volume of the line, the lips follow the jaw, and the corners of
## the mouth narrow on quiet sounds and widen on loud ones.

var open := 0.0                  # 0 closed .. 1 wide, this frame
var mood := ""                   # "", "sad", "angry", "afraid", "warm"
var blinking := true
var hold_lids := -1.0             # the probe: lids held at this amount instead of blinking

## Measured on the Rocketbox rig (tools/face_probe.gd): the axis, in each
## bone's own space, that opens the jaw, and the sign that opens it downward.
var jaw_axis := Vector3(0, 0, -1)   # measured: -Z opens the jaw
const JAW_MAX := 0.20            # radians: a raised voice; speech sits well under it
const LID_TRAVEL := 0.011          # metres the upper lid comes down to meet the lower

var _ids := {}
var _rest := {}
var _shown_open := 0.0
var _blink := 0.0
var _next_blink := 2.0
var _clock := 0.0
var _rng := RandomNumberGenerator.new()


func _ready() -> void:
	_rng.randomize()
	_next_blink = _rng.randf_range(1.0, 4.0)


func _bone(sk: Skeleton3D, name: String) -> int:
	if not _ids.has(name):
		_ids[name] = sk.find_bone(name)
		if _ids[name] >= 0:
			_rest[name] = sk.get_bone_pose_rotation(_ids[name])
	return _ids[name]


func _turn(sk: Skeleton3D, name: String, axis: Vector3, angle: float) -> void:
	var i := _bone(sk, name)
	if i < 0 or is_zero_approx(angle):
		return
	var base: Quaternion = sk.get_bone_pose_rotation(i)
	sk.set_bone_pose_rotation(i, base * Quaternion(axis, angle))


func _process_modification() -> void:
	var sk := get_skeleton()
	if sk == null:
		return
	var dt := 1.0 / maxf(Engine.get_frames_per_second(), 30.0)
	_clock += dt
	# A jaw has mass: it opens fast and closes a little slower.
	var rate := 22.0 if open > _shown_open else 14.0
	_shown_open = lerpf(_shown_open, clampf(open, 0.0, 1.0), clampf(rate * dt, 0.0, 1.0))
	var o := _shown_open
	_turn(sk, "Bip01 MJaw", jaw_axis, -JAW_MAX * o)
	_turn(sk, "Bip01 MBottomLip", jaw_axis, -0.10 * o)
	_turn(sk, "Bip01 MUpperLip", jaw_axis, 0.05 * o)
	# The rest of the face moves by small slides in the head's own space,
	# where +X runs up the face (measured: the upper lid sits 1.5 cm above the
	# lower one along X). Millimetres, not degrees, so no axis guesswork.
	var corner := 0.0
	match mood:
		"sad":
			corner = -0.0025
		"warm":
			corner = 0.002
		"angry":
			corner = -0.001
	corner += 0.0012 * (o - 0.35)
	_slide(sk, "Bip01 LMouthCorner", Vector3(corner, 0, 0))
	_slide(sk, "Bip01 RMouthCorner", Vector3(corner, 0, 0))
	var inner := 0.0
	var outer := 0.0
	match mood:
		"sad":
			inner = 0.0035
		"afraid":
			inner = 0.003
			outer = 0.002
		"angry":
			inner = -0.003
	_slide(sk, "Bip01 LInnerEyebrow", Vector3(inner, 0, 0))
	_slide(sk, "Bip01 RInnerEyebrow", Vector3(inner, 0, 0))
	_slide(sk, "Bip01 LOuterEyebrow", Vector3(outer, 0, 0))
	_slide(sk, "Bip01 ROuterEyebrow", Vector3(outer, 0, 0))
	# blinks: every two to five seconds, about a tenth of a second shut
	if blinking:
		_next_blink -= dt
		if _next_blink <= 0.0:
			_blink = 1.0
			_next_blink = _rng.randf_range(2.0, 5.5)
		_blink = maxf(0.0, _blink - dt * 9.0)
		var shut := sin(_blink * PI) + (0.18 if mood == "sad" else 0.0)
		if hold_lids >= 0.0:
			shut = hold_lids
		_slide(sk, "Bip01 LEyeBlinkTop", Vector3(-LID_TRAVEL * shut, 0, 0))
		_slide(sk, "Bip01 REyeBlinkTop", Vector3(-LID_TRAVEL * shut, 0, 0))
		_slide(sk, "Bip01 LEyeBlinkBottom", Vector3(0.002 * shut, 0, 0))
		_slide(sk, "Bip01 REyeBlinkBottom", Vector3(0.002 * shut, 0, 0))


func _slide(sk: Skeleton3D, name: String, by: Vector3) -> void:
	var i := _bone(sk, name)
	if i < 0 or by.is_zero_approx():
		return
	sk.set_bone_pose_position(i, sk.get_bone_pose_position(i) + by)
