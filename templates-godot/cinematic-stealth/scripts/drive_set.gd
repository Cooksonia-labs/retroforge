class_name DriveSet
extends Node3D
## A road to drive at night: two lanes along a southern coast, a sea wall and
## railing on the left, lime-washed houses and parked cars on the right, lamps,
## palms, oncoming traffic -- and two cars on it, yours and the one you are
## chasing.
##
## Built in code from a seed, a long way from the level, so the chapter's own
## streets and this road never meet. Everything is in this node's space.

const WIDTH := 8.0            # carriageway, two lanes
const PAVE := 2.4             # inland pavement
const PROM := 1.8             # seaward promenade
const STEP := 4.0             # metres between road samples
const SEA := -2.6

var road := Curve3D.new()
var length := 0.0
var player_car: Car
var target_car: Car
var traffic: Array[Node3D] = []
var _traffic_offset: Array[float] = []
var _rng := RandomNumberGenerator.new()
var _batches := {}            # material -> SurfaceTool: thousands of small boxes, one draw each
var _unit_box := BoxMesh.new()


## Lays out about `metres` of road from `seed`. The first 60 m are straight
## so both cars start cleanly.
func build(seed: int, metres := 1500.0) -> void:
	_rng.seed = seed
	var heading := 0.0
	var at := Vector3.ZERO
	road.bake_interval = 1.0
	road.add_point(at)
	at += Vector3(0, 0, 60)
	road.add_point(at)
	var travelled := 60.0
	while travelled < metres:
		heading += _rng.randf_range(-0.5, 0.5)
		heading = clampf(heading, -0.9, 0.9)       # the coast keeps the road honest
		var leg := _rng.randf_range(70.0, 120.0)
		at += Vector3(sin(heading), 0, cos(heading)) * leg
		road.add_point(at)
		travelled += leg
	_smooth()
	length = road.get_baked_length()
	_surfaces()
	_houses()
	_furniture()
	_sea()
	_flush()


## A box into the batch for its material, placed by `xform` in this node's
## space. Nothing is drawn until _flush().
func _bbox(material: Material, xform: Transform3D, size: Vector3) -> void:
	if not _batches.has(material):
		var st := SurfaceTool.new()
		st.begin(Mesh.PRIMITIVE_TRIANGLES)
		_batches[material] = st
	(_batches[material] as SurfaceTool).append_from(_unit_box, 0, xform * Transform3D(Basis.from_scale(size), Vector3.ZERO))


func _flush() -> void:
	for material in _batches:
		var mi := MeshInstance3D.new()
		mi.mesh = (_batches[material] as SurfaceTool).commit()
		mi.material_override = material
		add_child(mi)
	_batches.clear()


func _flat(c: Color, rough := 0.6, metallic := 0.0) -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	m.albedo_color = c
	m.roughness = rough
	m.metallic = metallic
	return m


## Catmull-Rom handles on every point, so the bends are bends and not kinks.
func _smooth() -> void:
	var n := road.point_count
	for i in range(1, n - 1):
		var tangent := (road.get_point_position(i + 1) - road.get_point_position(i - 1)) * 0.22
		road.set_point_in(i, -tangent)
		road.set_point_out(i, tangent)


## The frame of the road at `offset`: origin on the centre line, +X to the
## right of travel, -Z along it.
func frame(offset: float) -> Transform3D:
	return road.sample_baked_with_rotation(clampf(offset, 0.0, length))


func point(offset: float, across: float, up := 0.0) -> Vector3:
	var t := frame(offset)
	return t.origin + t.basis.x * across + Vector3(0, up, 0)


## A strip along the whole road between two distances across it, at two
## heights: road, pavements, kerbs and the sea wall are all strips. Returns
## the mesh, and adds matching collision when `solid`.
func _strip(a: float, b: float, ya: float, yb: float, material: Material, solid := true, u_scale := 1.0) -> MeshInstance3D:
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var faces := PackedVector3Array()
	var steps := int(length / STEP)
	for i in steps:
		var o0 := i * STEP
		var o1 := minf((i + 1) * STEP, length)
		var p00 := point(o0, a, ya)
		var p01 := point(o0, b, yb)
		var p10 := point(o1, a, ya)
		var p11 := point(o1, b, yb)
		var v0 := o0 / 8.0 * u_scale
		var v1 := o1 / 8.0 * u_scale
		for tri: Array in [[p00, Vector2(0, v0), p10, Vector2(0, v1), p01, Vector2(1, v0)], [p01, Vector2(1, v0), p10, Vector2(0, v1), p11, Vector2(1, v1)]]:
			for k in 3:
				st.set_uv(tri[k * 2 + 1])
				st.add_vertex(tri[k * 2])
				faces.append(tri[k * 2])
	st.generate_normals()
	st.generate_tangents()
	var mi := MeshInstance3D.new()
	mi.mesh = st.commit()
	mi.material_override = material
	add_child(mi)
	if solid:
		var body := StaticBody3D.new()
		var shape := CollisionShape3D.new()
		var concave := ConcavePolygonShape3D.new()
		concave.backface_collision = true
		concave.set_faces(faces)
		shape.shape = concave
		body.add_child(shape)
		add_child(body)
	return mi


func _surfaces() -> void:
	var tarmac := Sets.asphalt(0.25)
	_strip(-WIDTH * 0.5, WIDTH * 0.5, 0.0, 0.0, tarmac)
	var kerb := Sets.concrete(0.42, 0.1)
	_strip(WIDTH * 0.5, WIDTH * 0.5, 0.0, 0.16, kerb)
	_strip(-WIDTH * 0.5, -WIDTH * 0.5, 0.16, 0.0, kerb)
	var stone := Sets.cobble(0.05)
	_strip(WIDTH * 0.5, WIDTH * 0.5 + PAVE, 0.16, 0.16, stone)
	_strip(-WIDTH * 0.5 - PROM, -WIDTH * 0.5, 0.16, 0.16, stone)
	# the land behind the houses, climbing a little, so no gap shows
	_strip(WIDTH * 0.5 + PAVE, WIDTH * 0.5 + 70.0, 0.16, 6.0, Sets.cobble(0.0), false, 4.0)
	# the sea wall, straight down from the promenade to the water
	_strip(-WIDTH * 0.5 - PROM, -WIDTH * 0.5 - PROM, SEA - 0.4, 0.16, Sets.concrete(0.3, 0.8))
	_lines()
	_walls()


## White paint: a dashed centre line and solid edge lines, as one mesh.
func _lines() -> void:
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var o := 0.0
	while o < length - 4.0:
		_quad(st, o, o + 3.0, -0.07, 0.07)
		o += 8.0
	var e := 0.0
	while e < length - STEP:
		_quad(st, e, e + STEP, WIDTH * 0.5 - 0.35, WIDTH * 0.5 - 0.22)
		_quad(st, e, e + STEP, -WIDTH * 0.5 + 0.22, -WIDTH * 0.5 + 0.35)
		e += STEP
	st.generate_normals()
	var mi := MeshInstance3D.new()
	mi.mesh = st.commit()
	var paint := StandardMaterial3D.new()
	paint.albedo_color = Color(0.82, 0.8, 0.74)
	paint.roughness = 0.6
	mi.material_override = paint
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(mi)


func _quad(st: SurfaceTool, o0: float, o1: float, a: float, b: float) -> void:
	var y := 0.012
	var p00 := point(o0, a, y)
	var p01 := point(o0, b, y)
	var p10 := point(o1, a, y)
	var p11 := point(o1, b, y)
	for p: Vector3 in [p00, p10, p01, p01, p10, p11]:
		st.add_vertex(p)


## Invisible walls at the back of the inland pavement and along the railing,
## so a car leaves the road only by hitting something.
func _walls() -> void:
	for spec: Array in [[WIDTH * 0.5 + PAVE, 3.0], [-WIDTH * 0.5 - PROM + 0.05, 1.2]]:
		var across: float = spec[0]
		var faces := PackedVector3Array()
		var steps := int(length / STEP)
		for i in steps:
			var o0 := i * STEP
			var o1 := minf((i + 1) * STEP, length)
			var a0 := point(o0, across, 0.0)
			var a1 := point(o1, across, 0.0)
			var b0 := a0 + Vector3(0, spec[1], 0)
			var b1 := a1 + Vector3(0, spec[1], 0)
			faces.append_array([a0, a1, b0, b0, a1, b1])
		var body := StaticBody3D.new()
		var shape := CollisionShape3D.new()
		var concave := ConcavePolygonShape3D.new()
		concave.backface_collision = true
		concave.set_faces(faces)
		shape.shape = concave
		body.add_child(shape)
		add_child(body)
	# the end of the road: a harbour gate, closed
	var end := frame(length)
	var gate := StaticBody3D.new()
	var gshape := CollisionShape3D.new()
	var gbox := BoxShape3D.new()
	gbox.size = Vector3(WIDTH + 4.0, 3.0, 0.6)
	gshape.shape = gbox
	gate.add_child(gshape)
	gate.transform = Transform3D(end.basis, end.origin + Vector3(0, 1.5, 0))
	add_child(gate)
	Sets.box(gate, Vector3(WIDTH + 4.0, 1.2, 0.4), Vector3.ZERO, Sets.paint(Color(0.7, 0.12, 0.08), 0.3, 0.5, 0.5))


## Houses along the inland side: lime-washed, two to four storeys, some
## windows lit, shutters, a door. One block every so often is a shop with
## an awning and a lit front.
func _houses() -> void:
	var wall_tones := [Color(0.82, 0.78, 0.7), Color(0.85, 0.74, 0.58), Color(0.78, 0.8, 0.76), Color(0.8, 0.66, 0.56)]
	var walls: Array[Material] = []
	for c: Color in wall_tones:
		walls.append(Sets.whitewash(c))
	var window_dark := _flat(Color(0.04, 0.05, 0.06), 0.12, 0.6)
	var window_lit := Sets.glow(Color(1.0, 0.72, 0.42), 2.6)
	var shutter := _flat(Color(0.12, 0.28, 0.32), 0.7)
	var door := _flat(Color(0.22, 0.13, 0.07), 0.7)
	var o := 6.0
	while o < length - 8.0:
		var w := _rng.randf_range(7.0, 12.0)
		var floors := _rng.randi_range(2, 4)
		var h := floors * 3.1 + 0.6
		var f := frame(o + w * 0.5)
		var depth := 9.0
		var centre := f.origin + f.basis.x * (WIDTH * 0.5 + PAVE + depth * 0.5)
		var house := Transform3D(f.basis, centre)
		var shell := Node3D.new()
		shell.transform = house
		add_child(shell)
		var box := Sets.box(shell, Vector3(depth, h, w), Vector3(0, h * 0.5, 0), walls[_rng.randi() % walls.size()])
		box.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		# windows on the face towards the road (the -X face of the house)
		var face := -depth * 0.5 - 0.03
		var columns := int(w / 2.6)
		for fl in floors:
			for c in columns:
				var z := -w * 0.5 + (c + 0.5) * (w / columns)
				var y := fl * 3.1 + 1.9
				if fl == 0 and c == columns / 2:
					_bbox(door, house.translated_local(Vector3(face, 1.31, z)), Vector3(0.08, 2.3, 1.2))
					continue
				var lit := _rng.randf() < 0.32
				_bbox(window_lit if lit else window_dark, house.translated_local(Vector3(face, y, z)), Vector3(0.06, 1.35, 0.85))
				if _rng.randf() < 0.6:
					_bbox(shutter, house.translated_local(Vector3(face - 0.02, y, z - 0.66)), Vector3(0.08, 1.4, 0.42))
					_bbox(shutter, house.translated_local(Vector3(face - 0.02, y, z + 0.66)), Vector3(0.08, 1.4, 0.42))
		if _rng.randf() < 0.18:
			_shopfront(shell, face, w)
		o += w + _rng.randf_range(0.0, 2.5)


func _shopfront(house: Node3D, face: float, w: float) -> void:
	var front := Sets.glow(Color(1.0, 0.82, 0.56), 1.6)
	Sets.box(house, Vector3(0.06, 2.1, w * 0.7), Vector3(face, 1.25, 0), front)
	var canvas := _flat(Color(0.5, 0.1, 0.08) if _rng.randf() < 0.5 else Color(0.12, 0.3, 0.2), 0.8)
	var awning := Sets.box(house, Vector3(1.6, 0.08, w * 0.8), Vector3(face - 0.8, 2.75, 0), canvas)
	awning.rotation_degrees.z = -14
	Sets.omni(house, Vector3(face - 1.4, 2.2, 0), Color(1.0, 0.75, 0.48), 1.2, 7.0, false)


## Lamp posts and palms on the promenade, parked cars in the inland lane's
## shoulder, and oncoming traffic.
func _furniture() -> void:
	var post := _flat(Color(0.1, 0.11, 0.12), 0.35, 0.7)
	var rail := _flat(Color(0.85, 0.86, 0.84), 0.4, 0.5)
	var bulb := Sets.glow(Color(1.0, 0.8, 0.55), 7.0)
	var o := 10.0
	while o < length - 10.0:
		var f := frame(o)
		var lamp := Transform3D(f.basis, point(o, -WIDTH * 0.5 - 0.6, 0.16))
		_bbox(post, lamp.translated_local(Vector3(0, 3.0, 0)), Vector3(0.13, 6.0, 0.13))
		_bbox(post, lamp.translated_local(Vector3(0.6, 6.0, 0)), Vector3(1.3, 0.08, 0.08))
		_bbox(bulb, lamp.translated_local(Vector3(1.2, 5.9, 0)), Vector3(0.45, 0.14, 0.3))
		Sets.omni(self, lamp * Vector3(1.2, 5.6, 0), Color(1.0, 0.78, 0.52), 2.2, 16.0, false)
		o += 32.0
	var p := 26.0
	while p < length - 10.0:
		Sets.palm(self, point(p, -WIDTH * 0.5 - PROM * 0.5, 0.16), _rng.randf_range(5.5, 8.0), _rng.randf_range(3.0, 12.0))
		p += _rng.randf_range(38.0, 64.0)
	# the railing along the sea: posts every two metres, two rails between them
	var across := -WIDTH * 0.5 - PROM + 0.08
	var r := 0.0
	while r < length - 2.0:
		var a := point(r, across, 0.16)
		var b := point(r + 2.0, across, 0.16)
		_bbox(rail, Transform3D(Basis.IDENTITY, a + Vector3(0, 0.53, 0)), Vector3(0.05, 1.05, 0.05))
		var mid := (a + b) * 0.5
		var along := Basis.looking_at((b - a).normalized(), Vector3.UP)
		for y: float in [1.05, 0.58]:
			_bbox(rail, Transform3D(along, mid + Vector3(0, y, 0)), Vector3(0.045, 0.045, a.distance_to(b) + 0.02))
		r += 2.0
	# parked cars, tucked against the inland kerb: obstacles, not scenery
	var parked_tones := [Color(0.5, 0.06, 0.05), Color(0.82, 0.8, 0.75), Color(0.12, 0.2, 0.32), Color(0.2, 0.2, 0.21), Color(0.55, 0.5, 0.32)]
	var q := 140.0
	while q < length - 60.0:
		var fq := frame(q)
		var spot := StaticBody3D.new()
		# up on the pavement, the way they park here: out of the lane, not out
		# of the way of a car that leaves it
		spot.transform = Transform3D(fq.basis * Basis(Vector3.UP, PI), point(q, WIDTH * 0.5 + 0.98, 0.16))
		var cs := CollisionShape3D.new()
		var bs := BoxShape3D.new()
		bs.size = Vector3(1.8, 1.3, 4.4)
		cs.shape = bs
		cs.position = Vector3(0, 0.7, 0)
		spot.add_child(cs)
		spot.add_child(CarModel.build(parked_tones[_rng.randi() % parked_tones.size()], false))
		add_child(spot)
		q += _rng.randf_range(90.0, 170.0)
	# oncoming traffic in the other lane
	for i in 7:
		var car := AnimatableBody3D.new()
		car.sync_to_physics = false
		var tcs := CollisionShape3D.new()
		var tbs := BoxShape3D.new()
		tbs.size = Vector3(1.8, 1.3, 4.4)
		tcs.shape = tbs
		tcs.position = Vector3(0, 0.7, 0)
		car.add_child(tcs)
		car.add_child(CarModel.build(parked_tones[i % parked_tones.size()], true, true, false))
		add_child(car)
		traffic.append(car)
		_traffic_offset.append(200.0 + i * 190.0 + _rng.randf_range(0.0, 60.0))


func _sea() -> void:
	var mid := road.sample_baked(length * 0.5)
	var water := Sets.plane(self, Vector2(length * 2.2, length * 2.2), Vector3(mid.x, SEA, mid.z), Sets.water())
	water.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	# a town on the hill behind, and its lights
	Sets.town(self, mid + Vector3(0, 4, 0), length * 0.55, 11)


## Oncoming cars drive toward you in the left lane and come round again.
func move_traffic(delta: float) -> void:
	for i in traffic.size():
		_traffic_offset[i] -= 13.5 * delta
		if _traffic_offset[i] < 4.0:
			_traffic_offset[i] = length - 10.0
		var f := frame(_traffic_offset[i])
		# a car faces +Z and the frame looks down -Z, so an oncoming car, driving
		# back toward the start, takes the frame's basis as it is
		traffic[i].transform = Transform3D(f.basis, f.origin + f.basis.x * -2.0)
