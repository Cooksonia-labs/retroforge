extends Node3D
## Quovel -- Godot template: cinematic stealth.
##
## THE STORY IS DATA TOO. story.json (written by Quovel's story mode) holds
## the people, the prologue and epilogue, and every mission's intro and outro
## cutscenes; cutscene.gd directs them. A campaign plays: title -> prologue ->
## for each mission (intro, chapter card, play, outro) -> epilogue -> credits.
##
## The whole game in one place: the campaign, the mission that is running,
## the rules that tie the player, the guards, the lights and the cameras
## together, and the screens around them.
##
## A MISSION IS DATA. Everything about a level -- its map, lamps, guards and
## their routes, cameras, objectives, briefing and radio lines -- lives in a
## JSON file under missions/, listed in missions/campaign.json. A new mission,
## or a whole new story, is new JSON; this file only changes when a RULE does.
## That is what lets story mode plan a long campaign and build it a mission at
## a time.
##
## CONTROLS: WASD move, mouse look (arrow keys also turn), Shift sprint,
## C crouch, E interact (hold to lockpick or hack), left click / F fire the
## pellet gun at a lamp or camera, G throw a noise maker, N night vision,
## P or Esc pause. In a cutscene: Space next line, Esc skip.

enum State { MENU, BRIEFING, PLAYING, PAUSED, FAILED, COMPLETE, CUTSCENE }

const SAVE_PATH := "user://quovel_cinematic.cfg"
## A demo build saves apart from the full game, so a player who later gets the
## full build starts clean rather than inside the demo's progress.
const DEMO_SAVE_PATH := "user://demo/quovel_cinematic.cfg"
const SETTINGS_PATH := "user://quovel_settings.cfg"
const CAMPAIGN_PATH := "res://missions/campaign.json"
const STORY_PATH := "res://story.json"
const VOICE_PATH := "res://assets/voice/manifest.json"
## Guard barks are voiced by a small pool, chosen by the guard's name.
const GUARD_VOICES := ["Guard 1", "Guard 2", "Guard 3"]
const GUARD_VOICE_WOMAN := "Guard 4"
const DIFFICULTY := {
	"story": {"alarms": 2, "sight": 0.65, "label": "Story — for the story; guards are slow to notice"},
	"normal": {"alarms": 0, "sight": 1.0, "label": "Normal"},
	"hard": {"alarms": -1, "sight": 1.25, "label": "Hard — sharper eyes, one fewer alarm"},
}
const REACH := 1.8
const LOCKPICK_TIME := 2.2
const HACK_TIME := 3.0
const NV_DRAIN := 7.0
const NV_RECHARGE := 3.0
const PELLET_RANGE := 45.0
const SIDEARM_RANGE := 60.0
const SIDEARM_BODY := 55.0         # two in the body
const SIDEARM_HEAD := 120.0        # or one in the head
const REGEN := 4.0                 # health a second, once nobody is shooting

var state: State = State.MENU
var campaign := {}
## The campaign's optional "demo" block, when this build is a demo: the first
## N missions, then an end card instead of the epilogue. Empty otherwise.
var demo := {}
var save_path := SAVE_PATH
var missions: Array[Dictionary] = []
var mission := {}
var mission_index := 0
var unlocked := 1
var best := {}                    # mission id -> {"rating": String, "time": float}

var world: Node3D
var level: Level
var player: Player
var guards: Array[Guard] = []
var lights: Array[StealthLight] = []
var cameras: Array[SecurityCamera] = []
var objectives: Array[Dictionary] = []
var pickups: Array[Dictionary] = []
var hud: Hud
var rig: RealRig
var cutscene: Cutscene
var audio: Audio
var story := {}
var intro_enabled := true          # cutscenes; the self-test turns them off
var cinematic := false
var drive: DriveSet                 # the road, while a drive objective runs
var drive_obj: Dictionary = {}
var drive_hits := 0
var drive_far := 0.0
var drive_time := 0.0
var drive_down := -1.0              # counts down once the other car is stopped
var _drive_cam: Camera3D
var _flipped := 0.0
var settings := {"sensitivity": 1.0, "brightness": 1.0, "subtitles": 26, "music": 0.8, "master": 1.0, "voices": 1.0,
	"bars": false, "quality": "high", "difficulty": "normal"}
var _backdrop: Node3D = null       # the title screen's live picture
var _backdrop_cam: Camera3D = null
var _backdrop_t := 0.0
var checkpoint := {}               # the last objective reached, to retry from
var escape_left := -1.0            # seconds on an escape mission's clock; -1 for none
var tail_lost := 0.0               # seconds the tail target has been out of reach

var flags := {}                    # what the player has chosen in the story (saved)
var stats := {}
var pellets := 0
var noisemakers := 0
var rounds := 0                    # the sidearm: only on missions whose gear carries it
var weapon := "pellet"             # "pellet" or "sidearm"; Q switches
var combat := false                # rules.combat: alarms do not end the mission, a fight does
var sinking := 0.0                 # rules.sinking: degrees the deck lists by the end of the clock
var _escape_total := 0.0
var nv_on := false
var nv_battery := 100.0
var max_alarms := 3

var _hold := 0.0
var _hold_target = null
var _radio_fired := {}
var _ambient := 0.06
var _moon := 0.14


func _ready() -> void:
	_inputs()
	hud = Hud.new()
	hud.game = self
	add_child(hud)
	cutscene = Cutscene.new()
	cutscene.name = "Cutscene"
	add_child(cutscene)
	cutscene.mission_stage = _mission_stage
	cutscene.world_hook = _show_world
	cutscene.flags = flags
	cutscene.choice_made.connect(func(_f): _save())
	audio = Audio.new()
	audio.name = "Audio"
	add_child(audio)
	_load_campaign()
	_load_story()
	_load_voices()
	_load_save()
	_load_settings()
	print("quovel: ready")
	if not demo.is_empty():
		print("quovel: demo cut, %d missions" % missions.size())
	show_menu()


# ------------------------------------------------------------------ inputs
func _inputs() -> void:
	_action("move_forward", [KEY_W])
	_action("move_back", [KEY_S])
	_action("move_left", [KEY_A])
	_action("move_right", [KEY_D])
	_action("look_left", [KEY_LEFT])
	_action("look_right", [KEY_RIGHT])
	_action("look_up", [KEY_UP])
	_action("look_down", [KEY_DOWN])
	_action("sprint", [KEY_SHIFT])
	_action("crouch", [KEY_C, KEY_CTRL])
	_action("interact", [KEY_E])
	_action("fire", [KEY_F], [MOUSE_BUTTON_LEFT])
	_action("throw", [KEY_G])
	_action("night_vision", [KEY_N])
	_action("strike", [KEY_V], [MOUSE_BUTTON_RIGHT])
	_action("switch_weapon", [KEY_Q])
	_action("pause", [KEY_P, KEY_ESCAPE])
	_action("confirm", [KEY_ENTER, KEY_SPACE])


func _action(action: String, keys: Array, buttons: Array = []) -> void:
	if InputMap.has_action(action):
		return
	InputMap.add_action(action)
	for key in keys:
		var e := InputEventKey.new()
		e.physical_keycode = key
		InputMap.action_add_event(action, e)
	for button in buttons:
		var m := InputEventMouseButton.new()
		m.button_index = button
		InputMap.action_add_event(action, m)


func _unhandled_input(event: InputEvent) -> void:
	match state:
		State.PLAYING:
			if event.is_action_pressed("pause"):
				pause()
			elif event is InputEventMouseButton and event.pressed and Input.mouse_mode != Input.MOUSE_MODE_CAPTURED:
				Input.mouse_mode = Input.MOUSE_MODE_CAPTURED
				get_viewport().set_input_as_handled()
			elif event.is_action_pressed("fire"):
				fire_from_camera()
			elif event.is_action_pressed("throw"):
				throw_noisemaker()
			elif event.is_action_pressed("night_vision"):
				set_night_vision(not nv_on)
			elif event.is_action_pressed("strike"):
				strike()
			elif event.is_action_pressed("switch_weapon"):
				switch_weapon()
		State.PAUSED:
			if event.is_action_pressed("pause"):
				resume()
		State.BRIEFING:
			if event.is_action_pressed("confirm"):
				begin()


func _notification(what: int) -> void:
	if what == NOTIFICATION_APPLICATION_FOCUS_OUT and state == State.PLAYING:
		pause()


func playing() -> bool:
	return state == State.PLAYING and not cinematic


# ------------------------------------------------------------------ campaign
func _load_campaign() -> void:
	campaign = _read_json(CAMPAIGN_PATH)
	missions.clear()
	for file in campaign.get("missions", []):
		var m := _read_json("res://missions/" + str(file))
		if not m.is_empty():
			missions.append(m)
	demo = {}
	save_path = SAVE_PATH
	var block = campaign.get("demo", null)
	if block is Dictionary and is_demo_build() and not missions.is_empty():
		demo = block
		var keep := clampi(int(block.get("missions", 1)), 1, missions.size())
		missions = missions.slice(0, keep)
		save_path = DEMO_SAVE_PATH


## A demo build is one exported with the "demo" feature tag (the "... Demo"
## export presets), or run with `-- --demo`, which is how a headless test
## reaches the same path without exporting anything.
static func is_demo_build() -> bool:
	return OS.has_feature("demo") or OS.get_cmdline_user_args().has("--demo")


func _read_json(path: String) -> Dictionary:
	var f := FileAccess.open(path, FileAccess.READ)
	if f == null:
		push_error("cannot open " + path)
		return {}
	var parsed = JSON.parse_string(f.get_as_text())
	if typeof(parsed) != TYPE_DICTIONARY:
		push_error(path + " is not a JSON object")
		return {}
	return parsed


## story.json: the people (and who they look like), the prologue, the
## epilogue and each mission's cutscenes. A mission file's own "cutscenes"
## wins over the story's, so a mission can be re-cut on its own.
func _load_story() -> void:
	story = _read_json(STORY_PATH) if FileAccess.file_exists(STORY_PATH) else {}
	cutscene.people.clear()
	for key in ["protagonist", "handler", "antagonist"]:
		var p = story.get(key, {})
		if p is Dictionary and p.has("name"):
			cutscene.people[str(p["name"])] = p
	for c in story.get("cast", []):
		if c is Dictionary and c.has("name"):
			cutscene.people[str(c["name"])] = c
	cutscene.protagonist = str(story.get("protagonist", {}).get("name", ""))


## The recorded lines, if tools/make_voices.py has been run. Without them every
## line is subtitled and timed to be read, as before.
func _load_voices() -> void:
	cutscene.voices = {}
	if not FileAccess.file_exists(VOICE_PATH):
		return
	var m := _read_json(VOICE_PATH)
	var lines = m.get("lines", {})
	if lines is Dictionary:
		cutscene.voices = lines


## Plays a recorded line during play (a radio call, a guard's shout): from
## `where` in the world, or on the radio bus when `where` is null.
func say(who: String, text: String, where = null) -> float:
	var v: Dictionary = cutscene.voices.get(Cutscene.voice_key(who, text), {})
	if v.is_empty() or not ResourceLoader.exists(str(v.get("path", ""))):
		return 0.0
	var stream: AudioStream = load(str(v["path"]))
	if stream == null:
		return 0.0
	if where == null:
		var p := AudioStreamPlayer.new()
		p.bus = Cutscene._bus("Radio", true)
		p.stream = stream
		add_child(p)
		p.finished.connect(p.queue_free)
		p.play()
	else:
		var p3 := AudioStreamPlayer3D.new()
		p3.bus = Cutscene._bus("Voice", false)
		p3.stream = stream
		p3.unit_size = 6.0
		p3.max_distance = 40.0
		(world if world else self).add_child(p3)
		p3.global_position = where
		p3.finished.connect(p3.queue_free)
		p3.play()
	return float(v.get("seconds", 0.0))


func guard_voice(guard: Guard) -> String:
	if guard.look == "guard_woman":
		return GUARD_VOICE_WOMAN
	return GUARD_VOICES[absi(hash(guard.guard_name)) % GUARD_VOICES.size()]


func scenes_for(index: int, slot: String) -> Array:
	if index < 0 or index >= missions.size():
		return []
	var own = missions[index].get("cutscenes", {})
	if own is Dictionary and own.has(slot):
		return own[slot]
	var told: Array = story.get("missions", [])
	if index < told.size():
		return told[index].get("cutscenes", {}).get(slot, [])
	return []


func _load_settings() -> void:
	var cfg := ConfigFile.new()
	if cfg.load(SETTINGS_PATH) == OK:
		for k in settings:
			settings[k] = cfg.get_value("settings", k, settings[k])
	apply_settings()


func set_setting(key: String, value) -> void:
	settings[key] = value
	var cfg := ConfigFile.new()
	for k in settings:
		cfg.set_value("settings", k, settings[k])
	cfg.save(SETTINGS_PATH)
	apply_settings()


func apply_settings() -> void:
	if player:
		player.sensitivity = float(settings["sensitivity"])
	if rig:
		rig.set_exposure(float(settings["brightness"]))
	cutscene.set_subtitle_size(int(settings["subtitles"]))
	cutscene.set_bars(bool(settings["bars"]))
	audio.set_levels(float(settings["master"]), float(settings["music"]))
	for bus in ["Voice", "Radio"]:
		var i := AudioServer.get_bus_index(Cutscene._bus(bus, bus == "Radio"))
		AudioServer.set_bus_volume_db(i, linear_to_db(maxf(float(settings["voices"]), 0.0001)))
	Sets.quality = str(settings["quality"])


func sight_scale() -> float:
	return float(DIFFICULTY.get(str(settings["difficulty"]), DIFFICULTY["normal"])["sight"])


func _load_save() -> void:
	var cfg := ConfigFile.new()
	if cfg.load(save_path) != OK:
		return
	unlocked = clampi(int(cfg.get_value("progress", "unlocked", 1)), 1, maxi(missions.size(), 1))
	best = cfg.get_value("progress", "best", {})
	flags.clear()
	flags.merge(cfg.get_value("story", "flags", {}))


func _save() -> void:
	var cfg := ConfigFile.new()
	cfg.set_value("progress", "unlocked", unlocked)
	cfg.set_value("progress", "best", best)
	cfg.set_value("story", "flags", flags)
	DirAccess.make_dir_recursive_absolute(save_path.get_base_dir())
	cfg.save(save_path)


# ------------------------------------------------------------------ screens
func show_menu() -> void:
	state = State.MENU
	_clear_world()
	_show_backdrop(true)
	Input.mouse_mode = Input.MOUSE_MODE_VISIBLE
	audio.music("theme")
	hud.show_menu(campaign, missions, unlocked, best)


func new_game() -> void:
	_show_backdrop(false)
	unlocked = maxi(unlocked, 1)
	flags.clear()                  # a new story: nothing chosen yet
	var prologue: Array = story.get("prologue", [])
	if intro_enabled and not prologue.is_empty():
		_play_scenes(prologue, func(): choose_mission(0))
	else:
		choose_mission(0)


func continue_game() -> void:
	choose_mission(clampi(unlocked - 1, 0, missions.size() - 1))


## The title screen's picture: a man alone at the end of a pier at first
## light, the city behind the mist, the camera drifting. Built from the same
## stage kit as the cutscenes; gone the moment anything else starts.
func _show_backdrop(on: bool) -> void:
	if not on:
		if _backdrop and is_instance_valid(_backdrop):
			_backdrop.queue_free()
		_backdrop = null
		_backdrop_cam = null
		return
	if _backdrop or not intro_enabled:
		return
	var st := Stages.build("pier", "dawn")
	_backdrop = st["root"]
	add_child(_backdrop)
	var who: Dictionary = story.get("protagonist", {})
	var man := Characters.make(str(who.get("civilian", who.get("look", "man_dark_jacket"))), 0.0)
	_backdrop.add_child(man)
	var mark: Dictionary = st["marks"][0] if not (st["marks"] as Array).is_empty() else {"pos": Vector3.ZERO, "yaw": 0.0}
	man.position = mark["pos"]
	man.rotation.y = deg_to_rad(float(mark.get("yaw", 0.0))) if float(mark.get("yaw", 0.0)) != INF else 0.0
	Characters.play(man, "idle", 0.0)
	_backdrop_cam = Camera3D.new()
	_backdrop_cam.fov = 38.0
	_backdrop.add_child(_backdrop_cam)
	_backdrop_cam.current = true
	_backdrop.set_meta("focus", man.position + Vector3(0, 1.3, 0))
	_backdrop_t = 0.0


func _process(delta: float) -> void:
	if _backdrop_cam and is_instance_valid(_backdrop_cam):
		_backdrop_t += delta
		var focus: Vector3 = _backdrop.get_meta("focus")
		var a := 0.55 + sin(_backdrop_t * 0.05) * 0.35
		_backdrop_cam.position = focus + Vector3(sin(a) * 7.5, 0.6 + sin(_backdrop_t * 0.11) * 0.15, cos(a) * 7.5)
		_backdrop_cam.look_at(focus + Vector3(-1.5, 0.2, 0))


## A chapter: its intro cutscenes, then the chapter card, then play.
func choose_mission(index: int) -> void:
	_show_backdrop(false)
	mission_index = clampi(index, 0, missions.size() - 1)
	checkpoint = {}
	load_mission(missions[mission_index])
	var intro := scenes_for(mission_index, "intro")
	if intro_enabled and not intro.is_empty():
		_play_scenes(intro, _briefing)
	else:
		_briefing()


func _briefing() -> void:
	_show_world(true)
	state = State.BRIEFING
	Input.mouse_mode = Input.MOUSE_MODE_VISIBLE
	hud.show_briefing(mission, objectives, mission_index + 1)


func begin() -> void:
	state = State.PLAYING
	hud.hide_overlay()
	Input.mouse_mode = Input.MOUSE_MODE_CAPTURED
	play_music()
	var rules: Dictionary = mission.get("rules", {})
	escape_left = float(rules.get("escape_seconds", -1.0))
	_escape_total = escape_left
	if rules.has("escape_after"):
		escape_left = -1.0          # the clock starts when that objective is done
	if bool(rules.get("start_alert", false)):
		for g in guards:
			if not g.passive:
				g.alerted = true
				g.awareness = 1.0
				g.last_seen = player.global_position
				g._enter(Guard.State.ALERT)
	if escape_left > 0.0:
		# The alarm is already up: everyone is looking, and looking harder.
		for g in guards:
			if not g.passive:
				g.alerted = true
				g.target = g.global_position
				g._enter(Guard.State.SEARCH)
		audio.music("alert")
	_radio("start")


func pause() -> void:
	state = State.PAUSED
	Input.mouse_mode = Input.MOUSE_MODE_VISIBLE
	hud.show_pause(mission)


func resume() -> void:
	state = State.PLAYING
	hud.hide_overlay()
	Input.mouse_mode = Input.MOUSE_MODE_CAPTURED


func restart() -> void:
	checkpoint = {}
	load_mission(missions[mission_index])
	_briefing()


## Back to the last objective reached: the mission rebuilt, what was done
## still done, the player where they were, knocked-out guards still down.
func retry_checkpoint() -> void:
	if checkpoint.is_empty():
		restart()
		return
	var saved := checkpoint.duplicate(true)
	load_mission(missions[mission_index])
	for o in objectives:
		if str(o["id"]) in saved["done"]:
			o["done"] = true
			if o.has("node") and is_instance_valid(o["node"]) and o.get("type") == "collect":
				o["node"].visible = false
	for g in guards:
		if g.guard_name in saved["down"]:
			g.global_position = saved["down"][g.guard_name]
			g.take_down()
	player.global_position = saved["pos"]
	player.yaw = saved["yaw"]
	pellets = saved["pellets"]
	noisemakers = saved["noisemakers"]
	stats = saved["stats"]
	checkpoint = saved
	begin()


func has_checkpoint() -> bool:
	return not checkpoint.is_empty()


func _save_checkpoint() -> void:
	var down := {}
	for g in guards:
		if g.knocked_out():
			down[g.guard_name] = g.global_position
	var done: Array = []
	for o in objectives:
		if o["done"]:
			done.append(str(o["id"]))
	checkpoint = {"done": done, "down": down, "pos": player.global_position, "yaw": player.yaw,
		"pellets": pellets, "noisemakers": noisemakers, "stats": stats.duplicate()}
	hud.toast("CHECKPOINT", Color("#e7b35c"))


## After a mission: its outro, then the next chapter -- or, after the last,
## the epilogue and the credits.
func next_mission() -> void:
	var outro := scenes_for(mission_index, "outro")
	var after := func():
		if mission_index + 1 < missions.size():
			choose_mission(mission_index + 1)
		else:
			_ending()
	if intro_enabled and not outro.is_empty():
		_play_scenes(outro, after)
	else:
		after.call()


func _ending() -> void:
	if not demo.is_empty():
		_clear_world()
		state = State.MENU
		audio.music("theme")
		hud.show_demo_end(story, demo, show_menu)
		return
	var epilogue: Array = story.get("epilogue", [])
	var roll := func():
		_clear_world()
		state = State.MENU
		audio.music("theme")
		hud.show_credits(campaign, story, show_menu)
	if intro_enabled and not epilogue.is_empty():
		_play_scenes(epilogue, roll)
	else:
		roll.call()


# ------------------------------------------------------------------ cutscenes
func _play_scenes(scenes: Array, then: Callable) -> void:
	state = State.CUTSCENE
	Input.mouse_mode = Input.MOUSE_MODE_HIDDEN
	hud.hide_overlay()
	hud.cinematic(true)
	audio.music(_mood(scenes))
	for c in cutscene.finished.get_connections():
		cutscene.finished.disconnect(c["callable"])
	cutscene.finished.connect(func():
		hud.cinematic(false)
		if player and is_instance_valid(player):
			player.model.visible = true
			player.camera.current = true
		then.call(), CONNECT_ONE_SHOT)
	cutscene.play(scenes)


## The music under a run of scenes: grief when someone grieves, else the theme.
func _mood(scenes: Array) -> String:
	var away := false
	for scene in scenes:
		away = away or str(scene.get("stage", "")) in Stages.SOUTH + ["train", "mountain", "ship_deck", "ship_hold"]
		for b in scene.get("beats", []):
			if str(b.get("do", "")) == "grieve":
				return "grief"
	return "abroad" if away else "theme"


## The score under play, by the kind of chapter it is.
func play_music() -> void:
	match str(mission.get("kind", "stealth")):
		"hub":
			audio.music("abroad" if rig and rig.sky() in ["warm_night", "dusk"] else "calm")
		"chase":
			audio.music("chase")
		_:
			audio.music("alert" if combat and bool(mission.get("rules", {}).get("start_alert", false)) else "tension")


## The mission's own level as a stage: the people on marks around where the
## player stands (or stood), the camera behind them looking out.
func _mission_stage(_scene: Dictionary) -> Dictionary:
	_show_world(true)
	var at := player.global_position if player else Vector3.ZERO
	var yaw := player.model.rotation.y if player else 0.0
	if player:
		player.model.visible = false
	var fwd := -Basis(Vector3.UP, yaw).z
	var side := fwd.cross(Vector3.UP)
	return {
		"root": world,
		"marks": [
			{"pos": at, "yaw": rad_to_deg(yaw), "seat": false},
			{"pos": at + fwd * 1.6 + side * 0.5, "yaw": INF, "seat": false},
			{"pos": at + side * 1.3, "yaw": INF, "seat": false},
		],
		"wide": [at - fwd * 4.2 + side * 1.2 + Vector3(0, 2.2, 0), at + fwd * 6.0 + Vector3(0, 1.0, 0)],
		"wet": rig.wet() if rig else 0.0,
		"interior": false,
	}


## Puts the mission's world in or out of the tree: a cutscene on another
## stage brings its own sky and light, and two at once fight.
func _show_world(on: bool) -> void:
	if world == null or not is_instance_valid(world):
		return
	if on and world.get_parent() == null:
		add_child(world)
	elif not on and world.get_parent() == self:
		remove_child(world)


func _clear_world() -> void:
	if world and is_instance_valid(world):
		if world.get_parent():
			world.get_parent().remove_child(world)
		world.queue_free()
	world = null
	player = null


# ------------------------------------------------------------------ building a mission
func load_mission(data: Dictionary) -> void:
	_clear_world()
	drive = null
	drive_obj = {}
	if hud:
		hud.set_drive(false)
	mission = data
	guards.clear()
	lights.clear()
	cameras.clear()
	objectives.clear()
	pickups.clear()
	_radio_fired.clear()
	_hold = 0.0
	_hold_target = null
	set_night_vision(false)
	nv_battery = 100.0
	var gear: Dictionary = data.get("gear", {})
	pellets = int(gear.get("pellets", 8))
	noisemakers = int(gear.get("noisemakers", 3))
	rounds = int(gear.get("rounds", 0))
	weapon = "pellet"
	var rules: Dictionary = data.get("rules", {})
	combat = bool(rules.get("combat", false))
	sinking = float(rules.get("sinking", 0.0))
	max_alarms = maxi(0, int(rules.get("max_alarms", 3)) + int(DIFFICULTY.get(str(settings["difficulty"]), DIFFICULTY["normal"])["alarms"]))
	if combat:
		max_alarms = 1 << 20        # a fight is allowed; losing it is not
	escape_left = -1.0
	tail_lost = 0.0
	_ambient = float(data.get("ambient", 0.06))
	_moon = float(data.get("moonlight", 0.14))
	stats = {"time": 0.0, "alarms": 0, "takedowns": 0, "bodies_found": 0, "lights_out": 0, "spotted": 0, "pellets_used": 0}

	world = Node3D.new()
	world.name = "World"
	add_child(world)
	rig = RealRig.new()
	rig.name = "Atmosphere"
	world.add_child(rig)
	rig.setup(data.get("atmosphere", {}), str(data.get("id", "mission")))
	level = Level.new()
	level.rig = rig
	world.add_child(level)
	level.build(data)
	rig.build_skyline(level)
	cinematic = false

	for l in data.get("lights", []):
		var light := StealthLight.new()
		light.setup(l)
		light.position = level.cell_to_world(_cell(l["cell"]))
		light.shattered.connect(_on_light_shattered)
		world.add_child(light)
		rig.style_lamp(light, level.is_outdoor(light.position))
		lights.append(light)

	for g in data.get("guards", []):
		var guard := Guard.new()
		guard.game = self
		guard.setup(g, level)
		world.add_child(guard)
		rig.dress(guard.model, "guard", guards.size() + 1)
		guards.append(guard)

	for c in data.get("cameras", []):
		var cam := SecurityCamera.new()
		cam.game = self
		cam.setup(c)
		cam.position = level.cell_to_world(_cell(c["cell"]))
		world.add_child(cam)
		cameras.append(cam)

	for o in data.get("objectives", []):
		if str(o.get("type")) == "knockout":
			for g in guards:
				if g.guard_name == str(o.get("target", "")):
					g.is_target = true
		var obj: Dictionary = o.duplicate(true)
		obj["done"] = false
		if obj.has("cell"):
			obj["node"] = _objective_marker(obj)
		objectives.append(obj)

	# People to talk to stand where their objective is, and wait.
	for o in objectives:
		if str(o.get("type")) == "talk" and o.has("cell"):
			var who := str(o.get("who", "Someone"))
			var npc := Guard.new()
			npc.game = self
			npc.setup({"name": who, "civilian": true, "route": [o["cell"]], "facing": float(o.get("facing", 180.0)),
				"look": str(o.get("look", cutscene.people.get(who, {}).get("look", "man_dark_jacket")))}, level)
			world.add_child(npc)
			rig.dress(npc.model, "guard", guards.size() + 1)
			guards.append(npc)
			o["npc"] = npc
			if o.has("node") and is_instance_valid(o["node"]):
				o["node"].visible = false

	for p in data.get("pickups", []):
		var pick: Dictionary = p.duplicate(true)
		pick["node"] = _pickup_marker(pick)
		pickups.append(pick)

	player = Player.new()
	player.game = self
	player.look = str(story.get("protagonist", {}).get("look", "operative"))
	player.position = level.cell_to_world(level.player_start)
	player.yaw = deg_to_rad(float(data.get("start_facing", 0.0)))
	world.add_child(player)
	rig.dress(player.model, "hero", 0)
	rig.attach_post(player.camera)
	rig.follow = player
	hud.bind_player(player)
	apply_settings()
	audio.ambience(rig.sky(), rig.rain_amount())


func _cell(v) -> Vector2i:
	return Vector2i(int(v[0]), int(v[1]))


func _objective_marker(obj: Dictionary) -> Node3D:
	var at := level.cell_to_world(_cell(obj["cell"]))
	var node := Node3D.new()
	node.position = at
	world.add_child(node)
	match str(obj.get("type", "")):
		"hack":
			var desk := MeshInstance3D.new()
			var d := BoxMesh.new()
			d.size = Vector3(1.3, 0.8, 0.7)
			desk.mesh = d
			desk.position.y = 0.4
			desk.material_override = _flat(Color("#2b2f36"))
			node.add_child(desk)
			var screen := MeshInstance3D.new()
			var s := BoxMesh.new()
			s.size = Vector3(0.7, 0.45, 0.05)
			screen.mesh = s
			screen.position = Vector3(0, 1.08, 0.12)
			screen.material_override = _glow(Color("#43c6ff"), 1.6)
			node.add_child(screen)
		"collect":
			var item := MeshInstance3D.new()
			var b := BoxMesh.new()
			b.size = Vector3(0.5, 0.36, 0.14)
			item.mesh = b
			item.position.y = 0.9
			item.material_override = _glow(Color("#f5a623"), 0.8)
			node.add_child(item)
			var plinth := MeshInstance3D.new()
			var p := BoxMesh.new()
			p.size = Vector3(0.7, 0.72, 0.7)
			plinth.mesh = p
			plinth.position.y = 0.36
			plinth.material_override = _flat(Color("#2b2f36"))
			node.add_child(plinth)
		"extract":
			var ring := MeshInstance3D.new()
			var c := CylinderMesh.new()
			c.top_radius = level.cell * 0.9
			c.bottom_radius = level.cell * 0.9
			c.height = 0.04
			ring.mesh = c
			ring.position.y = 0.03
			var m := _glow(Color("#3ddc84"), 0.6)
			m.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
			m.albedo_color.a = 0.35
			ring.material_override = m
			node.add_child(ring)
	return node


func _pickup_marker(pick: Dictionary) -> Node3D:
	var node := MeshInstance3D.new()
	var b := BoxMesh.new()
	b.size = Vector3(0.36, 0.22, 0.26)
	node.mesh = b
	var colours := {"pellets": Color("#43c6ff"), "noisemakers": Color("#f5a623"), "medkit": Color("#ff5a52")}
	node.material_override = _glow(colours.get(str(pick.get("type", "")), Color.WHITE), 0.7)
	node.position = level.cell_to_world(_cell(pick["cell"])) + Vector3(0, 0.25, 0)
	world.add_child(node)
	return node


func _flat(c: Color) -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	m.albedo_color = c
	m.roughness = 0.7
	return m


func _glow(c: Color, energy: float) -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	m.albedo_color = c
	m.emission_enabled = true
	m.emission = c
	m.emission_energy_multiplier = energy
	return m


# ------------------------------------------------------------------ the loop
func _physics_process(delta: float) -> void:
	if state != State.PLAYING or cinematic:
		return
	tick(delta)


## One frame of the rules (everything except the player's and guards' own
## movement). Separate so the self-test can drive it.
func tick(delta: float) -> void:
	stats["time"] += delta
	if drive:
		_drive(delta)
		hud.update_play(delta)
		return
	_maybe_drive()
	if drive:
		return
	player.visibility = player_visibility()
	_night_vision(delta)
	_pickups()
	_check_extract()
	_tail(delta)
	_chase(delta)
	_escape_clock(delta)
	_set_piece(delta)
	_regen(delta)
	_interact(delta)
	if player.health <= 0.0:
		fail("You were taken down.")
	hud.update_play(delta)


## A tail objective: keep the target in reach and never be seen by them.
func _tail(delta: float) -> void:
	for o in objectives:
		if o["done"] or str(o.get("type")) != "tail":
			continue
		for g in guards:
			if g.guard_name != str(o.get("target", "")):
				continue
			if g.arrived:
				finish_objective(o)
				return
			var reach := float(o.get("lose_distance", 22.0))
			if g.global_position.distance_to(player.global_position) > reach:
				tail_lost += delta
				if tail_lost > float(o.get("lose_seconds", 8.0)):
					fail("You lost %s." % g.guard_name)
			else:
				tail_lost = 0.0


## A civilian noticed the player. That only matters if they are being tailed.
func tail_noticed(who: Guard) -> void:
	for o in objectives:
		if str(o.get("type")) == "tail" and str(o.get("target", "")) == who.guard_name and not o["done"]:
			fail("%s saw you. The tail is blown." % who.guard_name)
			return


## A chase objective: {"type": "chase", "target": "<runner>", "catch": 1.8,
## "lose_distance": 32}. Catch him before he reaches the end of his route.
func _chase(_delta: float) -> void:
	for o in objectives:
		if o["done"] or str(o.get("type")) != "chase":
			continue
		for g in guards:
			if g.guard_name != str(o.get("target", "")) or g.knocked_out():
				continue
			var d := g.global_position.distance_to(player.global_position)
			if str(o.get("until", "")) == "arrive":
				# keep up with him to where he is going: there is no catching him on foot
				if g.arrived:
					g.visible = false
					g.collision_layer = 0
					finish_objective(o)
					return
				if d > float(o.get("lose_distance", 32.0)):
					fail(str(o.get("lost", "You lost %s." % g.guard_name)))
				return
			if d <= float(o.get("catch", 1.8)):
				# brought down with a shoulder, the way it's done
				g.runner = false
				g.take_down()
				audio.sfx("takedown")
				hud.toast("CAUGHT", Color("#3ddc84"))
				finish_objective(o)
				return
			if g.arrived:
				fail(str(o.get("fail", "%s got away." % g.guard_name)))
				return
			if d > float(o.get("lose_distance", 32.0)):
				fail(str(o.get("fail", "You lost %s." % g.guard_name)))
				return


# ------------------------------------------------------------------ the road
## A drive objective: {"type": "drive", "target": "<who is in the other car>",
## "hits": 3, "lose_distance": 90, "road_length": 1500, "speed": 21,
## "scenes": [...]}. When everything it requires is done, its scenes play and
## the chapter moves to a road: you drive, the other car runs, and three hard
## hits put it into a spin.
func _maybe_drive() -> void:
	for o in objectives:
		if o["done"] or str(o.get("type")) != "drive" or not objective_ready(o):
			continue
		var waiting := false
		for other in objectives:
			if other != o and not other["done"] and not bool(other.get("optional", false)) and other.get("type") != "drive":
				waiting = true
		if waiting:
			return
		var scenes: Array = o.get("scenes", [])
		if intro_enabled and not scenes.is_empty() and not bool(o.get("_scenes_played", false)):
			o["_scenes_played"] = true
			_play_scenes(scenes, func():
				state = State.PLAYING
				Input.mouse_mode = Input.MOUSE_MODE_CAPTURED
				start_drive(o))
			return
		start_drive(o)
		return


func start_drive(o: Dictionary) -> void:
	drive_obj = o
	drive_hits = 0
	drive_far = 0.0
	drive_time = 0.0
	drive_down = -1.0
	_flipped = 0.0
	drive = DriveSet.new()
	drive.name = "Road"
	drive.position = Vector3(5000, 0, 0)
	world.add_child(drive)
	drive.build(hash(str(mission.get("id", "road"))), float(o.get("road_length", 1500.0)))
	# the chapter's own streets are a long way off now; stop drawing them
	level.visible = false
	for g in guards:
		g.visible = false
		g.process_mode = Node.PROCESS_MODE_DISABLED
	for l in lights:
		l.visible = false
	for c in cameras:
		c.visible = false
		c.process_mode = Node.PROCESS_MODE_DISABLED
	player.visible = false
	player.process_mode = Node.PROCESS_MODE_DISABLED
	var mine := Car.new()
	mine.name = "PlayerCar"
	mine.setup(Color(o.get("car_colour", "#8fb3c4")))
	drive.add_child(mine)
	_place_car(mine, 18.0, 2.0)
	mine.driver = "player"
	mine.road = drive.road
	mine.road_xform = drive.global_transform
	mine.struck.connect(_on_car_struck)
	drive.player_car = mine
	var theirs := Car.new()
	theirs.name = "TargetCar"
	theirs.setup(Color(o.get("target_colour", "#1c1d20")))
	drive.add_child(theirs)
	_place_car(theirs, 48.0, 2.0)
	theirs.driver = "ai"
	theirs.road = drive.road
	theirs.road_xform = drive.global_transform
	theirs.target_speed = float(o.get("speed", 21.0))
	drive.target_car = theirs
	_drive_cam = Camera3D.new()
	_drive_cam.fov = 68.0
	_drive_cam.far = 900.0
	drive.add_child(_drive_cam)
	rig.attach_post(_drive_cam)
	_drive_cam.current = true
	_follow_camera(1.0)
	hud.set_drive(true)
	audio.music("chase")
	hud.toast(str(o.get("start_text", "AFTER HIM")), Color("#ff3b30"))


func _place_car(car: Car, offset: float, lane: float) -> void:
	var f := drive.frame(offset)
	# a car faces +Z; the road's frame looks down -Z
	car.transform = Transform3D(f.basis * Basis(Vector3.UP, PI), f.origin + f.basis.x * lane + Vector3(0, 0.1, 0))
	car.linear_velocity = Vector3.ZERO
	car.angular_velocity = Vector3.ZERO


func _drive(delta: float) -> void:
	var o := drive_obj
	var mine := drive.player_car
	var theirs := drive.target_car
	drive.move_traffic(delta)
	drive_time += delta
	_follow_camera(delta)
	var d := mine.global_position.distance_to(theirs.global_position)
	var need := int(o.get("hits", 3))
	hud.drive_update(str(o.get("target", "Them")), d, drive_hits, need, mine.speed() * 3.6)
	if drive_down >= 0.0:
		drive_down -= delta
		if drive_down <= 0.0:
			end_drive()
			finish_objective(o)
		return
	# he drives harder when you are on him and eases when you fall back, so the
	# chase stays a chase
	var base := float(o.get("speed", 21.0))
	theirs.target_speed = base * (1.14 if d < 16.0 else (1.0 if d < 45.0 else (0.84 if d < 80.0 else 0.72)))
	if theirs.road_offset() > drive.length - 45.0:
		fail(str(o.get("fail", "%s reached the harbour road and was gone." % str(o.get("target", "He")))))
		return
	if d > float(o.get("lose_distance", 90.0)):
		drive_far += delta
		if drive_far > 5.0:
			fail(str(o.get("lost", "You lost %s." % str(o.get("target", "him")))))
			return
	else:
		drive_far = 0.0
	# on its roof or in the sea: back on the road where it left it, a little slower
	if mine.global_basis.y.dot(Vector3.UP) < 0.3 or mine.global_position.y < DriveSet.SEA + 0.5:
		_flipped += delta
		if _flipped > 1.5:
			_flipped = 0.0
			_place_car(mine, maxf(10.0, mine.road_offset()), 2.0)
	else:
		_flipped = 0.0


func _on_car_struck(other: Node, closing: float) -> void:
	if drive == null or drive_down >= 0.0:
		return
	if other == drive.target_car and closing > 3.5:
		drive_hits += 1
		var need := int(drive_obj.get("hits", 3))
		audio.sfx("takedown")
		hud.toast("HIT  %d / %d" % [drive_hits, need], Color("#e7b35c"))
		if drive_hits >= need:
			drive_struck_out()
	elif closing > 7.0:
		audio.sfx("takedown", -8.0)


## The other car is done: it spins, stops, and the chapter ends a moment later.
func drive_struck_out() -> void:
	drive.target_car.spin_out()
	drive_down = 2.2
	hud.toast(str(drive_obj.get("done_text", "HE'S DONE")), Color("#3ddc84"))


func end_drive() -> void:
	if drive == null:
		return
	hud.set_drive(false)
	drive.player_car.driver = "none"


func _follow_camera(delta: float) -> void:
	var car := drive.player_car
	var fwd := car.global_basis.z
	fwd.y = 0.0
	fwd = fwd.normalized() if fwd.length() > 0.01 else Vector3.FORWARD
	var want := car.global_position - fwd * 7.2 + Vector3(0, 2.5, 0)
	var k := clampf(delta * 5.0, 0.0, 1.0)
	_drive_cam.global_position = _drive_cam.global_position.lerp(want, k) if delta < 1.0 else want
	_drive_cam.look_at(car.global_position + fwd * 5.0 + Vector3(0, 1.0, 0))


## Set-pieces on the clock: a ship going down lists further and floods as the
## escape clock runs out (rules.sinking = degrees of list at the end).
func _set_piece(_delta: float) -> void:
	if sinking <= 0.0 or _escape_total <= 0.0 or player == null:
		return
	var k := clampf(1.0 - escape_left / _escape_total, 0.0, 1.0)
	player.list_roll = deg_to_rad(sinking * k)
	if rig:
		rig.set_flood(k)


## Out of a fight, a wound stops hurting: health comes back slowly once no
## one is hunting you.
func _regen(delta: float) -> void:
	if player.health <= 0.0 or player.health >= Player.MAX_HEALTH:
		return
	for g in guards:
		if g.state == Guard.State.ALERT and not g.knocked_out():
			return
	player.health = minf(Player.MAX_HEALTH, player.health + REGEN * delta)


## A guard's fist.
func punched(guard: Guard, damage: float) -> void:
	player.hurt(damage)
	audio.sfx("takedown", -6.0)
	hud.toast("HIT", Color("#ff3b30"))
	make_noise(guard.global_position, 6.0, guard)


## How much of a guard's fire gets through: crouched behind something low
## (a wall, a crate, a desk) between you and him, a third.
func cover_from(guard: Guard) -> float:
	if player == null or not player.crouched:
		return 1.0
	var to := guard.global_position - player.global_position
	to.y = 0.0
	if to.length() < 1.0:
		return 1.0
	var dir := to.normalized()
	for step in [0.7, 1.2, 1.8]:
		var at := level.world_to_cell(player.global_position + dir * step)
		if Level.LOW.contains(level.tile(at)):
			return 0.35
	return 1.0


## Close quarters: a blow to whoever is in front of you and close.
func strike() -> void:
	if player.carrying:
		return
	var best: Guard = null
	var best_d := INF
	for g in guards:
		if not g.can_be_struck(player):
			continue
		var to := g.global_position - player.global_position
		to.y = 0.0
		if to.normalized().dot(player.facing()) < 0.3:
			continue
		if to.length() < best_d:
			best_d = to.length()
			best = g
	player.swing()
	if best == null:
		return
	best.strike()
	audio.sfx("takedown", -3.0)
	make_noise(best.global_position, 5.0, best)
	if best.knocked_out():
		stats["takedowns"] += 1
		hud.toast("DOWN", Color("#3ddc84"))


func switch_weapon() -> void:
	if rounds <= 0 and weapon == "pellet":
		hud.toast("NO SIDEARM ON THIS ONE", Color("#8a8f98"))
		return
	weapon = "sidearm" if weapon == "pellet" else "pellet"
	hud.toast(("SIDEARM  %d" % rounds) if weapon == "sidearm" else ("PELLET GUN  %d" % pellets), Color("#43c6ff"))


func _escape_clock(delta: float) -> void:
	if escape_left < 0.0:
		return
	escape_left -= delta
	if escape_left <= 0.0:
		escape_left = 0.0
		fail(str(mission.get("rules", {}).get("escape_fail", "Time ran out. They closed every way out.")))


func player_visibility() -> float:
	var points := player.sight_points()
	return clampf(visibility_at(points[0]) * 0.6 + visibility_at(points[1]) * 0.4, 0.0, 1.0)


## How lit a point is, 0..1: ambient + moonlight outdoors + every lamp and
## flashlight that reaches it. The ONE number guards, cameras and the light
## meter all agree on.
func visibility_at(point: Vector3) -> float:
	var space := get_world_3d().direct_space_state
	var v := _ambient
	if level.is_outdoor(point):
		v += _moon
	for light in lights:
		v += light.contribution(point, space)
	for guard in guards:
		v += guard.flashlight_on(point)
	return clampf(v, 0.0, 1.0)


func bodies() -> Array[Guard]:
	var out: Array[Guard] = []
	for g in guards:
		if g.knocked_out():
			out.append(g)
	return out


func make_noise(where: Vector3, radius: float, source: Node) -> void:
	var loud := source != player
	for guard in guards:
		guard.hear(where, radius, loud)
	if source == player:
		hud.noise(radius)


func raise_alarm(source: Node, where: Vector3) -> void:
	stats["alarms"] += 1
	stats["spotted"] += 1
	hud.toast("ALARM %d / %d" % [stats["alarms"], max_alarms], Color("#ff3b30"))
	audio.sfx("alarm")
	audio.music("alert")
	_radio("alarm")
	for guard in guards:
		if guard != source and not guard.knocked_out() and guard.state != Guard.State.ALERT:
			guard.hear(where, 1000.0, true)
	if stats["alarms"] > max_alarms:
		fail("Too many alarms. The mission is compromised.")


func body_found(finder: Guard, _body: Guard) -> void:
	stats["bodies_found"] += 1
	raise_alarm(finder, _body.global_position)


func shot_fired(guard: Guard, target: Node, hit: bool, damage: float) -> void:
	_tracer(guard.global_position + Vector3(0, 1.4, 0), target.chest() + (Vector3.ZERO if hit else Vector3(randf_range(-1, 1), randf_range(-0.5, 0.8), randf_range(-1, 1))))
	make_noise(guard.global_position, 22.0, guard)
	if hit:
		player.hurt(damage)
		hud.toast("HIT", Color("#ff3b30"))


func bark(guard: Guard, line: String) -> void:
	if guard.global_position.distance_to(player.global_position) < 22.0:
		hud.subtitle(guard.guard_name, line)
		say(guard_voice(guard), line, guard.global_position + Vector3(0, 1.6, 0))


func fail(reason: String) -> void:
	if state != State.PLAYING:
		return
	state = State.FAILED
	Input.mouse_mode = Input.MOUSE_MODE_VISIBLE
	audio.music("fail")
	hud.show_result(false, reason, stats, "")


func complete() -> void:
	if state != State.PLAYING:
		return
	state = State.COMPLETE
	Input.mouse_mode = Input.MOUSE_MODE_VISIBLE
	var r := rating()
	var id := str(mission.get("id", mission_index))
	var prior: Dictionary = best.get(id, {})
	if prior.is_empty() or _rank(r) > _rank(str(prior.get("rating", ""))) or (r == prior.get("rating") and stats["time"] < float(prior.get("time", INF))):
		best[id] = {"rating": r, "time": stats["time"]}
	unlocked = maxi(unlocked, mission_index + 2)
	_save()
	_radio("complete")
	audio.music("calm")
	hud.show_result(true, str(mission.get("outro", "Mission complete.")), stats, r)


func rating() -> String:
	if stats["alarms"] == 0 and stats["bodies_found"] == 0 and stats["takedowns"] == 0 and stats["spotted"] == 0:
		return "GHOST"
	if stats["alarms"] == 0:
		return "SHADOW"
	if stats["alarms"] <= 1:
		return "OPERATIVE"
	return "COMPROMISED"


func _rank(r: String) -> int:
	return ["COMPROMISED", "OPERATIVE", "SHADOW", "GHOST"].find(r)


# ------------------------------------------------------------------ objectives
func objective(id: String) -> Dictionary:
	for o in objectives:
		if o["id"] == id:
			return o
	return {}


func objective_ready(o: Dictionary) -> bool:
	for need in o.get("requires", []):
		var dep := objective(str(need))
		if not dep.is_empty() and not dep["done"]:
			return false
	return true


func finish_objective(o: Dictionary) -> void:
	if o["done"]:
		return
	o["done"] = true
	hud.toast("OBJECTIVE COMPLETE", Color("#3ddc84"))
	if o.has("node") and is_instance_valid(o["node"]) and o.get("type") == "collect":
		o["node"].visible = false
	_radio(str(o["id"]))
	audio.sfx("objective")
	var rules: Dictionary = mission.get("rules", {})
	if str(rules.get("escape_after", "")) == str(o["id"]) and _escape_total > 0.0:
		escape_left = _escape_total
		hud.toast(str(rules.get("escape_text", "GET OUT")), Color("#ff3b30"))
		audio.music("alert")
	var all_done := true
	for other in objectives:
		if not other["done"]:
			all_done = false
	if str(o.get("type")) == "extract" or all_done:
		complete()
	elif state == State.PLAYING:
		_save_checkpoint()


func _check_extract() -> void:
	for o in objectives:
		if o["done"] or str(o.get("type")) != "extract" or not objective_ready(o):
			continue
		var at := level.cell_to_world(_cell(o["cell"]))
		if Vector2(at.x, at.z).distance_to(Vector2(player.global_position.x, player.global_position.z)) < level.cell * 0.9:
			finish_objective(o)
	for o in objectives:
		if not o["done"] and str(o.get("type")) == "knockout":
			for g in guards:
				if g.guard_name == str(o.get("target", "")) and g.knocked_out():
					finish_objective(o)


func _pickups() -> void:
	for pick in pickups:
		if pick.get("taken", false):
			continue
		var node: Node3D = pick["node"]
		node.rotation.y += 0.03
		if node.global_position.distance_to(player.global_position + Vector3(0, 0.25, 0)) < 1.3:
			pick["taken"] = true
			node.visible = false
			var amount := int(pick.get("amount", 1))
			match str(pick.get("type", "")):
				"pellets":
					pellets += amount
				"noisemakers":
					noisemakers += amount
				"medkit":
					player.health = minf(Player.MAX_HEALTH, player.health + 40.0)
			hud.toast("+%d %s" % [amount, str(pick.get("type", ""))], Color("#43c6ff"))


func _radio(trigger: String) -> void:
	for line in mission.get("radio", []):
		if str(line.get("at", "")) == trigger and not _radio_fired.has(line) and cutscene.allowed(line):
			_radio_fired[line] = true
			hud.radio(str(line.get("from", "Handler")), str(line.get("text", "")))
			say(str(line.get("from", "Handler")), str(line.get("text", "")))


# ------------------------------------------------------------------ interacting
## What pressing E would do right now: {"kind", "label", "target"} or {}.
func interaction() -> Dictionary:
	if player.carrying:
		return {"kind": "drop", "label": "Drop body", "target": player.carrying}
	for g in guards:
		if g.can_be_taken_down(player):
			return {"kind": "takedown", "label": "Knock out " + g.guard_name, "target": g}
	for g in guards:
		if g.knocked_out() and not g.carried and g.global_position.distance_to(player.global_position) < REACH:
			return {"kind": "carry", "label": "Pick up body", "target": g}
	for o in objectives:
		if o["done"] or not o.has("cell") or str(o.get("type")) == "extract":
			continue
		if level.cell_to_world(_cell(o["cell"])).distance_to(Vector3(player.global_position.x, 0, player.global_position.z)) < REACH + 0.4:
			if not objective_ready(o):
				return {"kind": "blocked", "label": str(o.get("blocked_text", "Not yet")), "target": o}
			if str(o.get("type")) == "hack":
				return {"kind": "hack", "label": "Hold E: " + str(o.get("verb", "Hack terminal")), "target": o, "hold": HACK_TIME}
			if str(o.get("type")) == "talk":
				return {"kind": "talk", "label": str(o.get("verb", "Talk to " + str(o.get("who", "them")))), "target": o}
			if str(o.get("type")) == "chase":
				continue
			return {"kind": "collect", "label": str(o.get("verb", "Take it")), "target": o}
	var door := level.door_near(player.global_position, REACH)
	if door:
		if door.locked:
			return {"kind": "lockpick", "label": "Hold E: Pick the lock", "target": door, "hold": LOCKPICK_TIME}
		return {"kind": "door", "label": "Close door" if door.is_open else "Open door", "target": door}
	return {}


func _interact(delta: float) -> void:
	var act := interaction()
	var holding := Input.is_action_pressed("interact")
	if act.is_empty():
		_hold = 0.0
		_hold_target = null
		hud.prompt("", 0.0)
		return
	if act.has("hold"):
		if holding and _hold_target == act["target"]:
			_hold += delta
		elif holding:
			_hold_target = act["target"]
			_hold = delta
		else:
			_hold = 0.0
			_hold_target = null
		hud.prompt(act["label"], _hold / float(act["hold"]))
		if _hold >= float(act["hold"]):
			_hold = 0.0
			_hold_target = null
			perform(act)
		return
	hud.prompt("E: " + str(act["label"]), 0.0)
	if Input.is_action_just_pressed("interact"):
		perform(act)


## Does what an interaction says. Public so the self-test can call it.
func perform(act: Dictionary) -> void:
	match str(act.get("kind", "")):
		"takedown":
			var g: Guard = act["target"]
			g.take_down()
			stats["takedowns"] += 1
			audio.sfx("takedown")
			make_noise(g.global_position, 2.5, g)
		"carry":
			var g: Guard = act["target"]
			g.pick_up()
			player.carrying = g
			if player.crouched:
				player.set_crouched(false)
		"drop":
			var g: Guard = act["target"]
			g.drop(player.global_position + player.facing() * 0.9)
			player.carrying = null
		"hack", "collect":
			var o: Dictionary = act["target"]
			if o.has("note"):
				# a clue: what it says stays on screen long enough to read
				hud.radio(str(o.get("note_from", "Note")), str(o["note"]))
			finish_objective(o)
		"talk":
			converse(act["target"])
		"lockpick":
			var door: Door = act["target"]
			door.locked = false
			door.open()
			audio.sfx("lock")
			hud.toast("LOCK PICKED", Color("#3ddc84"))
		"door":
			var door: Door = act["target"]
			if door.is_open:
				door.close()
			else:
				door.open()


## A conversation in the middle of a mission: its scenes play where you stand
## (stage "mission"), then the game picks up exactly where it was.
func converse(o: Dictionary) -> void:
	var scenes: Array = o.get("scenes", [])
	var npc = o.get("npc")
	var after := func():
		if npc and is_instance_valid(npc):
			# some conversations end with the other person gone
			npc.visible = str(o.get("after", "stay")) == "stay"
			if not npc.visible:
				npc.collision_layer = 0
		state = State.PLAYING
		Input.mouse_mode = Input.MOUSE_MODE_CAPTURED
		play_music()
		finish_objective(o)
	if scenes.is_empty() or not intro_enabled:
		after.call()
		return
	if npc and is_instance_valid(npc):
		npc.visible = false
	_play_scenes(scenes, after)


# ------------------------------------------------------------------ gadgets
func fire_from_camera() -> void:
	var cam := player.camera
	var from := cam.global_position
	var dir := -cam.global_basis.z
	fire(from, dir)


## Fires a pellet. Shatters a lamp or knocks out a camera; anywhere else it is
## just a small noise where it lands.
func fire(from: Vector3, dir: Vector3) -> void:
	if weapon == "sidearm":
		_fire_sidearm(from, dir)
		return
	if pellets <= 0:
		hud.toast("NO PELLETS", Color("#8a8f98"))
		return
	pellets -= 1
	stats["pellets_used"] += 1
	audio.sfx("pellet")
	var space := get_world_3d().direct_space_state
	var mask := Level.WORLD_LAYER | StealthLight.BULB_LAYER | Guard.GUARD_LAYER
	var query := PhysicsRayQueryParameters3D.create(from, from + dir * PELLET_RANGE, mask)
	query.exclude = [player.get_rid()]
	var hit := space.intersect_ray(query)
	var end := from + dir * PELLET_RANGE
	if not hit.is_empty():
		end = hit["position"]
		var target: Object = hit["collider"]
		if target.has_meta("stealth_light"):
			(target.get_meta("stealth_light") as StealthLight).shatter()
		elif target.has_meta("security_camera"):
			(target.get_meta("security_camera") as SecurityCamera).knock_out()
			hud.toast("CAMERA DOWN", Color("#3ddc84"))
		else:
			make_noise(end, 4.0, self)
	_tracer(player.global_position + Vector3(0.3, 1.35, 0), end)


## A real gun is loud: every guard in thirty metres hears it.
func _fire_sidearm(from: Vector3, dir: Vector3) -> void:
	if rounds <= 0:
		hud.toast("EMPTY", Color("#8a8f98"))
		audio.sfx("pellet", -12.0)
		return
	rounds -= 1
	stats["shots"] = int(stats.get("shots", 0)) + 1
	audio.sfx("shot")
	player.recoil()
	var space := get_world_3d().direct_space_state
	var mask := Level.WORLD_LAYER | StealthLight.BULB_LAYER | Guard.GUARD_LAYER
	var query := PhysicsRayQueryParameters3D.create(from, from + dir * SIDEARM_RANGE, mask)
	query.exclude = [player.get_rid()]
	var hit := space.intersect_ray(query)
	var end := from + dir * SIDEARM_RANGE
	if not hit.is_empty():
		end = hit["position"]
		var target: Object = hit["collider"]
		if target is Guard:
			var g := target as Guard
			var head: bool = end.y - g.global_position.y > 1.45
			g.wound(SIDEARM_HEAD if head else SIDEARM_BODY, player.global_position)
			if g.knocked_out():
				stats["takedowns"] += 1
				hud.toast("DOWN", Color("#3ddc84"))
		elif target.has_meta("stealth_light"):
			(target.get_meta("stealth_light") as StealthLight).shatter()
	make_noise(player.global_position, 30.0, player)
	_tracer(player.global_position + Vector3(0.3, 1.35, 0), end)


func throw_noisemaker() -> void:
	if noisemakers <= 0:
		hud.toast("NO NOISE MAKERS", Color("#8a8f98"))
		return
	noisemakers -= 1
	var dir := -player.camera.global_basis.z
	var from := player.global_position + Vector3(0, 1.5, 0)
	var landing := _throw_landing(from, (dir + Vector3(0, 0.35, 0)).normalized() * 13.0)
	var can := MeshInstance3D.new()
	var c := CylinderMesh.new()
	c.top_radius = 0.06
	c.bottom_radius = 0.06
	c.height = 0.16
	can.mesh = c
	can.material_override = _glow(Color("#f5a623"), 1.5)
	can.position = from
	world.add_child(can)
	var t := create_tween()
	t.tween_property(can, "position", landing + Vector3(0, 0.08, 0), 0.6)
	t.tween_callback(func(): noise_maker_lands(landing))


func noise_maker_lands(where: Vector3) -> void:
	make_noise(where, 11.0, self)
	audio.sfx("clatter")
	hud.ping(where)


func _throw_landing(from: Vector3, velocity0: Vector3) -> Vector3:
	var space := get_world_3d().direct_space_state
	var p := from
	var v := velocity0
	for _i in 60:
		var next := p + v * 0.05
		v.y -= 18.0 * 0.05
		var q := PhysicsRayQueryParameters3D.create(p, next, Level.WORLD_LAYER)
		var hit := space.intersect_ray(q)
		if not hit.is_empty():
			return Vector3(hit["position"].x, 0.0, hit["position"].z) - Vector3(v.x, 0, v.z).normalized() * 0.3
		p = next
	return Vector3(p.x, 0.0, p.z)


func set_night_vision(on: bool) -> void:
	if on and nv_battery < 5.0:
		return
	nv_on = on
	if player:
		player.set_night_vision(on)
	if rig:
		rig.night_vision(on)
	if audio and on:
		audio.sfx("nv")
	if hud:
		hud.night_vision(on)


func _night_vision(delta: float) -> void:
	if nv_on:
		nv_battery = maxf(0.0, nv_battery - NV_DRAIN * delta)
		if nv_battery <= 0.0:
			set_night_vision(false)
	else:
		nv_battery = minf(100.0, nv_battery + NV_RECHARGE * delta)


func _on_light_shattered(light: StealthLight) -> void:
	stats["lights_out"] += 1
	audio.sfx("glass")
	make_noise(light.global_position, 6.0, light)
	for guard in guards:
		guard.notice_light_out(light)


func _tracer(a: Vector3, b: Vector3) -> void:
	var line := MeshInstance3D.new()
	var mesh := ImmediateMesh.new()
	mesh.surface_begin(Mesh.PRIMITIVE_LINES)
	mesh.surface_add_vertex(a)
	mesh.surface_add_vertex(b)
	mesh.surface_end()
	line.mesh = mesh
	line.material_override = _glow(Color("#ffe8a8"), 3.0)
	world.add_child(line)
	var t := create_tween()
	t.tween_interval(0.08)
	t.tween_callback(line.queue_free)
