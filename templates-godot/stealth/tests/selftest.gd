extends SceneTree
## Quovel -- headless self-test for the stealth template.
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
	game.set_physics_process(false)
	_check_missions()
	await _check_rules()
	for error in catcher.errors:
		failures.append("engine error: " + error)
	if failures.is_empty():
		print("quovel selftest: PASS (%d missions)" % game.missions.size())
	else:
		for failure in failures:
			printerr("quovel selftest: FAIL -- ", failure)
	quit(0 if failures.is_empty() else 1)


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
		for o in m["objectives"]:
			check(["hack", "collect", "extract", "knockout"].has(str(o.get("type"))), "%s: objective %s has a known type" % [id, o.get("id")])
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
		check(extracts == 1, "%s: exactly one extraction objective" % id)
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
