extends SceneTree
## Quovel -- headless self-test for the cinematic stealth template.
##
##     godot --headless --path . --script res://tests/selftest.gd
##
## Two halves.
##
## 1. EVERY MISSION'S DATA is checked: rows the same length, one start, every
##    objective, guard post, lamp, camera and pickup inside the map, and every
##    objective and guard route reachable on foot from the start. A story
##    campaign is generated a mission at a time, so a mission that cannot be
##    finished must fail HERE, not in a player's hands.
## 2. THE RULES are played on the first mission: light and shadow, a guard's
##    cone, hearing, the alarm, takedowns, carrying and finding bodies,
##    lockpicking, the pellet gun on lamps and cameras, objectives, extraction,
##    the rating and the save, and both ways to fail.
##
## 3. THE STORY: every scene in story.json -- prologue, epilogue, every
##    mission's intro and outro -- names a stage the engine builds, people it
##    can dress and actions it can play, and is played through, beat by beat;
##    the catalogue the story was checked against matches the engine's; the
##    campaign flows title -> prologue -> chapter; checkpoints, the tail and
##    the escape clock work.
##
## Any engine or script error raised meanwhile fails it too. Prints
## "quovel selftest: PASS" and exits 0, or one line per failure and exits 1.

const STEP := 1.0 / 60.0

var game: Node
var failures: Array[String] = []
var catcher := ErrorCatcher.new()


class ErrorCatcher extends Logger:
	var errors: Array[String] = []
	func _log_error(_function: String, file: String, line: int, code: String, rationale: String,
			_editor_notify: bool, _error_type: int, _script_backtraces: Array[ScriptBacktrace]) -> void:
		errors.append("%s:%d %s %s" % [file, line, code, rationale])


func _initialize() -> void:
	OS.add_logger(catcher)
	game = load("res://main.tscn").instantiate()
	root.add_child(game)
	_main()


func _main() -> void:
	await process_frame
	game.intro_enabled = false
	game.set_physics_process(false)
	if game.is_demo_build():
		# `-- --demo`: only the demo cut is under test; the full suite runs without it.
		await _check_demo()
	else:
		_check_not_demo()
		_check_missions()
		_check_catalogue()
		await _check_rules()
		await _check_story()
		await _check_new_rules()
		await _check_more_rules()
	for error in catcher.errors:
		failures.append("engine error: " + error)
	if failures.is_empty():
		print("quovel selftest: PASS (%d missions)" % game.missions.size())
	else:
		for failure in failures:
			printerr("quovel selftest: FAIL -- ", failure)
	quit(0 if failures.is_empty() else 1)


## Run with `-- --demo`: the campaign's "demo" block cuts it to its first N
## missions, saves apart, and ends on the demo's end card instead of the epilogue.
func _check_demo() -> void:
	var block = game.campaign.get("demo", null)
	check(block is Dictionary, "demo: campaign.json has no \"demo\" block")
	if not block is Dictionary:
		return
	var keep := int(block.get("missions", 0))
	var listed: int = game.campaign.get("missions", []).size()
	check(keep >= 1 and keep <= listed, "demo: \"missions\" must be 1..%d, is %d" % [listed, keep])
	check(game.missions.size() == mini(keep, listed), "demo: plays %d missions, not %d" % [game.missions.size(), keep])
	check(game.save_path == game.DEMO_SAVE_PATH, "demo: saves to " + game.save_path)
	var card: Array = block.get("end_card", [])
	check(not card.is_empty(), "demo: no end_card words")
	# Nothing past the cut is reachable: the menu lists only these, and a save
	# that claims more is clamped on load.
	game.unlocked = 99
	game._save()
	game._load_save()
	check(game.unlocked <= game.missions.size(), "demo: a save unlocked %d chapters" % game.unlocked)
	game.choose_mission(99)
	check(game.mission_index == game.missions.size() - 1, "demo: chose a mission past the cut")
	await process_frame
	# Finishing the last demo mission ends on the end card, not the epilogue.
	game.mission_index = game.missions.size() - 1
	game.next_mission()
	await process_frame
	var words := _overlay_text()
	check("END OF THE DEMO" in words, "demo: the last mission did not end on the demo card")
	for line in card:
		check(str(line) in words, "demo: the end card is missing \"%s\"" % line)
	check(not "THANK YOU FOR PLAYING" in words, "demo: rolled the full game's credits")
	check(not "Qwen3-TTS" in words or not game.cutscene.voices.is_empty(), "demo: credits a voice engine with no voices")
	game.show_menu()
	await process_frame


## Without `--demo`, a demo block changes nothing: every mission plays.
func _check_not_demo() -> void:
	check(game.demo.is_empty(), "not a demo build, but the demo cut is on")
	check(game.save_path == game.SAVE_PATH, "not a demo build, but it saves to " + game.save_path)
	check(game.missions.size() == game.campaign.get("missions", []).size(), "not a demo build, but missions were cut")


func _overlay_text() -> String:
	var out := PackedStringArray()
	var stack: Array[Node] = [game.hud]
	while not stack.is_empty():
		var n: Node = stack.pop_back()
		if n is Label and n.is_visible_in_tree():
			out.append(n.text)
		if n is Button and n.is_visible_in_tree():
			out.append(n.text)
		for c in n.get_children():
			stack.append(c)
	return "\n".join(out)


func check(ok: bool, what: String) -> void:
	if not ok:
		failures.append(what)


# ------------------------------------------------------------------ 1. data
func _check_missions() -> void:
	check(game.missions.size() >= 1, "the campaign lists at least one mission")
	check(game.missions.size() == game.campaign.get("missions", []).size(), "every mission in campaign.json loads")
	var ids := {}
	for m in game.missions:
		var id := str(m.get("id", "?"))
		check(not ids.has(id), "%s: mission ids are unique" % id)
		ids[id] = true
		for key in ["id", "title", "briefing", "map", "objectives"]:
			check(m.has(key), "%s: has \"%s\"" % [id, key])
		var level := Level.new()
		level.build(m)
		var rows: Array = m["map"]
		var width := str(rows[0]).length()
		for i in rows.size():
			check(str(rows[i]).length() == width, "%s: map row %d is %d wide, not %d" % [id, i, str(rows[i]).length(), width])
		var starts := 0
		for row in rows:
			starts += str(row).count("P") + str(row).count("p")
		check(starts == 1, "%s: exactly one player start (found %d)" % [id, starts])
		var start: Vector2i = level.player_start
		var extracts := 0
		var has_chase := false
		for o in m["objectives"]:
			check(["hack", "collect", "extract", "knockout", "tail", "talk", "chase", "drive"].has(str(o.get("type"))), "%s: objective %s has a known type" % [id, o.get("id")])
			if str(o.get("type")) == "talk":
				check(o.has("cell") and not (o.get("scenes", []) as Array).is_empty(), "%s: conversation %s has a place and scenes" % [id, o.get("id")])
				check(game.cutscene.people.has(str(o.get("who", ""))), "%s: conversation %s is with one of the people" % [id, o.get("id")])
			if str(o.get("type")) == "chase":
				has_chase = true
			if str(o.get("type")) in ["knockout", "tail", "chase", "drive"]:
				var named := false
				for g in m.get("guards", []):
					named = named or str(g.get("name")) == str(o.get("target", ""))
				check(named, "%s: objective %s names a person who is in the mission" % [id, o.get("id")])
			if o.has("cell"):
				var c := Vector2i(int(o["cell"][0]), int(o["cell"][1]))
				check(level.reachable(start, level.nearest_walkable(c)), "%s: objective %s at %s can be reached" % [id, o.get("id"), c])
			if str(o.get("type")) == "extract":
				extracts += 1
			for need in o.get("requires", []):
				var found := false
				for other in m["objectives"]:
					found = found or other.get("id") == need
				check(found, "%s: objective %s requires unknown %s" % [id, o.get("id"), need])
		check(extracts == 1 or (has_chase and extracts == 0), "%s: exactly one extraction objective (or a chase)" % id)
		var names := {}
		for g in m.get("guards", []):
			check(not names.has(g.get("name")), "%s: guard names are unique (%s)" % [id, g.get("name")])
			names[g.get("name")] = true
			for p in g.get("route", []):
				var c := Vector2i(int(p[0]), int(p[1]))
				check(level.walkable(c), "%s: guard %s route point %s is walkable" % [id, g.get("name"), c])
				check(level.reachable(start, c), "%s: guard %s route point %s is on the same map as the player" % [id, g.get("name"), c])
		for kind in ["lights", "cameras", "pickups"]:
			for e in m.get(kind, []):
				var c := Vector2i(int(e["cell"][0]), int(e["cell"][1]))
				check(c.x >= 0 and c.y >= 0 and c.x < width and c.y < rows.size(), "%s: a %s entry at %s is inside the map" % [id, kind, c])
		for line in m.get("radio", []):
			check(line.has("at") and line.has("text"), "%s: every radio line has \"at\" and \"text\"" % id)
		level.free()


# ------------------------------------------------------------------ 2. rules
func _physics() -> void:
	await physics_frame
	await physics_frame


func _put(node: Node3D, cell: Vector2i) -> void:
	node.global_position = game.level.cell_to_world(cell)


func _face(guard: Guard, towards: Vector3) -> void:
	var to := towards - guard.global_position
	guard.model.rotation.y = atan2(-to.x, -to.z)


## Stops the live loop so this test drives every guard, camera and the player
## by hand -- otherwise a guard ticks during an await and acts before the
## check that was meant to watch him do it.
func _freeze() -> void:
	game.player.set_physics_process(false)
	for g in game.guards:
		g.set_physics_process(false)
	for c in game.cameras:
		c.set_physics_process(false)


## Stands a guard at a fixed post looking at a point, so his idle scan keeps
## the point in view while the test runs his frames.
func _post(guard: Guard, cell: Vector2i, look_at_point: Vector3) -> void:
	guard.global_position = game.level.cell_to_world(cell)
	_face(guard, look_at_point)
	guard.start_yaw = guard.model.rotation.y
	guard.route = [cell] as Array[Vector2i]
	guard._path = PackedVector3Array()
	guard._path_i = 0


func _calm_everyone() -> void:
	for g in game.guards:
		if not g.knocked_out():
			g.state = Guard.State.PATROL
			g.awareness = 0.0
			g.alerted = false
			g.global_position = Vector3(-500, 0, -500)   # out of the way
	for c in game.cameras:
		c.awareness = 0.0
		c.disabled = true


func _check_rules() -> void:
	game.choose_mission(0)
	check(game.state == game.State.BRIEFING, "choosing a mission shows its briefing")
	game.begin()
	check(game.state == game.State.PLAYING, "starting the mission begins play")
	_freeze()
	await _physics()
	var level: Level = game.level
	var player: Player = game.player
	check(game.guards.size() >= 2 and game.lights.size() >= 2, "the mission spawns guards and lamps")
	check(player.global_position.distance_to(level.cell_to_world(level.player_start)) < 1.0, "the player starts on the start cell")

	# --- real input moves the player ------------------------------------------
	var before := player.global_position
	player.set_physics_process(true)
	Input.action_press("move_forward")
	for _i in 40:
		await physics_frame
	Input.action_release("move_forward")
	player.set_physics_process(false)
	check(player.global_position.distance_to(before) > 1.0, "holding move_forward walks the player (moved %.2f m)" % player.global_position.distance_to(before))
	check(player.stance == "walk", "walking is the default stance")
	_put(player, level.player_start)

	# --- light and shadow -----------------------------------------------------
	var lamp: StealthLight = null
	for l in game.lights:
		if l.shootable and not level.is_outdoor(l.global_position):
			lamp = l
			break
	check(lamp != null, "the mission has an indoor lamp to test with")
	var under := lamp.global_position + Vector3(0, 1.1, 0)
	var lit: float = game.visibility_at(under)
	check(lit > 0.45, "standing under a lamp is bright (%.2f)" % lit)
	var dark_cell := _darkest_cell()
	var dark: float = game.visibility_at(level.cell_to_world(dark_cell) + Vector3(0, 1.1, 0))
	check(dark < 0.2, "the darkest cell is dark (%.2f at %s)" % [dark, dark_cell])

	# --- a guard's eyes -------------------------------------------------------
	_calm_everyone()
	var guard: Guard = game.guards[1]
	_put(player, level.world_to_cell(lamp.global_position))
	player.set_crouched(false)
	var watch := _cell_near_with_sight(level.world_to_cell(lamp.global_position), 4)
	check(watch.x >= 0, "there is an open cell near the lamp to watch from")
	guard.global_position = level.cell_to_world(watch)
	_face(guard, player.global_position)
	await _physics()
	player.visibility = game.player_visibility()
	check(guard.sight_of_player() > 0.0, "a guard sees a player standing in lamplight in front of him")
	_face(guard, guard.global_position * 2.0 - player.global_position)
	check(guard.sight_of_player() == 0.0, "a guard does not see a player behind him")
	_face(guard, player.global_position)
	player.visibility = 0.02
	player.set_crouched(true)
	player.global_position = guard.global_position + guard.forward_dir() * 6.0
	check(guard.sight_of_player() == 0.0, "a guard does not see a crouched player in the dark 6 m away")
	player.set_crouched(false)

	# --- the alarm ------------------------------------------------------------
	_put(player, level.world_to_cell(lamp.global_position))
	_post(guard, watch, player.global_position)
	player.visibility = game.player_visibility()
	var alarms_before: int = game.stats["alarms"]
	for _i in 240:
		guard.tick(STEP)
		if guard.state == Guard.State.ALERT:
			break
	check(guard.state == Guard.State.ALERT, "staring at a lit player fills the meter and alerts the guard")
	check(game.stats["alarms"] == alarms_before + 1, "an alerted guard raises the alarm once")

	# --- hearing --------------------------------------------------------------
	_calm_everyone()
	guard.global_position = level.cell_to_world(watch)
	guard.hear(guard.global_position + Vector3(3, 0, 0), 8.0, true)
	check(guard.state == Guard.State.INVESTIGATE, "a loud noise nearby sends a guard to investigate")
	_calm_everyone()
	guard.global_position = level.cell_to_world(watch)
	guard.hear(guard.global_position + Vector3(20, 0, 0), 8.0, true)
	check(guard.state == Guard.State.PATROL, "a noise out of earshot is ignored")

	# --- takedown, carry, drop ------------------------------------------------
	_calm_everyone()
	guard.global_position = level.cell_to_world(watch)
	_face(guard, guard.global_position + Vector3(0, 0, -5))
	player.global_position = guard.global_position - guard.forward_dir() * 1.1
	check(guard.can_be_taken_down(player), "a guard can be taken down from behind")
	var act: Dictionary = game.interaction()
	check(act.get("kind") == "takedown", "E behind an unaware guard offers a takedown")
	game.perform(act)
	check(guard.knocked_out() and game.stats["takedowns"] == 1, "the takedown knocks him out")
	act = game.interaction()
	check(act.get("kind") == "carry", "a body can be picked up")
	game.perform(act)
	check(player.carrying == guard and guard.carried, "the body is on the player's shoulder")
	guard.tick(STEP)
	check(guard.global_position.distance_to(player.global_position) < 2.0, "a carried body moves with the player")
	game.perform(game.interaction())
	check(player.carrying == null and not guard.carried, "the body can be dropped")

	# --- a body in the light is found ------------------------------------------
	var finder: Guard = game.guards[0]
	finder.global_position = level.cell_to_world(watch)
	guard.global_position = Vector3(lamp.global_position.x, 0, lamp.global_position.z)
	_face(finder, guard.global_position)
	await _physics()
	var found_before: int = game.stats["bodies_found"]
	player.global_position = Vector3(-500, 0, -500)
	player.visibility = 0.0
	finder.tick(STEP)
	check(game.stats["bodies_found"] == found_before + 1, "a guard who sees a body in the light raises the alarm")
	check(finder.state == Guard.State.ALERT, "finding a body puts the guard on alert")

	# --- a frontal takedown on an alert guard is refused -----------------------
	player.global_position = finder.global_position + finder.forward_dir() * 1.0
	check(not finder.can_be_taken_down(player), "an alert guard cannot be taken down from the front")
	player.global_position = finder.global_position - finder.forward_dir() * 1.0
	check(not finder.can_be_taken_down(player), "an alert guard cannot be taken down even from behind")

	# --- the pellet gun -------------------------------------------------------
	_calm_everyone()
	var pellets_before: int = game.pellets
	var bright: float = game.visibility_at(under)
	player.global_position = Vector3(lamp.global_position.x, 0, lamp.global_position.z) + Vector3(2.5, 0, 0)
	await _physics()
	var muzzle := player.global_position + Vector3(0, 1.5, 0)
	game.fire(muzzle, (lamp.bulb_position() - muzzle).normalized())
	check(game.pellets == pellets_before - 1, "firing uses a pellet")
	check(not lamp.on and game.stats["lights_out"] == 1, "a pellet shatters the lamp it hits")
	check(game.visibility_at(under) < bright - 0.3, "a shattered lamp leaves its spot dark")
	if game.cameras.size() > 0:
		var cam: SecurityCamera = game.cameras[0]
		cam.disabled = false
		var head: Vector3 = cam.global_position + Vector3(0, SecurityCamera.MOUNT, 0)
		var below := level.nearest_walkable(level.world_to_cell(cam.global_position))
		player.global_position = level.cell_to_world(below) + Vector3(0.6, 0, 0.6)
		await _physics()
		game.pellets = 3
		game.fire(player.global_position + Vector3(0, 1.5, 0), (head - player.global_position - Vector3(0, 1.5, 0)).normalized())
		check(cam.disabled, "a pellet knocks out a security camera")

	# --- a camera that sees you raises the alarm --------------------------------
	if game.cameras.size() > 1:
		var cam2: SecurityCamera = game.cameras[1]
		cam2.disabled = false
		cam2.awareness = 0.0
		var eye: Vector3 = cam2.global_position + Vector3(0, SecurityCamera.MOUNT, 0)
		var forward := -Basis(Vector3.UP, cam2.base_yaw).z
		var spot := level.nearest_walkable(level.world_to_cell(cam2.global_position + forward * 4.0))
		player.global_position = level.cell_to_world(spot)
		player.set_crouched(false)
		player.visibility = 1.0
		var a_before: int = game.stats["alarms"]
		for _i in 300:
			cam2.tick(STEP)
			if game.stats["alarms"] > a_before:
				break
		check(game.stats["alarms"] > a_before, "a camera that keeps you in view raises the alarm")

	# --- doors and locks -------------------------------------------------------
	var locked: Door = null
	for d in level.doors.values():
		if d.locked:
			locked = d
	if locked:
		player.global_position = locked.global_position + Vector3(0.0, 0, 1.0)
		act = game.interaction()
		check(act.get("kind") == "lockpick", "a locked door offers a lockpick")
		game.perform(act)
		check(locked.is_open and not locked.locked, "picking the lock opens the door")

	# --- objectives, extraction, rating, save ----------------------------------
	_calm_everyone()
	game.stats["alarms"] = 0
	game.stats["spotted"] = 0
	game.stats["bodies_found"] = 0
	game.stats["takedowns"] = 0
	var exit: Dictionary = {}
	for o in game.objectives:
		if str(o.get("type")) == "extract":
			exit = o
	player.global_position = level.cell_to_world(Vector2i(int(exit["cell"][0]), int(exit["cell"][1])))
	game.tick(STEP)
	check(game.state == game.State.PLAYING, "the exit does nothing until the required objectives are done")
	for o in game.objectives:
		if str(o.get("type")) in ["hack", "collect"] and not o.get("optional", false):
			player.global_position = level.cell_to_world(Vector2i(int(o["cell"][0]), int(o["cell"][1]))) + Vector3(0.8, 0, 0)
			act = game.interaction()
			check(act.get("kind") in ["hack", "collect"], "objective %s can be used" % o["id"])
			game.perform(act)
			check(o["done"], "objective %s completes" % o["id"])
	player.global_position = level.cell_to_world(Vector2i(int(exit["cell"][0]), int(exit["cell"][1])))
	game.tick(STEP)
	check(game.state == game.State.COMPLETE, "reaching the exit with the work done completes the mission")
	check(game.rating() == "GHOST", "a mission with no alarms, bodies or takedowns rates GHOST (got %s)" % game.rating())
	check(game.unlocked >= 2, "completing mission 1 unlocks mission 2")
	var cfg := ConfigFile.new()
	check(cfg.load(game.SAVE_PATH) == OK and int(cfg.get_value("progress", "unlocked", 0)) >= 2, "progress is saved to disk")

	# --- both ways to fail ------------------------------------------------------
	game.choose_mission(0)
	game.begin()
	await _physics()
	for _i in game.max_alarms + 1:
		game.raise_alarm(game, game.player.global_position)
	check(game.state == game.State.FAILED, "too many alarms fails the mission")
	game.choose_mission(0)
	game.begin()
	await _physics()
	game.player.hurt(1000.0)
	game.tick(STEP)
	check(game.state == game.State.FAILED, "losing all health fails the mission")

	# --- a knockout objective marks its target and completes on the takedown ---
	for i in game.missions.size():
		for o in game.missions[i]["objectives"]:
			if str(o.get("type")) != "knockout":
				continue
			game.choose_mission(i)
			game.begin()
			_freeze()
			await _physics()
			var target: Guard = null
			for g in game.guards:
				if g.guard_name == str(o["target"]):
					target = g
			check(target != null, "knockout target %s exists in mission %d" % [o["target"], i + 1])
			if target:
				check(target.is_target and target.bubble.text == "TARGET", "the knockout target is marked TARGET")
				target.take_down()
				game.tick(STEP)
				check(game.objective(str(o["id"]))["done"], "taking down %s completes \"%s\"" % [o["target"], o["id"]])

	# --- every mission builds and runs a few real frames ------------------------
	for i in game.missions.size():
		game.choose_mission(i)
		game.begin()
		game.set_physics_process(true)
		for _f in 30:
			await physics_frame
		game.set_physics_process(false)
		check(game.state == game.State.PLAYING, "mission %d runs for half a second without ending" % (i + 1))
	game.pause()
	check(game.state == game.State.PAUSED, "the game pauses")
	game.resume()
	game.set_night_vision(true)
	check(game.nv_on, "night vision turns on")
	game.set_night_vision(false)


# ------------------------------------------------------------------ 3. story
func _check_catalogue() -> void:
	var f := FileAccess.open("res://story/catalogue.json", FileAccess.READ)
	check(f != null, "story/catalogue.json exists")
	if f == null:
		return
	var cat: Dictionary = JSON.parse_string(f.get_as_text())
	var stages: Array = cat.get("stages", {}).keys()
	for s in stages:
		check(s == "mission" or Stages.has(s), "the catalogue's stage %s is one the engine builds" % s)
	for s in Stages.STAGES:
		check(stages.has(s), "the engine's stage %s is in the catalogue" % s)
	var looks: Array = cat.get("looks", {}).keys()
	looks.sort()
	var dressed: Array = Characters.looks()
	dressed.sort()
	check(looks == dressed, "the catalogue's looks are exactly the avatars in the manifest")
	var acts: Array = cat.get("actions", [])
	var played: Array = Characters.actions()
	for a in acts:
		check(played.has(a), "the catalogue's action %s is one a person can play" % a)


func _scenes_check(scenes: Array, where: String, cat_people: Dictionary) -> int:
	var beats := 0
	for i in scenes.size():
		var scene: Dictionary = scenes[i]
		var stage := str(scene.get("stage", ""))
		check(stage == "mission" or Stages.has(stage), "%s scene %d: stage %s is built" % [where, i + 1, stage])
		for name in scene.get("cast", []):
			check(cat_people.has(name), "%s scene %d: %s is one of the people" % [where, i + 1, name])
		for b in scene.get("beats", []):
			beats += 1
			b.erase("_played")
			check(Characters.actions().has(str(b.get("do", "idle"))), "%s scene %d: action %s can be played" % [where, i + 1, b.get("do")])
			var who := str(b.get("who", ""))
			check(who in ["caption", "choice"] or cat_people.has(who), "%s scene %d: %s speaks but is not one of the people" % [where, i + 1, who])
			if who != "caption" and who != "choice" and not bool(b.get("radio", false)) and b.get("line") != null:
				check(scene.get("cast", []).has(who), "%s scene %d: %s speaks on screen but is not in the scene's cast" % [where, i + 1, who])
	return beats


func _check_story() -> void:
	if game.story.is_empty():
		check(false, "the template ships a story.json")
		return
	var cast: Dictionary = game.cutscene.people
	check(cast.has(str(game.story["protagonist"]["name"])), "the protagonist is one of the people")
	for name in cast:
		check(Characters.looks().has(str(cast[name].get("look", ""))), "%s has a look the engine can dress" % name)
	var told: Array = game.story.get("missions", [])
	check(told.size() == game.missions.size(), "story.json tells as many missions as the campaign plays (%d, %d)" % [told.size(), game.missions.size()])
	# Play the whole story through twice, as fast as the director goes: once
	# taking every first answer and once every second. Every condition in a
	# story is one flag, and every choice sets one of two, so between them the
	# two runs play every beat there is.
	game.cutscene.instant = true
	game.cutscene.blocked_shots.clear()
	var all_scenes: Array = []         # [where, scenes] in play order
	all_scenes.append(["prologue", game.story.get("prologue", [])])
	for i in game.missions.size():
		all_scenes.append(["mission %d intro" % (i + 1), game.scenes_for(i, "intro")])
		for o in game.missions[i].get("objectives", []):
			if str(o.get("type")) in ["talk", "drive"] and not (o.get("scenes", []) as Array).is_empty():
				all_scenes.append(["mission %d %s %s" % [i + 1, o.get("type"), o.get("id")], o.get("scenes", [])])
		all_scenes.append(["mission %d outro" % (i + 1), game.scenes_for(i, "outro")])
	all_scenes.append(["epilogue", game.story.get("epilogue", [])])
	var settable := {}
	for entry in all_scenes:
		_scenes_check(entry[1], entry[0], cast)
		for scene in entry[1]:
			for b in scene.get("beats", []):
				if str(b.get("who", "")) == "choice":
					check((b.get("options", []) as Array).size() >= 2, "%s: a choice offers at least two answers" % entry[0])
					for opt in b.get("options", []):
						if str(opt.get("set", "")) != "":
							settable[str(opt["set"])] = true
	for pick in [0, 1]:
		game.flags.clear()
		game.cutscene.choice_pick = pick
		var mi := -1
		for entry in all_scenes:
			var where: String = entry[0]
			if where.begins_with("mission "):
				var n := int(where.split(" ")[1]) - 1
				if n != mi:
					mi = n
					game.load_mission(game.missions[mi])
			game.cutscene.play(entry[1])
			check(not game.cutscene.playing(), "%s plays to the end" % where)
		await process_frame
	var missed: Array = []
	for entry in all_scenes:
		for si in (entry[1] as Array).size():
			var scene: Dictionary = entry[1][si]
			for bi in (scene.get("beats", []) as Array).size():
				var b: Dictionary = scene["beats"][bi]
				if not b.get("_played", false):
					missed.append("%s scene %d beat %d" % [entry[0], si + 1, bi + 1])
				for cond in ([b.get("if")] if b.get("if") is String else b.get("if", [])) + ([scene.get("if")] if scene.get("if") is String else scene.get("if", [])):
					var flag := str(cond).trim_prefix("!")
					check(settable.has(flag), "%s: the condition \"%s\" is a flag some choice sets" % [entry[0], flag])
	check(missed.is_empty(), "every beat is played in one of the two runs (%d never: %s)" % [missed.size(), ", ".join(missed.slice(0, 5))])
	check(game.cutscene.choices_seen > 0 or settable.is_empty(), "the choices were asked")
	# Voices: if the recordings exist, every line has one.
	if not game.cutscene.voices.is_empty():
		var lines := 0
		var voiced := 0
		for entry in all_scenes:
			for scene in entry[1]:
				for b in scene.get("beats", []):
					var who := str(b.get("who", ""))
					if b.get("line") != null and who not in ["caption", "choice"]:
						lines += 1
						voiced += 1 if game.cutscene.voices.has(Cutscene.voice_key(who, str(b["line"]))) else 0
		check(voiced == lines, "every spoken line has a recording (%d of %d)" % [voiced, lines])
	game.flags.clear()
	# Every shot of every beat was framed: nobody stands between the lens and the face.
	check(game.cutscene.blocked_shots.is_empty(), "every cutscene shot has a clear line to the face (%d blocked: %s)" % [game.cutscene.blocked_shots.size(), ", ".join(game.cutscene.blocked_shots.slice(0, 6))])
	game.cutscene.instant = false
	# The campaign's flow with cutscenes off: title, a new game, chapter one.
	game.show_menu()
	check(game.state == game.State.MENU, "the game opens on the title screen")
	game.new_game()
	check(game.state == game.State.BRIEFING and game.mission_index == 0, "a new game starts at chapter one")


func _check_new_rules() -> void:
	# --- a checkpoint is taken at each objective, and a retry starts there ------
	game.choose_mission(0)
	game.begin()
	_freeze()
	await _physics()
	var first: Dictionary = {}
	for o in game.objectives:
		if str(o.get("type")) in ["hack", "collect"]:
			first = o
			break
	if not first.is_empty():
		game.finish_objective(first)
		check(game.has_checkpoint(), "finishing an objective takes a checkpoint")
		game.fail("test")
		game.retry_checkpoint()
		check(game.state == game.State.PLAYING and game.objective(str(first["id"]))["done"], "retrying from a checkpoint keeps the objective done")
	# --- the tail and the escape clock ------------------------------------------
	for i in game.missions.size():
		var m: Dictionary = game.missions[i]
		for o in m["objectives"]:
			if str(o.get("type")) != "tail":
				continue
			game.choose_mission(i)
			game.begin()
			_freeze()
			await _physics()
			var target: Guard = null
			for g in game.guards:
				if g.guard_name == str(o["target"]):
					target = g
			check(target != null and target.passive, "the tail target %s is a civilian" % o["target"])
			check(target != null and not target.can_be_taken_down(game.player), "a civilian cannot be taken down")
			game.player.global_position = target.global_position + Vector3(4, 0, 0)
			game.tick(STEP)
			check(game.state == game.State.PLAYING, "keeping close to the target keeps the tail going")
			game.player.global_position = target.global_position + Vector3(60, 0, 60)
			for _f in 600:
				game.tick(STEP)
			check(game.state == game.State.FAILED, "losing the target fails the tail")
			game.choose_mission(i)
			game.begin()
			_freeze()
			for g in game.guards:
				if g.guard_name == str(o["target"]):
					g.arrived = true
			game.player.global_position = game.guards[0].global_position + Vector3(2, 0, 0)
			game.tick(STEP)
			check(game.objective(str(o["id"]))["done"], "the target arriving completes the tail")
			game.choose_mission(i)
			game.begin()
			for g in game.guards:
				if g.guard_name == str(o["target"]):
					game.tail_noticed(g)
			check(game.state == game.State.FAILED, "being seen by the target fails the tail")
		if float(m.get("rules", {}).get("escape_seconds", -1)) > 0.0 and not m.get("rules", {}).has("escape_after"):
			game.choose_mission(i)
			game.begin()
			_freeze()
			check(game.escape_left > 0.0, "an escape mission starts its clock")
			var searching := 0
			for g in game.guards:
				searching += 1 if g.state == Guard.State.SEARCH else 0
			check(searching > 0, "an escape mission starts with the guards already searching")
			game.tick(game.escape_left + 1.0)
			check(game.state == game.State.FAILED, "running out of time fails an escape")


## Conversations, chases, fights, a sinking ship, and choices that stick.
func _check_more_rules() -> void:
	game.intro_enabled = false
	for i in game.missions.size():
		var m: Dictionary = game.missions[i]
		var rules: Dictionary = m.get("rules", {})
		for o in m["objectives"]:
			match str(o.get("type")):
				"talk":
					game.choose_mission(i)
					game.begin()
					_freeze()
					var live: Dictionary = game.objective(str(o["id"]))
					var npc = live.get("npc")
					check(npc != null and (npc as Guard).passive, "%s: %s stands waiting to talk, and never hunts" % [m["id"], o.get("who")])
					for need in live.get("requires", []):
						game.finish_objective(game.objective(str(need)))
					game.perform({"kind": "talk", "target": live})
					check(live["done"], "%s: talking to %s completes the conversation" % [m["id"], o.get("who")])
				"chase":
					game.choose_mission(i)
					game.begin()
					_freeze()
					var runner: Guard = null
					for g in game.guards:
						if g.guard_name == str(o["target"]):
							runner = g
					check(runner != null and runner.runner and runner.passive, "%s: the chase target runs and never shoots" % m["id"])
					for _f in 30:
						runner.tick(STEP)
					check(runner.velocity.length() > 3.5, "%s: the chase target runs flat out (%.1f m/s)" % [m["id"], runner.velocity.length()])
					if str(o.get("until", "")) == "arrive":
						# no catching him on foot: stay with him to his car
						game.player.global_position = runner.global_position + Vector3(1.0, 0, 0)
						game.tick(STEP)
						check(not game.objective(str(o["id"]))["done"] and game.state == game.State.PLAYING, "%s: on his heels, the chase goes on" % m["id"])
						runner.arrived = true
						game.tick(STEP)
						check(game.objective(str(o["id"]))["done"], "%s: staying with him to his car finishes the chase" % m["id"])
						game.choose_mission(i)
						game.begin()
						_freeze()
						for g in game.guards:
							if g.guard_name == str(o["target"]):
								g.global_position = game.player.global_position + Vector3(60, 0, 0)
						game.tick(STEP)
						check(game.state == game.State.FAILED, "%s: losing him in the lanes fails the chase" % m["id"])
						continue
					game.player.global_position = runner.global_position + Vector3(1.0, 0, 0)
					game.tick(STEP)
					check(game.objective(str(o["id"]))["done"] and game.state == game.State.COMPLETE, "%s: catching him ends the chapter" % m["id"])
					game.choose_mission(i)
					game.begin()
					_freeze()
					for g in game.guards:
						if g.guard_name == str(o["target"]):
							g.arrived = true
					game.player.global_position = game.level.cell_to_world(game.level.player_start)
					game.tick(STEP)
					check(game.state == game.State.FAILED, "%s: letting him reach the car fails the chase" % m["id"])
		for o in m["objectives"]:
			if str(o.get("type")) == "drive":
				await _check_drive(i, o)
		if bool(rules.get("combat", false)):
			game.choose_mission(i)
			game.begin()
			_freeze()
			for _a in 6:
				game.raise_alarm(game.player, game.player.global_position)
			check(game.state == game.State.PLAYING, "%s: in a fight, alarms do not end the chapter" % m["id"])
			var g: Guard = null
			for candidate in game.guards:
				if not candidate.passive:
					g = candidate
					break
			if g:
				g.wound(game.SIDEARM_BODY, game.player.global_position)
				check(not g.knocked_out(), "%s: one round in the body does not put a man down" % m["id"])
				g.wound(game.SIDEARM_BODY, game.player.global_position)
				check(g.knocked_out(), "%s: two do" % m["id"])
			var h: Guard = null
			for candidate in game.guards:
				if not candidate.passive and not candidate.knocked_out():
					h = candidate
					break
			if h:
				h.strike()
				check(h.stunned > 0.0 and not h.knocked_out(), "%s: a blow staggers him" % m["id"])
				h.strike()
				check(h.knocked_out(), "%s: a second blow while he reels puts him down" % m["id"])
			if game.rounds > 0:
				var before: int = game.rounds
				game.weapon = "sidearm"
				game.fire(game.player.global_position + Vector3(0, 1.5, 0), Vector3(0, 0, -1))
				check(game.rounds == before - 1, "%s: the sidearm uses a round" % m["id"])
			game.player.health = 0.0
			game.tick(STEP)
			check(game.state == game.State.FAILED, "%s: losing the fight ends it" % m["id"])
		if rules.has("escape_after"):
			game.choose_mission(i)
			game.begin()
			_freeze()
			check(game.escape_left < 0.0, "%s: the ship holds until you free him" % m["id"])
			game.finish_objective(game.objective(str(rules["escape_after"])))
			check(game.escape_left > 0.0, "%s: freeing him starts the clock" % m["id"])
			var total: float = game.escape_left
			game.tick(total * 0.5)
			check(game.player.list_roll > 0.02, "%s: halfway through, the deck lists (%.1f deg)" % [m["id"], rad_to_deg(game.player.list_roll)])
			game.tick(total)
			check(game.state == game.State.FAILED, "%s: too slow, and she takes you down with her" % m["id"])
	# choices are saved with the game
	game.flags.clear()
	game.flags["voss_taken"] = true
	game._save()
	game.flags.clear()
	game._load_save()
	check(game.flags.get("voss_taken", false), "a choice made is still made after the game is reloaded")
	game.flags.clear()
	game._save()


## The road: the drive starts when the lanes are done, both cars sit on the
## road and the one ahead drives itself down it; three hard hits finish it,
## and falling too far behind or letting it reach the end fails it.
func _check_drive(i: int, o: Dictionary) -> void:
	var id := str(game.missions[i]["id"])
	game.choose_mission(i)
	game.begin()
	_freeze()
	for other in game.objectives:
		if other["id"] != o["id"]:
			other["done"] = true
	game.tick(STEP)
	check(game.drive != null, "%s: with the lanes done, the chapter takes to the road" % id)
	if game.drive == null:
		return
	check(not game.level.visible and not game.player.visible, "%s: the streets and the man on foot are put away" % id)
	var road: DriveSet = game.drive
	check(road.length > 800.0, "%s: the road is long enough to chase on (%.0f m)" % [id, road.length])
	var start: float = road.target_car.road_offset()
	for _f in 120:
		await physics_frame
	var moved: float = road.target_car.road_offset() - start
	check(moved > 10.0, "%s: his car drives itself down the road (%.0f m in 2 s)" % [id, moved])
	check(road.target_car.global_position.y > -0.5 and road.player_car.global_position.y > -0.5, "%s: both cars stay on the road" % id)
	check(absf(road.player_car.global_basis.y.dot(Vector3.UP)) > 0.9, "%s: your car sits on its wheels" % id)
	# left alone for ten more seconds he gets past the first parked cars and
	# the first bends: nothing parked in his lane, nothing he sticks on
	game.drive_far = -1000.0
	for _f in 600:
		await physics_frame
	var far: float = road.target_car.road_offset() - start
	check(far > 140.0, "%s: in twelve seconds he is well down the road (%.0f m)" % [id, far])
	check(road.target_car.global_position.y > -0.5, "%s: and still on it" % id)
	for _h in int(o.get("hits", 3)):
		game._on_car_struck(road.target_car, 9.0)
	check(game.drive_down > 0.0, "%s: three hard hits put him into a spin" % id)
	game.tick(3.0)
	check(game.objective(str(o["id"]))["done"] and game.state == game.State.COMPLETE, "%s: and that ends the chapter" % id)
	# falling behind
	game.choose_mission(i)
	game.begin()
	_freeze()
	for other in game.objectives:
		if other["id"] != o["id"]:
			other["done"] = true
	game.tick(STEP)
	game.drive.target_car.global_position = game.drive.global_transform * game.drive.point(game.drive.length * 0.6, 2.0, 0.2)
	for _t in 8:
		game.tick(1.0)
	check(game.state == game.State.FAILED, "%s: falling too far behind loses him" % id)
	# getting away
	game.choose_mission(i)
	game.begin()
	_freeze()
	for other in game.objectives:
		if other["id"] != o["id"]:
			other["done"] = true
	game.tick(STEP)
	game.drive.player_car.global_position = game.drive.global_transform * game.drive.point(game.drive.length - 30.0, 2.0, 0.2)
	game.drive.target_car.global_position = game.drive.global_transform * game.drive.point(game.drive.length - 20.0, 2.0, 0.2)
	game.tick(STEP)
	check(game.state == game.State.FAILED, "%s: letting him reach the harbour road loses him" % id)


func _darkest_cell() -> Vector2i:
	var best := Vector2i(-1, -1)
	var best_v := INF
	var level: Level = game.level
	for r in level.rows.size():
		for c in level.cols:
			var at := Vector2i(c, r)
			if not level.walkable(at):
				continue
			var v: float = game.visibility_at(level.cell_to_world(at) + Vector3(0, 1.1, 0))
			if v < best_v:
				best_v = v
				best = at
	return best


func _cell_near_with_sight(target: Vector2i, distance: int) -> Vector2i:
	var level: Level = game.level
	var eye_to := level.cell_to_world(target) + Vector3(0, 1.4, 0)
	for d in range(distance, 1, -1):
		for off in [Vector2i(d, 0), Vector2i(-d, 0), Vector2i(0, d), Vector2i(0, -d)]:
			var c: Vector2i = target + off
			if not level.walkable(c):
				continue
			var from := level.cell_to_world(c) + Vector3(0, 1.6, 0)
			var q := PhysicsRayQueryParameters3D.create(from, eye_to, Level.WORLD_LAYER)
			if game.get_world_3d().direct_space_state.intersect_ray(q).is_empty():
				return c
	return Vector2i(-1, -1)
