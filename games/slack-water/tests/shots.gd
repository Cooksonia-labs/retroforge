extends SceneTree
## Quovel -- photo mode for the stealth template. Renders stills of mission 1
## from set positions, for the gallery, a README or a pull request.
##
##     xvfb-run godot --path . --script res://tests/shots.gd -- --out /tmp/shots [--look neon] [--mission 2]
##
## Needs a real renderer (not --headless). Excluded from every export with the
## rest of tests/.

var game: Node
var out := "user://shots"
var look_name := ""
var mission_n := 1


func _initialize() -> void:
	var args := OS.get_cmdline_user_args()
	var i := args.find("--out")
	if i >= 0 and i + 1 < args.size():
		out = args[i + 1]
	var j := args.find("--look")
	if j >= 0 and j + 1 < args.size():
		look_name = args[j + 1]
	var k := args.find("--mission")
	if k >= 0 and k + 1 < args.size():
		mission_n = int(args[k + 1])
	DirAccess.make_dir_recursive_absolute(out)
	game = load("res://main.tscn").instantiate()
	root.add_child(game)
	_main()


func _main() -> void:
	await process_frame
	Look.save_player(game._look_key(), {})
	if look_name != "":
		game.campaign["look"] = look_name
	game.intro_enabled = false
	game.choose_mission(mission_n - 1)
	game.begin()
	Input.mouse_mode = Input.MOUSE_MODE_VISIBLE
	for g in game.guards:
		g.set_physics_process(false)
	for c in game.cameras:
		c.set_physics_process(false)
	game.player.set_physics_process(false)
	game.set_physics_process(false)

	if mission_n == 1:
		await _shot("01-yard", Vector2i(3, 20), 15.0, -0.22, false)
		await _shot("02-warehouse", Vector2i(19, 19), 10.0, -0.18, true)
		await _shot("03-office", Vector2i(27, 7), -40.0, -0.2, false)
		# Behind Lisle, so the takedown prompt is up.
		var lisle = _guard("Lisle")
		game.player.global_position = lisle.global_position + Vector3(0, 0, 1.1)
		await _shot("04-takedown", Vector2i(-1, -1), 0.0, -0.25, true)
		await _close("07-close", _guard("Brandt"))
		await _shot("08-lamps", Vector2i(13, 20), 60.0, 0.05, false)
	else:
		await _shot("01-lobby", Vector2i(16, 19), 0.0, -0.2, false)
		await _shot("02-corridor", Vector2i(24, 10), 90.0, -0.15, true)
		await _close("07-close", _guard("Dunne"))
	game.set_night_vision(true)
	await _shot("05-night-vision", Vector2i(8, 9), -60.0, -0.15, true)
	game.set_night_vision(false)
	await _overview("06-overview")
	print("shots written to ", ProjectSettings.globalize_path(out))
	quit(0)


func _guard(guard_name: String):
	for g in game.guards:
		if g.guard_name == guard_name:
			return g
	return game.guards[0]


func _shot(file: String, cell: Vector2i, yaw_deg: float, pitch: float, crouch: bool) -> void:
	var p = game.player
	if cell.x >= 0:
		p.global_position = game.level.cell_to_world(cell)
	p.set_crouched(crouch)
	p.yaw = deg_to_rad(yaw_deg)
	p.pitch = pitch
	p._apply_look()
	p.model.rotation.y = p.yaw
	p.visibility = game.player_visibility()
	# Photo mode freezes the loop, so start everyone's idle by hand.
	p._play("crouch" if crouch else "idle")
	for g in game.guards:
		g._play("idle")
	for _f in 24:
		game.hud.update_play(1.0 / 60.0)
		game.hud.prompt("E: " + str(game.interaction().get("label", "")) if not game.interaction().is_empty() else "", 0.0)
		await process_frame
	await RenderingServer.frame_post_draw
	root.get_viewport().get_texture().get_image().save_png(out.path_join(file + ".png"))


## A close, low shot of the hero with a guard in front: outfits, gear, rim light.
func _close(file: String, guard) -> void:
	var p = game.player
	var g_pos: Vector3 = guard.global_position
	p.global_position = g_pos + Vector3(1.2, 0, 2.6)
	p.set_crouched(false)
	var to: Vector3 = g_pos - p.global_position
	p.yaw = atan2(-to.x, -to.z) + 0.35
	p.pitch = -0.05
	p.arm.spring_length = 2.4
	p._apply_look()
	p.model.rotation.y = atan2(-to.x, -to.z) + 0.6
	guard.model.rotation.y = atan2(to.x, to.z) + 0.5
	for _f in 24:
		game.hud.update_play(1.0 / 60.0)
		await process_frame
	await RenderingServer.frame_post_draw
	root.get_viewport().get_texture().get_image().save_png(out.path_join(file + ".png"))
	p.arm.spring_length = 4.3


func _overview(file: String) -> void:
	var cam := Camera3D.new()
	var level = game.level
	var centre := Vector3(level.cols * level.cell * 0.5, 0, level.rows.size() * level.cell * 0.5)
	cam.position = centre + Vector3(0, 46, 34)
	cam.fov = 55.0
	game.world.add_child(cam)
	cam.look_at(centre + Vector3(0, 0, 3))
	cam.current = true
	game.hud.visible = false
	for _f in 24:
		await process_frame
	await RenderingServer.frame_post_draw
	root.get_viewport().get_texture().get_image().save_png(out.path_join(file + ".png"))
	game.hud.visible = true
