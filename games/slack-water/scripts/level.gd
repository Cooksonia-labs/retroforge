class_name Level
extends Node3D
## Builds a mission's level from its text map, and answers questions about it:
## where a cell is in the world, whether it can be walked, and the path
## between two points. Every rule of the game works in CELLS so a mission is
## data a person -- or the forge agent -- can write without opening an editor.
##
## MAP LEGEND (one character per cell; every row the same length):
##   #  wall, full height            =  low wall: cover you can crouch behind
##   .  indoor floor                 ,  outdoor ground (moonlit)
##   d  door                         D  locked door (lockpick it)
##   c  crate (low cover)            |  column (full cover)
##   T  drums / bollards (outdoors)  P  player start (indoor floor)
##   k  desk (low cover, indoors)    s  steel shelving (full cover)
##   p  player start (outdoors)      X  extraction point (outdoor ground)
##   (space) nothing -- outside the playable area

const WORLD_LAYER := 1
const SOLID := "#=c|T skw"
const LOW := "=ck"
const OUTDOOR := ",pXT"

var cell := 2.0
var wall_height := 3.2
var low_height := 1.05
var rows: PackedStringArray
var cols := 0
var astar := AStarGrid2D.new()
var doors := {}                 # Vector2i -> Door
var player_start := Vector2i.ZERO
var extraction := Vector2i(-1, -1)
var rng := RandomNumberGenerator.new()
var rig: RealRig = null          # when set, surfaces and details are the realistic kit
var _wagon_cells: Array[Vector2i] = []



func build(mission: Dictionary) -> void:
	cell = float(mission.get("cell", 2.0))
	wall_height = float(mission.get("wall_height", 3.2))
	rows = PackedStringArray(mission["map"])
	cols = 0
	for row in rows:
		cols = maxi(cols, row.length())
	for i in rows.size():
		rows[i] = rows[i].rpad(cols, " ")
	rng.seed = hash(str(mission.get("id", "mission")))

	astar.region = Rect2i(0, 0, cols, rows.size())
	astar.cell_size = Vector2.ONE
	astar.diagonal_mode = AStarGrid2D.DIAGONAL_MODE_ONLY_IF_NO_OBSTACLES
	astar.update()

	var world := StaticBody3D.new()
	world.name = "World"
	world.collision_layer = WORLD_LAYER
	world.collision_mask = 0
	add_child(world)

	var floors := SurfaceTool.new()
	floors.begin(Mesh.PRIMITIVE_TRIANGLES)
	var grounds := SurfaceTool.new()
	grounds.begin(Mesh.PRIMITIVE_TRIANGLES)
	var walls := SurfaceTool.new()
	walls.begin(Mesh.PRIMITIVE_TRIANGLES)
	var lows := SurfaceTool.new()
	lows.begin(Mesh.PRIMITIVE_TRIANGLES)

	for r in rows.size():
		for c in cols:
			var ch := tile(Vector2i(c, r))
			var at := Vector2i(c, r)
			if SOLID.contains(ch):
				astar.set_point_solid(at, true)
			match ch:
				" ":
					pass
				"#":
					_box(walls, at, wall_height, _shade(0.9, 1.0))
					_collider(world, at, wall_height)
				"=":
					_floor(floors, at, _shade(0.85, 0.95))
					_box(lows, at, low_height, _shade(0.85, 1.0))
					_collider(world, at, low_height)
				"c":
					_floor(grounds if _outdoor_neighbour(at) else floors, at, _shade(0.85, 0.95))
					_crates(at)
					_collider(world, at, low_height, 0.78)
				"|":
					_floor(floors, at, _shade(0.85, 0.95))
					Sets.box(self, Vector3(1.1, wall_height, 1.1), cell_to_world(at) + Vector3(0, wall_height * 0.5, 0), Sets.concrete(0.34, 0.2))
					_collider(world, at, wall_height, 0.6)
				"k":
					_floor(floors, at, _shade(0.85, 0.95))
					_desk(at)
					_collider(world, at, low_height, 0.8)
				"s":
					_floor(floors, at, _shade(0.85, 0.95))
					_shelves(at)
					_collider(world, at, wall_height * 0.8, 0.75)
				"w":
					# a freight wagon on its track: drawn whole once the map is read
					_floor(grounds, at, _shade(0.8, 1.0))
					_collider(world, at, 3.9)
					_wagon_cells.append(at)
				"T":
					# Outdoors, full cover: a stack of steel drums or a bollard
					# cluster -- a port has no trees, it has these.
					_floor(grounds, at, _shade(0.8, 1.0))
					_drums(at)
					_collider(world, at, 3.0, 0.45)
				"d", "D":
					_floor(floors, at, _shade(0.85, 0.95))
					var door := Door.new()
					door.locked = ch == "D"
					door.along_x = tile(at + Vector2i.LEFT) == "#" or tile(at + Vector2i.RIGHT) == "#"
					door.size = Vector3(cell, wall_height - 0.4, 0.18)
					door.position = cell_to_world(at)
					door.cell_pos = at
					add_child(door)
					doors[at] = door
				",", "p", "X":
					_floor(grounds, at, _shade(0.75, 1.0))
				_:
					_floor(floors, at, _shade(0.85, 0.95))
			if ch == "P" or ch == "p":
				player_start = at
			if ch == "X":
				extraction = at

	_mesh(floors, rig.surface("floor") if rig else _material(Color("#3b3f46"), 0.85), "Floors")
	_mesh(grounds, rig.surface("ground") if rig else _material(Color("#28302a"), 1.0), "Ground")
	_mesh(walls, rig.surface("wall") if rig else _material(Color("#6b6f76"), 0.9), "Walls")
	_mesh(lows, rig.surface("low") if rig else _material(Color("#585c63"), 0.9), "LowWalls")
	if rig:
		_details()
	_wagons()

	# One slab under everything, so nothing falls through between floor cells.
	var slab := CollisionShape3D.new()
	var slab_shape := BoxShape3D.new()
	slab_shape.size = Vector3(cols * cell, 1.0, rows.size() * cell)
	slab.shape = slab_shape
	slab.position = Vector3(cols * cell * 0.5, -0.5, rows.size() * cell * 0.5)
	world.add_child(slab)


# ------------------------------------------------------------------ queries
func tile(at: Vector2i) -> String:
	if at.y < 0 or at.y >= rows.size() or at.x < 0 or at.x >= cols:
		return " "
	return rows[at.y][at.x]


func cell_to_world(at: Vector2i) -> Vector3:
	return Vector3((at.x + 0.5) * cell, 0.0, (at.y + 0.5) * cell)


func world_to_cell(p: Vector3) -> Vector2i:
	return Vector2i(clampi(int(floor(p.x / cell)), 0, cols - 1), clampi(int(floor(p.z / cell)), 0, rows.size() - 1))


func walkable(at: Vector2i) -> bool:
	return astar.is_in_boundsv(at) and not astar.is_point_solid(at)


func is_outdoor(p: Vector3) -> bool:
	return OUTDOOR.contains(tile(world_to_cell(p)))


## The walkable path from one point to another, as world points (y = 0).
func path(from: Vector3, to: Vector3) -> PackedVector3Array:
	var a := nearest_walkable(world_to_cell(from))
	var b := nearest_walkable(world_to_cell(to))
	var out := PackedVector3Array()
	if a.x < 0 or b.x < 0:
		return out
	for at in astar.get_id_path(a, b):
		out.append(cell_to_world(at))
	return out


func nearest_walkable(at: Vector2i) -> Vector2i:
	if walkable(at):
		return at
	for radius in range(1, 4):
		for dy in range(-radius, radius + 1):
			for dx in range(-radius, radius + 1):
				var c := at + Vector2i(dx, dy)
				if walkable(c):
					return c
	return Vector2i(-1, -1)


func random_walkable_near(at: Vector2i, radius: int, random: RandomNumberGenerator) -> Vector2i:
	for _attempt in 24:
		var c := at + Vector2i(random.randi_range(-radius, radius), random.randi_range(-radius, radius))
		if walkable(c) and astar.get_id_path(nearest_walkable(at), c).size() > 0:
			return c
	return nearest_walkable(at)


func reachable(a: Vector2i, b: Vector2i) -> bool:
	return walkable(a) and walkable(b) and astar.get_id_path(a, b).size() > 0


func door_near(p: Vector3, reach: float) -> Door:
	var best: Door = null
	var best_d := reach
	for door in doors.values():
		var d: float = door.global_position.distance_to(Vector3(p.x, 0.0, p.z))
		if d < best_d:
			best = door
			best_d = d
	return best


# ------------------------------------------------------------------ detail
## What a bare grid lacks: a concrete coping on every wall top, lit and dark
## windows and drainpipes on the outside of buildings, pallets and drums in
## the yards. All decoration -- none of it is solid or blocks sight.
func _details() -> void:
	var trim := SurfaceTool.new()
	trim.begin(Mesh.PRIMITIVE_TRIANGLES)
	var glass_lit := SurfaceTool.new()
	glass_lit.begin(Mesh.PRIMITIVE_TRIANGLES)
	var glass_dark := SurfaceTool.new()
	glass_dark.begin(Mesh.PRIMITIVE_TRIANGLES)
	var dirs := [Vector2i.UP, Vector2i.DOWN, Vector2i.LEFT, Vector2i.RIGHT]
	for r in rows.size():
		for c in cols:
			var at := Vector2i(c, r)
			var ch := tile(at)
			if ch != "#" and ch != "=":
				if OUTDOOR.contains(ch) and ch != "T" and rng.randf() < 0.025:
					_debris(at)
				continue
			var h := wall_height if ch == "#" else low_height
			_slab(trim, cell_to_world(at), Vector3(cell + 0.08, 0.14, cell + 0.08), h)
			for dir in dirs:
				var n: Vector2i = at + dir
				var nch := tile(n)
				if nch == "#" or nch == " " or (ch == "=" and nch == "="):
					continue
				var normal := Vector3(dir.x, 0, dir.y)
				var face := cell_to_world(at) + normal * (cell * 0.5)
				var along := Vector3(-normal.z, 0, normal.x)
				if ch != "#" or not OUTDOOR.contains(nch):
					continue
				if (at.x + at.y) % 2 == 0 and rng.randf() < 0.6:
					var lit := rng.randf() < 0.35
					var centre := face + normal * 0.03 + Vector3(0, 1.85, 0)
					_slab(trim, centre - Vector3(0, 0.62, 0), along.abs() * 1.3 + normal.abs() * 0.12 + Vector3(0, 0.08, 0), 0.0)
					_quad_facing(glass_lit if lit else glass_dark, centre + normal * 0.005, along, normal, 1.1, 1.15)
				elif rng.randf() < 0.14:
					var pipe := Sets.cyl(self, 0.06, wall_height + 0.2, Vector3.ZERO, rig.surface("trim"), 12)
					pipe.position = face + normal * 0.14 + along * rng.randf_range(-0.7, 0.7) + Vector3(0, (wall_height + 0.2) * 0.5, 0)
	_mesh(trim, Sets.concrete(0.3, rig.wet() * 0.8), "Trim")
	var lit_m := StandardMaterial3D.new()
	lit_m.albedo_color = Color("#1a140e")
	lit_m.emission_enabled = true
	lit_m.emission = Color("#ffbf73")
	lit_m.emission_energy_multiplier = 0.1
	_mesh(glass_lit, lit_m, "WindowsLit")
	var dark_m := StandardMaterial3D.new()
	dark_m.albedo_color = Color("#0b1018")
	dark_m.metallic = 0.6
	dark_m.roughness = 0.06
	_mesh(glass_dark, dark_m, "WindowsDark")


## Freight wagons: each block of `w` cells is a rake of them along its long
## side -- a corrugated steel body on two bogies, a sliding door, snow or rain
## on the roof, couplers between, and the rails under them running on past
## both ends.
func _wagons() -> void:
	var left := {}
	for c in _wagon_cells:
		left[c] = true
	while not left.is_empty():
		var seed_cell: Vector2i = left.keys()[0]
		var block: Array[Vector2i] = []
		var todo: Array[Vector2i] = [seed_cell]
		left.erase(seed_cell)
		while not todo.is_empty():
			var c: Vector2i = todo.pop_back()
			block.append(c)
			for d in [Vector2i.UP, Vector2i.DOWN, Vector2i.LEFT, Vector2i.RIGHT]:
				if left.has(c + d):
					left.erase(c + d)
					todo.append(c + d)
		var lo := block[0]
		var hi := block[0]
		for c in block:
			lo = Vector2i(mini(lo.x, c.x), mini(lo.y, c.y))
			hi = Vector2i(maxi(hi.x, c.x), maxi(hi.y, c.y))
		var a := cell_to_world(lo) - Vector3(cell, 0, cell) * 0.5
		var b := cell_to_world(hi) + Vector3(cell, 0, cell) * 0.5
		var along_x := (b.x - a.x) >= (b.z - a.z)
		var long_m := (b.x - a.x) if along_x else (b.z - a.z)
		var wide_m := (b.z - a.z) if along_x else (b.x - a.x)
		var centre := (a + b) * 0.5
		var yaw := 90.0 if along_x else 0.0
		var rake := Node3D.new()
		rake.position = Vector3(centre.x, 0, centre.z)
		rake.rotation_degrees.y = yaw
		add_child(rake)
		_rails(rake, long_m + 8.0)
		var count := maxi(1, int(round(long_m / 13.0)))
		var each := long_m / count
		for i in count:
			var z := -long_m * 0.5 + each * (i + 0.5)
			_wagon(rake, z, each - 0.9, minf(wide_m - 0.2, 3.0))


func _rails(parent: Node3D, length: float) -> void:
	var steel := Sets.paint(Color(0.24, 0.2, 0.17), 0.9, 0.35, 0.7)
	var sleeper := Sets.wood(Color(0.17, 0.12, 0.09))
	for x: float in [-0.72, 0.72]:
		Sets.box(parent, Vector3(0.08, 0.15, length), Vector3(x, 0.08, 0), steel)
	var n := int(length / 0.7)
	var batch := SurfaceTool.new()
	batch.begin(Mesh.PRIMITIVE_TRIANGLES)
	var unit := BoxMesh.new()
	for i in n:
		batch.append_from(unit, 0, Transform3D(Basis.from_scale(Vector3(2.5, 0.1, 0.24)), Vector3(0, 0.03, -length * 0.5 + (i + 0.5) * (length / n))))
	var mi := MeshInstance3D.new()
	mi.mesh = batch.commit()
	mi.material_override = sleeper
	parent.add_child(mi)


func _wagon(parent: Node3D, z: float, length: float, width: float) -> void:
	var tones := [Color(0.36, 0.1, 0.07), Color(0.18, 0.22, 0.2), Color(0.3, 0.2, 0.12), Color(0.22, 0.24, 0.27)]
	var body_m := Sets.paint(tones[rng.randi() % tones.size()], 0.55, 0.6, 0.65, {"ribs": 6.0})
	var dark := Sets.paint(Color(0.07, 0.07, 0.07), 0.7, 0.5, 0.4)
	var w := Node3D.new()
	w.position = Vector3(0, 0, z)
	parent.add_child(w)
	var floor_y := 1.15
	var h := 2.75
	Sets.box(w, Vector3(width, h, length), Vector3(0, floor_y + h * 0.5, 0), body_m)
	# a shallow curved roof, in three strips
	Sets.box(w, Vector3(width * 0.62, 0.12, length + 0.1), Vector3(0, floor_y + h + 0.1, 0), body_m)
	for side: float in [-1.0, 1.0]:
		var eave := Sets.box(w, Vector3(width * 0.24, 0.1, length + 0.1), Vector3(side * width * 0.38, floor_y + h + 0.02, 0), body_m)
		eave.rotation_degrees.z = -side * 12.0
		# the sliding door and its rails
		Sets.box(w, Vector3(0.05, h * 0.86, 2.4), Vector3(side * (width * 0.5 + 0.03), floor_y + h * 0.47, 0), Sets.paint(Color(0.3, 0.3, 0.28), 0.6, 0.6, 0.7, {"ribs": 4.0}))
		Sets.box(w, Vector3(0.06, 0.06, 5.0), Vector3(side * (width * 0.5 + 0.06), floor_y + h * 0.92, 0), dark)
	if rig and rig.sky() == "snow":
		Sets.box(w, Vector3(width * 0.66, 0.08, length - 0.2), Vector3(0, floor_y + h + 0.2, 0), Sets.snow(0.0))
	# the underframe, two bogies and their wheels
	Sets.box(w, Vector3(width * 0.9, 0.22, length), Vector3(0, floor_y - 0.12, 0), dark)
	for end: float in [-1.0, 1.0]:
		var bz := end * (length * 0.5 - 2.0)
		Sets.box(w, Vector3(width * 0.62, 0.32, 2.4), Vector3(0, 0.72, bz), dark)
		for wz: float in [-0.8, 0.8]:
			for x: float in [-0.72, 0.72]:
				var wheel := Sets.cyl(w, 0.42, 0.12, Vector3(x, 0.46, bz + wz), dark, 16)
				wheel.rotation_degrees.z = 90
		# buffers at the ends
		for x: float in [-0.7, 0.7]:
			var buf := Sets.cyl(w, 0.16, 0.45, Vector3(x, 1.0, end * (length * 0.5 + 0.2)), Sets.paint(Color(0.5, 0.5, 0.48), 0.9, 0.3, 0.5), 12)
			buf.rotation_degrees.x = 90


func _outdoor_neighbour(at: Vector2i) -> bool:
	for d in [Vector2i.UP, Vector2i.DOWN, Vector2i.LEFT, Vector2i.RIGHT]:
		if OUTDOOR.contains(tile(at + d)):
			return true
	return false


## Low cover: a stack of crates, never two cells alike.
func _crates(at: Vector2i) -> void:
	var base := cell_to_world(at)
	var crate := Sets.wood(Color(0.22, 0.17, 0.11).lerp(Color(0.3, 0.26, 0.2), rng.randf()), true)
	var big := rng.randf_range(0.95, 1.1)
	Sets.box(self, Vector3(big, big, big), base + Vector3(rng.randf_range(-0.2, 0.2), big * 0.5, rng.randf_range(-0.2, 0.2)), crate, rng.randf_range(-12, 12))
	if rng.randf() < 0.5:
		var s := rng.randf_range(0.55, 0.7)
		Sets.box(self, Vector3(s, s, s), base + Vector3(rng.randf_range(-0.4, 0.4), s * 0.5, rng.randf_range(0.3, 0.55)), crate, rng.randf_range(-30, 30))


func _desk(at: Vector2i) -> void:
	var base := cell_to_world(at)
	var top := Sets.paint(Color(0.16, 0.12, 0.09), 0.1, 0.35, 0.1)
	var yaw := 90.0 if rng.randf() < 0.5 else 0.0
	Sets.box(self, Vector3(1.6, 0.05, 0.85), base + Vector3(0, 0.74, 0), top, yaw)
	Sets.box(self, Vector3(1.6, 0.7, 0.05), base + Vector3(0, 0.37, 0), top, yaw)
	if rng.randf() < 0.7:
		var screen := Sets.box(self, Vector3(0.5, 0.32, 0.03), base + Vector3(rng.randf_range(-0.3, 0.3), 0.98, 0), Sets.glow(Color(0.45, 0.6, 0.8), 0.8), yaw)
		screen.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF


func _shelves(at: Vector2i) -> void:
	var base := cell_to_world(at)
	var steel := Sets.paint(Color(0.2, 0.3, 0.45), 0.7, 0.45, 0.4)
	var h := wall_height * 0.8
	for x in [-0.8, 0.8]:
		Sets.box(self, Vector3(0.08, h, 1.4), base + Vector3(x, h * 0.5, 0), steel)
	for i in 4:
		Sets.box(self, Vector3(1.7, 0.05, 1.4), base + Vector3(0, 0.3 + i * 0.7, 0), steel)
		if rng.randf() < 0.8:
			Sets.box(self, Vector3(rng.randf_range(0.5, 1.4), 0.45, 1.0), base + Vector3(rng.randf_range(-0.2, 0.2), 0.55 + i * 0.7, 0), Sets.wood(Color(0.42, 0.33, 0.22), true))


func _drums(at: Vector2i) -> void:
	var base := cell_to_world(at)
	var colours := [Color(0.08, 0.16, 0.26), Color(0.32, 0.08, 0.05), Color(0.12, 0.12, 0.12)]
	var m := Sets.paint(colours[rng.randi_range(0, 2)], 0.7, 0.45, 0.7)
	for i in 4:
		var off := Vector3((i % 2) * 0.62 - 0.31, 0, (i / 2) * 0.62 - 0.31)
		Sets.cyl(self, 0.29, 0.88, base + off + Vector3(0, 0.44, 0), m, 18)
	Sets.cyl(self, 0.29, 0.88, base + Vector3(rng.randf_range(-0.2, 0.2), 1.32, rng.randf_range(-0.2, 0.2)), m, 18)


func _slab(st: SurfaceTool, centre: Vector3, size: Vector3, base_y: float) -> void:
	var lo := centre - Vector3(size.x * 0.5, 0, size.z * 0.5)
	lo.y = base_y if base_y > 0.0 else centre.y - size.y * 0.5 + (size.y * 0.5 if centre.y == 0.0 else 0.0)
	var hi := lo + size
	var c := Color.WHITE
	var corners := [
		[Vector3(lo.x, hi.y, lo.z), Vector3(hi.x, hi.y, lo.z), Vector3(hi.x, hi.y, hi.z), Vector3(lo.x, hi.y, hi.z), Vector3.UP],
		[Vector3(lo.x, lo.y, lo.z), Vector3(hi.x, lo.y, lo.z), Vector3(hi.x, hi.y, lo.z), Vector3(lo.x, hi.y, lo.z), Vector3.FORWARD],
		[Vector3(hi.x, lo.y, hi.z), Vector3(lo.x, lo.y, hi.z), Vector3(lo.x, hi.y, hi.z), Vector3(hi.x, hi.y, hi.z), Vector3.BACK],
		[Vector3(lo.x, lo.y, hi.z), Vector3(lo.x, lo.y, lo.z), Vector3(lo.x, hi.y, lo.z), Vector3(lo.x, hi.y, hi.z), Vector3.LEFT],
		[Vector3(hi.x, lo.y, lo.z), Vector3(hi.x, lo.y, hi.z), Vector3(hi.x, hi.y, hi.z), Vector3(hi.x, hi.y, lo.z), Vector3.RIGHT],
		[Vector3(lo.x, lo.y, hi.z), Vector3(hi.x, lo.y, hi.z), Vector3(hi.x, lo.y, lo.z), Vector3(lo.x, lo.y, lo.z), Vector3.DOWN],
	]
	for q in corners:
		_quad(st, q[0], q[1], q[2], q[3], q[4], c)


func _quad_facing(st: SurfaceTool, centre: Vector3, along: Vector3, normal: Vector3, w: float, h: float) -> void:
	var a := along.normalized() * w * 0.5
	var u := Vector3(0, h * 0.5, 0)
	_quad(st, centre - a - u, centre + a - u, centre + a + u, centre - a + u, normal, Color.WHITE)


func _debris(at: Vector2i) -> void:
	var at_w := cell_to_world(at) + Vector3(rng.randf_range(-0.5, 0.5), 0, rng.randf_range(-0.5, 0.5))
	if rng.randf() < 0.6:
		Sets.pallets(self, at_w, rng.randi_range(1, 3), rng.randf() * 360.0)
	else:
		Sets.cyl(self, 0.29, 0.88, at_w + Vector3(0, 0.44, 0), Sets.paint(Color(0.1, 0.12, 0.14), 0.7, 0.5, 0.7), 18)


# ------------------------------------------------------------------ building
func _shade(lo: float, hi: float) -> Color:
	var v := rng.randf_range(lo, hi)
	return Color(v, v, v)


func _floor(st: SurfaceTool, at: Vector2i, shade: Color) -> void:
	var x0 := at.x * cell
	var z0 := at.y * cell
	_quad(st, Vector3(x0, 0, z0), Vector3(x0 + cell, 0, z0), Vector3(x0 + cell, 0, z0 + cell), Vector3(x0, 0, z0 + cell), Vector3.UP, shade)


func _box(st: SurfaceTool, at: Vector2i, height: float, shade: Color) -> void:
	var x0 := at.x * cell
	var z0 := at.y * cell
	var x1 := x0 + cell
	var z1 := z0 + cell
	var h := height
	_quad(st, Vector3(x0, h, z0), Vector3(x1, h, z0), Vector3(x1, h, z1), Vector3(x0, h, z1), Vector3.UP, shade)
	if not _blocks_face(at + Vector2i.UP, height):
		_quad(st, Vector3(x0, 0, z0), Vector3(x1, 0, z0), Vector3(x1, h, z0), Vector3(x0, h, z0), Vector3.FORWARD, shade * 0.92)
	if not _blocks_face(at + Vector2i.DOWN, height):
		_quad(st, Vector3(x1, 0, z1), Vector3(x0, 0, z1), Vector3(x0, h, z1), Vector3(x1, h, z1), Vector3.BACK, shade * 0.92)
	if not _blocks_face(at + Vector2i.LEFT, height):
		_quad(st, Vector3(x0, 0, z1), Vector3(x0, 0, z0), Vector3(x0, h, z0), Vector3(x0, h, z1), Vector3.LEFT, shade * 0.85)
	if not _blocks_face(at + Vector2i.RIGHT, height):
		_quad(st, Vector3(x1, 0, z0), Vector3(x1, 0, z1), Vector3(x1, h, z1), Vector3(x1, h, z0), Vector3.RIGHT, shade * 0.85)


func _blocks_face(neighbour: Vector2i, height: float) -> bool:
	var ch := tile(neighbour)
	return ch == "#" or (ch == "=" and height <= low_height)


func _quad(st: SurfaceTool, a: Vector3, b: Vector3, c: Vector3, d: Vector3, normal: Vector3, shade: Color) -> void:
	for v in [a, b, c, a, c, d]:
		st.set_normal(normal)
		st.set_color(shade)
		st.set_uv(Vector2(v.x + v.y, v.z + v.y) * 0.5)
		st.add_vertex(v)


func _mesh(st: SurfaceTool, material: Material, mesh_name: String) -> void:
	var node := MeshInstance3D.new()
	node.name = mesh_name
	node.mesh = st.commit()
	node.material_override = material
	add_child(node)


func _material(colour: Color, roughness: float) -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	m.albedo_color = colour
	m.roughness = roughness
	m.vertex_color_use_as_albedo = true
	m.cull_mode = BaseMaterial3D.CULL_DISABLED
	return m


func _collider(world: StaticBody3D, at: Vector2i, height: float, footprint := 1.0) -> void:
	var shape := CollisionShape3D.new()
	var box := BoxShape3D.new()
	box.size = Vector3(cell * footprint, height, cell * footprint)
	shape.shape = box
	shape.position = cell_to_world(at) + Vector3(0, height * 0.5, 0)
	world.add_child(shape)
