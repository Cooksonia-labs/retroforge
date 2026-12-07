extends SceneTree
## Pictures of a drive objective, for looking at the road without playing it:
##   godot --path . --script res://tools/drive_probe.gd -- <out dir> <chapter>
## The chapter must have a drive objective. Your car drives itself, following
## the other one, and a picture is kept every two seconds.
var game: Node
var out := ""
var chapter := 0
var frames := 0
var shots := 0


func _initialize() -> void:
	var args := OS.get_cmdline_user_args()
	out = args[0]
	chapter = int(args[1]) - 1 if args.size() > 1 else 0
	DirAccess.make_dir_recursive_absolute(out)
	game = load("res://main.tscn").instantiate()
	root.add_child(game)


func _process(_d: float) -> bool:
	frames += 1
	if frames == 20:
		game.intro_enabled = false
		game.choose_mission(chapter)
		game.begin()
		for o in game.objectives:
			if str(o.get("type")) != "drive":
				o["done"] = true
	if frames == 22:
		game.tick(1.0 / 60.0)
		if game.drive == null:
			printerr("drive_probe: chapter %d has no drive objective" % (chapter + 1))
			quit(1)
			return false
		var mine: Car = game.drive.player_car
		mine.driver = "ai"
		mine.lane = 2.0
		mine.target_speed = 24.0
	if frames > 22 and game.drive:
		var mine: Car = game.drive.player_car
		# keep station a few lengths behind him, like a driver who means it
		var gap: float = game.drive.target_car.road_offset() - mine.road_offset()
		mine.target_speed = clampf(game.drive.target_car.speed() + (gap - 9.0) * 1.2, 6.0, 40.0)
		# alongside him for the last pictures, close enough to trade paint
		mine.lane = 2.0 if shots < 3 else 1.3
		if frames % 90 == 0 and shots < 6:
			shots += 1
			root.get_viewport().get_texture().get_image().save_png("%s/drive_%02d.png" % [out, shots])
		if shots >= 6:
			quit(0)
	return false
