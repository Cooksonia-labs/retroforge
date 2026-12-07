class_name SecurityCamera
extends Node3D
## A wall camera. It sweeps, it sees the way a guard does (cone, range scaled
## by how lit you are, walls in the way), and when its meter fills it calls
## every guard to where it saw you. Its own light shows where it is looking.
## A pellet to the lens knocks it out for good.

const RANGE := 13.0
const VIEW_COS := 0.86            # about 30 degrees either side
const MOUNT := 2.85

var game
var base_yaw := 0.0
var sweep := deg_to_rad(70.0)
var awareness := 0.0
var disabled := false

var _head: Node3D
var _lamp: SpotLight3D
var _lens: MeshInstance3D
var _phase := 0.0
var _cooldown := 0.0
var _painted := Color(0, 0, 0, 0)


func setup(data: Dictionary) -> void:
	base_yaw = deg_to_rad(float(data.get("facing", 0.0)))
	sweep = deg_to_rad(float(data.get("sweep", 70.0)))


func _ready() -> void:
	var bracket := MeshInstance3D.new()
	var b := BoxMesh.new()
	b.size = Vector3(0.12, 0.4, 0.12)
	bracket.mesh = b
	bracket.position.y = MOUNT + 0.2
	add_child(bracket)

	_head = Node3D.new()
	_head.position.y = MOUNT
	add_child(_head)
	var body := MeshInstance3D.new()
	var box := BoxMesh.new()
	box.size = Vector3(0.26, 0.22, 0.5)
	body.mesh = box
	var m := StandardMaterial3D.new()
	m.albedo_color = Color("#d8dade")
	body.material_override = m
	_head.add_child(body)
	_lens = MeshInstance3D.new()
	var lens := SphereMesh.new()
	lens.radius = 0.07
	lens.height = 0.14
	_lens.mesh = lens
	_lens.position.z = -0.27
	_head.add_child(_lens)

	_lamp = SpotLight3D.new()
	_lamp.spot_range = RANGE
	_lamp.spot_angle = 30.0
	_lamp.light_energy = 0.9
	_lamp.position.z = -0.3
	_lamp.rotation.x = -0.35
	_head.add_child(_lamp)

	var hit := StaticBody3D.new()
	hit.collision_layer = StealthLight.BULB_LAYER
	hit.collision_mask = 0
	hit.set_meta("security_camera", self)
	var shape := CollisionShape3D.new()
	var s := BoxShape3D.new()
	s.size = Vector3(0.4, 0.35, 0.6)
	shape.shape = s
	hit.add_child(shape)
	_head.add_child(hit)
	_paint()


func _physics_process(delta: float) -> void:
	if game == null or not game.playing():
		return
	tick(delta)


func tick(delta: float) -> void:
	if disabled:
		return
	_cooldown = maxf(0.0, _cooldown - delta)
	var sees := sees_player()
	if sees and _cooldown <= 0.0:
		awareness = minf(1.0, awareness + delta * (0.8 + game.player.visibility * 1.6))
		_face(game.player.global_position, delta)
		if awareness >= 1.0:
			game.raise_alarm(self, game.player.global_position)
			awareness = 0.0
			_cooldown = 8.0
	else:
		awareness = maxf(0.0, awareness - delta * 0.4)
		_phase += delta * 0.5
		_head.rotation.y = base_yaw + sin(_phase) * sweep * 0.5
		_head.rotation.x = -0.35
	_paint()


func sees_player() -> bool:
	var player = game.player
	if player == null:
		return false
	var eye := _head.global_position
	var forward := -_head.global_basis.z
	var reach: float = RANGE * (0.3 + 0.7 * player.visibility)
	for point in player.sight_points():
		var to: Vector3 = point - eye
		if to.length() > reach or to.normalized().dot(forward) < VIEW_COS:
			continue
		var query := PhysicsRayQueryParameters3D.create(eye, point, Level.WORLD_LAYER)
		if get_world_3d().direct_space_state.intersect_ray(query).is_empty():
			return true
	return false


func knock_out() -> void:
	disabled = true
	awareness = 0.0
	_lamp.visible = false
	_head.rotation.x = -0.9
	_paint()


func _face(where: Vector3, delta: float) -> void:
	var to := where - _head.global_position
	var yaw := atan2(-to.x, -to.z)
	_head.rotation.y = lerp_angle(_head.rotation.y, yaw, minf(1.0, delta * 3.0))
	_head.rotation.x = lerpf(_head.rotation.x, atan2(to.y, Vector2(to.x, to.z).length()), minf(1.0, delta * 3.0))


func _paint() -> void:
	var c := Color("#3ddc84")
	if disabled:
		c = Color("#222222")
	elif awareness > 0.05 or _cooldown > 0.0:
		c = Color("#ff3b30")
	if c == _painted:
		return
	_painted = c
	_lamp.light_color = c.lerp(Color.WHITE, 0.4)
	var m := StandardMaterial3D.new()
	m.albedo_color = c
	m.emission_enabled = not disabled
	m.emission = c
	m.emission_energy_multiplier = 3.0
	_lens.material_override = m
