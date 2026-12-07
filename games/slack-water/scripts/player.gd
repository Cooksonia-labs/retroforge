class_name Player
extends CharacterBody3D
## The operative. Third person, over the shoulder.
##
## Three ways to move, and each is a trade: SPRINT is fast and loud, WALK is
## the default, CROUCH is slow, quiet and a smaller shape to spot. Every step
## makes a noise the guards can hear (Game.make_noise); how far it carries
## depends on the stance, the ground, and whether a body is on your shoulder.

const PLAYER_LAYER := 2
const SPEED := {"sprint": 4.8, "walk": 1.9, "crouch": 1.25}
## How fast each capture moves, so the animation plays at a speed where the
## feet do not slide: run_fast, walk_neutral, walk_slow.
const CAPTURE := {"sprint": 4.6, "walk": 1.35, "crouch": 0.95}
const NOISE := {"sprint": 9.0, "walk": 3.8, "crouch": 1.1}
const STEP_INTERVAL := {"sprint": 0.3, "walk": 0.45, "crouch": 0.6}
const STAND_HEIGHT := 1.7
const CROUCH_HEIGHT := 1.15
const MOUSE_SENSITIVITY := 0.0025
const MAX_HEALTH := 100.0

var game
var crouched := false
var stance := "walk"
var moving := false
var health := MAX_HEALTH
var carrying: Node = null       # a knocked-out Guard on the shoulder
var look := "operative"         # who the player looks like (the story's protagonist)
var sensitivity := 1.0          # the mouse setting
var visibility := 0.0           # set by Game every physics frame, 0..1

var yaw := 0.0
var pitch := -0.25
var list_roll := 0.0                 # a ship going down: the whole view leans
var _swing := 0.0
var pivot: Node3D
var arm: SpringArm3D
var camera: Camera3D
var model: Node3D
var anim: AnimationPlayer
var goggles: Node3D
var crouch_pose: CrouchPose      # bends the slow walk into a crouched one

var _shape: CollisionShape3D
var _step_clock := 0.0
var _current_anim := ""
var _hurt_flash := 0.0


func _ready() -> void:
	collision_layer = PLAYER_LAYER
	collision_mask = Level.WORLD_LAYER

	_shape = CollisionShape3D.new()
	var capsule := CapsuleShape3D.new()
	capsule.radius = 0.35
	capsule.height = STAND_HEIGHT
	_shape.shape = capsule
	_shape.position.y = STAND_HEIGHT * 0.5
	add_child(_shape)

	model = Characters.make(look, 0.5)
	add_child(model)
	anim = Characters.animation_player(model)
	var skel := Characters.skeleton(model)
	if skel:
		crouch_pose = CrouchPose.new()
		skel.add_child(crouch_pose)

	# Night vision: a small amber indicator on the helmet while it is on.
	# (Not three round green lenses: that is another game's silhouette.)
	goggles = Node3D.new()
	var visor := MeshInstance3D.new()
	var strip := BoxMesh.new()
	strip.size = Vector3(0.12, 0.02, 0.02)
	visor.mesh = strip
	visor.material_override = Sets.glow(Color("#ffb23f"), 3.0)
	goggles.add_child(visor)
	goggles.visible = false
	var sk := Characters.skeleton(model)
	if sk and sk.find_bone("Bip01 Head") >= 0:
		var head := BoneAttachment3D.new()
		sk.add_child(head)
		head.bone_name = "Bip01 Head"
		head.add_child(goggles)
		goggles.position = Vector3(0.12, 0.0, 0.1)
	else:
		goggles.position = Vector3(0, 1.62, -0.2)
		model.add_child(goggles)

	pivot = Node3D.new()
	pivot.position.y = 1.7
	add_child(pivot)
	arm = SpringArm3D.new()
	arm.spring_length = 4.3
	arm.collision_mask = Level.WORLD_LAYER
	arm.margin = 0.2
	arm.position.x = 0.75
	pivot.add_child(arm)
	camera = Camera3D.new()
	camera.fov = 70.0
	camera.current = true
	arm.add_child(camera)
	_apply_look()


func _unhandled_input(event: InputEvent) -> void:
	if game == null or not game.playing():
		return
	if event is InputEventMouseMotion and Input.mouse_mode == Input.MOUSE_MODE_CAPTURED:
		yaw -= event.relative.x * MOUSE_SENSITIVITY * sensitivity
		pitch = clampf(pitch - event.relative.y * MOUSE_SENSITIVITY * sensitivity, -1.1, 0.5)
		_apply_look()


func _physics_process(delta: float) -> void:
	if game == null or not game.playing():
		velocity = Vector3.ZERO
		_play("idle")
		return
	# Arrow keys turn the camera too, for a touchpad or no mouse at all.
	var turn := Input.get_axis("look_right", "look_left")
	var tilt := Input.get_axis("look_down", "look_up")
	if turn != 0.0 or tilt != 0.0:
		yaw += turn * 2.4 * delta
		pitch = clampf(pitch + tilt * 1.6 * delta, -1.1, 0.5)
		_apply_look()

	if Input.is_action_just_pressed("crouch"):
		set_crouched(not crouched)
	var input := Input.get_vector("move_left", "move_right", "move_forward", "move_back")
	var sprinting := Input.is_action_pressed("sprint") and input.length() > 0.1
	if sprinting and crouched:
		set_crouched(false)
	step(input, sprinting, delta)


## One frame of movement. Separate from input so the self-test can drive it.
func step(input: Vector2, sprinting: bool, delta: float) -> void:
	stance = "crouch" if crouched else ("sprint" if sprinting else "walk")
	var speed: float = SPEED[stance]
	if carrying:
		speed *= 0.65
	var basis_yaw := Basis(Vector3.UP, yaw)
	var dir := basis_yaw * Vector3(input.x, 0.0, input.y)
	moving = dir.length() > 0.1
	if moving:
		dir = dir.normalized()
		velocity.x = dir.x * speed
		velocity.z = dir.z * speed
		model.rotation.y = lerp_angle(model.rotation.y, atan2(-dir.x, -dir.z), minf(1.0, delta * 12.0))
	else:
		velocity.x = move_toward(velocity.x, 0.0, speed * delta * 10.0)
		velocity.z = move_toward(velocity.z, 0.0, speed * delta * 10.0)
	if not is_on_floor():
		velocity.y -= 18.0 * delta
	else:
		velocity.y = 0.0
	move_and_slide()

	_step_clock -= delta
	if moving and _step_clock <= 0.0:
		_step_clock = STEP_INTERVAL[stance]
		var loud: float = NOISE[stance]
		if carrying:
			loud += 1.5
		if game and game.level.is_outdoor(global_position):
			loud *= 0.75
		if game:
			game.make_noise(global_position, loud, self)
			if game.audio and is_inside_tree():
				game.audio.step(game.rig != null and game.rig.rain_amount() > 0.05 and game.level.is_outdoor(global_position), loud)

	var pace := Vector2(velocity.x, velocity.z).length()
	if crouch_pose:
		var want := 1.0 if crouched and moving else 0.0
		crouch_pose.amount = move_toward(crouch_pose.amount, want, delta * 4.0)
	_swing = maxf(0.0, _swing - delta)
	if _swing > 0.0:
		_play("holding-right", 1.6)
	elif carrying:
		_play("holding-both" if not moving else "walk", pace / CAPTURE["walk"] if moving else 1.0)
	elif crouched:
		_play("crouch_walk" if moving else "crouch", pace / CAPTURE["crouch"] if moving else 1.0)
	elif moving:
		_play("sprint" if stance == "sprint" else "walk", pace / CAPTURE[stance])
	else:
		_play("idle")
	_hurt_flash = maxf(0.0, _hurt_flash - delta)


func set_crouched(value: bool) -> void:
	crouched = value
	var capsule := _shape.shape as CapsuleShape3D
	capsule.height = CROUCH_HEIGHT if crouched else STAND_HEIGHT
	_shape.position.y = capsule.height * 0.5
	var t := create_tween() if is_inside_tree() else null
	if t:
		t.tween_property(pivot, "position:y", 1.2 if crouched else 1.7, 0.18)


## Points a guard looks for: chest and head, lower when crouched.
func sight_points() -> Array[Vector3]:
	var base := global_position
	if crouched:
		return [base + Vector3(0, 0.65, 0), base + Vector3(0, 1.0, 0)]
	return [base + Vector3(0, 1.15, 0), base + Vector3(0, 1.6, 0)]


func chest() -> Vector3:
	return sight_points()[0]


func facing() -> Vector3:
	return -Basis(Vector3.UP, model.rotation.y).z


func hurt(amount: float) -> void:
	health = maxf(0.0, health - amount)
	_hurt_flash = 0.35


func hurt_flash() -> float:
	return _hurt_flash


func set_night_vision(on: bool) -> void:
	goggles.visible = on


func _apply_look() -> void:
	if pivot:
		pivot.rotation = Vector3(pitch, yaw, list_roll)


## A blow: the body lunges for a moment (Rocketbox has no punch capture, so
## the forward lean of the alert pose carries it).
func swing() -> void:
	_swing = 0.35


func recoil() -> void:
	pitch = clampf(pitch + 0.035, -1.2, 0.9)
	_apply_look()


func _play(anim_name: String, speed := 1.0) -> void:
	if anim == null or not anim.has_animation(anim_name):
		return
	anim.speed_scale = clampf(speed, 0.4, 1.8)
	if _current_anim != anim_name:
		_current_anim = anim_name
		anim.play(anim_name, 0.18)
