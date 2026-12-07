class_name CarModel
## A car, built in code: a lofted body with a rounded section, a glasshouse
## that narrows to the roof, wheels with tyres and rims, head and tail lights.
## No third-party model and no brand: every car in the game comes from here.
##
## The car faces +Z, sits on y = 0, is about 4.4 m long and 1.8 m wide.

const BODY := [
	# z, bottom, beltline, half width -- rear to nose
	[-2.22, 0.36, 0.84, 0.74],
	[-2.08, 0.27, 0.95, 0.86],
	[-1.70, 0.23, 0.99, 0.90],
	[-0.50, 0.21, 0.98, 0.91],
	[0.80, 0.21, 0.94, 0.90],
	[1.55, 0.22, 0.83, 0.88],
	[2.02, 0.26, 0.72, 0.84],
	[2.24, 0.34, 0.62, 0.74],
]
const CABIN := [
	# z, base, roof, half width at the base, half width at the roof
	[-1.78, 0.97, 1.06, 0.84, 0.66],
	[-1.40, 0.98, 1.38, 0.86, 0.69],
	[-0.20, 0.97, 1.44, 0.87, 0.71],
	[0.40, 0.95, 1.40, 0.87, 0.70],
	[0.98, 0.92, 0.99, 0.86, 0.66],
]
const RING := 28
const WHEEL_RADIUS := 0.33
const WHEELS := [Vector3(0.80, 0.0, 1.36), Vector3(-0.80, 0.0, 1.36), Vector3(0.80, 0.0, -1.32), Vector3(-0.80, 0.0, -1.32)]


## A whole car as one Node3D. `wheels` false leaves them off, for a car whose
## wheels belong to a VehicleBody3D (Car adds its own).
static func build(paint: Color, lit := true, wheels := true, beams := false) -> Node3D:
	var root := Node3D.new()
	root.name = "CarModel"
	var body := MeshInstance3D.new()
	body.mesh = _loft_body()
	body.material_override = car_paint(paint)
	root.add_child(body)
	var cabin := MeshInstance3D.new()
	cabin.mesh = _loft_cabin()
	cabin.material_override = window_glass()
	root.add_child(cabin)
	# the roof panel, in the body's paint, over the glass
	var roof := MeshInstance3D.new()
	roof.mesh = _loft_roof()
	roof.material_override = body.material_override
	root.add_child(roof)
	_trim(root)
	_lamps(root, lit, beams)
	if wheels:
		for w: Vector3 in WHEELS:
			var wheel := wheel_mesh()
			wheel.position = w + Vector3(0, WHEEL_RADIUS, 0)
			root.add_child(wheel)
	return root


## Paint with a clear coat: the reflections are most of what makes a car
## read as a car at night.
static func car_paint(c: Color) -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	m.albedo_color = c
	m.metallic = 0.55
	m.roughness = 0.32
	m.clearcoat_enabled = true
	m.clearcoat = 1.0
	m.clearcoat_roughness = 0.08
	return m


static func window_glass() -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	m.albedo_color = Color(0.04, 0.05, 0.06)
	m.metallic = 0.85
	m.roughness = 0.04
	return m


static func _chrome() -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	m.albedo_color = Color(0.7, 0.72, 0.74)
	m.metallic = 1.0
	m.roughness = 0.18
	return m


static func _rubber() -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	m.albedo_color = Color(0.035, 0.035, 0.038)
	m.roughness = 0.88
	return m


static func _matte_black() -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	m.albedo_color = Color(0.03, 0.03, 0.035)
	m.roughness = 0.6
	return m


## A wheel: tyre, rim and hub, its axle along X.
static func wheel_mesh() -> Node3D:
	var w := Node3D.new()
	w.name = "Wheel"
	var tyre := MeshInstance3D.new()
	var t := CylinderMesh.new()
	t.top_radius = WHEEL_RADIUS
	t.bottom_radius = WHEEL_RADIUS
	t.height = 0.22
	t.radial_segments = 28
	tyre.mesh = t
	tyre.material_override = _rubber()
	tyre.rotation_degrees.z = 90
	w.add_child(tyre)
	var rim := MeshInstance3D.new()
	var r := CylinderMesh.new()
	r.top_radius = 0.215
	r.bottom_radius = 0.215
	r.height = 0.235
	r.radial_segments = 20
	rim.mesh = r
	rim.material_override = _chrome()
	rim.rotation_degrees.z = 90
	w.add_child(rim)
	# five spokes, so a turning wheel visibly turns
	for i in 5:
		var spoke := MeshInstance3D.new()
		var b := BoxMesh.new()
		b.size = Vector3(0.245, 0.05, 0.36)
		spoke.mesh = b
		spoke.material_override = _matte_black()
		spoke.rotation_degrees.x = i * 36.0
		w.add_child(spoke)
	return w


static func _superellipse(t: float, n: float) -> Vector2:
	var c := cos(t)
	var s := sin(t)
	return Vector2(signf(c) * pow(absf(c), 2.0 / n), signf(s) * pow(absf(s), 2.0 / n))


## The lower body: a rounded box section lofted through BODY, closed at both
## ends.
static func _loft_body() -> ArrayMesh:
	var rings: Array = []
	for st: Array in BODY:
		var ring: Array = []
		var yc: float = (st[1] + st[2]) * 0.5
		var hh: float = (st[2] - st[1]) * 0.5
		for i in RING:
			var p := _superellipse(TAU * float(i) / RING, 4.5)
			ring.append(Vector3(p.x * st[3], yc + p.y * hh, st[0]))
		rings.append(ring)
	return _skin(rings, true)


## The glasshouse: a section that narrows from the beltline to the roof.
static func _loft_cabin() -> ArrayMesh:
	var rings: Array = []
	for st: Array in CABIN:
		var ring: Array = []
		for i in RING:
			var p := _superellipse(TAU * float(i) / RING, 6.0)
			var k := (p.y + 1.0) * 0.5                     # 0 at the base, 1 at the roof
			var w: float = lerpf(st[3], st[4], k)
			ring.append(Vector3(p.x * w, lerpf(st[1], st[2], k), st[0]))
		rings.append(ring)
	return _skin(rings, true)


## The roof panel: the top of the glasshouse, a few centimetres proud.
static func _loft_roof() -> ArrayMesh:
	var rings: Array = []
	for j in range(1, CABIN.size() - 1):
		var st: Array = CABIN[j]
		var ring: Array = []
		for i in 13:
			var a := lerpf(0.12, PI - 0.12, float(i) / 12.0)
			var p := _superellipse(a, 6.0)
			var k := (p.y + 1.0) * 0.5
			if k < 0.86:
				k = 0.86
			var w: float = lerpf(st[3], st[4], k) + 0.012
			ring.append(Vector3(p.x * w, lerpf(st[1], st[2], k) + 0.012, st[0]))
		rings.append(ring)
	return _skin(rings, false, false)


static func _skin(rings: Array, closed_ring: bool, capped := true) -> ArrayMesh:
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var n: int = rings[0].size()
	var segs := n if closed_ring else n - 1
	for r in rings.size() - 1:
		var a: Array = rings[r]
		var b: Array = rings[r + 1]
		for i in segs:
			var j := (i + 1) % n
			st.set_uv(Vector2(float(i) / n, float(r) / rings.size()))
			st.add_vertex(a[i])
			st.add_vertex(b[i])
			st.add_vertex(a[j])
			st.add_vertex(a[j])
			st.add_vertex(b[i])
			st.add_vertex(b[j])
	if capped:
		for end in [0, rings.size() - 1]:
			var ring: Array = rings[end]
			var centre := Vector3.ZERO
			for p: Vector3 in ring:
				centre += p
			centre /= ring.size()
			for i in n:
				var j := (i + 1) % n
				if end == 0:
					st.add_vertex(centre)
					st.add_vertex(ring[j])
					st.add_vertex(ring[i])
				else:
					st.add_vertex(centre)
					st.add_vertex(ring[i])
					st.add_vertex(ring[j])
	st.generate_normals()
	return st.commit()


## Bumpers, sills, mirrors and a grille: the dark trim that breaks up a
## smooth shape into something that reads as made.
static func _trim(root: Node3D) -> void:
	var dark := _matte_black()
	for spec: Array in [
		[Vector3(1.62, 0.16, 0.16), Vector3(0, 0.36, 2.2)],        # front bumper
		[Vector3(1.58, 0.16, 0.14), Vector3(0, 0.38, -2.18)],      # rear bumper
		[Vector3(0.05, 0.1, 2.3), Vector3(0.9, 0.3, 0.0)],         # sills
		[Vector3(0.05, 0.1, 2.3), Vector3(-0.9, 0.3, 0.0)],
		[Vector3(0.9, 0.16, 0.05), Vector3(0, 0.5, 2.22)],          # grille
	]:
		var m := MeshInstance3D.new()
		var b := BoxMesh.new()
		b.size = spec[0]
		m.mesh = b
		m.material_override = dark
		m.position = spec[1]
		root.add_child(m)
	for side: float in [1.0, -1.0]:
		var mirror := MeshInstance3D.new()
		var b := BoxMesh.new()
		b.size = Vector3(0.16, 0.1, 0.08)
		mirror.mesh = b
		mirror.material_override = dark
		mirror.position = Vector3(side * 0.95, 1.0, 0.78)
		root.add_child(mirror)
		# door shut lines: thin dark strips down the side
		for z: float in [0.72, -0.55]:
			var line := MeshInstance3D.new()
			var lb := BoxMesh.new()
			lb.size = Vector3(0.01, 0.62, 0.012)
			line.mesh = lb
			line.material_override = dark
			line.position = Vector3(side * 0.912, 0.6, z)
			root.add_child(line)


static func _lamps(root: Node3D, lit: bool, beams: bool) -> void:
	var head := StandardMaterial3D.new()
	head.albedo_color = Color(0.95, 0.95, 0.9)
	head.emission_enabled = lit
	head.emission = Color(1.0, 0.95, 0.85)
	head.emission_energy_multiplier = 6.0
	var tail := StandardMaterial3D.new()
	tail.albedo_color = Color(0.45, 0.02, 0.02)
	tail.emission_enabled = lit
	tail.emission = Color(1.0, 0.05, 0.03)
	tail.emission_energy_multiplier = 3.5
	for side: float in [1.0, -1.0]:
		var h := MeshInstance3D.new()
		var hb := BoxMesh.new()
		hb.size = Vector3(0.36, 0.1, 0.06)
		h.mesh = hb
		h.material_override = head
		h.position = Vector3(side * 0.6, 0.62, 2.2)
		root.add_child(h)
		var t := MeshInstance3D.new()
		var tb := BoxMesh.new()
		tb.size = Vector3(0.4, 0.1, 0.05)
		t.mesh = tb
		t.material_override = tail
		t.position = Vector3(side * 0.6, 0.8, -2.2)
		root.add_child(t)
		if lit and beams:
			var beam := SpotLight3D.new()
			beam.light_color = Color(1.0, 0.95, 0.85)
			beam.light_energy = 6.0
			beam.spot_range = 40.0
			beam.spot_angle = 26.0
			beam.shadow_enabled = false
			beam.position = Vector3(side * 0.6, 0.62, 2.3)
			beam.rotation_degrees = Vector3(-4, 180, 0)    # spotlights shine down -Z
			root.add_child(beam)
