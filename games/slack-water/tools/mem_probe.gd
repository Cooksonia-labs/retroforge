extends SceneTree
## Memory across chapters: loads each one in turn and prints what the process
## holds, to tell a leak from a cache.
##   godot --headless --path . --script res://tools/mem_probe.gd
var game: Node

func _initialize() -> void:
	game = load("res://main.tscn").instantiate()
	root.add_child(game)
	_run()

func _run() -> void:
	await process_frame
	game.intro_enabled = false
	for round in 2:
		for i in game.missions.size():
			game.choose_mission(i)
			game.begin()
			for _f in 3:
				await process_frame
			print("round %d chapter %2d  static %6.0f MB  objects %d  nodes %d  resources %d" % [round + 1, i + 1,
				OS.get_static_memory_usage() / 1048576.0, Performance.get_monitor(Performance.OBJECT_COUNT),
				Performance.get_monitor(Performance.OBJECT_NODE_COUNT), Performance.get_monitor(Performance.OBJECT_RESOURCE_COUNT)])
	quit(0)
