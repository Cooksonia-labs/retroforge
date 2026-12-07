class_name RealRig
extends Node3D
## How a mission is drawn: the realistic world around the rules. Sky, light,
## fog and rain for the mission's ATMOSPHERE; the physically based surface of
## every kind of wall and floor the level is built from; lamps that light the
## fog; the lens finish; night vision. Nothing here changes who can see whom
## -- that is game.gd's visibility_at, computed from the lamps in code.
##
## A mission's "atmosphere" (all optional):
##   {"sky": "night" | "storm" | "dawn" | "day",  "rain": 0..1,  "fog": 0..0.05,
##    "wall": "brick" | "concrete" | "plaster",   "floor": "concrete" | "lino" | "boards",
##    "water": true -- the level stands in harbour water (a ship, a pier)}
## and, for places away from the harbour city:
##    "sky": "dusk" | "warm_night" | "snow" | "sea_storm",
##    "ground": "asphalt" | "cobble" | "snow" | "deck",
##    "wall": "whitewash" | "stone" | "steel",
##    "horizon": "city" | "town" | "mountains" | "sea",
##    "moving": metres a second the world streams past (a train)

var atmosphere := {}
var environment: Environment
var moon: DirectionalLight3D
var post: MeshInstance3D
var post_material: ShaderMaterial
var rain: CPUParticles3D
var follow: Node3D
var exposure := 1.0

var _surfaces := {}
var _bounds := Rect2()
var _ground: MeshInstance3D
var _flood: MeshInstance3D
var _rushing: Array[Node3D] = []
var _rush_span := 240.0
var _rng := RandomNumberGenerator.new()
var _lightning_in := 8.0
var _flash := 0.0
var _night_vision := false
var _base_ambient := 1.0


func setup(atmo: Dictionary, seed_text: String) -> void:
	atmosphere = atmo
	_rng.seed = hash(seed_text)
	var kind := sky()
	var we := Sets.environment(self, kind, false, float(atmo.get("fog", 0.013)))
	environment = we.environment
	_base_ambient = environment.ambient_light_energy
	moon = Sets.sun(self, kind)
	post_material = ShaderMaterial.new()
	post_material.shader = load("res://shaders/post.gdshader")
	post_material.render_priority = -128
	post = MeshInstance3D.new()
	var q := QuadMesh.new()
	q.size = Vector2(2, 2)
	post.mesh = q
	post.material_override = post_material
	post.extra_cull_margin = 16384.0
	post.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	var amount := rain_amount()
	if amount > 0.01:
		rain = Sets.rain(self, Vector3(0, 11, 0), Vector3(16, 0.5, 16), int(7000 * amount), kind in ["storm", "sea_storm"])
	elif float(atmo.get("snow", 0.0)) > 0.0:
		rain = Sets.snowfall(self, Vector3(0, 9, 0), Vector3(16, 0.5, 16), int(3000 * float(atmo["snow"])))
	set_exposure(exposure)


func sky() -> String:
	return str(atmosphere.get("sky", "night"))


func rain_amount() -> float:
	return clampf(float(atmosphere.get("rain", 0.0)), 0.0, 1.0)


func wet() -> float:
	if float(atmosphere.get("snow", 0.0)) > 0.0:
		return 0.15
	return 0.7 if rain_amount() > 0.05 else 0.25


# ------------------------------------------------------------------ surfaces
## The material for one kind of surface: wall, low, floor, ground or trim.
func surface(kind: String) -> Material:
	if _surfaces.has(kind):
		return _surfaces[kind]
	var m: Material
	var w := wet()
	match kind:
		"ground":
			match str(atmosphere.get("ground", "asphalt")):
				"cobble": m = Sets.cobble(w if rain_amount() > 0.05 else 0.0)
				"snow": m = Sets.snow()
				"deck": m = Sets.ship_steel()
				_: m = Sets.asphalt(1.1 if rain_amount() > 0.05 else 0.35)
		"wall":
			match str(atmosphere.get("wall", "brick")):
				"concrete": m = Sets.concrete(0.34, w * 0.8)
				"plaster": m = Sets.plaster(Color(0.5, 0.5, 0.47))
				"whitewash": m = Sets.whitewash()
				"stone": m = Sets.concrete(0.42, w * 0.6)
				"steel": m = Sets.paint(Color(0.3, 0.09, 0.07), 0.6, 0.5, 0.3, {"ribs": 3.0})
				_: m = Sets.brick(w * 0.8)
		"low":
			match str(atmosphere.get("wall", "brick")):
				"whitewash": m = Sets.whitewash(Color(0.72, 0.68, 0.6))
				"steel": m = Sets.ship_steel(Color(0.26, 0.08, 0.07))
				_: m = Sets.concrete(0.3, w)
		"floor":
			match str(atmosphere.get("floor", "concrete")):
				"deck": m = Sets.ship_steel(Color(0.18, 0.2, 0.19))
				"tile": m = Sets.lino(Color(0.48, 0.3, 0.2))
				"lino": m = Sets.lino(Color(0.3, 0.32, 0.31))
				"boards": m = Sets.boards()
				_: m = Sets.concrete(0.26, 0.15)
		_:
			m = Sets.paint(Color(0.11, 0.115, 0.12), 0.75, 0.42, 0.45)
	_surfaces[kind] = m
	return m


# ------------------------------------------------------------------ the city around
func build_skyline(level: Level) -> void:
	var w := level.cols * level.cell
	var d := level.rows.size() * level.cell
	var centre := Vector3(w * 0.5, 0, d * 0.5)
	_bounds = Rect2(0, 0, w, d)
	var reach := maxf(w, d) * 0.6 + 110.0
	match str(atmosphere.get("horizon", "city")):
		"city":
			Sets.skyline(self, centre, reach, 30, hash(level.name) % 97, 0.0, 0.3)
		"town":
			Sets.town(self, centre, reach * 0.7, hash(level.name) % 97)
		"mountains":
			Sets.mountains(self, centre, reach + 60.0, 95.0, hash(level.name) % 97)
		"sea", "none":
			pass
	if bool(atmosphere.get("water", false)) or str(atmosphere.get("horizon", "")) == "sea":
		Sets.plane(self, Vector2(900, 900), centre + Vector3(0, -1.4, 0), Sets.water())
		if bool(atmosphere.get("water", false)):
			return
	# on an island the ground stops a little past the level and the sea begins
	var size := Vector2(w + 14.0, d + 14.0) if str(atmosphere.get("horizon", "")) == "sea" else Vector2(700, 700)
	var ground := Sets.plane(self, size, centre + Vector3(0, -0.03, 0), surface("ground"))
	ground.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	_ground = ground
	if float(atmosphere.get("moving", 0.0)) > 0.0:
		_build_rushing(centre, w, d)


# ------------------------------------------------------------------ lamps
## Lamps as light, not as markers: warmer sodium outdoors, the fog lit
## under them, and a little more punch than the rule's own number.
func style_lamp(light: StealthLight, outdoor: bool) -> void:
	light.lamp.light_volumetric_fog_energy = 1.1 if outdoor else 0.6
	light.lamp.light_energy *= 2.0
	light.lamp.shadow_blur = 1.2
	if light.lamp is OmniLight3D:
		(light.lamp as OmniLight3D).omni_attenuation = 1.4
	# Something holds it up: a steel pole and arm outdoors, a cord indoors.
	var steel := Sets.paint(Color(0.09, 0.1, 0.1), 0.8, 0.4, 0.5)
	var top := StealthLight.MOUNT_HEIGHT + 0.27
	if outdoor:
		Sets.cyl(light, 0.07, top + 1.2, Vector3(0.75, (top + 1.2) * 0.5, 0), steel, 12)
		Sets.box(light, Vector3(0.8, 0.06, 0.06), Vector3(0.38, top + 0.05, 0), steel)
	else:
		Sets.cyl(light, 0.006, 3.4 - top + 0.4, Vector3(0, top + (3.4 - top + 0.4) * 0.5, 0), steel, 6)


# ------------------------------------------------------------------ people
func dress(model: Node3D, _role: String, _variant: int, _remember := true) -> void:
	Characters.set_wet(model, wet())


# ------------------------------------------------------------------ the camera
func attach_post(camera: Camera3D) -> void:
	if post.get_parent():
		post.get_parent().remove_child(post)
	camera.add_child(post)


func set_exposure(value: float) -> void:
	exposure = value
	if post_material:
		post_material.set_shader_parameter("exposure", value)


func night_vision(on: bool) -> void:
	_night_vision = on
	post_material.set_shader_parameter("nv", 1.0 if on else 0.0)
	environment.ambient_light_energy = _base_ambient * (4.0 if on else 1.0)


# ------------------------------------------------------------------ set-pieces
## A ship going down: water inside the level, rising with k (0..1).
func set_flood(k: float) -> void:
	if _flood == null:
		_flood = Sets.plane(self, _bounds.size + Vector2(4, 4), Vector3(_bounds.size.x * 0.5, -0.2, _bounds.size.y * 0.5), Sets.water())
	_flood.position.y = lerpf(-0.2, 0.85, k)


## A train: poles and trees on both sides stream past at the "moving" speed,
## and the snow slides under them, so a carriage that stands still is moving.
func _build_rushing(centre: Vector3, w: float, d: float) -> void:
	var pole := Sets.paint(Color(0.16, 0.12, 0.09), 0.0, 0.8, 0.2)
	var pine := StandardMaterial3D.new()
	pine.albedo_color = Color(0.06, 0.1, 0.08)
	pine.roughness = 0.95
	for i in 24:
		var x := float(i) * _rush_span / 24.0
		for side in [-1.0, 1.0]:
			var n := Node3D.new()
			add_child(n)
			n.position = Vector3(x - _rush_span * 0.5 + centre.x, 0, centre.z + side * (d * 0.5 + 6.0 + _rng.randf_range(0, 14)))
			if (i + int(side)) % 3 == 0:
				Sets.cyl(n, 0.12, 7.0, Vector3(0, 3.5, 0), pole, 8)
			else:
				var cone := MeshInstance3D.new()
				var cm := CylinderMesh.new()
				cm.top_radius = 0.0
				cm.bottom_radius = _rng.randf_range(1.2, 2.2)
				cm.height = _rng.randf_range(5.0, 9.0)
				cone.mesh = cm
				cone.material_override = pine
				cone.position.y = cm.height * 0.5
				n.add_child(cone)
			_rushing.append(n)


func _move_world(delta: float) -> void:
	var v := float(atmosphere.get("moving", 0.0))
	if v <= 0.0:
		return
	var cx := _bounds.size.x * 0.5
	for n in _rushing:
		n.position.x -= v * delta
		if n.position.x < cx - _rush_span * 0.5:
			n.position.x += _rush_span
	if _ground and _ground.material_override is ShaderMaterial:
		var m := _ground.material_override as ShaderMaterial
		var sc: Vector2 = m.get_shader_parameter("scroll") if m.get_shader_parameter("scroll") != null else Vector2.ZERO
		m.set_shader_parameter("scroll", sc + Vector2(v * delta, 0))


func _process(delta: float) -> void:
	_move_world(delta)
	if follow and rain:
		rain.global_position = follow.global_position + Vector3(0, 11, 0)
	if sky() not in ["storm", "sea_storm"]:
		return
	_lightning_in -= delta
	if _lightning_in <= 0.0:
		_lightning_in = _rng.randf_range(6.0, 16.0)
		_flash = 0.4
	if _flash > 0.0:
		_flash = maxf(0.0, _flash - delta)
		var k := 1.0 if fmod(_flash, 0.12) > 0.05 else 0.25
		moon.light_energy = 0.12 + 5.0 * k * _flash
		if _flash == 0.0:
			moon.light_energy = 0.12
