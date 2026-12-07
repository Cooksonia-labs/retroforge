class_name Car
extends VehicleBody3D
## A car that drives: Godot's vehicle physics under a CarModel. Driven by the
## player's keys, or by `follow` -- a road curve and a speed to hold on it.
##
## Forward is +Z, as VehicleBody3D expects.

signal struck(other: Node, speed: float)

const MAX_ENGINE := 5200.0
const MAX_BRAKE := 60.0
const MAX_STEER := 0.48

var driver := "none"          # "player", "ai" or "none"
var road: Curve3D             # in the car's parent's space
var road_xform := Transform3D.IDENTITY
var lane := 2.0               # metres right of the centre line, for the AI
var target_speed := 0.0       # m/s, for the AI
var spun_out := false
var _cooldown := 0.0
var _stuck := 0.0             # seconds the AI has wanted to move and not moved
var _reversing := 0.0


func setup(paint: Color, beams := true) -> void:
	mass = 1250.0
	center_of_mass_mode = RigidBody3D.CENTER_OF_MASS_MODE_CUSTOM
	center_of_mass = Vector3(0, 0.35, 0.1)
	contact_monitor = true
	max_contacts_reported = 6
	continuous_cd = true
	var shape := CollisionShape3D.new()
	var box := BoxShape3D.new()
	box.size = Vector3(1.8, 0.85, 4.4)
	shape.shape = box
	shape.position = Vector3(0, 0.78, 0)
	add_child(shape)
	add_child(CarModel.build(paint, true, false, beams))
	for i in CarModel.WHEELS.size():
		var at: Vector3 = CarModel.WHEELS[i]
		var w := VehicleWheel3D.new()
		w.position = at + Vector3(0, 0.55, 0)
		w.wheel_radius = CarModel.WHEEL_RADIUS
		w.wheel_rest_length = 0.24
		w.suspension_travel = 0.22
		w.suspension_stiffness = 42.0
		w.suspension_max_force = 9000.0
		w.damping_compression = 0.9
		w.damping_relaxation = 1.2
		w.wheel_friction_slip = 2.6
		w.wheel_roll_influence = 0.08
		w.use_as_steering = at.z > 0.0
		w.use_as_traction = at.z < 0.0
		var visual := CarModel.wheel_mesh()
		w.add_child(visual)
		add_child(w)
	body_entered.connect(_on_body_entered)


func speed() -> float:
	return linear_velocity.length()


func forward() -> Vector3:
	return global_basis.z


func _physics_process(delta: float) -> void:
	_cooldown = maxf(0.0, _cooldown - delta)
	match driver:
		"player":
			_drive_keys()
		"ai":
			_drive_road()
		_:
			engine_force = 0.0
			brake = MAX_BRAKE * 0.3 if spun_out else 0.0
			steering = move_toward(steering, 0.0, delta * 2.0)


func _drive_keys() -> void:
	var throttle := Input.get_action_strength("move_forward")
	var back := Input.get_action_strength("move_back")
	var turn := Input.get_action_strength("move_left") - Input.get_action_strength("move_right")
	var along := linear_velocity.dot(forward())
	if back > 0.0 and along > 1.0:
		engine_force = 0.0
		brake = MAX_BRAKE * back
	else:
		brake = 0.0
		engine_force = MAX_ENGINE * throttle - MAX_ENGINE * 0.55 * back
	if Input.is_action_pressed("confirm"):
		brake = MAX_BRAKE * 0.7
	# steering eases off with speed, as a real car's does
	var limit := MAX_STEER * clampf(1.0 - along / 60.0, 0.35, 1.0)
	steering = move_toward(steering, turn * limit, get_physics_process_delta_time() * 2.6)


## Pure pursuit along the road: aim at a point ahead in the lane, and hold
## the target speed with throttle and brake.
func _drive_road() -> void:
	if road == null:
		return
	var local := road_xform.affine_inverse() * global_position
	var at := road.get_closest_offset(local)
	var v := speed()
	var ahead := at + 10.0 + v * 0.55
	var point := road_xform * _lane_point(minf(ahead, road.get_baked_length()))
	var to := global_transform.affine_inverse() * point
	var angle := atan2(to.x, to.z)
	steering = clampf(angle * 1.1, -MAX_STEER, MAX_STEER)
	var along := linear_velocity.dot(forward())
	# wedged against something: back off for a second, wheel the other way
	var delta := get_physics_process_delta_time()
	if _reversing > 0.0:
		_reversing -= delta
		engine_force = -MAX_ENGINE * 0.6
		brake = 0.0
		steering = -steering
		return
	if target_speed > 5.0 and absf(along) < 0.8:
		_stuck += delta
		if _stuck > 1.2:
			_stuck = 0.0
			_reversing = 1.0
	else:
		_stuck = 0.0
	var err := target_speed - along
	if err > 0.0:
		engine_force = clampf(err * 900.0, 0.0, MAX_ENGINE)
		brake = 0.0
	else:
		engine_force = 0.0
		brake = clampf(-err * 4.0, 0.0, MAX_BRAKE)


func _lane_point(offset: float) -> Vector3:
	var t := road.sample_baked_with_rotation(offset)
	# the curve's frame looks down -Z, so +X is the right-hand side
	return t.origin + t.basis.x * lane


## How far along the road this car is, in metres.
func road_offset() -> float:
	if road == null:
		return 0.0
	return road.get_closest_offset(road_xform.affine_inverse() * global_position)


## Lost control: the AI lets go and the car spins.
func spin_out() -> void:
	spun_out = true
	driver = "none"
	engine_force = 0.0
	apply_torque_impulse(Vector3(0, 5200.0 * (1.0 if randf() < 0.5 else -1.0), 0))


func _on_body_entered(other: Node) -> void:
	if _cooldown > 0.0:
		return
	var closing := linear_velocity.length()
	if other is RigidBody3D:
		closing = (linear_velocity - (other as RigidBody3D).linear_velocity).length()
	_cooldown = 0.6
	struck.emit(other, closing)
