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
##   T  tree (outdoors)              P  player start (indoor floor)
##   p  player start (outdoors)      X  extraction point (outdoor ground)
##   (space) nothing -- outside the playable area

const WORLD_LAYER := 1
const SOLID := "#=c|T "
const LOW := "=c"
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

var _arena := "res://assets/kenney-mini-arena/"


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
					_floor(floors, at, _shade(0.85, 0.95))
					_prop("block.glb", at, Vector3(1.5, 2.0, 1.5), rng.randf_range(-0.2, 0.2))
					_collider(world, at, low_height, 0.78)
				"|":
					_floor(floors, at, _shade(0.85, 0.95))
					_prop("column.glb", at, Vector3(2.2, 2.6, 2.2), 0.0)
					_collider(world, at, wall_height, 0.6)
				"T":
					_floor(grounds, at, _shade(0.8, 1.0))
					_prop("tree.glb", at, Vector3.ONE * rng.randf_range(2.0, 2.6), rng.randf() * TAU)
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

	_mesh(floors, _material(Color("#3b3f46"), 0.85), "Floors")
	_mesh(grounds, _material(Color("#28302a"), 1.0), "Ground")
	_mesh(walls, _material(Color("#6b6f76"), 0.9), "Walls")
	_mesh(lows, _material(Color("#585c63"), 0.9), "LowWalls")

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


func _prop(file: String, at: Vector2i, scale_by: Vector3, yaw: float) -> void:
	var scene: PackedScene = load(_arena + file)
	if scene == null:
		return
	var node := scene.instantiate() as Node3D
	node.position = cell_to_world(at)
	node.scale = scale_by
	node.rotation.y = yaw
	add_child(node)
