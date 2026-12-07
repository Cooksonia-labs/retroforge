class_name Sets
extends RefCounted
## The kit every place in the game is built from: physically based surfaces
## (wet asphalt, brick, poured concrete, painted steel, plaster, floorboards,
## harbour water), boxes and cylinders with bevelled edges, lamps that light
## the fog, rain, and the night around them. Cutscene stages (stages.gd) and
## mission levels (level.gd) are both made of this, so a scene before a
## mission and the mission itself look like the same world.
##
## Everything is code and shaders -- no texture files -- which is what lets a
## mission be a JSON file a person or the forge agent can write.

const ASPHALT := preload("res://shaders/asphalt.gdshader")
const MASONRY := preload("res://shaders/masonry.gdshader")
const DOOR := preload("res://shaders/rollerdoor.gdshader")
const PAINT := preload("res://shaders/paint.gdshader")
const PLASTER := preload("res://shaders/plaster.gdshader")
const BOARDS := preload("res://shaders/floorboards.gdshader")
const WATER := preload("res://shaders/water.gdshader")
const SKYLINE := preload("res://shaders/skyline.gdshader")
const SKY := preload("res://shaders/sky.gdshader")
const COBBLE := preload("res://shaders/cobble.gdshader")
const SNOW := preload("res://shaders/snow.gdshader")

## A night: sodium-lit low cloud. A day: flat grey. Dawn: warm horizon.
const SKIES := {
	"night": {"top": Color(0.012, 0.013, 0.02), "horizon": Color(0.2, 0.11, 0.06), "cloud": Color(0.22, 0.13, 0.07), "bright": 0.9},
	"storm": {"top": Color(0.008, 0.01, 0.016), "horizon": Color(0.14, 0.09, 0.06), "cloud": Color(0.16, 0.1, 0.07), "bright": 0.8},
	"day": {"top": Color(0.42, 0.45, 0.48), "horizon": Color(0.55, 0.57, 0.58), "cloud": Color(0.5, 0.52, 0.54), "bright": 1.0},
	"dawn": {"top": Color(0.12, 0.16, 0.26), "horizon": Color(0.85, 0.48, 0.28), "cloud": Color(0.5, 0.35, 0.32), "bright": 1.0},
	# abroad: a southern dusk, violet over a burnt-orange horizon
	"dusk": {"top": Color(0.09, 0.08, 0.2), "horizon": Color(0.95, 0.42, 0.2), "cloud": Color(0.55, 0.3, 0.35), "bright": 1.0},
	# a southern night: clear, deep blue, the town's glow low on the horizon
	"warm_night": {"top": Color(0.01, 0.018, 0.045), "horizon": Color(0.16, 0.1, 0.09), "cloud": Color(0.08, 0.07, 0.09), "bright": 0.9},
	# a mountain pass: low snow cloud, blue-grey and cold
	"snow": {"top": Color(0.2, 0.23, 0.28), "horizon": Color(0.42, 0.46, 0.52), "cloud": Color(0.36, 0.4, 0.46), "bright": 0.85},
	# the open sea in a gale, at night
	"sea_storm": {"top": Color(0.006, 0.009, 0.014), "horizon": Color(0.06, 0.07, 0.08), "cloud": Color(0.08, 0.09, 0.1), "bright": 0.8},
}


static func mat(shader: Shader, params: Dictionary = {}) -> ShaderMaterial:
	var m := ShaderMaterial.new()
	m.shader = shader
	for k in params:
		m.set_shader_parameter(k, params[k])
	return m


# ------------------------------------------------------------------ materials
static func asphalt(puddles := 1.1) -> ShaderMaterial:
	return mat(ASPHALT, {"puddle_amount": puddles})


static func brick(wet := 0.55, dark := false) -> ShaderMaterial:
	if dark:
		return mat(MASONRY, {"mode": 0, "wet": wet, "col_a": Color(0.24, 0.12, 0.09), "col_b": Color(0.16, 0.08, 0.06)})
	return mat(MASONRY, {"mode": 0, "wet": wet})


static func concrete(shade := 0.32, wet := 0.6, stripe := Vector2(-100, -100)) -> ShaderMaterial:
	return mat(MASONRY, {"mode": 1, "col_a": Color(shade, shade * 0.97, shade * 0.92), "wet": wet,
		"stripe_lo": stripe.x, "stripe_hi": stripe.y})


static func paint(c: Color, metallic := 0.5, rough := 0.45, wear := 0.4, extra: Dictionary = {}) -> ShaderMaterial:
	var p := {"color": c, "metallic": metallic, "rough": rough, "wear": wear, "wet": 0.0}
	p.merge(extra, true)
	return mat(PAINT, p)


static func wood(c := Color(0.2, 0.15, 0.1), crate := false) -> ShaderMaterial:
	return mat(PAINT, {"color": c, "metallic": 0.0, "rough": 0.72, "wear": 0.15, "grain_dir": 0 if not crate else 2, "crate": 1 if crate else 0, "wet": 0.0})


static func plaster(c: Color, rough := 0.85) -> ShaderMaterial:
	return mat(PLASTER, {"color": c, "rough": rough})


static func boards(c := Color(0.24, 0.15, 0.09)) -> ShaderMaterial:
	return mat(BOARDS, {"color": c})


static func lino(c: Color) -> ShaderMaterial:
	return mat(BOARDS, {"color": c, "planks": 0.0, "rough": 0.18})


static func roller_door(c := Color(0.23, 0.26, 0.28)) -> ShaderMaterial:
	return mat(DOOR, {"paint": c})


static func water() -> ShaderMaterial:
	return mat(WATER)


static func cobble(wet := 0.0, warm := true) -> ShaderMaterial:
	return mat(COBBLE, {"wet": wet, "stone": Color(0.46, 0.4, 0.33) if warm else Color(0.33, 0.33, 0.34)})


static func snow(tracks := 0.4) -> ShaderMaterial:
	return mat(SNOW, {"tracks": tracks})


## Lime-washed walls of a southern town: warm white, sun-faded, stained low.
static func whitewash(c := Color(0.8, 0.76, 0.68)) -> ShaderMaterial:
	return mat(PLASTER, {"color": c, "rough": 0.92, "grime": 0.75})


## A ship's steel: deck green or hull red, worn to rust where boots go.
static func ship_steel(c := Color(0.2, 0.26, 0.22)) -> ShaderMaterial:
	return paint(c, 0.55, 0.55, 0.45, {"ribs": 0.0})


static func glow(c: Color, energy: float) -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	m.albedo_color = c
	m.emission_enabled = true
	m.emission = c
	m.emission_energy_multiplier = energy
	return m


static func glass(tint := Color(0.6, 0.7, 0.75, 0.12)) -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	m.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	m.albedo_color = tint
	m.roughness = 0.02
	m.metallic = 0.2
	m.cull_mode = BaseMaterial3D.CULL_DISABLED
	return m


# ------------------------------------------------------------------ shapes
static func box(parent: Node, size: Vector3, pos: Vector3, material: Material, rot_y := 0.0) -> MeshInstance3D:
	var mi := MeshInstance3D.new()
	var b := BoxMesh.new()
	b.size = size
	mi.mesh = b
	mi.material_override = material
	# The masonry and paint shaders bevel a box's edges from its half size,
	# an instance uniform so one material serves every size of box.
	if material is ShaderMaterial and (material.shader == MASONRY or material.shader == PAINT):
		mi.set_instance_shader_parameter("half_size", size / 2.0)
	mi.position = pos
	mi.rotation_degrees.y = rot_y
	parent.add_child(mi)
	return mi


static func cyl(parent: Node, r: float, h: float, pos: Vector3, material: Material, segments := 24) -> MeshInstance3D:
	var mi := MeshInstance3D.new()
	var c := CylinderMesh.new()
	c.top_radius = r
	c.bottom_radius = r
	c.height = h
	c.radial_segments = segments
	mi.mesh = c
	mi.material_override = material
	mi.position = pos
	parent.add_child(mi)
	return mi


static func plane(parent: Node, size: Vector2, pos: Vector3, material: Material) -> MeshInstance3D:
	var mi := MeshInstance3D.new()
	var p := PlaneMesh.new()
	p.size = size
	p.subdivide_width = 0
	mi.mesh = p
	mi.material_override = material
	mi.position = pos
	parent.add_child(mi)
	return mi


## A wooden pallet, or a stack of them.
static func pallets(parent: Node, base: Vector3, layers: int, rot := 0.0) -> void:
	var w := wood()
	for layer in layers:
		var p := Node3D.new()
		parent.add_child(p)
		p.position = base + Vector3(0, layer * 0.145, 0)
		p.rotation_degrees.y = rot + (3.0 if layer % 2 else -2.0)
		for z in [-0.5, 0.0, 0.5]:
			box(p, Vector3(1.2, 0.09, 0.1), Vector3(0, 0.045, z), w)
		for i in 7:
			box(p, Vector3(0.14, 0.022, 1.15), Vector3(-0.53 + i * 0.177, 0.1, 0), w)


static func chair(parent: Node, pos: Vector3, rot := 0.0, material: Material = null) -> Node3D:
	var c := Node3D.new()
	parent.add_child(c)
	c.position = pos
	c.rotation_degrees.y = rot
	var m := material if material else wood(Color(0.16, 0.1, 0.06))
	box(c, Vector3(0.44, 0.04, 0.42), Vector3(0, 0.45, 0), m)
	box(c, Vector3(0.44, 0.5, 0.04), Vector3(0, 0.72, -0.2), m)
	for x in [-0.19, 0.19]:
		for z in [-0.18, 0.18]:
			box(c, Vector3(0.035, 0.45, 0.035), Vector3(x, 0.225, z), m)
	return c


static func table(parent: Node, pos: Vector3, size := Vector3(1.4, 0.76, 0.8), material: Material = null, rot := 0.0) -> Node3D:
	var t := Node3D.new()
	parent.add_child(t)
	t.position = pos
	t.rotation_degrees.y = rot
	var m := material if material else wood(Color(0.22, 0.14, 0.08))
	box(t, Vector3(size.x, 0.04, size.z), Vector3(0, size.y, 0), m)
	for x in [-1, 1]:
		for z in [-1, 1]:
			box(t, Vector3(0.05, size.y, 0.05), Vector3(x * (size.x * 0.5 - 0.06), size.y * 0.5, z * (size.z * 0.5 - 0.06)), m)
	return t


# ------------------------------------------------------------------ light
## A wall or pole lamp: housing, a glowing lens and a shadowed spot that
## lights the fog. Returns the light.
static func lamp(parent: Node, pos: Vector3, colour: Color, energy: float, angle := 58.0, reach := 18.0, tilt := -68.0) -> SpotLight3D:
	var housing := paint(Color(0.07, 0.07, 0.07), 0.8, 0.4, 0.3)
	box(parent, Vector3(0.5, 0.16, 0.36), pos, housing)
	var lens := box(parent, Vector3(0.36, 0.03, 0.26), pos + Vector3(0, -0.09, 0), glow(colour, 16.0))
	lens.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	var s := SpotLight3D.new()
	s.position = pos + Vector3(0, -0.14, 0.05)
	s.rotation_degrees = Vector3(tilt, 0, 0)
	s.light_color = colour
	s.light_energy = energy
	s.spot_range = reach
	s.spot_angle = angle
	s.spot_attenuation = 1.2
	s.light_volumetric_fog_energy = 2.0
	s.light_size = 0.15
	s.shadow_enabled = true
	s.shadow_blur = 1.4
	parent.add_child(s)
	return s


static func omni(parent: Node, pos: Vector3, colour: Color, energy: float, reach: float, shadows := true) -> OmniLight3D:
	var o := OmniLight3D.new()
	o.position = pos
	o.light_color = colour
	o.light_energy = energy
	o.omni_range = reach
	o.shadow_enabled = shadows
	o.light_volumetric_fog_energy = 1.2
	parent.add_child(o)
	return o


## A hanging bulb or pendant: a small glowing shade and a warm omni light.
static func pendant(parent: Node, pos: Vector3, colour: Color, energy: float, reach := 6.0) -> OmniLight3D:
	cyl(parent, 0.004, 0.6, pos + Vector3(0, 0.35, 0), paint(Color(0.02, 0.02, 0.02), 0.0, 0.6, 0.0))
	var shade := MeshInstance3D.new()
	var c := CylinderMesh.new()
	c.top_radius = 0.06
	c.bottom_radius = 0.2
	c.height = 0.18
	shade.mesh = c
	shade.material_override = paint(Color(0.05, 0.06, 0.05), 0.6, 0.4, 0.2)
	shade.position = pos
	parent.add_child(shade)
	var bulb := MeshInstance3D.new()
	var s := SphereMesh.new()
	s.radius = 0.05
	s.height = 0.1
	bulb.mesh = s
	bulb.material_override = glow(colour, 20.0)
	bulb.position = pos + Vector3(0, -0.06, 0)
	bulb.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	parent.add_child(bulb)
	return omni(parent, pos + Vector3(0, -0.15, 0), colour, energy, reach)


# ------------------------------------------------------------------ air
## Rain: CPU particles, so it falls the same on every renderer and on the
## software renderer the test renders use. Drops near the lens fade out.
static func rain(parent: Node, centre: Vector3, extent := Vector3(14, 0.5, 12), amount := 6000, heavy := false) -> CPUParticles3D:
	var r := CPUParticles3D.new()
	r.name = "Rain"
	r.amount = amount
	r.lifetime = 1.3
	r.preprocess = 1.3
	r.emission_shape = CPUParticles3D.EMISSION_SHAPE_BOX
	r.emission_box_extents = extent
	r.direction = Vector3(0.18 if heavy else 0.08, -1, 0.04)
	r.spread = 3.0
	r.initial_velocity_min = 9.0
	r.initial_velocity_max = 12.0
	r.gravity = Vector3(0, -2, 0)
	r.local_coords = false
	var q := QuadMesh.new()
	q.size = Vector2(0.011, 0.5)
	var m := StandardMaterial3D.new()
	m.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	m.albedo_color = Color(0.85, 0.9, 1.0, 0.3)
	m.emission_enabled = true
	m.emission = Color(0.6, 0.65, 0.75)
	m.emission_energy_multiplier = 0.08
	m.roughness = 0.2
	m.billboard_mode = BaseMaterial3D.BILLBOARD_FIXED_Y
	m.billboard_keep_scale = true
	m.distance_fade_mode = BaseMaterial3D.DISTANCE_FADE_PIXEL_ALPHA
	m.distance_fade_min_distance = 0.6
	m.distance_fade_max_distance = 2.2
	q.material = m
	r.mesh = q
	r.position = centre
	parent.add_child(r)
	return r


## The world's light and air: sky, ambient, fog, tone mapping, reflections.
## `kind` is night, storm, day or dawn; `interior` darkens the sky's share.
## "high": occlusion, reflections and volumetric fog; "ultra": adds
## screen-space bounce light and signed-distance-field global illumination
## outdoors (heavy -- a strong GPU only).
static var quality := "high"
## Soft-edged sun shadows (PCSS). Cheap on a GPU; the software renderer the
## trailer is recorded on turns them off to finish in time.
static var soft_shadows := true


static func environment(parent: Node, kind: String, interior := false, fog := 0.026) -> WorldEnvironment:
	var s: Dictionary = SKIES.get(kind, SKIES["night"])
	var env := Environment.new()
	var sky := Sky.new()
	var sm := mat(SKY, {"top_color": s["top"], "horizon_color": s["horizon"], "cloud_light": s["cloud"], "brightness": s["bright"]})
	if kind == "dawn":
		sm.set_shader_parameter("sun_dir", Vector3(0.6, 0.08, -0.8).normalized())
	sky.sky_material = sm
	sky.radiance_size = Sky.RADIANCE_SIZE_64
	env.background_mode = Environment.BG_SKY
	env.sky = sky
	env.ambient_light_source = Environment.AMBIENT_SOURCE_SKY
	env.ambient_light_energy = (0.35 if interior else 1.1) * (2.0 if kind in ["day", "snow"] else (1.4 if kind == "dusk" else 1.0))
	env.reflected_light_source = Environment.REFLECTION_SOURCE_SKY
	env.tonemap_mode = Environment.TONE_MAPPER_AGX
	env.tonemap_exposure = 2.1 if kind in ["night", "storm", "warm_night", "sea_storm"] else 1.3
	env.ssr_enabled = true
	env.ssr_max_steps = 72
	env.ssr_fade_in = 0.05
	env.ssr_fade_out = 1.5
	env.ssr_depth_tolerance = 0.3
	env.ssao_enabled = true
	env.ssao_radius = 1.2
	env.ssao_intensity = 2.0
	# light that bounces: a lamp on a wall warms the floor under it
	env.ssil_enabled = quality == "ultra"
	env.ssil_radius = 4.0
	env.ssil_intensity = 1.1
	env.sdfgi_enabled = quality == "ultra" and not interior
	env.sdfgi_use_occlusion = true
	env.glow_enabled = true
	env.glow_intensity = 0.7
	env.glow_bloom = 0.04
	env.glow_hdr_threshold = 1.1
	env.glow_blend_mode = Environment.GLOW_BLEND_MODE_SOFTLIGHT
	env.fog_enabled = true
	match kind:
		"night", "storm":
			env.fog_light_color = Color(0.14, 0.1, 0.08)
		"warm_night":
			env.fog_light_color = Color(0.1, 0.08, 0.09)
		"sea_storm":
			env.fog_light_color = Color(0.05, 0.06, 0.07)
		"dusk":
			env.fog_light_color = Color(0.62, 0.36, 0.26)
		"snow":
			env.fog_light_color = Color(0.62, 0.66, 0.72)
		_:
			env.fog_light_color = Color(0.5, 0.52, 0.55)
	env.fog_density = (0.0045 if kind in ["day", "dawn", "dusk", "snow"] else 0.008) if not interior else 0.002
	env.fog_sky_affect = 0.4
	env.volumetric_fog_enabled = fog > 0.0
	env.volumetric_fog_density = fog
	env.volumetric_fog_albedo = Color(0.8, 0.82, 0.85)
	env.volumetric_fog_emission = Color(0.006, 0.005, 0.005)
	env.volumetric_fog_length = 48.0
	env.volumetric_fog_anisotropy = 0.55
	env.volumetric_fog_temporal_reprojection_enabled = true
	env.adjustment_enabled = true
	env.adjustment_saturation = 0.9
	env.adjustment_contrast = 1.08
	var we := WorldEnvironment.new()
	we.environment = env
	parent.add_child(we)
	return we


## The moon or the overcast day: one shadowed directional light.
static func sun(parent: Node, kind: String) -> DirectionalLight3D:
	var d := DirectionalLight3D.new()
	d.shadow_enabled = true
	if soft_shadows:
		d.light_angular_distance = 0.6    # a soft-edged shadow, not a pencil line
	d.shadow_blur = 1.4
	d.directional_shadow_max_distance = 45.0
	match kind:
		"day":
			d.rotation_degrees = Vector3(-55, 30, 0)
			d.light_color = Color(0.85, 0.88, 0.92)
			d.light_energy = 0.7
		"dawn":
			d.rotation_degrees = Vector3(-8, -140, 0)
			d.light_color = Color(1.0, 0.62, 0.4)
			d.light_energy = 1.1
		"dusk":
			d.rotation_degrees = Vector3(-9, 60, 0)
			d.light_color = Color(1.0, 0.55, 0.32)
			d.light_energy = 1.3
		"snow":
			d.rotation_degrees = Vector3(-40, 20, 0)
			d.light_color = Color(0.8, 0.86, 0.95)
			d.light_energy = 0.55
		"warm_night":
			d.rotation_degrees = Vector3(-52, 15, 0)
			d.light_color = Color(0.5, 0.6, 0.85)
			d.light_energy = 0.16
		_:
			d.rotation_degrees = Vector3(-48, -35, 0)
			d.light_color = Color(0.55, 0.65, 0.9)
			d.light_energy = 0.12
	d.light_volumetric_fog_energy = 0.5
	parent.add_child(d)
	return d


## Distant towers in a ring, so no place is an island in the void.
static func skyline(parent: Node, centre: Vector3, near: float, count := 26, seed := 7, low := 0.0, glow_k := 0.7) -> void:
	var rng := RandomNumberGenerator.new()
	rng.seed = seed
	for i in count:
		var angle := TAU * float(i) / float(count) + rng.randf_range(-0.1, 0.1)
		var r := near + rng.randf_range(30.0, 110.0)
		var w := rng.randf_range(8, 18)
		var h := rng.randf_range(25, 90)
		var t := box(parent, Vector3(w, h, w), centre + Vector3(cos(angle) * r, h * 0.5 + low, sin(angle) * r),
			mat(SKYLINE, {"seed": float(i) * 3.7 + seed, "glow": glow_k}), rng.randf_range(0, 90))
		t.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		if h > 60.0:
			var beacon := box(parent, Vector3(0.5, 0.5, 0.5), t.position + Vector3(0, h * 0.5 + 0.4, 0), glow(Color(1, 0.12, 0.08), 12.0))
			beacon.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF


## A range of mountains on the horizon, snow on the upper slopes: one ring
## mesh, heights from noise, so the pass sits inside real peaks.
static func mountains(parent: Node, centre: Vector3, near: float, height := 70.0, seed := 3) -> MeshInstance3D:
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var n := FastNoiseLite.new()
	n.seed = seed
	n.frequency = 0.9
	var segs := 160
	var rings := [near, near + 60.0, near + 160.0]
	var pts := []
	for r in rings.size():
		var row := []
		for i in segs + 1:
			var a := TAU * float(i) / segs
			var h := 0.0
			if r == 1:
				h = height * (0.45 + 0.55 * absf(n.get_noise_1d(float(i) * 0.18))) + height * 0.35 * maxf(0.0, n.get_noise_1d(float(i) * 0.6 + 40.0))
			elif r == 2:
				h = height * 0.3
			row.append(centre + Vector3(cos(a) * rings[r], h - 2.0, sin(a) * rings[r]))
		pts.append(row)
	for r in rings.size() - 1:
		for i in segs:
			var a: Vector3 = pts[r][i]
			var b: Vector3 = pts[r][i + 1]
			var c: Vector3 = pts[r + 1][i]
			var d: Vector3 = pts[r + 1][i + 1]
			for v in [a, c, b, b, c, d]:
				st.set_color(Color(1, 1, 1) if v.y > height * 0.55 else Color(0.2, 0.22, 0.25))
				st.add_vertex(v)
	st.generate_normals()
	var m := MeshInstance3D.new()
	m.mesh = st.commit()
	var mat := StandardMaterial3D.new()
	mat.vertex_color_use_as_albedo = true
	mat.albedo_color = Color(0.78, 0.82, 0.9)
	mat.roughness = 0.9
	m.material_override = mat
	m.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	parent.add_child(m)
	return m


## A southern town climbing the hills around: low lime-washed houses in
## terraces, windows lit warm, a bell tower or two against the sky.
static func town(parent: Node, centre: Vector3, near: float, seed := 5) -> void:
	var rng := RandomNumberGenerator.new()
	rng.seed = seed
	var wall := whitewash(Color(0.62, 0.58, 0.52))
	for i in 170:
		var angle := rng.randf_range(0.0, TAU)
		var r := near + rng.randf_range(10.0, 150.0)
		var climb := (r - near) * 0.22            # the hill rises away from the water
		var w := rng.randf_range(6, 13)
		var h := rng.randf_range(6, 13)
		var t := box(parent, Vector3(w, h, rng.randf_range(6, 11)), centre + Vector3(cos(angle) * r, h * 0.5 + climb, sin(angle) * r),
			mat(SKYLINE, {"seed": float(i) * 1.9 + seed, "glow": 0.55}) if i % 3 != 0 else wall, rng.randf_range(0, 90))
		t.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	for k in 3:
		var a := rng.randf_range(0.0, TAU)
		var r := near + rng.randf_range(40.0, 120.0)
		var base := centre + Vector3(cos(a) * r, (r - near) * 0.22, sin(a) * r)
		var tower := box(parent, Vector3(4, 26, 4), base + Vector3(0, 13, 0), wall)
		tower.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		var belfry := box(parent, Vector3(3.0, 0.4, 3.0), base + Vector3(0, 26.4, 0), glow(Color(1.0, 0.75, 0.45), 4.0))
		belfry.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF


# ------------------------------------------------------------------ abroad
## Snow: slow, drifting flakes. CPU particles, like the rain.
static func snowfall(parent: Node, centre: Vector3, extent := Vector3(14, 0.5, 12), amount := 2500) -> CPUParticles3D:
	var r := CPUParticles3D.new()
	r.name = "Snow"
	r.amount = amount
	r.lifetime = 6.0
	r.preprocess = 6.0
	r.emission_shape = CPUParticles3D.EMISSION_SHAPE_BOX
	r.emission_box_extents = extent
	r.direction = Vector3(0.3, -1, 0.1)
	r.spread = 25.0
	r.initial_velocity_min = 0.8
	r.initial_velocity_max = 1.6
	r.gravity = Vector3(0, -0.4, 0)
	r.local_coords = false
	var q := QuadMesh.new()
	q.size = Vector2(0.025, 0.025)
	var m := StandardMaterial3D.new()
	m.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	m.albedo_color = Color(1, 1, 1, 0.85)
	m.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	m.billboard_mode = BaseMaterial3D.BILLBOARD_ENABLED
	m.distance_fade_mode = BaseMaterial3D.DISTANCE_FADE_PIXEL_ALPHA
	m.distance_fade_min_distance = 0.4
	m.distance_fade_max_distance = 1.4
	q.material = m
	r.mesh = q
	r.position = centre
	parent.add_child(r)
	return r


## A string of festoon bulbs between two points, sagging, with a few real
## lights along it (the rest glow but light nothing, to keep it cheap).
static func festoon(parent: Node, a: Vector3, b: Vector3, bulbs := 14, sag := 0.6, colour := Color(1.0, 0.72, 0.42)) -> void:
	var wire := paint(Color(0.03, 0.03, 0.03), 0.0, 0.6, 0.0)
	var bulb_mat := glow(colour, 9.0)
	for i in bulbs + 1:
		var t := float(i) / bulbs
		var p := a.lerp(b, t) + Vector3(0, -sag * 4.0 * t * (1.0 - t), 0)
		var bulb := MeshInstance3D.new()
		var sm := SphereMesh.new()
		sm.radius = 0.045
		sm.height = 0.09
		bulb.mesh = sm
		bulb.material_override = bulb_mat
		bulb.position = p
		bulb.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		parent.add_child(bulb)
		if i < bulbs:
			var q := a.lerp(b, float(i + 1) / bulbs) + Vector3(0, -sag * 4.0 * (float(i + 1) / bulbs) * (1.0 - float(i + 1) / bulbs), 0)
			var seg := box(parent, Vector3(0.008, 0.008, p.distance_to(q)), (p + q) * 0.5, wire)
			seg.transform = Transform3D(Basis.looking_at(q - p, Vector3.UP), (p + q) * 0.5)
			seg.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		if i % 5 == 2:
			omni(parent, p + Vector3(0, -0.1, 0), colour, 1.6, 5.5, false)


## A market stall: four poles, a striped canvas roof, a counter, produce.
static func stall(parent: Node, pos: Vector3, rot := 0.0, canvas := Color(0.55, 0.12, 0.1), seed := 1) -> Node3D:
	var n := Node3D.new()
	n.position = pos
	n.rotation.y = deg_to_rad(rot)
	parent.add_child(n)
	var pole := wood(Color(0.2, 0.14, 0.09))
	for x: float in [-1.2, 1.2]:
		for z: float in [-0.7, 0.7]:
			cyl(n, 0.035, 2.4, Vector3(x, 1.2, z), pole, 8)
	var roof := box(n, Vector3(2.8, 0.04, 1.9), Vector3(0, 2.45, 0), paint(canvas, 0.0, 0.85, 0.3))
	roof.rotation.x = deg_to_rad(-8)
	box(n, Vector3(2.4, 0.85, 0.6), Vector3(0, 0.43, 0.45), wood(Color(0.25, 0.18, 0.11), true))
	var rng := RandomNumberGenerator.new()
	rng.seed = seed
	var fruit := [Color(0.85, 0.42, 0.08), Color(0.7, 0.1, 0.07), Color(0.35, 0.5, 0.12), Color(0.85, 0.7, 0.15)]
	for i in 6:
		var c: Color = fruit[rng.randi() % fruit.size()]
		box(n, Vector3(0.36, 0.12, 0.26), Vector3(-0.95 + i * 0.38, 0.92, 0.45), paint(c, 0.0, 0.6, 0.1))
	pendant(n, Vector3(0, 2.1, 0.1), Color(1.0, 0.78, 0.5), 2.2, 5.0)
	return n


## A railing: posts and two rails, for a deck, a terrace or a quay.
static func railing(parent: Node, a: Vector3, b: Vector3, material: Material, h := 1.05) -> void:
	var length := a.distance_to(b)
	var dir := (b - a).normalized()
	var posts := int(length / 1.5) + 1
	for i in posts + 1:
		cyl(parent, 0.025, h, a + dir * (length * float(i) / posts) + Vector3(0, h * 0.5, 0), material, 8)
	for y: float in [h, h * 0.55]:
		var rail := box(parent, Vector3(0.04, 0.04, length), (a + b) * 0.5 + Vector3(0, y, 0), material)
		rail.transform = Transform3D(Basis.looking_at(dir, Vector3.UP), (a + b) * 0.5 + Vector3(0, y, 0))


## A palm: a leaning trunk and a crown of fronds.
static func palm(parent: Node, pos: Vector3, height := 6.0, lean := 8.0) -> void:
	var n := Node3D.new()
	n.position = pos
	n.rotation_degrees = Vector3(lean, randf() * 360.0, 0)
	parent.add_child(n)
	cyl(n, 0.16, height, Vector3(0, height * 0.5, 0), paint(Color(0.3, 0.24, 0.17), 0.0, 0.95, 0.4), 10)
	var leaf := paint(Color(0.12, 0.22, 0.08), 0.0, 0.8, 0.2)
	for i in 9:
		var f := box(n, Vector3(0.32, 0.03, 2.4), Vector3(0, height, 0), leaf)
		f.rotation_degrees = Vector3(-28, i * 40.0, 0)
		f.translate_object_local(Vector3(0, 0, -1.0))
