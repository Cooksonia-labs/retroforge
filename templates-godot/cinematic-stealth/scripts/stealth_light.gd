class_name StealthLight
extends Node3D
## A lamp that matters. It lights the scene AND it decides who can be seen:
## contribution() is what the visibility meter and every guard read, computed
## from distance and a line-of-sight ray, never from the rendered picture --
## so the rules are identical on the desktop renderer and in a browser.
##
## Shoot the bulb and it goes out for good: the area goes dark, it makes a
## noise, and a guard who sees it go out comes to look.

signal shattered(light: StealthLight)

const BULB_LAYER := 16          # layer 5: things the pellet gun can hit
const MOUNT_HEIGHT := 2.7

var range_m := 7.0
var strength := 1.0             # 0..1, how much a fully-lit target is revealed
var colour := Color("#ffd8a0")
var shootable := true
var spot := false               # a downward cone instead of a bulb
var on := true

var lamp: Light3D
var _bulb: MeshInstance3D
var _body: StaticBody3D


func setup(data: Dictionary) -> void:
	range_m = float(data.get("range", 7.0))
	strength = clampf(float(data.get("strength", 1.0)), 0.0, 1.0)
	colour = Color(str(data.get("color", "#ffd8a0")))
	shootable = bool(data.get("shootable", true))
	spot = str(data.get("type", "lamp")) == "spot"


func _ready() -> void:
	if spot:
		var s := SpotLight3D.new()
		s.spot_range = range_m * 1.3
		s.spot_angle = 50.0
		s.spot_attenuation = 0.8
		s.rotation.x = -PI * 0.5
		lamp = s
	else:
		var o := OmniLight3D.new()
		o.omni_range = range_m * 1.25
		o.omni_attenuation = 0.85
		lamp = o
	lamp.light_color = colour
	# Bright pools and hard edges -- the look the whole genre is played by.
	# (Only the PICTURE: who can see whom is contribution(), below.)
	lamp.light_energy = 4.5 * strength + 1.0
	lamp.light_volumetric_fog_energy = 1.6
	lamp.shadow_enabled = true
	lamp.shadow_blur = 0.6
	lamp.position.y = MOUNT_HEIGHT
	add_child(lamp)

	# The fixture: a short dark housing with a glowing bulb under it.
	var housing := MeshInstance3D.new()
	var cyl := CylinderMesh.new()
	cyl.top_radius = 0.08
	cyl.bottom_radius = 0.28
	cyl.height = 0.18
	housing.mesh = cyl
	var hm := StandardMaterial3D.new()
	hm.albedo_color = Color("#1d2026")
	housing.material_override = hm
	housing.position.y = MOUNT_HEIGHT + 0.18
	housing.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(housing)

	_bulb = MeshInstance3D.new()
	var sphere := SphereMesh.new()
	sphere.radius = 0.12
	sphere.height = 0.24
	_bulb.mesh = sphere
	_bulb.position.y = MOUNT_HEIGHT + 0.06
	_bulb.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(_bulb)
	_paint_bulb()

	# A cable to the ceiling height so a lamp reads as hung, not floating.
	var cable := MeshInstance3D.new()
	var line := CylinderMesh.new()
	line.top_radius = 0.015
	line.bottom_radius = 0.015
	line.height = 0.6
	cable.mesh = line
	cable.material_override = hm
	cable.position.y = MOUNT_HEIGHT + 0.55
	add_child(cable)

	if shootable:
		_body = StaticBody3D.new()
		_body.collision_layer = BULB_LAYER
		_body.collision_mask = 0
		_body.set_meta("stealth_light", self)
		var shape := CollisionShape3D.new()
		var ball := SphereShape3D.new()
		ball.radius = 0.3
		shape.shape = ball
		shape.position.y = MOUNT_HEIGHT + 0.06
		_body.add_child(shape)
		add_child(_body)


func bulb_position() -> Vector3:
	return global_position + Vector3(0, MOUNT_HEIGHT + 0.06, 0)


## How brightly this lamp lights `point`, 0..1, or 0 if a wall is in the way.
func contribution(point: Vector3, space: PhysicsDirectSpaceState3D) -> float:
	if not on:
		return 0.0
	var from := bulb_position() - Vector3(0, 0.15, 0)
	var d := from.distance_to(point)
	if d >= range_m:
		return 0.0
	var falloff := pow(1.0 - d / range_m, 1.3)
	if spot:
		var down := (point - from).normalized().dot(Vector3.DOWN)
		falloff *= clampf((down - 0.45) / 0.35, 0.0, 1.0)
	if falloff <= 0.0:
		return 0.0
	var query := PhysicsRayQueryParameters3D.create(from, point, Level.WORLD_LAYER)
	if not space.intersect_ray(query).is_empty():
		return 0.0
	return strength * falloff


func shatter() -> void:
	if not on:
		return
	on = false
	lamp.visible = false
	_paint_bulb()
	if _body:
		_body.queue_free()
		_body = null
	shattered.emit(self)


func _paint_bulb() -> void:
	var m := StandardMaterial3D.new()
	if on:
		m.albedo_color = colour
		m.emission_enabled = true
		m.emission = colour
		m.emission_energy_multiplier = 4.0
		m.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	else:
		m.albedo_color = Color("#2a2a2a")
	_bulb.material_override = m
