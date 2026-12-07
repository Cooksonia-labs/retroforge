extends Node3D
## Quovel -- Godot template: stealth.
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
## P or Esc pause.

enum State { MENU, BRIEFING, PLAYING, PAUSED, FAILED, COMPLETE }

const SAVE_PATH := "user://quovel_stealth.cfg"
const CAMPAIGN_PATH := "res://missions/campaign.json"
const REACH := 1.8
const LOCKPICK_TIME := 2.2
const HACK_TIME := 3.0
const NV_DRAIN := 7.0
const NV_RECHARGE := 3.0
const PELLET_RANGE := 45.0

var state: State = State.MENU
var campaign := {}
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
var environment: Environment

var stats := {}
var pellets := 0
var noisemakers := 0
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
	_load_campaign()
	_load_save()
	print("quovel: ready")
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
	return state == State.PLAYING


# ------------------------------------------------------------------ campaign
func _load_campaign() -> void:
	campaign = _read_json(CAMPAIGN_PATH)
	missions.clear()
	for file in campaign.get("missions", []):
		var m := _read_json("res://missions/" + str(file))
		if not m.is_empty():
			missions.append(m)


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


func _load_save() -> void:
	var cfg := ConfigFile.new()
	if cfg.load(SAVE_PATH) != OK:
		return
	unlocked = int(cfg.get_value("progress", "unlocked", 1))
	best = cfg.get_value("progress", "best", {})


func _save() -> void:
	var cfg := ConfigFile.new()
	cfg.set_value("progress", "unlocked", unlocked)
	cfg.set_value("progress", "best", best)
	cfg.save(SAVE_PATH)


# ------------------------------------------------------------------ screens
func show_menu() -> void:
	state = State.MENU
	Input.mouse_mode = Input.MOUSE_MODE_VISIBLE
	hud.show_menu(campaign, missions, unlocked, best)


func choose_mission(index: int) -> void:
	mission_index = clampi(index, 0, missions.size() - 1)
	load_mission(missions[mission_index])
	state = State.BRIEFING
	hud.show_briefing(mission, objectives)


func begin() -> void:
	state = State.PLAYING
	hud.hide_overlay()
	Input.mouse_mode = Input.MOUSE_MODE_CAPTURED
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
	choose_mission(mission_index)


func next_mission() -> void:
	if mission_index + 1 < missions.size():
		choose_mission(mission_index + 1)
	else:
		show_menu()


# ------------------------------------------------------------------ building a mission
func load_mission(data: Dictionary) -> void:
	if world:
		world.queue_free()
		remove_child(world)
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
	var rules: Dictionary = data.get("rules", {})
	max_alarms = int(rules.get("max_alarms", 3))
	_ambient = float(data.get("ambient", 0.06))
	_moon = float(data.get("moonlight", 0.14))
	stats = {"time": 0.0, "alarms": 0, "takedowns": 0, "bodies_found": 0, "lights_out": 0, "spotted": 0, "pellets_used": 0}

	world = Node3D.new()
	world.name = "World"
	add_child(world)
	level = Level.new()
	world.add_child(level)
	level.build(data)
	_build_environment(data)

	for l in data.get("lights", []):
		var light := StealthLight.new()
		light.setup(l)
		light.position = level.cell_to_world(_cell(l["cell"]))
		light.shattered.connect(_on_light_shattered)
		world.add_child(light)
		lights.append(light)

	for g in data.get("guards", []):
		var guard := Guard.new()
		guard.game = self
		guard.setup(g, level)
		world.add_child(guard)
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

	for p in data.get("pickups", []):
		var pick: Dictionary = p.duplicate(true)
		pick["node"] = _pickup_marker(pick)
		pickups.append(pick)

	player = Player.new()
	player.game = self
	player.position = level.cell_to_world(level.player_start)
	player.yaw = deg_to_rad(float(data.get("start_facing", 0.0)))
	world.add_child(player)
	hud.bind_player(player)


func _cell(v) -> Vector2i:
	return Vector2i(int(v[0]), int(v[1]))


func _build_environment(data: Dictionary) -> void:
	environment = Environment.new()
	environment.background_mode = Environment.BG_COLOR
	environment.background_color = Color(str(data.get("sky", "#05080e")))
	environment.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	environment.ambient_light_color = Color("#2a3954")
	environment.ambient_light_energy = 0.3
	environment.tonemap_mode = Environment.TONE_MAPPER_FILMIC
	environment.tonemap_exposure = 1.1
	environment.glow_enabled = true
	environment.glow_intensity = 0.8
	environment.glow_bloom = 0.08
	environment.fog_enabled = true
	environment.fog_light_color = Color("#0b1220")
	environment.fog_density = 0.006
	environment.ssao_enabled = true
	environment.ssao_intensity = 2.5
	# Forward+ only (the browser renderer ignores it): lamp light hangs in the
	# air as shafts and haloes.
	environment.volumetric_fog_enabled = true
	environment.volumetric_fog_density = 0.011
	environment.volumetric_fog_albedo = Color("#9aa7bd")
	environment.volumetric_fog_length = 48.0
	var we := WorldEnvironment.new()
	we.environment = environment
	world.add_child(we)
	var moon := DirectionalLight3D.new()
	moon.light_color = Color("#9fb6ff")
	moon.light_energy = 0.28
	moon.shadow_enabled = true
	moon.rotation_degrees = Vector3(-52, 35, 0)
	world.add_child(moon)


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
	if state != State.PLAYING:
		return
	tick(delta)


## One frame of the rules (everything except the player's and guards' own
## movement). Separate so the self-test can drive it.
func tick(delta: float) -> void:
	stats["time"] += delta
	player.visibility = player_visibility()
	_night_vision(delta)
	_pickups()
	_check_extract()
	_interact(delta)
	if player.health <= 0.0:
		fail("You were taken down.")
	hud.update_play(delta)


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


func fail(reason: String) -> void:
	if state != State.PLAYING:
		return
	state = State.FAILED
	Input.mouse_mode = Input.MOUSE_MODE_VISIBLE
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
	if str(o.get("type")) == "extract":
		complete()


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
		if str(line.get("at", "")) == trigger and not _radio_fired.has(line):
			_radio_fired[line] = true
			hud.radio(str(line.get("from", "Handler")), str(line.get("text", "")))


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
			finish_objective(act["target"])
		"lockpick":
			var door: Door = act["target"]
			door.locked = false
			door.open()
			hud.toast("LOCK PICKED", Color("#3ddc84"))
		"door":
			var door: Door = act["target"]
			if door.is_open:
				door.close()
			else:
				door.open()


# ------------------------------------------------------------------ gadgets
func fire_from_camera() -> void:
	var cam := player.camera
	var from := cam.global_position
	var dir := -cam.global_basis.z
	fire(from, dir)


## Fires a pellet. Shatters a lamp or knocks out a camera; anywhere else it is
## just a small noise where it lands.
func fire(from: Vector3, dir: Vector3) -> void:
	if pellets <= 0:
		hud.toast("NO PELLETS", Color("#8a8f98"))
		return
	pellets -= 1
	stats["pellets_used"] += 1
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
	if environment:
		environment.ambient_light_energy = 3.2 if on else 0.3
		environment.ambient_light_color = Color("#7CFF6B") if on else Color("#2a3954")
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
