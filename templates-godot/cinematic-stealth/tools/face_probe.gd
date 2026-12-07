extends SceneTree
## Measures which axis opens a Rocketbox jaw and shuts an eyelid:
##   godot --path . --script res://tools/face_probe.gd -- <out dir>
var out := ""
var shots := [["rest", 0.0, 0.0, ""], ["blink", 0.0, 1.0, ""], ["talk", 0.6, 0.0, ""], ["shout", 1.0, 0.0, "angry"], ["sad", 0.2, 0.0, "sad"]]
var i := 0
var wait := 0
var rig: FaceRig
var cam: Camera3D

func _init() -> void:
	out = OS.get_cmdline_user_args()[0]
	DirAccess.make_dir_recursive_absolute(out)
	var env := WorldEnvironment.new()
	env.environment = Environment.new()
	env.environment.background_mode = Environment.BG_COLOR
	env.environment.background_color = Color(0.3, 0.3, 0.32)
	env.environment.ambient_light_color = Color(0.8, 0.8, 0.8)
	env.environment.ambient_light_energy = 1.0
	root.add_child(env)
	var sun := DirectionalLight3D.new()
	sun.rotation_degrees = Vector3(-30, 20, 0)
	root.add_child(sun)
	var w := Characters.make("man_dark_jacket", 0.0)
	root.add_child(w)
	var sk := Characters.skeleton(w)
	rig = FaceRig.new()
	rig.blinking = false
	sk.add_child(rig)
	cam = Camera3D.new()
	root.add_child(cam)
	cam.fov = 16
	cam.current = true

func _process(_d: float) -> bool:
	wait += 1
	if wait == 8:
		var sk := Characters.skeleton(root.get_child(2))
		var head := sk.global_transform * sk.get_bone_global_pose(sk.find_bone("Bip01 Head")).origin
		var fwd := -(root.get_child(2) as Node3D).global_basis.z
		cam.global_position = head + Vector3(0.0, 0.07, -0.9)
		cam.look_at(head + Vector3(0, 0.07, 0))
	if wait < 14:
		return false
	if i >= shots.size():
		return true
	var s = shots[i]
	rig.blinking = true
	rig.open = s[1]
	rig.hold_lids = s[2]
	rig.mood = s[3]
	if wait % 14 == 13:
		root.get_viewport().get_texture().get_image().save_png("%s/%s.png" % [out, s[0]])
		i += 1
	return false
