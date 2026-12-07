class_name Guard
extends CharacterBody3D
## A guard. Everything a stealth game is about lives here.
##
## SEEING. A cone in front of him, and how far it reaches depends on how lit
## you are -- in the dark he has to nearly walk into you. Crouching makes you
## a smaller shape; once he has been alerted he looks harder for the rest of
## the mission. Seeing you fills an awareness meter rather than tripping an
## alarm at once, so a glimpse makes him suspicious and a stare raises it.
##
## HEARING. Footsteps, a thrown noise maker, a light shattering, a shot.
##
## STATES. PATROL -> SUSPICIOUS (stops, turns) -> INVESTIGATE (walks to what
## he saw or heard) -> SEARCH (looks around there) -> back to PATROL.
## ALERT when the meter fills: he raises the alarm, closes in and shoots.
## KNOCKED_OUT after a takedown: a body you can carry and hide -- and one his
## friends will raise the alarm over if they find it.

enum State { PATROL, SUSPICIOUS, INVESTIGATE, SEARCH, ALERT, KNOCKED_OUT }

const GUARD_LAYER := 4
const BODY_LAYER := 8
const EYE := 1.6
const VIEW_RANGE := 17.0
const VIEW_COS := 0.57            # 55 degrees either side
const ALERT_VIEW_COS := 0.26      # 75 degrees once he is looking for you
const SPEED := {State.PATROL: 1.5, State.INVESTIGATE: 2.3, State.SEARCH: 1.9, State.ALERT: 4.0}
const SUSPICIOUS_AT := 0.32
const AIM_TIME := 0.9
const SHOT_DAMAGE := 20.0
const PUNCH_DAMAGE := 12.0
const PUNCH_REACH := 1.7
const RUN_SPEED := 4.3            # a chase target: a fraction under the player's sprint
const LOSE_TRACK_AFTER := 5.0
const SEARCH_TIME := 14.0
const FLASH_RANGE := 13.0
const FLASH_COS := 0.92
const GUARD_LOOKS := ["guard_grey", "guard_blue", "guard_black", "guard_woman", "security_beret"]
## Real walking speeds of the captures, so feet do not slide: animation
## speed = how fast he moves / how fast the capture walks.
const WALK_CAPTURE := 1.35
const RUN_CAPTURE := 4.6

var game
var guard_name := "Guard"
var route: Array[Vector2i] = []
var wait_time := 2.0
var start_yaw := 0.0
var has_flashlight := false
var look := "guard_grey"          # who he looks like: a catalogue id (story/catalogue.json)
var passive := false              # a civilian to tail: never hunts, never shoots
var runner := false               # a chase: runs his one-way route flat out, the player must catch him
var health := 100.0               # combat: a sidearm round, a fist
var stunned := 0.0                # seconds he reels after a blow; a second blow puts him down
var _punch := 0.0
var one_way := false              # walks his route once and stops at the end
var arrived := false              # a one-way route, walked
var is_target := false:           # a knockout objective names him: marked TARGET
	set(value):
		is_target = value
		_set_bubble()

var state: State = State.PATROL
var awareness := 0.0
var alerted := false              # has been alert once; sharper for the rest of the mission
var discovered := false           # (as a body) someone has already found him
var carried := false
var last_seen := Vector3.ZERO
var target := Vector3.ZERO

var model: Node3D
var anim: AnimationPlayer
var flashlight: SpotLight3D
var bubble: Label3D

var _route_i := 0
var _path := PackedVector3Array()
var _path_i := 0
var _timer := 0.0
var _aim := 0.0
var _unseen := 0.0
var _look_yaw := 0.0
var _scan_phase := 0.0
var _rng := RandomNumberGenerator.new()
var _current_anim := ""
var _bark_clock := 0.0


func _ready() -> void:
	collision_layer = GUARD_LAYER
	collision_mask = Level.WORLD_LAYER
	var shape := CollisionShape3D.new()
	var capsule := CapsuleShape3D.new()
	capsule.radius = 0.35
	capsule.height = 1.75
	shape.shape = capsule
	shape.position.y = 0.875
	add_child(shape)

	model = Characters.make(look, 0.4)
	add_child(model)
	model.rotation.y = start_yaw
	_look_yaw = start_yaw
	anim = Characters.animation_player(model)

	if has_flashlight:
		flashlight = SpotLight3D.new()
		flashlight.spot_range = FLASH_RANGE
		flashlight.spot_angle = 16.0
		flashlight.spot_attenuation = 0.8
		flashlight.light_energy = 9.0
		flashlight.light_color = Color("#f4f6ff")
		flashlight.light_volumetric_fog_energy = 3.5
		flashlight.shadow_enabled = true
		flashlight.position = Vector3(0.2, 1.2, -0.35)
		flashlight.rotation.x = -0.2
		model.add_child(flashlight)
		var torch := MeshInstance3D.new()
		var c := CylinderMesh.new()
		c.top_radius = 0.022
		c.bottom_radius = 0.02
		c.height = 0.2
		torch.mesh = c
		torch.material_override = Sets.paint(Color(0.05, 0.05, 0.05), 0.9, 0.3, 0.2)
		torch.position = Vector3(0.2, 1.21, -0.25)
		torch.rotation.x = -PI * 0.5 - 0.2
		model.add_child(torch)

	bubble = Label3D.new()
	bubble.position.y = 2.15
	bubble.billboard = BaseMaterial3D.BILLBOARD_ENABLED
	bubble.font_size = 48
	bubble.outline_size = 10
	bubble.no_depth_test = true
	bubble.pixel_size = 0.004
	add_child(bubble)
	_rng.seed = hash(guard_name)
	_set_bubble()


func setup(data: Dictionary, level: Level) -> void:
	guard_name = str(data.get("name", "Guard"))
	wait_time = float(data.get("wait", 2.0))
	start_yaw = deg_to_rad(float(data.get("facing", 0.0)))
	has_flashlight = bool(data.get("flashlight", false))
	look = str(data.get("look", GUARD_LOOKS[abs(hash(guard_name)) % GUARD_LOOKS.size()]))
	runner = bool(data.get("runner", false))
	passive = bool(data.get("tail", false)) or bool(data.get("civilian", false)) or runner
	one_way = bool(data.get("one_way", passive and not bool(data.get("civilian", false)) or runner))
	if runner:
		wait_time = 0.0
	route.clear()
	for p in data.get("route", []):
		route.append(Vector2i(int(p[0]), int(p[1])))
	if route.is_empty():
		route.append(level.world_to_cell(position))
	position = level.cell_to_world(route[0])


# ------------------------------------------------------------------ the loop
func _physics_process(delta: float) -> void:
	if game == null or not game.playing():
		return
	tick(delta)


## One frame of the guard. Separate from _physics_process so the self-test
## can drive guards deterministically.
func tick(delta: float) -> void:
	if state == State.KNOCKED_OUT:
		if carried and game.player:
			global_position = game.player.global_position + Vector3(0, 1.15, 0) + game.player.facing() * -0.15
		return
	_bark_clock = maxf(0.0, _bark_clock - delta)
	_punch = maxf(0.0, _punch - delta)
	if stunned > 0.0:
		stunned -= delta
		velocity = Vector3.ZERO
		_play("idle", 0.4)
		move_and_slide()
		return
	_perceive(delta)
	match state:
		State.PATROL:
			_patrol(delta)
		State.SUSPICIOUS:
			_face_towards(last_seen, delta, 4.0)
			velocity = Vector3.ZERO
			_play("idle")
			_timer -= delta
			if _timer <= 0.0:
				_go(State.INVESTIGATE, last_seen)
		State.INVESTIGATE:
			if _follow(delta):
				_enter(State.SEARCH)
		State.SEARCH:
			_timer -= delta
			if _follow(delta):
				_path = game.level.path(global_position, game.level.cell_to_world(
					game.level.random_walkable_near(game.level.world_to_cell(target), 3, _rng)))
				_path_i = 0
			if _timer <= 0.0:
				_return_to_route()
		State.ALERT:
			_alert(delta)
	move_and_slide()
	_set_bubble()


# ------------------------------------------------------------------ senses
func _perceive(delta: float) -> void:
	var seen := sight_of_player()
	if seen > 0.0:
		_unseen = 0.0
		last_seen = game.player.global_position
		var sharp: float = (1.5 if alerted else 1.0) * (float(game.sight_scale()) if game.has_method("sight_scale") else 1.0)
		awareness = minf(1.0, awareness + seen * sharp * delta)
		if passive:
			# Someone being followed does not hunt: she notices, and that is
			# the end of the tail.
			if awareness >= 0.6:
				game.tail_noticed(self)
			return
		if awareness >= 1.0 and state != State.ALERT:
			_enter(State.ALERT)
			game.raise_alarm(self, last_seen)
		elif awareness >= SUSPICIOUS_AT and state in [State.PATROL, State.SEARCH]:
			_enter(State.SUSPICIOUS)
			_bark("Hm? Who's there?")
	else:
		_unseen += delta
		if state != State.ALERT:
			awareness = maxf(0.0, awareness - 0.12 * delta)
	if passive:
		return
	for body in game.bodies():
		if body != self and not body.discovered and not body.carried and _can_see_body(body):
			body.discovered = true
			game.body_found(self, body)
			_bark("Man down! Raise the alarm!")
			target = body.global_position
			awareness = 1.0
			_enter(State.ALERT)
			last_seen = body.global_position
			break


## How quickly the guard is noticing the player this frame (awareness per
## second), or 0 if he cannot see them at all.
func sight_of_player() -> float:
	var player = game.player
	if player == null or player.health <= 0.0:
		return 0.0
	var eye := global_position + Vector3(0, EYE, 0)
	var forward := forward_dir()
	var reach: float = VIEW_RANGE * (0.18 + 0.82 * player.visibility)
	if player.crouched:
		reach *= 0.8
	if alerted or state == State.ALERT:
		reach *= 1.25
	var cone := ALERT_VIEW_COS if state in [State.ALERT, State.SEARCH] else VIEW_COS
	for point in player.sight_points():
		var to: Vector3 = point - eye
		var d := to.length()
		var close: bool = d < 1.5 and (player.moving or player.visibility > 0.3)
		if d > reach and not close:
			continue
		if not close and Vector3(to.x, 0, to.z).normalized().dot(forward) < cone:
			continue
		if not _clear(eye, point):
			continue
		if state == State.ALERT or close:
			return 6.0
		# Near and bright fills fast (~0.4 s); far and dim takes ~2.5 s.
		var t := clampf(d / maxf(reach, 0.01), 0.0, 1.0)
		return 1.0 / lerpf(0.4, 2.5, t) * (0.5 + player.visibility)
	return 0.0


func _can_see_body(body: Guard) -> bool:
	var eye := global_position + Vector3(0, EYE, 0)
	var point := body.global_position + Vector3(0, 0.3, 0)
	var to := point - eye
	var d := to.length()
	var lit: float = game.visibility_at(point)
	var reach := 3.0 if lit < 0.15 else VIEW_RANGE * (0.2 + 0.8 * lit)
	if d > reach:
		return false
	if Vector3(to.x, 0, to.z).normalized().dot(forward_dir()) < VIEW_COS:
		return false
	return _clear(eye, point)


func hear(where: Vector3, radius: float, loud: bool) -> void:
	if passive:
		return
	if state == State.KNOCKED_OUT:
		return
	if global_position.distance_to(where) > radius:
		return
	if state == State.ALERT:
		last_seen = where
		return
	last_seen = where
	if loud:
		_bark("What was that?!")
		_go(State.INVESTIGATE, where)
	elif state == State.PATROL or state == State.SEARCH:
		_bark("...?")
		_enter(State.SUSPICIOUS)


func notice_light_out(light: StealthLight) -> void:
	if state in [State.KNOCKED_OUT, State.ALERT]:
		return
	var eye := global_position + Vector3(0, EYE, 0)
	if eye.distance_to(light.bulb_position()) > 16.0 or not _clear(eye, light.bulb_position()):
		return
	_bark("Lights went out over there.")
	last_seen = light.global_position
	_go(State.INVESTIGATE, light.global_position)


## Light his flashlight puts on a point, for the visibility meter.
func flashlight_on(point: Vector3) -> float:
	if flashlight == null or state == State.KNOCKED_OUT:
		return 0.0
	var from := flashlight.global_position
	var to := point - from
	var d := to.length()
	if d > FLASH_RANGE or to.normalized().dot(-flashlight.global_basis.z) < FLASH_COS:
		return 0.0
	if not _clear(from, point):
		return 0.0
	return 0.85 * (1.0 - d / FLASH_RANGE)


# ------------------------------------------------------------------ takedowns
func can_be_taken_down(by: Node3D) -> bool:
	if passive or state == State.KNOCKED_OUT:
		return false
	if stunned > 0.0:
		return global_position.distance_to(by.global_position) <= PUNCH_REACH + 0.3
	if state == State.ALERT:
		return false
	if global_position.distance_to(by.global_position) > 1.7:
		return false
	var to_player := (by.global_position - global_position)
	to_player.y = 0.0
	var behind := to_player.normalized().dot(forward_dir()) < -0.2
	return behind or awareness < 0.5


func take_down() -> void:
	state = State.KNOCKED_OUT
	awareness = 0.0
	velocity = Vector3.ZERO
	collision_layer = BODY_LAYER
	if flashlight:
		flashlight.visible = false
	_current_anim = "down"
	Characters.fall(model)
	_set_bubble()


## A round from the player's sidearm. Two in the body or one in the head put
## him down (down, not dead: the game never says otherwise).
func wound(damage: float, from: Vector3) -> void:
	if state == State.KNOCKED_OUT or passive:
		return
	health -= damage
	if health <= 0.0:
		take_down()
		return
	stunned = 0.35
	last_seen = from
	awareness = 1.0
	if state != State.ALERT:
		_enter(State.ALERT)
		game.raise_alarm(self, from)
	_bark("I'm hit! He's armed!")


## A blow at close quarters: he reels, and a second blow while he reels, or
## enough of them, puts him down.
func strike() -> void:
	if state == State.KNOCKED_OUT or passive:
		return
	health -= 34.0
	if stunned > 0.0 or health <= 0.0:
		take_down()
		return
	stunned = 1.2
	awareness = 1.0
	if state != State.ALERT:
		_enter(State.ALERT)


func can_be_struck(by: Node3D) -> bool:
	if passive or state == State.KNOCKED_OUT:
		return false
	var to := by.global_position - global_position
	to.y = 0.0
	return to.length() <= PUNCH_REACH + 0.2 and (state == State.ALERT or stunned > 0.0 or awareness >= 0.5)


func pick_up() -> void:
	carried = true
	collision_mask = 0


func drop(at: Vector3) -> void:
	carried = false
	collision_mask = Level.WORLD_LAYER
	global_position = Vector3(at.x, 0.0, at.z)


func knocked_out() -> bool:
	return state == State.KNOCKED_OUT


func forward_dir() -> Vector3:
	var f := -Basis(Vector3.UP, model.rotation.y).z
	return Vector3(f.x, 0.0, f.z).normalized()


# ------------------------------------------------------------------ behaviour
func _patrol(delta: float) -> void:
	if route.size() <= 1 and _path_i >= _path.size():
		# A post, not a route: stand and scan.
		velocity = Vector3.ZERO
		_scan_phase += delta * 0.6
		model.rotation.y = lerp_angle(model.rotation.y, start_yaw + sin(_scan_phase) * 0.7, minf(1.0, delta * 3.0))
		_play("idle")
		return
	if _path_i >= _path.size():
		_timer -= delta
		velocity = Vector3.ZERO
		_scan_phase += delta * 1.2
		model.rotation.y = lerp_angle(model.rotation.y, _look_yaw + sin(_scan_phase) * 0.6, minf(1.0, delta * 3.0))
		_play("idle")
		if _timer <= 0.0:
			if one_way and _route_i >= route.size() - 1:
				arrived = true
				_timer = INF
				return
			_route_i = (_route_i + 1) % route.size()
			_path = game.level.path(global_position, game.level.cell_to_world(route[_route_i]))
			_path_i = 0
		return
	if _follow(delta):
		_timer = wait_time
		_look_yaw = model.rotation.y
		_scan_phase = 0.0


func _alert(delta: float) -> void:
	var player = game.player
	var sees := sight_of_player() > 0.0
	if sees:
		var d := global_position.distance_to(player.global_position)
		_face_towards(player.global_position, delta, 8.0)
		if d < PUNCH_REACH:
			# too close to aim: he swings instead
			velocity = Vector3.ZERO
			_play("holding-both")
			if _punch <= 0.0:
				_punch = 1.1
				game.punched(self, PUNCH_DAMAGE)
			return
		if d > 8.0:
			_chase(player.global_position, delta)
		else:
			velocity = Vector3.ZERO
			_play("holding-right")
		_aim += delta
		if _aim >= AIM_TIME:
			_aim = 0.15
			_shoot(player, d)
	else:
		_aim = 0.0
		if _unseen > LOSE_TRACK_AFTER:
			_bark("Lost him. Search the area.")
			target = last_seen
			_enter(State.SEARCH)
		else:
			_chase(last_seen, delta)


func _shoot(player: Node, distance: float) -> void:
	var chance: float = 0.3 + 0.55 * player.visibility + (0.15 if distance < 6.0 else 0.0)
	# crouched behind something low, most rounds go into the cover
	chance *= game.cover_from(self) if game.has_method("cover_from") else 1.0
	var hit: bool = _rng.randf() < chance
	game.shot_fired(self, player, hit, SHOT_DAMAGE)


func _chase(where: Vector3, delta: float) -> void:
	if _path.is_empty() or _path_i >= _path.size() or _path[_path.size() - 1].distance_to(Vector3(where.x, 0, where.z)) > 1.5:
		_path = game.level.path(global_position, where)
		_path_i = 0
	_follow(delta)


## Walks the current path. Returns true when it has been walked.
func _follow(delta: float) -> bool:
	if _path_i >= _path.size():
		velocity.x = 0.0
		velocity.z = 0.0
		return true
	var next := _path[_path_i]
	var door: Door = game.level.door_near(next, 0.6)
	if door and not door.is_open:
		door.open()
	var to := next - global_position
	to.y = 0.0
	if to.length() < 0.25:
		_path_i += 1
		return _path_i >= _path.size()
	var speed: float = RUN_SPEED if runner else SPEED.get(state, 1.5)
	var dir := to.normalized()
	velocity.x = dir.x * speed
	velocity.z = dir.z * speed
	_face_towards(next, delta, 7.0)
	var running := state == State.ALERT or runner
	_play("sprint" if running else "walk", speed / (RUN_CAPTURE if running else WALK_CAPTURE))
	return false


func _face_towards(where: Vector3, delta: float, rate: float) -> void:
	var to := where - global_position
	if Vector2(to.x, to.z).length() < 0.05:
		return
	model.rotation.y = lerp_angle(model.rotation.y, atan2(-to.x, -to.z), minf(1.0, delta * rate))


func _go(next: State, where: Vector3) -> void:
	target = where
	_enter(next)
	_path = game.level.path(global_position, where)
	_path_i = 0


func _enter(next: State) -> void:
	state = next
	match next:
		State.SUSPICIOUS:
			_timer = 1.4
		State.SEARCH:
			_timer = SEARCH_TIME
			_path = game.level.path(global_position, target)
			_path_i = 0
		State.ALERT:
			alerted = true
			_aim = 0.0
			_unseen = 0.0
			_bark("There! Contact!")


func _return_to_route() -> void:
	state = State.PATROL
	awareness = minf(awareness, 0.2)
	_bark("Must have been nothing.")
	var nearest := 0
	var best := INF
	for i in route.size():
		var d := global_position.distance_to(game.level.cell_to_world(route[i]))
		if d < best:
			best = d
			nearest = i
	_route_i = nearest
	_path = game.level.path(global_position, game.level.cell_to_world(route[_route_i]))
	_path_i = 0


func _clear(from: Vector3, to: Vector3) -> bool:
	var space := get_world_3d().direct_space_state
	var query := PhysicsRayQueryParameters3D.create(from, to, Level.WORLD_LAYER)
	return space.intersect_ray(query).is_empty()


func _bark(line: String) -> void:
	if _bark_clock > 0.0:
		return
	_bark_clock = 2.5
	if game:
		game.bark(self, line)


func _set_bubble() -> void:
	if bubble == null:
		return
	match state:
		State.ALERT:
			bubble.text = "!"
			bubble.modulate = Color("#ff3b30")
		State.SUSPICIOUS, State.INVESTIGATE, State.SEARCH:
			bubble.text = "?"
			bubble.modulate = Color("#f5a623")
		State.KNOCKED_OUT:
			bubble.text = "z"
			bubble.modulate = Color("#8a8f98")
		_:
			bubble.text = "TARGET" if is_target else ""
			bubble.modulate = Color("#f5a623")


func _play(anim_name: String, speed := 1.0) -> void:
	if anim == null or not anim.has_animation(anim_name) or _current_anim == "down":
		return
	anim.speed_scale = speed
	if _current_anim != anim_name:
		_current_anim = anim_name
		anim.play(anim_name, 0.2)
