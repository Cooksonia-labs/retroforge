class_name Door
extends StaticBody3D
## A door in a doorway cell. Closed, it blocks movement AND sight (it is on the
## world layer, which every line-of-sight ray tests). Locked doors open for the
## player only after a lockpick; guards carry keys and open any door they walk
## into.

const SLIDE_TIME := 0.35

var locked := false
var along_x := true
var size := Vector3(2.0, 2.8, 0.18)
var cell_pos := Vector2i.ZERO
var is_open := false

var _panel: MeshInstance3D
var _shape: CollisionShape3D
var _lamp: MeshInstance3D
var _closed_at := Vector3.ZERO


func _ready() -> void:
	collision_layer = Level.WORLD_LAYER
	collision_mask = 0
	rotation.y = 0.0 if along_x else PI * 0.5
	_panel = MeshInstance3D.new()
	var box := BoxMesh.new()
	box.size = size
	_panel.mesh = box
	var m := StandardMaterial3D.new()
	m.albedo_color = Color("#2d3138") if not locked else Color("#3a2f2a")
	m.metallic = 0.6
	m.roughness = 0.45
	_panel.material_override = m
	_panel.position.y = size.y * 0.5
	add_child(_panel)
	_closed_at = _panel.position

	# A small status lamp beside the door: red while locked, green once open.
	_lamp = MeshInstance3D.new()
	var bulb := BoxMesh.new()
	bulb.size = Vector3(0.12, 0.12, 0.24)
	_lamp.mesh = bulb
	_lamp.position = Vector3(size.x * 0.5 - 0.15, 1.5, 0.0)
	add_child(_lamp)
	_set_lamp()

	_shape = CollisionShape3D.new()
	var s := BoxShape3D.new()
	s.size = size
	_shape.shape = s
	_shape.position.y = size.y * 0.5
	add_child(_shape)


func open() -> void:
	if is_open:
		return
	is_open = true
	locked = false
	_shape.set_deferred("disabled", true)
	_set_lamp()
	if is_inside_tree():
		var t := create_tween()
		t.tween_property(_panel, "position", _closed_at + Vector3(0, size.y - 0.15, 0), SLIDE_TIME)


func close() -> void:
	if not is_open:
		return
	is_open = false
	_shape.set_deferred("disabled", false)
	_set_lamp()
	if is_inside_tree():
		var t := create_tween()
		t.tween_property(_panel, "position", _closed_at, SLIDE_TIME)


func _set_lamp() -> void:
	if _lamp == null:
		return
	var m := StandardMaterial3D.new()
	var c := Color("#3ddc84") if is_open else (Color("#ff3b30") if locked else Color("#f5a623"))
	m.albedo_color = c
	m.emission_enabled = true
	m.emission = c
	m.emission_energy_multiplier = 2.0
	_lamp.material_override = m
