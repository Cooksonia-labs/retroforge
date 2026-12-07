extends SceneTree
## Stills of a mission as it plays, without playing it:
##   godot --path . --script res://tools/game_probe.gd -- <mission number> <out dir>
var game: Node
var out := ""
var n := 1

func _initialize() -> void:
	var args := OS.get_cmdline_user_args()
	n = int(args[0])
	out = args[1]
	DirAccess.make_dir_recursive_absolute(out)
	game = load("res://main.tscn").instantiate()
	root.add_child(game)
	_run()

func _wait(frames: int) -> void:
	for i in frames:
		await process_frame

func _snap(name: String) -> void:
	await _wait(16)
	await RenderingServer.frame_post_draw
	root.get_texture().get_image().save_png(out.path_join("m%02d-%s.png" % [n, name]))
	print("shot ", name)

func _run() -> void:
	await _wait(2)
	game.intro_enabled = false
	game.choose_mission(n - 1)
	game.begin()
	game.set_physics_process(false)
	for g in game.guards:
		g.set_physics_process(false)
	var p: Player = game.player
	await _snap("start")
	# over the shoulder of a guard, looking at him from behind the player
	var g: Guard = game.guards[0]
	var at := g.global_position + g.forward_dir() * -3.2 + Vector3(0.6, 0, 0)
	p.global_position = at
	var to := g.global_position - at
	p.yaw = atan2(-to.x, -to.z)
	p.model.rotation.y = p.yaw
	p.pitch = -0.18
	p._apply_look()
	p.set_crouched(true)
	await _snap("behind-guard")
	# the player under a lamp, from the side
	if not game.lights.is_empty():
		var l: StealthLight = game.lights[0]
		p.set_crouched(false)
		p.global_position = l.global_position + Vector3(1.0, 0, 1.0)
		p.yaw += 1.4
		p._apply_look()
		await _snap("lamp")
	quit()
