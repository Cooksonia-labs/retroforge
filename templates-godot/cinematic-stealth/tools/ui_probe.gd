extends SceneTree
## Screenshots of every screen, for looking at the interface without playing:
##   godot --path . --script res://tools/ui_probe.gd -- <out dir> [chapter]
var game: Node
var out := ""
var chapter := 0
var step := 0
var wait := 0

func _initialize() -> void:
	var args := OS.get_cmdline_user_args()
	out = args[0]
	chapter = int(args[1]) if args.size() > 1 else 0
	DirAccess.make_dir_recursive_absolute(out)
	game = load("res://main.tscn").instantiate()
	root.add_child(game)

func _shot(name: String) -> void:
	root.get_viewport().get_texture().get_image().save_png("%s/%s.png" % [out, name])

func _process(_d: float) -> bool:
	wait += 1
	if wait < 40:
		return false
	wait = 0
	step += 1
	match step:
		1:
			_shot("01_title")
			game.hud.show_chapters(game.missions, game.missions.size())
		2:
			_shot("02_chapters")
			game.hud.show_settings(game.show_menu)
		3:
			_shot("03_settings")
			game.intro_enabled = false
			game.choose_mission(chapter)
		4:
			_shot("04_briefing")
			game.begin()
			game.set_physics_process(false)
			game.hud.radio(str(game.story.get("handler", {}).get("name", "Handler")), "Lamps are your enemy tonight. Every light in that yard is a witness.")
			game.hud.prompt("E: Talk to Mira", 0.0)
		5:
			_shot("05_play")
			game.player.health = 55.0
			game.hud.subtitle("Deckhand Ravn", "There! Contact!")
		6:
			_shot("06_play_hurt")
			game.pause()
		7:
			_shot("07_pause")
			game.state = game.State.PLAYING
			game.complete()
		8:
			_shot("08_result")
			var scenes := [{"stage": "oldtown", "time": "Rua das Flores · 20:20", "weather": "clear", "cast": ["Tomas Hale", "Mira Castell"], "beats": [
				{"who": "Mira Castell", "line": "Your harbour commissioner isn't the top of anything, Mr Hale. He's a customer.", "do": "talk", "shot": "close"},
				{"who": "choice", "line": "Daniel is holding Benny's phone.", "options": [{"text": "\"Call her. She should hear it from you.\"", "set": "a"}, {"text": "\"Not yet.\"", "set": "b"}]}]}]
			game.intro_enabled = true
			game._play_scenes(scenes, func(): pass)
		9:
			_shot("09_cutscene_strap")
		10:
			wait = -80
		11:
			_shot("10_cutscene_subtitle")
			game.cutscene._next_beat()
		12:
			_shot("11_choice")
			return true
	return false
