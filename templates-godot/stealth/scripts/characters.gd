class_name Characters
extends RefCounted
## The one character model (Kenney's CC0 "character-soldier", 32 animations)
## dressed as either side. A wrapper node is returned whose -Z is the way the
## character faces, which is Godot's convention; the model itself faces +Z.

const MODEL := "res://assets/kenney-mini-arena/character-soldier.glb"
const HEIGHT := 1.8
const LOOPING := ["idle", "walk", "sprint", "crouch", "holding-both", "holding-right"]


static func make(tint: Color) -> Node3D:
	var wrapper := Node3D.new()
	var scene: PackedScene = load(MODEL)
	if scene == null:
		return wrapper
	var model := scene.instantiate() as Node3D
	model.name = "Model"
	model.rotation.y = PI
	model.scale = Vector3.ONE * (HEIGHT / 0.84)
	wrapper.add_child(model)
	if tint != Color.WHITE:
		_tint(model, tint)
	return wrapper


static func animation_player(root: Node) -> AnimationPlayer:
	var found := root.find_children("*", "AnimationPlayer", true, false)
	if found.is_empty():
		return null
	var player := found[0] as AnimationPlayer
	for anim_name in LOOPING:
		if player.has_animation(anim_name):
			player.get_animation(anim_name).loop_mode = Animation.LOOP_LINEAR
	return player


static func _tint(root: Node, tint: Color) -> void:
	for node in root.find_children("*", "MeshInstance3D", true, false):
		var mesh_node := node as MeshInstance3D
		for i in mesh_node.mesh.get_surface_count():
			var source := mesh_node.get_active_material(i)
			if source is StandardMaterial3D:
				var m := (source as StandardMaterial3D).duplicate() as StandardMaterial3D
				m.albedo_color = m.albedo_color * tint
				mesh_node.set_surface_override_material(i, m)
