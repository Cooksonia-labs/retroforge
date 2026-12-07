extends Node
## The three-minute trailer, cut from the game itself: its own cutscenes,
## staged by its own director, and live shots of its levels with the guards
## walking their routes -- nothing pre-rendered, nothing painted over.
## Recorded with Godot's movie writer:
##
##   godot --path . --write-movie /tmp/trailer/f.png --fixed-fps 24 \
##       --resolution 1280x720 res://tools/trailer.tscn
##
## `-- --from=N --to=M` records segments N to M-1 (a machine short of memory records the
## trailer in two runs and joins them; each segment logs its first frame).
##
## (frames plus a .wav of the mix; ffmpeg joins them). Quits itself at the end.
##
## A segment is one of:
##   ["card", text, seconds]                      white words on black
##   ["cut", where, scene, [beats], music?, load?] a cutscene, only those beats
##   ["play", chapter, seconds, how, music?]      the level, live, a camera on it

const PLAY_LIFT := 2.4   # live shots are night levels lit for a player's adjusted eyes

const SEGMENTS := [
	["card", "In a port city that never sleeps", 3.0],
	["cut", "prologue", 0, [1, 11, 12], "theme"],
	["play", 1, 7.0, "watch"],
	["cut", "c1-outro", 0, [2], "theme"],
	["cut", "c3-outro", 0, [5], "theme"],
	["card", "a harbour is for sale", 2.6],
	["cut", "c9-outro", 0, [5], "grief", 9],
	["cut", "c9-outro", 1, [2, 3], "grief"],
	["cut", "c10-outro", 0, [5, 7], "grief"],
	["card", "and he will follow the guns", 2.6],
	["cut", "c12-outro", 0, [1, 2], "tension"],
	["play", 13, 6.0, "watch", "alert"],
	["cut", "c15-intro", 1, [2, 4], "abroad"],
	["play", 15, 7.0, "sinking", "alert"],
	["cut", "c15-outro", 1, [1, 2], "abroad"],
	["cut", "c16-intro", 1, [5], "abroad"],
	["play", 16, 5.0, "watch", "abroad"],
	["cut", "c17-intro", 0, [3, 4], "chase"],
	["play", 17, 7.0, "follow", "chase"],
	["play", 17, 6.0, "drive", "chase"],
	["play", 18, 6.0, "watch", "tension"],
	["cut", "c18-intro", 0, [8], "abroad"],
	["play", 19, 5.0, "watch", "tension"],
	["cut", "c19-talk-voss", 0, [4, 7], "tension", 19],
	["play", 20, 6.0, "watch", "alert"],
	["card", "every choice will cost him", 2.6],
	["cut", "c21-outro", 0, [0, 1, 10], "tension"],
	["cut", "epilogue", 3, [2, 3, 4, 6], "theme"],
]

var game: Node
var story := {}
var _layer: CanvasLayer
var _black: ColorRect
var _card: Label
var _cam: Camera3D
var _choice_clock := 0.0


func _ready() -> void:
	Sets.soft_shadows = false        # recorded on a software renderer; see sets.gd
	game = load("res://main.tscn").instantiate()
	add_child(game)
	await get_tree().process_frame
	game.set_process(false)          # no title backdrop
	game._show_backdrop(false)
	game.hud.hide()
	story = game.story
	_layer = CanvasLayer.new()
	_layer.layer = 40
	add_child(_layer)
	_black = ColorRect.new()
	_black.color = Color.BLACK
	_black.set_anchors_preset(Control.PRESET_FULL_RECT)
	_black.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_layer.add_child(_black)
	_card = Label.new()
	_card.set_anchors_preset(Control.PRESET_FULL_RECT)
	_card.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_card.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	_card.add_theme_font_override("font", UiKit.serif())
	_card.add_theme_font_size_override("font_size", 46)
	_card.add_theme_color_override("font_color", Color(0.96, 0.95, 0.92))
	_layer.add_child(_card)
	_card.modulate.a = 0.0
	await _run()
	get_tree().quit()


func _process(delta: float) -> void:
	# a trailer shows no key prompts
	if game and game.cutscene._hint:
		game.cutscene._hint.visible = false
	# a choice in the trailer is shown, held a moment, and answered
	if game and not game.cutscene._choosing.is_empty():
		_choice_clock += delta
		if _choice_clock > 3.0:
			_choice_clock = 0.0
			game.cutscene._answer(0)
	else:
		_choice_clock = 0.0


func _run() -> void:
	game.audio.music("theme")
	var first := 0
	var last := SEGMENTS.size()
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--from="):
			first = int(a.get_slice("=", 1))
		elif a.begins_with("--to="):
			last = mini(last, int(a.get_slice("=", 1)))
	for i in range(first, last):
		var seg: Array = SEGMENTS[i]
		print("trailer: segment %d at frame %d" % [i, Engine.get_frames_drawn()])
		match str(seg[0]):
			"card":
				await _show_card(str(seg[1]), float(seg[2]))
			"cut":
				await _cut(seg)
			"play":
				await _play(seg)
	await _wait(2.0)


func _wait(seconds: float) -> void:
	await get_tree().create_timer(seconds).timeout


func _fade(to: float, seconds: float) -> void:
	var t := create_tween()
	t.tween_property(_black, "color:a", to, seconds)
	await t.finished


func _show_card(text: String, seconds: float) -> void:
	_black.color.a = 1.0
	_card.text = text.to_upper() if text.length() < 24 else text
	var t := create_tween()
	t.tween_property(_card, "modulate:a", 1.0, 0.7)
	t.tween_interval(maxf(0.2, seconds - 1.4))
	t.tween_property(_card, "modulate:a", 0.0, 0.7)
	await t.finished


func _scene(where: String, i: int) -> Dictionary:
	if where == "prologue" or where == "epilogue":
		return story[where][i]
	var n := int(where.substr(1, 2))
	var m: Dictionary = story["missions"][n - 1]
	if where.contains("-talk-"):
		return m["talks"][where.get_slice("-talk-", 1)][i]
	return m["cutscenes"][where.get_slice("-", 1)][i]


func _cut(seg: Array) -> void:
	var scene: Dictionary = _scene(str(seg[1]), int(seg[2])).duplicate(true)
	var beats: Array = []
	for bi in seg[3]:
		var b: Dictionary = scene["beats"][int(bi)].duplicate(true)
		b.erase("if")
		beats.append(b)
	scene["beats"] = beats
	scene.erase("if")
	if seg.size() > 5:
		_load_level(int(seg[5]))
	_black.color.a = 0.0
	var done := [false]
	game._play_scenes([scene], func(): done[0] = true)
	if seg.size() > 4:
		game.audio.music(str(seg[4]))
	while not done[0]:
		await get_tree().process_frame


func _load_level(chapter: int) -> void:
	game.intro_enabled = false
	game.load_mission(game.missions[chapter - 1])
	game.player.global_position = game.level.cell_to_world(game.level.player_start)


## The coast road: straight to the drive, your car on the other's bumper,
## and in the last seconds it goes in for the hit.
func _drive(seconds: float) -> void:
	for o in game.objectives:
		if str(o.get("type")) != "drive":
			o["done"] = true
	var road: Dictionary = {}
	for o in game.objectives:
		if str(o.get("type")) == "drive":
			road = o
	if road.is_empty():
		return
	game.start_drive(road)
	game.hud.hide()
	var lit: float = game.rig.exposure
	game.rig.set_exposure(lit * PLAY_LIFT)
	var mine: Car = game.drive.player_car
	mine.driver = "ai"
	mine.target_speed = 24.0
	var t := 0.0
	_fade(0.0, 0.6)
	while t < seconds:
		t += get_process_delta_time()
		if game.drive == null:
			break
		var gap: float = game.drive.target_car.road_offset() - mine.road_offset()
		mine.target_speed = clampf(game.drive.target_car.speed() + (gap - 11.0) * 0.9, 8.0, 38.0)
		mine.lane = 2.0 if t < seconds - 2.2 else 1.2
		if t > seconds - 0.6 and _black.color.a < 0.01:
			_fade(1.0, 0.6)
		await get_tree().process_frame
	game.rig.set_exposure(lit)
	game.state = game.State.MENU


func _play(seg: Array) -> void:
	var chapter := int(seg[1])
	var seconds := float(seg[2])
	var how := str(seg[3])
	_black.color.a = 1.0
	game.intro_enabled = false
	game.choose_mission(chapter - 1)
	game.begin()
	game.hud.hide()
	if seg.size() > 4:
		game.audio.music(str(seg[4]))
	var subject: Node3D = null
	for g in game.guards:
		if how == "follow" and g.runner:
			subject = g
		elif subject == null and not g.passive and how != "follow":
			subject = g
	if subject == null and not game.guards.is_empty():
		subject = game.guards[0]
	if how == "sinking":
		var free_him: Dictionary = game.objective("daniel")
		if not free_him.is_empty():
			game.finish_objective(free_him)
			game.escape_left = game._escape_total * 0.45
	if how == "drive":
		await _drive(seconds)
		return
	if how != "follow":
		# the player waits out of shot; the level plays on without him
		game.player.global_position = Vector3(-400, 0, -400)
	else:
		game.player.global_position = subject.global_position - Vector3(0, 0, 6)
	game.player.model.visible = false
	_cam = Camera3D.new()
	_cam.fov = 52.0
	game.world.add_child(_cam)
	game.rig.attach_post(_cam)
	var lit: float = game.rig.exposure
	game.rig.set_exposure(lit * PLAY_LIFT)
	_cam.current = true
	var t := 0.0
	var from := Vector3.ZERO
	if subject:
		from = subject.global_position + Vector3(-5.0, 2.6, 5.0)
	_fade(0.0, 0.6)
	while t < seconds:
		var d := get_process_delta_time()
		t += d
		if subject and is_instance_valid(subject):
			var at := subject.global_position + Vector3(0, 1.3, 0)
			match how:
				"follow":
					var fwd: Vector3 = subject.forward_dir()
					_cam.global_position = _cam.global_position.lerp(at - fwd * 4.2 + Vector3(0.8, 0.9, 0), minf(1.0, d * 3.0)) if t > 0.05 else at - fwd * 4.2 + Vector3(0.8, 0.9, 0)
					_cam.look_at(at + fwd * 2.0)
					# keep the player in the chase, out of the runner's way
					game.player.global_position = subject.global_position - fwd * 8.0
				_:
					var k := t / seconds
					_cam.global_position = from + Vector3(6.0 * k, -0.4 * k, 1.5 * k)
					_cam.look_at(at)
			if how == "sinking":
				_cam.rotation.z = game.player.list_roll
		if t > seconds - 0.6 and _black.color.a < 0.01:
			_fade(1.0, 0.55)
		await get_tree().process_frame
	game.rig.set_exposure(lit)
	game.state = game.State.MENU
	game._clear_world()
	_cam = null
