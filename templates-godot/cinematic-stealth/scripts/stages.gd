class_name Stages
extends RefCounted
## The places the story is told in. Each stage in story/catalogue.json is
## built here from the Sets kit, and comes back with MARKS -- where people
## stand or sit, and which way they face -- and a WIDE shot, so the cutscene
## director (cutscene.gd) can stage any scene a story writes without anyone
## placing a camera by hand.
##
##   var stage := Stages.build("apartment", "rain")
##   stage.root      the Node3D to add to the tree
##   stage.marks     [{pos, yaw, seat}] in the order people are placed
##   stage.wide      [camera position, look target]
##   stage.interior  true for rooms (no rain on the lens, little sky)
##
## "mission" is not here: the game stages those scenes in the mission's own
## level, around the player's start.

const STAGES := ["dock", "apartment", "safehouse", "office", "rooftop", "cemetery", "pier", "corridor", "crane",
	"oldtown", "market", "cafe", "ship_deck", "ship_hold", "train", "mountain", "villa", "visiting", "ferry"]
## The places away from the harbour city: a southern sky unless the weather says otherwise.
const SOUTH := ["oldtown", "market", "cafe", "villa"]


static func has(stage: String) -> bool:
	return stage in STAGES


## The sky a stage gets for a scene's weather.
static func sky_for(weather: String, stage: String) -> String:
	if weather == "dawn":
		return "dawn"
	if weather == "dusk":
		return "dusk"
	if weather == "snow" or stage == "mountain":
		return "snow" if weather != "clear" else "warm_night"
	if stage == "cemetery":
		return "day"
	if stage in ["ship_deck", "ship_hold"]:
		return "sea_storm" if weather in ["storm", "rain"] else "warm_night"
	if stage in SOUTH and weather == "clear":
		return "warm_night"
	return "storm" if weather == "storm" else "night"


static func build(stage: String, weather: String) -> Dictionary:
	var root := Node3D.new()
	root.name = "Stage_" + stage
	var kind := sky_for(weather, stage)
	var out := {"root": root, "marks": [], "wide": [Vector3(0, 1.6, 4), Vector3(0, 1.2, 0)], "interior": false, "kind": kind}
	match stage:
		"apartment": _apartment(root, out)
		"safehouse": _safehouse(root, out)
		"office": _office(root, out)
		"rooftop": _rooftop(root, out)
		"cemetery": _cemetery(root, out)
		"pier": _pier(root, out)
		"corridor": _corridor(root, out)
		"crane": _crane(root, out)
		"oldtown": _oldtown(root, out)
		"market": _market(root, out)
		"cafe": _cafe(root, out)
		"ship_deck": _ship_deck(root, out)
		"ship_hold": _ship_hold(root, out)
		"train": _train(root, out)
		"mountain": _mountain(root, out)
		"villa": _villa(root, out)
		"visiting": _visiting(root, out)
		"ferry": _ferry(root, out)
		_: _dock(root, out)
	var fog := 0.012 if out["interior"] else (0.03 if kind == "day" else 0.026)
	if kind in ["warm_night", "dusk"] and not out["interior"]:
		fog = 0.006                 # dry southern air: the lights carry
	elif kind == "snow":
		fog = 0.018
	Sets.environment(root, kind, out["interior"], fog)
	Sets.sun(root, kind)
	var wet := weather in ["rain", "storm"]
	if wet and not out["interior"]:
		Sets.rain(root, Vector3(0, 10, 0), Vector3(12, 0.5, 10), 6000 if weather == "rain" else 8000, weather == "storm")
	if (weather == "snow" or stage == "mountain") and not out["interior"] and weather != "clear":
		Sets.snowfall(root, Vector3(0, 8, 0), Vector3(12, 0.5, 10))
	out["wet"] = 0.7 if wet and not out["interior"] else 0.0
	return out


static func _mark(out: Dictionary, pos: Vector3, yaw := INF, seat := false) -> void:
	out["marks"].append({"pos": pos, "yaw": yaw, "seat": seat})


# ------------------------------------------------------------------ exteriors
static func _dock(root: Node3D, out: Dictionary) -> void:
	Sets.plane(root, Vector2(70, 70), Vector3.ZERO, Sets.asphalt())
	var brick := Sets.brick()
	var z := -6.0
	Sets.box(root, Vector3(30, 9.0, 0.5), Vector3(0, 4.5 + 1.2, z - 0.25), brick)
	Sets.box(root, Vector3(30, 1.2, 1.9), Vector3(0, 0.6, z + 0.95), Sets.concrete(0.32, 0.7, Vector2(1.08, 1.21)))
	Sets.box(root, Vector3(3.6, 3.8, 0.08), Vector3(-3.0, 3.1, z - 0.2), Sets.roller_door())
	Sets.box(root, Vector3(3.6, 3.8, 0.08), Vector3(3.0, 3.1, z - 0.2), Sets.roller_door(Color(0.3, 0.27, 0.2)))
	Sets.lamp(root, Vector3(-3.0, 5.4, z + 0.3), Color(1.0, 0.56, 0.22), 16.0)
	Sets.lamp(root, Vector3(5.5, 5.4, z + 0.3), Color(1.0, 0.56, 0.22), 10.0)
	Sets.pallets(root, Vector3(-4.6, 0, -2.6), 5, 8.0)
	Sets.box(root, Vector3(0.9, 0.9, 0.9), Vector3(-6.0, 0.45, -3.4), Sets.wood(Color(0.22, 0.17, 0.11), true), 12.0)
	Sets.box(root, Vector3(2.0, 1.25, 1.1), Vector3(4.2, 0.62, -3.0), Sets.paint(Color(0.07, 0.16, 0.1), 0.7, 0.4, 0.7, {"ribs": 2.5}), -8.0)
	var pole := Sets.paint(Color(0.1, 0.11, 0.1), 0.8, 0.4, 0.5)
	Sets.cyl(root, 0.09, 7.0, Vector3(-7.5, 3.5, 3.0), pole)
	Sets.lamp(root, Vector3(-6.8, 6.85, 3.0), Color(0.82, 0.9, 1.0), 12.0, 62.0, 14.0, -90.0)
	Sets.skyline(root, Vector3.ZERO, 40.0)
	_mark(out, Vector3(-1.2, 0, -0.6))
	_mark(out, Vector3(0.6, 0, 0.4))
	_mark(out, Vector3(-2.4, 0, 0.6))
	_mark(out, Vector3(1.8, 0, -0.8))
	out["wide"] = [Vector3(4.5, 1.7, 5.0), Vector3(-0.8, 1.4, -1.5)]


static func _rooftop(root: Node3D, out: Dictionary) -> void:
	var roof := Sets.concrete(0.24, 0.8)
	Sets.box(root, Vector3(18, 0.4, 18), Vector3(0, -0.2, 0), roof)
	for side in [[Vector3(18, 1.1, 0.3), Vector3(0, 0.55, -9)], [Vector3(18, 1.1, 0.3), Vector3(0, 0.55, 9)],
			[Vector3(0.3, 1.1, 18), Vector3(-9, 0.55, 0)], [Vector3(0.3, 1.1, 18), Vector3(9, 0.55, 0)]]:
		Sets.box(root, side[0], side[1], Sets.concrete(0.3, 0.8))
	var steel := Sets.paint(Color(0.32, 0.33, 0.32), 0.7, 0.45, 0.5)
	Sets.box(root, Vector3(2.4, 1.6, 1.6), Vector3(4.5, 0.8, 3.5), steel)
	Sets.box(root, Vector3(1.6, 1.2, 1.2), Vector3(5.8, 0.6, 1.2), steel)
	Sets.cyl(root, 1.4, 3.2, Vector3(-5.0, 1.6, 4.5), Sets.wood(Color(0.18, 0.13, 0.09)))
	Sets.box(root, Vector3(2.4, 2.6, 2.2), Vector3(-5.5, 1.3, -5.0), Sets.brick(0.6, true))
	Sets.lamp(root, Vector3(-5.5, 2.4, -3.8), Color(1.0, 0.8, 0.55), 6.0, 70.0, 10.0, -60.0)
	Sets.cyl(root, 0.04, 6.0, Vector3(6.0, 3.0, -6.0), steel)
	# The faces need light: a sodium floodlight on the next roof as the key,
	# the cold city as the fill from the other side.
	var key := SpotLight3D.new()
	key.position = Vector3(7.5, 5.5, -1.5)
	key.light_color = Color(1.0, 0.6, 0.32)
	key.light_energy = 9.0
	key.spot_range = 20.0
	key.spot_angle = 28.0
	key.shadow_enabled = true
	key.light_volumetric_fog_energy = 1.5
	key.transform = Transform3D(Basis.looking_at(Vector3(0.5, 1.4, -5.6) - key.position, Vector3.UP), key.position)
	root.add_child(key)
	var fill := OmniLight3D.new()
	fill.position = Vector3(-3.0, 2.5, -2.0)
	fill.light_color = Color(0.5, 0.62, 0.9)
	fill.light_energy = 1.2
	fill.omni_range = 9.0
	root.add_child(fill)
	Sets.skyline(root, Vector3.ZERO, 25.0, 34, 11, -30.0)
	Sets.plane(root, Vector2(600, 600), Vector3(0, -40, 0), Sets.asphalt(0.3))
	_mark(out, Vector3(0.0, 0, -6.6), 0.0)
	_mark(out, Vector3(1.4, 0, -5.2))
	_mark(out, Vector3(-1.4, 0, -5.4))
	_mark(out, Vector3(2.6, 0, -6.2))
	out["wide"] = [Vector3(3.5, 2.2, -1.5), Vector3(0, 1.0, -7.0)]


static func _cemetery(root: Node3D, out: Dictionary) -> void:
	var ground := Sets.mat(Sets.ASPHALT, {"base_col": Color(0.06, 0.08, 0.05), "puddle_amount": 0.7})
	Sets.plane(root, Vector2(80, 80), Vector3.ZERO, ground)
	var stone := Sets.concrete(0.42, 0.75)
	var rng := RandomNumberGenerator.new()
	rng.seed = 3
	for row in 6:
		for col in 9:
			if rng.randf() < 0.15:
				continue
			var at := Vector3(-12 + col * 3.0 + rng.randf_range(-0.3, 0.3), 0, -4 - row * 3.2 + rng.randf_range(-0.2, 0.2))
			var h := rng.randf_range(0.6, 1.2)
			Sets.box(root, Vector3(rng.randf_range(0.5, 0.8), h, 0.14), at + Vector3(0, h * 0.5, 0), stone, rng.randf_range(-6, 6))
	# the new grave: a mound of turned earth and a plain stone
	Sets.box(root, Vector3(1.0, 0.25, 2.1), Vector3(0, 0.12, -1.6), Sets.mat(Sets.ASPHALT, {"base_col": Color(0.07, 0.05, 0.035), "puddle_amount": 0.0}))
	Sets.box(root, Vector3(0.7, 0.95, 0.16), Vector3(0, 0.48, -2.8), Sets.concrete(0.5, 0.6))
	var bark := Sets.paint(Color(0.08, 0.07, 0.06), 0.0, 0.9, 0.0)
	for t in [Vector3(-7, 0, -9), Vector3(8, 0, -12), Vector3(-14, 0, -2), Vector3(12, 0, -3)]:
		_tree(root, t, bark, rng)
	var iron := Sets.paint(Color(0.03, 0.03, 0.03), 0.8, 0.5, 0.3)
	for i in 40:
		Sets.cyl(root, 0.015, 1.6, Vector3(-20 + i * 1.0, 0.8, -24), iron, 6)
	Sets.box(root, Vector3(40, 0.04, 0.04), Vector3(0, 1.4, -24), iron)
	_mark(out, Vector3(-0.9, 0, 0.2))
	_mark(out, Vector3(1.1, 0, 0.6))
	_mark(out, Vector3(2.2, 0, 2.4))
	_mark(out, Vector3(-2.0, 0, 1.4))
	out["wide"] = [Vector3(-4.5, 1.9, 5.5), Vector3(0.2, 1.0, -1.5)]


static func _tree(root: Node3D, at: Vector3, bark: Material, rng: RandomNumberGenerator) -> void:
	var trunk := Sets.cyl(root, 0.18, 5.0, at + Vector3(0, 2.5, 0), bark, 10)
	trunk.rotation_degrees.z = rng.randf_range(-4, 4)
	for i in 6:
		var b := Sets.cyl(root, 0.05, 2.4, at + Vector3(0, 3.2 + i * 0.35, 0), bark, 6)
		b.rotation_degrees = Vector3(rng.randf_range(-60, 60), rng.randf() * 360.0, rng.randf_range(35, 65))


static func _pier(root: Node3D, out: Dictionary) -> void:
	Sets.plane(root, Vector2(400, 400), Vector3(0, -1.2, 0), Sets.water())
	var deck := Sets.mat(Sets.BOARDS, {"color": Color(0.2, 0.15, 0.11), "rough": 0.55})
	Sets.box(root, Vector3(4.0, 0.25, 30.0), Vector3(0, -0.12, -6.0), deck)
	var post := Sets.wood(Color(0.12, 0.09, 0.07))
	for i in 11:
		for x in [-1.9, 1.9]:
			Sets.cyl(root, 0.16, 2.6, Vector3(x, -1.1, 8.0 - i * 3.0), post, 10)
	var iron := Sets.paint(Color(0.06, 0.06, 0.06), 0.7, 0.5, 0.6)
	for z in [-2.0, -10.0, -18.0]:
		Sets.cyl(root, 0.18, 0.55, Vector3(1.5, 0.27, z), iron, 14)
	for i in 15:
		Sets.cyl(root, 0.03, 1.0, Vector3(-1.95, 0.5, 8.0 - i * 2.0), iron, 6)
	Sets.box(root, Vector3(0.05, 0.05, 30.0), Vector3(-1.95, 1.0, -6.0), iron)
	# container cranes across the water, black against the sky
	var crane := Sets.paint(Color(0.05, 0.05, 0.06), 0.6, 0.6, 0.0)
	for x in [-40.0, -22.0, 30.0]:
		Sets.box(root, Vector3(1.2, 40, 1.2), Vector3(x, 19, -90), crane)
		Sets.box(root, Vector3(1.2, 40, 1.2), Vector3(x + 10, 19, -90), crane)
		Sets.box(root, Vector3(1.0, 1.4, 60), Vector3(x + 5, 38, -80), crane)
	Sets.skyline(root, Vector3(0, -1, -40), 70.0, 22, 5)
	Sets.pendant(root, Vector3(1.6, 3.0, -3.0), Color(1.0, 0.78, 0.5), 2.5, 8.0)
	Sets.cyl(root, 0.06, 3.2, Vector3(1.75, 1.5, -3.0), iron)
	_mark(out, Vector3(0.0, 0, -6.0), 180.0)
	_mark(out, Vector3(0.6, 0, -4.4))
	_mark(out, Vector3(-0.7, 0, -4.0))
	_mark(out, Vector3(0.9, 0, -2.8))
	out["wide"] = [Vector3(-1.5, 1.6, 2.0), Vector3(0.3, 1.0, -7.0)]


# ------------------------------------------------------------------ interiors
static func _room(root: Node3D, size: Vector3, wall: Material, floor_m: Material, ceiling: Material) -> void:
	Sets.box(root, Vector3(size.x, 0.1, size.z), Vector3(0, -0.05, 0), floor_m)
	Sets.box(root, Vector3(size.x, 0.1, size.z), Vector3(0, size.y + 0.05, 0), ceiling)
	Sets.box(root, Vector3(0.12, size.y, size.z), Vector3(-size.x * 0.5, size.y * 0.5, 0), wall)
	Sets.box(root, Vector3(0.12, size.y, size.z), Vector3(size.x * 0.5, size.y * 0.5, 0), wall)
	Sets.box(root, Vector3(size.x, size.y, 0.12), Vector3(0, size.y * 0.5, size.z * 0.5), wall)


## A back wall at -z with a window opening in it, rain and the city outside.
static func _window_wall(root: Node3D, size: Vector3, wall: Material, win: Rect2, rainy := true) -> void:
	var z := -size.z * 0.5
	var x0 := -size.x * 0.5
	Sets.box(root, Vector3(win.position.x - x0, size.y, 0.12), Vector3((x0 + win.position.x) * 0.5, size.y * 0.5, z), wall)
	var right := win.position.x + win.size.x
	Sets.box(root, Vector3(size.x * 0.5 - right, size.y, 0.12), Vector3((right + size.x * 0.5) * 0.5, size.y * 0.5, z), wall)
	Sets.box(root, Vector3(win.size.x, win.position.y, 0.12), Vector3(win.position.x + win.size.x * 0.5, win.position.y * 0.5, z), wall)
	var top := win.position.y + win.size.y
	Sets.box(root, Vector3(win.size.x, size.y - top, 0.12), Vector3(win.position.x + win.size.x * 0.5, (top + size.y) * 0.5, z), wall)
	var frame := Sets.paint(Color(0.85, 0.84, 0.8), 0.0, 0.5, 0.1)
	Sets.box(root, Vector3(win.size.x, 0.05, 0.2), Vector3(win.position.x + win.size.x * 0.5, win.position.y, z + 0.06), frame)
	Sets.box(root, Vector3(0.05, win.size.y, 0.08), Vector3(win.position.x + win.size.x * 0.5, win.position.y + win.size.y * 0.5, z), frame)
	Sets.box(root, Vector3(win.size.x, win.size.y, 0.01), Vector3(win.position.x + win.size.x * 0.5, win.position.y + win.size.y * 0.5, z), Sets.glass())
	Sets.skyline(root, Vector3(0, -12, z - 30.0), 20.0, 18, 9)
	if rainy:
		Sets.rain(root, Vector3(0, 6, z - 4.0), Vector3(8, 0.5, 3), 2500)


static func _apartment(root: Node3D, out: Dictionary) -> void:
	out["interior"] = true
	var size := Vector3(6.0, 2.7, 5.0)
	var wall := Sets.plaster(Color(0.5, 0.46, 0.4))
	_room(root, size, wall, Sets.boards(), Sets.plaster(Color(0.62, 0.6, 0.56), 0.95))
	out["room"] = size
	_window_wall(root, size, wall, Rect2(-1.6, 0.9, 1.8, 1.4))
	Sets.table(root, Vector3(0, 0, -0.3), Vector3(1.2, 0.76, 0.8))
	Sets.chair(root, Vector3(0, 0, -0.95), 0.0)
	Sets.chair(root, Vector3(0.75, 0, -0.3), -90.0)
	var papers := Sets.paint(Color(0.85, 0.83, 0.77), 0.0, 0.9, 0.0)
	Sets.box(root, Vector3(0.3, 0.01, 0.22), Vector3(-0.2, 0.785, -0.35), papers, 8)
	Sets.box(root, Vector3(0.3, 0.01, 0.22), Vector3(0.15, 0.785, -0.2), papers, -14)
	Sets.cyl(root, 0.04, 0.1, Vector3(0.35, 0.83, -0.45), Sets.paint(Color(0.7, 0.68, 0.62), 0.0, 0.3, 0.0))
	# kitchen run along the right wall
	var units := Sets.paint(Color(0.24, 0.28, 0.27), 0.1, 0.5, 0.2)
	Sets.box(root, Vector3(0.62, 0.9, 2.6), Vector3(2.65, 0.45, -0.6), units)
	Sets.box(root, Vector3(0.64, 0.04, 2.62), Vector3(2.65, 0.92, -0.6), Sets.paint(Color(0.12, 0.12, 0.12), 0.3, 0.3, 0.0))
	Sets.box(root, Vector3(0.62, 1.9, 0.7), Vector3(2.65, 0.95, 1.4), Sets.paint(Color(0.82, 0.82, 0.8), 0.2, 0.3, 0.1))
	Sets.box(root, Vector3(1.8, 0.9, 0.85), Vector3(-1.9, 0.45, 1.9), Sets.paint(Color(0.18, 0.2, 0.24), 0.0, 0.9, 0.0))
	Sets.pendant(root, Vector3(0, 2.15, -0.3), Color(1.0, 0.74, 0.48), 3.2, 7.0)
	var outside := SpotLight3D.new()
	outside.position = Vector3(-0.7, 2.4, -4.0)
	outside.rotation_degrees = Vector3(-25, 0, 0)
	outside.light_color = Color(0.45, 0.6, 0.9)
	outside.light_energy = 3.0
	outside.spot_range = 9.0
	outside.spot_angle = 35.0
	outside.shadow_enabled = true
	root.add_child(outside)
	_mark(out, Vector3(0, 0, -1.05), 0.0, true)
	_mark(out, Vector3(0.95, 0, 0.75))
	_mark(out, Vector3(-1.1, 0, 0.6))
	_mark(out, Vector3(1.8, 0, -1.4))
	out["wide"] = [Vector3(-2.3, 1.55, 2.1), Vector3(0.2, 1.0, -0.5)]


static func _safehouse(root: Node3D, out: Dictionary) -> void:
	out["interior"] = true
	var size := Vector3(6.0, 2.9, 5.0)
	var wall := Sets.concrete(0.36, 0.0)
	_room(root, size, wall, Sets.concrete(0.26, 0.0), Sets.concrete(0.3, 0.0))
	out["room"] = size
	_window_wall(root, size, wall, Rect2(0.6, 1.0, 1.6, 1.2))
	for i in 12:
		var slat := Sets.box(root, Vector3(1.6, 0.012, 0.06), Vector3(1.4, 1.05 + i * 0.1, -2.42), Sets.paint(Color(0.7, 0.68, 0.6), 0.2, 0.5, 0.0))
		slat.rotation_degrees.x = 35
	var steel := Sets.paint(Color(0.3, 0.32, 0.31), 0.7, 0.4, 0.5)
	Sets.table(root, Vector3(0, 0, -0.2), Vector3(1.6, 0.76, 0.9), steel)
	Sets.chair(root, Vector3(0, 0, -0.95), 0.0, steel)
	Sets.chair(root, Vector3(0, 0, 0.6), 180.0, steel)
	for i in 3:
		Sets.box(root, Vector3(0.5, 1.3, 0.62), Vector3(-2.6, 0.65, -1.6 + i * 0.55), Sets.paint(Color(0.34, 0.36, 0.33), 0.7, 0.45, 0.6))
	var papers := Sets.paint(Color(0.85, 0.83, 0.77), 0.0, 0.9, 0.0)
	for i in 4:
		Sets.box(root, Vector3(0.22, 0.01, 0.3), Vector3(-0.5 + i * 0.3, 0.785, -0.25 + (i % 2) * 0.1), papers, i * 9.0)
	Sets.pendant(root, Vector3(0, 2.4, -0.2), Color(1.0, 0.8, 0.55), 3.5, 7.0)
	var street := SpotLight3D.new()
	street.position = Vector3(1.4, 3.6, -4.2)
	street.rotation_degrees = Vector3(-35, 0, 0)
	street.light_color = Color(1.0, 0.55, 0.22)
	street.light_energy = 6.0
	street.spot_range = 10.0
	street.spot_angle = 30.0
	street.light_volumetric_fog_energy = 3.0
	street.shadow_enabled = true
	root.add_child(street)
	_mark(out, Vector3(0, 0, -1.1), 0.0, true)
	_mark(out, Vector3(0.9, 0, 0.75))
	_mark(out, Vector3(-1.0, 0, 0.8))
	_mark(out, Vector3(1.6, 0, -1.4))
	out["wide"] = [Vector3(2.3, 1.65, 2.1), Vector3(-0.2, 1.0, -0.6)]


static func _office(root: Node3D, out: Dictionary) -> void:
	out["interior"] = true
	var size := Vector3(9.0, 3.2, 7.0)
	var wall := Sets.plaster(Color(0.3, 0.3, 0.31), 0.6)
	Sets.box(root, Vector3(size.x, 0.1, size.z), Vector3(0, -0.05, 0), Sets.boards(Color(0.12, 0.08, 0.05)))
	Sets.box(root, Vector3(size.x, 0.1, size.z), Vector3(0, size.y + 0.05, 0), Sets.plaster(Color(0.2, 0.2, 0.21)))
	Sets.box(root, Vector3(0.12, size.y, size.z), Vector3(-size.x * 0.5, size.y * 0.5, 0), wall)
	Sets.box(root, Vector3(size.x, size.y, 0.12), Vector3(0, size.y * 0.5, size.z * 0.5), wall)
	# the whole -z wall and the right wall are glass, the city far below
	Sets.box(root, Vector3(size.x, size.y, 0.02), Vector3(0, size.y * 0.5, -size.z * 0.5), Sets.glass(Color(0.4, 0.5, 0.55, 0.08)))
	Sets.box(root, Vector3(0.02, size.y, size.z), Vector3(size.x * 0.5, size.y * 0.5, 0), Sets.glass(Color(0.4, 0.5, 0.55, 0.08)))
	var mullion := Sets.paint(Color(0.05, 0.05, 0.05), 0.8, 0.3, 0.0)
	for i in 6:
		Sets.box(root, Vector3(0.08, size.y, 0.08), Vector3(-4.5 + i * 1.8, size.y * 0.5, -size.z * 0.5), mullion)
	Sets.skyline(root, Vector3(0, -110, -40), 30.0, 70, 21, 0.0, 1.3)
	Sets.plane(root, Vector2(1600, 1600), Vector3(0, -112, 0), Sets.mat(load("res://shaders/citygrid.gdshader")))
	var desk := Sets.paint(Color(0.1, 0.07, 0.05), 0.1, 0.3, 0.05)
	Sets.box(root, Vector3(2.2, 0.06, 0.95), Vector3(0, 0.76, -1.2), desk)
	Sets.box(root, Vector3(2.2, 0.72, 0.06), Vector3(0, 0.38, -0.78), desk)
	var screen := Sets.box(root, Vector3(0.62, 0.38, 0.03), Vector3(0.4, 1.02, -1.45), Sets.glow(Color(0.55, 0.7, 0.9), 1.4))
	screen.rotation_degrees.y = 160
	Sets.chair(root, Vector3(0.0, 0, -2.0), 180.0, Sets.paint(Color(0.03, 0.03, 0.03), 0.1, 0.35, 0.0))
	var lamp := Sets.omni(root, Vector3(-0.8, 1.15, -1.3), Color(1.0, 0.75, 0.45), 1.8, 4.0)
	lamp.shadow_enabled = true
	Sets.cyl(root, 0.1, 0.25, Vector3(-0.8, 1.0, -1.3), Sets.paint(Color(0.05, 0.05, 0.05), 0.8, 0.3, 0.1))
	var glow := SpotLight3D.new()
	glow.position = Vector3(0.4, 1.05, -1.5)
	glow.rotation_degrees = Vector3(0, 180, 0)
	glow.light_color = Color(0.55, 0.7, 0.95)
	glow.light_energy = 1.4
	glow.spot_range = 3.0
	glow.spot_angle = 60.0
	root.add_child(glow)
	var city := SpotLight3D.new()
	city.position = Vector3(0, -2.0, -6.0)
	city.rotation_degrees = Vector3(20, 0, 0)
	city.light_color = Color(1.0, 0.6, 0.35)
	city.light_energy = 2.5
	city.spot_range = 14.0
	city.spot_angle = 50.0
	root.add_child(city)
	_mark(out, Vector3(0.3, 0, -2.6), 180.0)
	_mark(out, Vector3(-0.6, 0, 0.3))
	_mark(out, Vector3(1.6, 0, 0.0))
	_mark(out, Vector3(-2.0, 0, -0.6))
	out["wide"] = [Vector3(3.4, 1.7, 2.6), Vector3(-0.2, 1.1, -1.6)]


static func _corridor(root: Node3D, out: Dictionary) -> void:
	out["interior"] = true
	var size := Vector3(3.0, 2.8, 22.0)
	var wall := Sets.plaster(Color(0.52, 0.58, 0.53), 0.5)
	_room(root, size, wall, Sets.lino(Color(0.32, 0.34, 0.33)), Sets.plaster(Color(0.7, 0.7, 0.68)))
	out["room"] = size
	Sets.box(root, Vector3(size.x, size.y, 0.12), Vector3(0, size.y * 0.5, -size.z * 0.5), wall)
	var rail := Sets.paint(Color(0.35, 0.4, 0.38), 0.2, 0.5, 0.3)
	Sets.box(root, Vector3(0.06, 0.12, size.z), Vector3(-1.45, 1.0, 0), rail)
	Sets.box(root, Vector3(0.06, 0.12, size.z), Vector3(1.45, 1.0, 0), rail)
	var door := Sets.paint(Color(0.55, 0.6, 0.62), 0.1, 0.4, 0.3)
	for i in 4:
		Sets.box(root, Vector3(0.06, 2.1, 1.0), Vector3(1.47 if i % 2 else -1.47, 1.05, -8 + i * 5.0), door)
	for i in 6:
		var z := -9.0 + i * 3.6
		var tube := Sets.box(root, Vector3(0.18, 0.05, 1.2), Vector3(0, 2.76, z), Sets.glow(Color(0.85, 0.95, 0.92), 7.0))
		tube.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		var s := SpotLight3D.new()
		s.position = Vector3(0, 2.7, z)
		s.rotation_degrees = Vector3(-90, 0, 0)
		s.light_color = Color(0.8, 0.95, 0.9)
		s.light_energy = 2.2 if i != 3 else 0.9
		s.spot_range = 5.0
		s.spot_angle = 75.0
		s.shadow_enabled = i % 2 == 0
		root.add_child(s)
	Sets.box(root, Vector3(0.45, 0.45, 1.6), Vector3(-1.2, 0.22, 2.0), Sets.paint(Color(0.2, 0.22, 0.24), 0.6, 0.4, 0.3))
	_mark(out, Vector3(0.3, 0, -1.6), 180.0)
	_mark(out, Vector3(-0.2, 0, 0.4), 0.0)
	_mark(out, Vector3(0.8, 0, 1.2))
	_mark(out, Vector3(-0.6, 0, -3.0))
	out["wide"] = [Vector3(-0.7, 1.6, 6.0), Vector3(0.1, 1.2, -1.0)]


static func _crane(root: Node3D, out: Dictionary) -> void:
	out["interior"] = true
	var steel := Sets.paint(Color(0.55, 0.42, 0.12), 0.6, 0.45, 0.6)
	Sets.box(root, Vector3(2.6, 0.1, 2.4), Vector3(0, -0.05, 0), Sets.paint(Color(0.12, 0.12, 0.12), 0.6, 0.6, 0.6))
	Sets.box(root, Vector3(2.6, 0.1, 2.4), Vector3(0, 2.25, 0), steel)
	Sets.box(root, Vector3(0.1, 2.3, 2.4), Vector3(-1.3, 1.15, 0), steel)
	Sets.box(root, Vector3(2.6, 2.3, 0.1), Vector3(0, 1.15, 1.2), steel)
	Sets.box(root, Vector3(2.6, 2.3, 0.02), Vector3(0, 1.15, -1.2), Sets.glass(Color(0.5, 0.6, 0.65, 0.1)))
	Sets.box(root, Vector3(0.02, 2.3, 2.4), Vector3(1.3, 1.15, 0), Sets.glass(Color(0.5, 0.6, 0.65, 0.1)))
	var console := Sets.paint(Color(0.15, 0.16, 0.17), 0.5, 0.4, 0.4)
	Sets.box(root, Vector3(1.6, 0.8, 0.5), Vector3(0, 0.4, -0.85), console)
	for i in 5:
		Sets.box(root, Vector3(0.05, 0.02, 0.05), Vector3(-0.5 + i * 0.25, 0.81, -0.8), Sets.glow([Color(0.2, 1, 0.3), Color(1, 0.5, 0.1), Color(1, 0.15, 0.1)][i % 3], 6.0))
	Sets.chair(root, Vector3(0, 0, -0.1), 0.0, Sets.paint(Color(0.05, 0.05, 0.05), 0.1, 0.5, 0.0))
	# forty metres down: the terminal at night
	var stack := [Color(0.5, 0.12, 0.08), Color(0.1, 0.25, 0.4), Color(0.45, 0.4, 0.1), Color(0.15, 0.3, 0.15)]
	var rng := RandomNumberGenerator.new()
	rng.seed = 40
	for row in 10:
		for col in 6:
			var h := 2.6 * rng.randi_range(1, 4)
			Sets.box(root, Vector3(2.5, h, 12.0), Vector3(-15 + col * 3.0, -40 + h * 0.5, -10 - row * 13.0),
				Sets.paint(stack[rng.randi_range(0, 3)], 0.6, 0.5, 0.5, {"ribs": 3.0}))
	Sets.plane(root, Vector2(500, 500), Vector3(0, -40, 0), Sets.asphalt())
	for i in 6:
		Sets.omni(root, Vector3(-12 + i * 6.0, -30, -30 - i * 10.0), Color(1.0, 0.6, 0.3), 30.0, 30.0, false)
	Sets.skyline(root, Vector3(0, -40, -60), 60.0, 20, 13)
	Sets.plane(root, Vector2(1200, 1200), Vector3(0, -40.5, -400), Sets.mat(load("res://shaders/citygrid.gdshader")))
	Sets.rain(root, Vector3(0, 6, -6), Vector3(8, 0.5, 5), 3000, true)
	Sets.omni(root, Vector3(0, 1.9, 0.3), Color(1.0, 0.85, 0.6), 0.8, 3.5)
	_mark(out, Vector3(0, 0, -0.25), 0.0, true)
	_mark(out, Vector3(0.8, 0, 0.6))
	out["wide"] = [Vector3(0.9, 1.6, 1.0), Vector3(-0.1, 1.0, -0.8)]



# ------------------------------------------------------------------ abroad
## Salvadra's old town: a cobbled lane between lime-washed houses, shutters,
## a café's tables, festoon lights across the street, the town climbing the
## hill at the end of it.
static func _oldtown(root: Node3D, out: Dictionary) -> void:
	Sets.plane(root, Vector2(60, 60), Vector3.ZERO, Sets.cobble(0.0))
	var wall := Sets.whitewash()
	var shutter := Sets.paint(Color(0.12, 0.28, 0.24), 0.0, 0.7, 0.6)
	var door := Sets.wood(Color(0.24, 0.13, 0.07))
	for side: float in [-1.0, 1.0]:
		var x := 0.0
		var i := 0
		while x < 34.0:
			var w := 4.0 + float((i * 7) % 3)
			var h := 6.5 + float((i * 5) % 4) * 1.2
			var zc := side * 4.2
			Sets.box(root, Vector3(w, h, 2.0), Vector3(-17.0 + x + w * 0.5, h * 0.5, zc + side * 1.0), wall)
			var face := zc
			Sets.box(root, Vector3(1.0, 2.2, 0.08), Vector3(-17.0 + x + w * 0.3, 1.1, face), door)
			for wx: float in [0.62, 0.86]:
				Sets.box(root, Vector3(0.5, 1.1, 0.06), Vector3(-17.0 + x + w * wx, 4.0, face), shutter)
			if i % 3 == 1:
				Sets.box(root, Vector3(1.6, 0.12, 0.7), Vector3(-17.0 + x + w * 0.7, 3.2, face - side * 0.35), Sets.concrete(0.5, 0.0))
				Sets.railing(root, Vector3(-17.0 + x + w * 0.7 - 0.8, 3.26, face - side * 0.68), Vector3(-17.0 + x + w * 0.7 + 0.8, 3.26, face - side * 0.68), Sets.paint(Color(0.05, 0.05, 0.05), 0.6, 0.5, 0.3), 0.9)
			if i % 2 == 0:
				var sconce := Sets.lamp(root, Vector3(-17.0 + x + w * 0.5, 3.0, face - side * 0.25), Color(1.0, 0.68, 0.38), 4.0, 70.0, 8.0, -50.0)
				sconce.rotation_degrees.y = 0.0 if side > 0 else 180.0
			x += w
			i += 1
	for k in 4:
		Sets.festoon(root, Vector3(-12.0 + k * 7.0, 4.6, -4.1), Vector3(-10.0 + k * 7.0, 4.6, 4.1), 12, 0.5)
	for t: Vector3 in [Vector3(-5.5, 0, -2.6), Vector3(-3.2, 0, -2.8), Vector3(5.0, 0, 2.7)]:
		Sets.table(root, t, Vector3(0.7, 0.74, 0.7), Sets.paint(Color(0.12, 0.12, 0.13), 0.7, 0.4, 0.3))
		Sets.chair(root, t + Vector3(0.55, 0, 0.1), -90.0)
		Sets.chair(root, t + Vector3(-0.55, 0, -0.1), 90.0)
	Sets.town(root, Vector3(0, 0, 0), 40.0, 13)
	Sets.palm(root, Vector3(14.0, 0, -2.6), 7.0, 6.0)
	_mark(out, Vector3(-0.6, 0, -0.7))
	_mark(out, Vector3(0.9, 0, 0.5))
	_mark(out, Vector3(-2.0, 0, 0.8))
	_mark(out, Vector3(2.2, 0, -0.8))
	_mark(out, Vector3(-3.2, 0, -2.0), INF, true)
	out["wide"] = [Vector3(6.5, 1.7, 1.4), Vector3(-2.0, 1.4, -0.6)]


## A night market in a square: stalls under striped canvas, bulbs hung over
## the produce, the crowd's tables in between.
static func _market(root: Node3D, out: Dictionary) -> void:
	Sets.plane(root, Vector2(60, 60), Vector3.ZERO, Sets.cobble(0.0, true))
	var wall := Sets.whitewash(Color(0.74, 0.66, 0.55))
	Sets.box(root, Vector3(30, 9, 1.0), Vector3(0, 4.5, -9.0), wall)
	Sets.box(root, Vector3(1.0, 9, 20), Vector3(-12.5, 4.5, 0), wall)
	var canvases := [Color(0.55, 0.12, 0.1), Color(0.12, 0.3, 0.45), Color(0.6, 0.48, 0.15), Color(0.2, 0.35, 0.2)]
	var i := 0
	for x: float in [-7.5, -4.0, -0.5, 3.0, 6.5]:
		Sets.stall(root, Vector3(x, 0, -5.0), 0.0, canvases[i % 4], i)
		i += 1
	for x: float in [-6.0, -2.5, 4.5]:
		Sets.stall(root, Vector3(x, 0, 4.2), 180.0, canvases[(i + 1) % 4], i)
		i += 1
	for k in 3:
		Sets.festoon(root, Vector3(-10.0, 5.0, -8.4 + k * 5.0), Vector3(10.0, 5.0, -8.4 + k * 5.0), 22, 0.9)
	Sets.town(root, Vector3.ZERO, 45.0, 21)
	Sets.palm(root, Vector3(9.0, 0, 1.0), 6.5, 4.0)
	_mark(out, Vector3(-0.8, 0, -0.6))
	_mark(out, Vector3(0.8, 0, 0.4))
	_mark(out, Vector3(-2.2, 0, 0.6))
	_mark(out, Vector3(2.0, 0, -0.9))
	out["wide"] = [Vector3(5.5, 2.0, 2.6), Vector3(-1.0, 1.3, -1.2)]


## A back-street café: tiled floor, a zinc bar, bottles, a slow ceiling fan,
## the lane's lights through the window.
static func _cafe(root: Node3D, out: Dictionary) -> void:
	out["interior"] = true
	var size := Vector3(7.0, 3.0, 5.5)
	var wall := Sets.whitewash(Color(0.7, 0.62, 0.5))
	_room(root, size, wall, Sets.lino(Color(0.42, 0.24, 0.16)), Sets.plaster(Color(0.5, 0.42, 0.34), 0.95))
	out["room"] = size
	_window_wall(root, size, wall, Rect2(-2.6, 0.8, 2.4, 1.6), false)
	var zinc := Sets.paint(Color(0.55, 0.56, 0.56), 0.9, 0.3, 0.3)
	Sets.box(root, Vector3(0.7, 1.08, 3.2), Vector3(3.0, 0.54, 0.4), Sets.wood(Color(0.2, 0.12, 0.07)))
	Sets.box(root, Vector3(0.8, 0.04, 3.3), Vector3(3.0, 1.1, 0.4), zinc)
	var glass_cols := [Color(0.1, 0.25, 0.1), Color(0.35, 0.15, 0.05), Color(0.5, 0.45, 0.3)]
	for k in 14:
		Sets.cyl(root, 0.04, 0.3, Vector3(3.38, 1.55 + float(k / 7) * 0.5, -0.9 + float(k % 7) * 0.4), Sets.paint(glass_cols[k % 3], 0.2, 0.15, 0.0), 10)
	Sets.box(root, Vector3(0.25, 0.03, 3.0), Vector3(3.36, 1.4, 0.3), Sets.wood())
	Sets.box(root, Vector3(0.25, 0.03, 3.0), Vector3(3.36, 1.9, 0.3), Sets.wood())
	for t: Vector3 in [Vector3(-1.4, 0, -0.6), Vector3(0.6, 0, 1.4), Vector3(-1.8, 0, 1.6)]:
		Sets.table(root, t, Vector3(0.75, 0.74, 0.75), Sets.paint(Color(0.16, 0.12, 0.09), 0.0, 0.5, 0.3))
	Sets.chair(root, Vector3(-1.4, 0, -1.25), 0.0)
	Sets.chair(root, Vector3(-1.4, 0, 0.05), 180.0)
	Sets.pendant(root, Vector3(-1.4, 2.35, -0.6), Color(1.0, 0.72, 0.45), 3.0, 6.0)
	Sets.pendant(root, Vector3(2.4, 2.35, 0.4), Color(1.0, 0.72, 0.45), 2.4, 5.0)
	var fan := Sets.box(root, Vector3(1.3, 0.02, 0.14), Vector3(0.4, 2.75, 0.4), Sets.wood(Color(0.2, 0.14, 0.09)))
	fan.rotation.y = 0.6
	var fan2 := Sets.box(root, Vector3(1.3, 0.02, 0.14), Vector3(0.4, 2.75, 0.4), Sets.wood(Color(0.2, 0.14, 0.09)))
	fan2.rotation.y = 0.6 + PI * 0.5
	var street := OmniLight3D.new()
	street.position = Vector3(-1.4, 2.0, -4.2)
	street.light_color = Color(1.0, 0.66, 0.35)
	street.light_energy = 2.5
	street.omni_range = 7.0
	root.add_child(street)
	_mark(out, Vector3(-1.4, 0, -1.25), 0.0, true)
	_mark(out, Vector3(-1.4, 0, 0.05), 180.0, true)
	_mark(out, Vector3(1.6, 0, 0.2))
	_mark(out, Vector3(2.3, 0, -1.0))
	out["wide"] = [Vector3(2.5, 1.6, 2.3), Vector3(-1.2, 1.0, -0.7)]


## A freighter at sea in a gale: a wet green deck, containers lashed in
## stacks, the white bridge aft with its windows lit, black water far below.
static func _ship_deck(root: Node3D, out: Dictionary) -> void:
	var deck := Sets.ship_steel()
	Sets.box(root, Vector3(16, 0.3, 46), Vector3(0, -0.15, 0), deck)
	var rail := Sets.paint(Color(0.75, 0.75, 0.72), 0.6, 0.45, 0.6)
	Sets.railing(root, Vector3(-8, 0, -23), Vector3(-8, 0, 23), rail)
	Sets.railing(root, Vector3(8, 0, -23), Vector3(8, 0, 23), rail)
	Sets.box(root, Vector3(0.4, 1.2, 46), Vector3(-8.2, 0.3, 0), Sets.ship_steel(Color(0.32, 0.1, 0.08)))
	var colours := [Color(0.5, 0.12, 0.08), Color(0.08, 0.2, 0.38), Color(0.35, 0.36, 0.34), Color(0.12, 0.3, 0.16), Color(0.55, 0.38, 0.1)]
	var i := 0
	for z: float in [-16.0, -9.5, 6.5, 13.0]:
		for x: float in [-4.6, -2.0, 2.0, 4.6]:
			for y in range(1 + (i % 2)):
				Sets.box(root, Vector3(2.44, 2.59, 6.06), Vector3(x, 1.3 + y * 2.6, z), Sets.paint(colours[(i + y) % 5], 0.6, 0.5, 0.6, {"ribs": 3.0}))
			i += 1
	var white := Sets.paint(Color(0.78, 0.78, 0.76), 0.4, 0.5, 0.5)
	Sets.box(root, Vector3(14, 9, 6), Vector3(0, 4.5, 21), white)
	for k in 6:
		Sets.box(root, Vector3(1.6, 0.9, 0.05), Vector3(-5.0 + k * 2.0, 7.2, 17.97), Sets.glow(Color(1.0, 0.85, 0.6), 2.5))
	Sets.lamp(root, Vector3(0, 8.5, 17.8), Color(0.9, 0.95, 1.0), 14.0, 60.0, 30.0, -35.0)
	Sets.lamp(root, Vector3(-6.5, 4.0, -2.0), Color(1.0, 0.8, 0.55), 9.0, 70.0, 12.0, -70.0)
	for z: float in [-12.0, 2.0, 10.0]:
		Sets.lamp(root, Vector3(6.8, 6.0, z), Color(1.0, 0.74, 0.45), 9.0, 75.0, 16.0, -75.0)
	var key := Sets.omni(root, Vector3(-3.0, 3.0, 2.5), Color(0.7, 0.8, 1.0), 2.5, 10.0, false)
	key.light_volumetric_fog_energy = 0.3
	Sets.plane(root, Vector2(900, 900), Vector3(0, -7.0, 0), Sets.water())
	_mark(out, Vector3(-1.0, 0, -0.5))
	_mark(out, Vector3(0.6, 0, 0.8))
	_mark(out, Vector3(-2.4, 0, 1.0))
	_mark(out, Vector3(1.8, 0, -1.2))
	out["wide"] = [Vector3(5.0, 2.2, 5.0), Vector3(-1.0, 1.2, -1.0)]


## The cargo hold: ribbed steel, crates in the dark, red emergency lamps and
## one white work light swinging over the crates.
static func _ship_hold(root: Node3D, out: Dictionary) -> void:
	out["interior"] = true
	var size := Vector3(10.0, 5.0, 16.0)
	var steel := Sets.paint(Color(0.3, 0.1, 0.07), 0.6, 0.55, 0.35, {"ribs": 1.4})
	_room(root, size, steel, Sets.ship_steel(Color(0.16, 0.17, 0.16)), Sets.ship_steel(Color(0.12, 0.12, 0.12)))
	Sets.box(root, Vector3(10.0, 5.0, 0.12), Vector3(0, 2.5, -8.0), steel)
	out["room"] = size
	for c: Vector3 in [Vector3(-3.0, 0, -4.0), Vector3(-3.0, 0, -2.6), Vector3(2.8, 0, -5.0), Vector3(3.2, 0, 2.5), Vector3(-3.4, 0, 3.6)]:
		Sets.box(root, Vector3(1.2, 1.0, 1.2), c + Vector3(0, 0.5, 0), Sets.wood(Color(0.25, 0.19, 0.12), true), randf() * 20.0)
	Sets.box(root, Vector3(1.0, 0.6, 2.2), Vector3(2.6, 0.3, -1.6), Sets.paint(Color(0.12, 0.14, 0.1), 0.3, 0.6, 0.6))
	for p: Vector3 in [Vector3(-4.6, 3.8, -6.0), Vector3(4.6, 3.8, 5.0)]:
		Sets.omni(root, p, Color(1.0, 0.1, 0.05), 2.0, 9.0, false)
		Sets.box(root, Vector3(0.2, 0.2, 0.2), p, Sets.glow(Color(1.0, 0.1, 0.05), 8.0))
	Sets.pendant(root, Vector3(0.2, 3.6, -1.0), Color(0.9, 0.95, 1.0), 4.0, 9.0)
	_mark(out, Vector3(-0.6, 0, -0.4))
	_mark(out, Vector3(0.9, 0, 0.6))
	_mark(out, Vector3(-1.8, 0, 0.9))
	_mark(out, Vector3(-1.0, 0, 1.8), INF, true)
	out["wide"] = [Vector3(3.6, 1.8, 4.4), Vector3(-0.6, 1.1, -0.6)]


## A night train through the mountains: a carriage of facing seats, warm
## strip lights, snow and pines black against the windows.
static func _train(root: Node3D, out: Dictionary) -> void:
	out["interior"] = true
	var size := Vector3(2.9, 2.4, 14.0)
	var upper := Sets.plaster(Color(0.62, 0.58, 0.5), 0.55)
	Sets.box(root, Vector3(size.x, 0.1, size.z), Vector3(0, -0.05, 0), Sets.lino(Color(0.16, 0.14, 0.13)))
	Sets.box(root, Vector3(size.x, 0.1, size.z), Vector3(0, size.y + 0.05, 0), Sets.plaster(Color(0.7, 0.68, 0.62), 0.5))
	# the side walls, in pieces round a real opening at each bay, so the night
	# outside shows through the glass
	var bays: Array[float] = [-4.6, 0.25, 5.0]
	var lo := 1.0
	var hi := 1.84
	for x: float in [-size.x * 0.5, size.x * 0.5]:
		Sets.box(root, Vector3(0.12, lo, size.z), Vector3(x, lo * 0.5, 0), upper)
		Sets.box(root, Vector3(0.12, size.y - hi, size.z), Vector3(x, (hi + size.y) * 0.5, 0), upper)
		var z0 := -size.z * 0.5
		for zc: float in bays:
			var a := zc - 0.75
			Sets.box(root, Vector3(0.12, hi - lo, a - z0), Vector3(x, (lo + hi) * 0.5, (z0 + a) * 0.5), upper)
			z0 = zc + 0.75
		Sets.box(root, Vector3(0.12, hi - lo, size.z * 0.5 - z0), Vector3(x, (lo + hi) * 0.5, (z0 + size.z * 0.5) * 0.5), upper)
	out["room"] = size
	var veneer := Sets.wood(Color(0.27, 0.15, 0.08))
	var metal := Sets.paint(Color(0.55, 0.56, 0.57), 0.9, 0.3, 0.2)
	var dark := Sets.paint(Color(0.08, 0.08, 0.09), 0.6, 0.4, 0.2)
	var fabric := Sets.paint(Color(0.3, 0.07, 0.07), 0.0, 0.95, 0.0)
	var cloth := Sets.paint(Color(0.86, 0.84, 0.78), 0.0, 0.9, 0.0)
	var carpet := Sets.paint(Color(0.2, 0.06, 0.07), 0.0, 0.95, 0.05)
	# the end bulkheads: veneer, a door with a window into the next carriage
	for z: float in [-7.0, 7.0]:
		Sets.box(root, Vector3(2.9, 2.4, 0.1), Vector3(0, 1.2, z), veneer)
	Sets.box(root, Vector3(0.9, 2.0, 0.04), Vector3(0, 1.0, -6.93), Sets.paint(Color(0.42, 0.44, 0.45), 0.8, 0.35, 0.3))
	Sets.box(root, Vector3(0.5, 0.6, 0.02), Vector3(0, 1.5, -6.9), Sets.glass(Color(0.2, 0.25, 0.3, 0.55)))
	# the aisle runner and the wainscot under the windows
	Sets.box(root, Vector3(0.7, 0.012, 13.8), Vector3(0, 0.006, 0), carpet)
	for x: float in [-1.43, 1.43]:
		Sets.box(root, Vector3(0.03, 0.95, 13.9), Vector3(x, 0.48, 0), veneer)
		Sets.box(root, Vector3(0.05, 0.04, 13.9), Vector3(x, 0.96, 0), metal)          # the sill
		# the luggage rack: two chrome rails and a shelf of slats
		for dx: float in [0.0, 0.3]:
			var rail := Sets.cyl(root, 0.015, 13.6, Vector3(x - signf(x) * (0.08 + dx), 1.98, 0), metal, 8)
			rail.rotation_degrees.x = 90
		for z in range(-13, 14):
			Sets.box(root, Vector3(0.32, 0.012, 0.03), Vector3(x - signf(x) * 0.23, 1.97, z * 0.5), metal)
	# bays: two seats facing across a table, each side of the aisle
	for zc: float in [-4.6, 0.25, 5.0]:
		for x: float in [-0.95, 0.95]:
			for facing: float in [1.0, -1.0]:
				_train_seat(root, Vector3(x, 0, zc - facing * 0.85), facing, fabric, cloth, dark, x)
			var table := Sets.box(root, Vector3(0.86, 0.04, 0.62), Vector3(x + signf(x) * 0.02, 0.74, zc), veneer)
			table.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON
			Sets.box(root, Vector3(0.06, 0.72, 0.06), Vector3(x - signf(x) * 0.3, 0.37, zc), metal)
			# a reading lamp on the wall over each table
			Sets.box(root, Vector3(0.08, 0.1, 0.14), Vector3(signf(x) * 1.38, 1.85, zc), Sets.glow(Color(1.0, 0.78, 0.5), 3.0))
			Sets.omni(root, Vector3(signf(x) * 1.2, 1.7, zc), Color(1.0, 0.76, 0.48), 1.1, 3.2, false)
			# the window over the table: glass in a dark frame, curtains tied back
			var wx := signf(x) * 1.44
			Sets.box(root, Vector3(0.02, 0.84, 1.5), Vector3(wx, 1.42, zc), Sets.glass(Color(0.18, 0.22, 0.28, 0.35)))
			for dz: float in [-0.78, 0.78]:
				Sets.box(root, Vector3(0.05, 0.96, 0.06), Vector3(wx - signf(x) * 0.01, 1.42, zc + dz), dark)
				Sets.box(root, Vector3(0.05, 0.84, 0.14), Vector3(wx - signf(x) * 0.06, 1.42, zc + dz * 1.06), fabric)
			for dy: float in [-0.46, 0.46]:
				Sets.box(root, Vector3(0.05, 0.06, 1.62), Vector3(wx - signf(x) * 0.01, 1.42 + dy, zc), dark)
	Sets.box(root, Vector3(0.12, 0.03, 13.0), Vector3(0, 2.36, 0), Sets.glow(Color(1.0, 0.84, 0.62), 2.2))
	Sets.omni(root, Vector3(0, 2.0, -2.2), Color(1.0, 0.8, 0.55), 1.6, 6.0, false)
	Sets.omni(root, Vector3(0, 2.0, 2.7), Color(1.0, 0.8, 0.55), 1.6, 6.0, false)
	# outside: snow, the peaks, and pines and telegraph poles going past
	Sets.plane(root, Vector2(400, 400), Vector3(0, -0.6, 0), Sets.snow())
	Sets.mountains(root, Vector3.ZERO, 90.0, 80.0, 4)
	var past := Scroller.new()
	past.speed = 16.0
	past.span = 96.0
	root.add_child(past)
	var pine := Sets.paint(Color(0.04, 0.07, 0.05), 0.0, 0.95, 0.1)
	var snowcap := Sets.paint(Color(0.82, 0.85, 0.9), 0.0, 0.8, 0.1)
	var rng := RandomNumberGenerator.new()
	rng.seed = 41
	for k in 34:
		var tree := Node3D.new()
		var side := -1.0 if k % 2 == 0 else 1.0
		tree.position = Vector3(side * rng.randf_range(5.0, 22.0), -0.6, -48.0 + k * 2.85)
		past.add_child(tree)
		var h := rng.randf_range(5.0, 9.0)
		for tier in 3:
			var cone := MeshInstance3D.new()
			var cm := CylinderMesh.new()
			cm.top_radius = 0.0
			cm.bottom_radius = 1.7 - tier * 0.45
			cm.height = h * 0.45
			cone.mesh = cm
			cone.material_override = pine if tier < 2 else snowcap
			cone.position = Vector3(0, h * (0.3 + tier * 0.22), 0)
			tree.add_child(cone)
	for k in 6:
		var pole := Node3D.new()
		pole.position = Vector3(3.6, -0.6, -48.0 + k * 16.0)
		past.add_child(pole)
		Sets.cyl(pole, 0.09, 6.5, Vector3(0, 3.25, 0), Sets.wood(Color(0.2, 0.15, 0.1)), 8)
		Sets.box(pole, Vector3(1.2, 0.08, 0.08), Vector3(0, 6.1, 0), Sets.wood(Color(0.2, 0.15, 0.1)))
	Sets.snowfall(root, Vector3(0, 3.0, 0), Vector3(18, 1.0, 20), 1500)
	_mark(out, Vector3(-0.95, 0, -0.85), 0.0, true)
	_mark(out, Vector3(-0.95, 0, 1.35), 180.0, true)
	_mark(out, Vector3(0.2, 0, 0.4))
	_mark(out, Vector3(0.95, 0, -0.85), 0.0, true)
	out["wide"] = [Vector3(0.55, 1.62, 3.4), Vector3(-0.6, 1.0, -0.2)]


## One seat on a train: a sprung cushion on a dark frame, a raked back with a
## white headrest cloth, an armrest on the aisle side. `facing` is +1 or -1
## along Z.
static func _train_seat(root: Node3D, at: Vector3, facing: float, fabric: Material, cloth: Material, dark: Material, side: float) -> void:
	var seat := Node3D.new()
	seat.position = at
	seat.rotation_degrees.y = 0.0 if facing > 0.0 else 180.0
	root.add_child(seat)
	Sets.box(seat, Vector3(0.86, 0.3, 0.42), Vector3(0, 0.2, 0.0), dark)
	Sets.box(seat, Vector3(0.9, 0.13, 0.5), Vector3(0, 0.43, 0.02), fabric)
	# a low back, so a camera over it still finds the face across the table
	var back := Sets.box(seat, Vector3(0.9, 0.58, 0.13), Vector3(0, 0.78, -0.25), fabric)
	back.rotation_degrees.x = -8.0
	var head := Sets.box(seat, Vector3(0.42, 0.16, 0.015), Vector3(0, 0.98, -0.2), cloth)
	head.rotation_degrees.x = -8.0
	# the armrest on the aisle side (the side nearer x = 0)
	var aisle := -signf(side) * (1.0 if facing > 0.0 else -1.0)
	Sets.box(seat, Vector3(0.07, 0.1, 0.44), Vector3(aisle * 0.44, 0.62, 0.0), dark)


## The Varga pass: a rail yard in the snow, a signal box with its windows lit,
## floodlights on poles, pines, the peaks all round.
static func _mountain(root: Node3D, out: Dictionary) -> void:
	Sets.plane(root, Vector2(120, 120), Vector3.ZERO, Sets.snow(0.6))
	var rail := Sets.paint(Color(0.2, 0.18, 0.16), 0.9, 0.4, 0.6)
	var sleeper := Sets.wood(Color(0.16, 0.12, 0.09))
	for line: float in [-3.0, 2.0]:
		for x: float in [-0.72, 0.72]:
			Sets.box(root, Vector3(0.08, 0.14, 60), Vector3(line + x, 0.07, 0), rail)
		for z in range(-30, 30):
			Sets.box(root, Vector3(2.4, 0.08, 0.22), Vector3(line, 0.04, float(z)), sleeper)
	var hut := Sets.wood(Color(0.32, 0.12, 0.08))
	Sets.box(root, Vector3(3.4, 3.2, 3.0), Vector3(-7.5, 1.6, -3.0), hut)
	Sets.box(root, Vector3(3.8, 0.2, 3.4), Vector3(-7.5, 3.3, -3.0), Sets.paint(Color(0.85, 0.87, 0.9), 0.0, 0.7, 0.1))
	Sets.box(root, Vector3(0.05, 0.8, 2.0), Vector3(-5.78, 2.2, -3.0), Sets.glow(Color(1.0, 0.8, 0.5), 2.0))
	Sets.omni(root, Vector3(-5.2, 2.2, -3.0), Color(1.0, 0.75, 0.45), 2.0, 6.0, false)
	var pole := Sets.paint(Color(0.12, 0.12, 0.12), 0.8, 0.4, 0.5)
	for p: Vector3 in [Vector3(5.5, 0, -6.0), Vector3(-4.0, 0, 7.0)]:
		Sets.cyl(root, 0.1, 9.0, p + Vector3(0, 4.5, 0), pole)
		var flood := Sets.lamp(root, p + Vector3(0, 8.8, 0), Color(0.88, 0.94, 1.0), 14.0, 55.0, 30.0, -55.0)
		flood.transform = Transform3D(Basis.looking_at(Vector3(0, 0, 0) - flood.position, Vector3.UP), flood.position)
	for k in 26:
		var cone := MeshInstance3D.new()
		var cm := CylinderMesh.new()
		cm.top_radius = 0.0
		cm.bottom_radius = randf_range(1.2, 2.2)
		cm.height = randf_range(6.0, 10.0)
		cone.mesh = cm
		cone.material_override = Sets.paint(Color(0.05, 0.09, 0.07), 0.0, 0.95, 0.1)
		var a := float(k) / 26.0 * TAU
		cone.position = Vector3(cos(a) * randf_range(14, 30), cm.height * 0.5, sin(a) * randf_range(14, 30))
		root.add_child(cone)
	Sets.mountains(root, Vector3.ZERO, 120.0, 110.0, 9)
	_mark(out, Vector3(-0.8, 0, -0.5))
	_mark(out, Vector3(0.9, 0, 0.6))
	_mark(out, Vector3(-2.2, 0, 0.7))
	_mark(out, Vector3(1.9, 0, -0.9))
	out["wide"] = [Vector3(5.5, 2.0, 4.5), Vector3(-1.2, 1.4, -1.0)]


## Isla Morrow: a stone terrace over the sea, a balustrade, lanterns, the
## villa's arches lit behind, palms against a violet sky.
static func _villa(root: Node3D, out: Dictionary) -> void:
	var stone := Sets.concrete(0.58, 0.0)
	Sets.box(root, Vector3(22, 0.4, 14), Vector3(0, -0.2, 0), Sets.cobble(0.0, true))
	Sets.box(root, Vector3(22, 10, 14), Vector3(0, -5.4, 0), stone)
	var white := Sets.whitewash(Color(0.86, 0.82, 0.74))
	Sets.box(root, Vector3(22, 7, 1.0), Vector3(0, 3.5, -7.0), white)
	for x: float in [-7.5, -2.5, 2.5, 7.5]:
		Sets.box(root, Vector3(2.4, 3.0, 0.1), Vector3(x, 1.5, -6.45), Sets.paint(Color(0.05, 0.04, 0.03), 0.0, 0.3, 0.0))
		Sets.box(root, Vector3(2.0, 2.2, 0.05), Vector3(x, 1.3, -6.38), Sets.glow(Color(1.0, 0.72, 0.42), 0.35))
	for x in range(-10, 11, 1):
		Sets.cyl(root, 0.09, 0.8, Vector3(float(x), 0.4, 6.7), stone, 10)
	Sets.box(root, Vector3(22, 0.15, 0.45), Vector3(0, 0.88, 6.7), stone)
	for p: Vector3 in [Vector3(-9.0, 0, 5.0), Vector3(9.5, 0, 4.0), Vector3(-10.0, 0, -4.5)]:
		Sets.palm(root, p, 7.5, 7.0)
	for p: Vector3 in [Vector3(-4.0, 0, 6.6), Vector3(4.0, 0, 6.6)]:
		Sets.cyl(root, 0.05, 1.8, p + Vector3(0, 0.9, 0), Sets.paint(Color(0.06, 0.06, 0.06), 0.7, 0.4, 0.3))
		Sets.box(root, Vector3(0.25, 0.35, 0.25), p + Vector3(0, 1.95, 0), Sets.glow(Color(1.0, 0.7, 0.4), 6.0))
		Sets.omni(root, p + Vector3(0, 1.95, -0.2), Color(1.0, 0.7, 0.4), 2.5, 8.0, false)
	Sets.table(root, Vector3(1.8, 0, -2.5), Vector3(1.6, 0.76, 0.9), Sets.wood(Color(0.3, 0.2, 0.12)))
	Sets.chair(root, Vector3(1.8, 0, -3.25), 0.0)
	Sets.plane(root, Vector2(900, 900), Vector3(0, -10.0, 0), Sets.water())
	_mark(out, Vector3(-0.6, 0, 1.0))
	_mark(out, Vector3(1.0, 0, 2.2))
	_mark(out, Vector3(1.8, 0, -3.25), 0.0, true)
	_mark(out, Vector3(-2.0, 0, 2.4))
	out["wide"] = [Vector3(5.5, 1.8, 6.0), Vector3(-0.6, 1.2, -0.5)]


## A prison visiting room: painted block walls, one table bolted down, two
## chairs, fluorescent strips, a guard's door with a wired-glass window.
static func _visiting(root: Node3D, out: Dictionary) -> void:
	out["interior"] = true
	var size := Vector3(6.0, 2.8, 5.0)
	var block := Sets.concrete(0.5, 0.0)
	_room(root, size, block, Sets.lino(Color(0.33, 0.34, 0.33)), Sets.plaster(Color(0.7, 0.7, 0.68), 0.8))
	Sets.box(root, Vector3(6.0, 2.8, 0.12), Vector3(0, 1.4, -2.5), block)
	out["room"] = size
	Sets.box(root, Vector3(6.0, 1.0, 0.13), Vector3(0, 0.5, -2.49), Sets.paint(Color(0.2, 0.32, 0.4), 0.0, 0.5, 0.4))
	Sets.table(root, Vector3(0, 0, 0), Vector3(1.4, 0.74, 0.8), Sets.paint(Color(0.6, 0.6, 0.58), 0.4, 0.4, 0.3))
	Sets.chair(root, Vector3(0, 0, -0.75), 0.0)
	Sets.chair(root, Vector3(0, 0, 0.75), 180.0)
	Sets.box(root, Vector3(1.0, 2.1, 0.08), Vector3(2.2, 1.05, -2.42), Sets.paint(Color(0.3, 0.32, 0.33), 0.7, 0.4, 0.5))
	Sets.box(root, Vector3(0.3, 0.4, 0.02), Vector3(2.2, 1.6, -2.37), Sets.glass())
	for z: float in [-1.0, 1.0]:
		Sets.box(root, Vector3(1.2, 0.04, 0.16), Vector3(0, 2.76, z), Sets.glow(Color(0.85, 0.95, 1.0), 4.0))
		Sets.omni(root, Vector3(0, 2.5, z), Color(0.85, 0.95, 1.0), 1.6, 5.0, false)
	_mark(out, Vector3(0, 0, -0.75), 0.0, true)
	_mark(out, Vector3(0, 0, 0.75), 180.0, true)
	_mark(out, Vector3(2.0, 0, -1.6))
	out["wide"] = [Vector3(2.4, 1.6, 2.0), Vector3(-0.3, 1.0, -0.2)]


## The morning ferry: a rail, benches, the wake, and the harbour city going
## small behind.
static func _ferry(root: Node3D, out: Dictionary) -> void:
	Sets.box(root, Vector3(10, 0.3, 18), Vector3(0, -0.15, 0), Sets.ship_steel(Color(0.3, 0.32, 0.33)))
	var rail := Sets.paint(Color(0.85, 0.85, 0.82), 0.6, 0.4, 0.4)
	Sets.railing(root, Vector3(-5, 0, 9), Vector3(5, 0, 9), rail)
	Sets.railing(root, Vector3(-5, 0, -9), Vector3(-5, 0, 9), rail)
	Sets.railing(root, Vector3(5, 0, -9), Vector3(5, 0, 9), rail)
	for z: float in [-4.0, 0.0]:
		Sets.box(root, Vector3(3.0, 0.45, 0.5), Vector3(-2.0, 0.45, z), Sets.wood(Color(0.3, 0.2, 0.12)))
	Sets.box(root, Vector3(10, 5, 4), Vector3(0, 2.5, -11), Sets.paint(Color(0.85, 0.85, 0.82), 0.3, 0.5, 0.3))
	Sets.plane(root, Vector2(900, 900), Vector3(0, -3.0, 0), Sets.water())
	Sets.skyline(root, Vector3(0, -3, 420), 60.0, 26, 5, -3.0, 0.12)
	_mark(out, Vector3(-0.6, 0, 7.6), 0.0)
	_mark(out, Vector3(1.0, 0, 7.0))
	_mark(out, Vector3(-2.0, 0, 0.0), INF, true)
	out["wide"] = [Vector3(3.5, 1.9, 3.0), Vector3(-0.4, 1.3, 7.8)]
