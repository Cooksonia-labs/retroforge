extends Node2D
## Quovel -- Godot template: top-down.
##
## One file, one scene, everything drawn with _draw(): no image files, so a
## forged game never depends on art that was not generated, and the whole
## game is readable top to bottom.
##
## WHERE TO CHANGE THINGS (the forge agent and you):
##   1. GAME CONFIG below -- names, colours, speeds, how many waves. Most ideas
##      only need these.
##   2. draw_player / draw_enemy / draw_pickup -- what things LOOK like.
##   3. update_enemies -- how enemies MOVE (chase, patrol, orbit, dash...).
##   4. on_pickup / on_hit -- what happens when things touch.
## Keep the state machine (TITLE -> PLAYING -> GAME_OVER / WON) and the save
## file as they are: the site and the checks rely on them. tests/selftest.gd
## plays the game headless before every export; if you change a rule (more
## waves, a different win), change the test to match -- never delete it.

# ---------------------------------------------------------------- GAME CONFIG
const GAME_TITLE := "LIGHTHOUSE KEEPER"
const TAGLINE := "Keep the lamp lit until dawn."
const PLAYER_NAME := "keeper"
const ENEMY_NAME := "sea monster"
const PICKUP_NAME := "oil"
const BOSS_NAME := "the deep one"

const COLOUR_BG := Color("#FBFAF7")
const COLOUR_INK := Color("#1A1A1A")
const COLOUR_ACCENT := Color("#D97706")
const COLOUR_SOFT := Color("#C9C4B8")
const COLOUR_DANGER := Color("#B42318")

const PLAYER_SPEED := 260.0
const PLAYER_SIZE := 22.0
const ENEMY_SPEED := 70.0          # wave 1; each wave adds ENEMY_SPEED_STEP
const ENEMY_SPEED_STEP := 14.0
const ENEMY_SIZE := 20.0
const PICKUP_SIZE := 12.0
const PICKUPS_PER_WAVE := 6
const WAVES := 5                   # the last wave adds the boss
const LIVES := 3
const INVULNERABLE_SECONDS := 1.5
const BOSS_SIZE := 46.0
const BOSS_HITS := 3               # pickups collected near the boss to win
const RESTART_DELAY := 0.6         # seconds after an ending before a press restarts
const SAFE_SPAWN_DISTANCE := 200.0 # enemies never appear closer than this to the player
# ----------------------------------------------------------------------------

enum State { TITLE, PLAYING, PAUSED, GAME_OVER, WON }

const SAVE_PATH := "user://quovel_save.cfg"
const ARENA_MARGIN := 40.0
const HUD_HEIGHT := 44.0

var state: State = State.TITLE
var arena := Rect2()
var player := Vector2.ZERO
var enemies: Array[Dictionary] = []
var pickups: Array[Vector2] = []
var boss := {}
var wave := 1
var collected_this_wave := 0
var score := 0
var high_score := 0
var lives := LIVES
var invulnerable := 0.0
var time := 0.0
var finished_at := -INF
var rng := RandomNumberGenerator.new()
var font: Font


func _ready() -> void:
	rng.randomize()
	font = ThemeDB.fallback_font
	_add_action("move_left", [KEY_LEFT, KEY_A])
	_add_action("move_right", [KEY_RIGHT, KEY_D])
	_add_action("move_up", [KEY_UP, KEY_W])
	_add_action("move_down", [KEY_DOWN, KEY_S])
	_add_action("confirm", [KEY_ENTER, KEY_SPACE])
	_add_action("pause", [KEY_ESCAPE, KEY_P])
	high_score = _load_high_score()
	_resize_arena()
	get_viewport().size_changed.connect(_resize_arena)
	print("quovel: ready")


func _add_action(action: String, keys: Array) -> void:
	if InputMap.has_action(action):
		return
	InputMap.add_action(action)
	for key in keys:
		var event := InputEventKey.new()
		event.physical_keycode = key
		InputMap.action_add_event(action, event)


func _resize_arena() -> void:
	var size := get_viewport_rect().size
	arena = Rect2(ARENA_MARGIN, HUD_HEIGHT + 16.0, size.x - ARENA_MARGIN * 2.0, size.y - HUD_HEIGHT - 16.0 - ARENA_MARGIN)


# ------------------------------------------------------------------ the loop
func _process(delta: float) -> void:
	time += delta
	# Read the tap EVERY frame, not only on the screens that use it: a player
	# who dies while holding a finger down to move would otherwise "tap" on
	# the first frame of GAME OVER and restart before seeing it.
	var tapped := _tapped()
	match state:
		State.TITLE, State.GAME_OVER, State.WON:
			if (Input.is_action_just_pressed("confirm") or tapped) and time - finished_at >= RESTART_DELAY:
				_start()
		State.PLAYING:
			if Input.is_action_just_pressed("pause"):
				state = State.PAUSED
			else:
				_update_play(delta)
		State.PAUSED:
			if Input.is_action_just_pressed("pause") or Input.is_action_just_pressed("confirm") or tapped:
				state = State.PLAYING
	queue_redraw()


var _was_pressed := false

func _tapped() -> bool:
	var pressed := Input.is_mouse_button_pressed(MOUSE_BUTTON_LEFT)
	var tapped := pressed and not _was_pressed
	_was_pressed = pressed
	return tapped


func _start() -> void:
	state = State.PLAYING
	wave = 1
	score = 0
	lives = LIVES
	invulnerable = 0.0
	player = arena.get_center()
	_start_wave()


func _start_wave() -> void:
	collected_this_wave = 0
	enemies.clear()
	pickups.clear()
	boss = {}
	for _i in range(wave + 1):
		enemies.append({"pos": _edge_point(), "phase": rng.randf() * TAU})
	for _i in range(3):
		pickups.append(_free_point())
	if wave == WAVES:
		boss = {"pos": Vector2(arena.get_center().x, arena.position.y + BOSS_SIZE), "hits": 0}


func _update_play(delta: float) -> void:
	var direction := Input.get_vector("move_left", "move_right", "move_up", "move_down")
	if direction == Vector2.ZERO and Input.is_mouse_button_pressed(MOUSE_BUTTON_LEFT):
		var target := get_global_mouse_position()
		if target.distance_to(player) > 6.0:
			direction = (target - player).normalized()
	player += direction * PLAYER_SPEED * delta
	player.x = clampf(player.x, arena.position.x + PLAYER_SIZE, arena.end.x - PLAYER_SIZE)
	player.y = clampf(player.y, arena.position.y + PLAYER_SIZE, arena.end.y - PLAYER_SIZE)

	invulnerable = maxf(0.0, invulnerable - delta)
	update_enemies(delta)

	for i in range(pickups.size() - 1, -1, -1):
		if pickups[i].distance_to(player) < PLAYER_SIZE + PICKUP_SIZE:
			pickups.remove_at(i)
			on_pickup()
	while pickups.size() < 3:
		pickups.append(_free_point())

	if invulnerable == 0.0:
		for enemy in enemies:
			if enemy.pos.distance_to(player) < PLAYER_SIZE + ENEMY_SIZE * 0.8:
				on_hit()
				break
		if not boss.is_empty() and boss.pos.distance_to(player) < PLAYER_SIZE + BOSS_SIZE * 0.8:
			on_hit()


## How enemies move. Change this to give a game its character.
func update_enemies(delta: float) -> void:
	var speed := ENEMY_SPEED + ENEMY_SPEED_STEP * (wave - 1)
	for enemy in enemies:
		enemy.phase += delta * 2.0
		var toward: Vector2 = (player - enemy.pos).normalized()
		var wobble := Vector2(-toward.y, toward.x) * sin(enemy.phase) * 0.6
		enemy.pos += (toward + wobble).normalized() * speed * delta
	if not boss.is_empty():
		boss.pos += (player - boss.pos).normalized() * speed * 0.55 * delta


## What collecting does.
func on_pickup() -> void:
	score += 10 * wave
	collected_this_wave += 1
	if not boss.is_empty() and boss.pos.distance_to(player) < BOSS_SIZE * 4.0:
		boss.hits += 1
		score += 50
		if boss.hits >= BOSS_HITS:
			_finish(State.WON)
			return
	if collected_this_wave >= PICKUPS_PER_WAVE and wave < WAVES:
		wave += 1
		_start_wave()


## What touching an enemy does.
func on_hit() -> void:
	lives -= 1
	invulnerable = INVULNERABLE_SECONDS
	if lives <= 0:
		_finish(State.GAME_OVER)


func _finish(final_state: State) -> void:
	state = final_state
	finished_at = time
	if score > high_score:
		high_score = score
		_save_high_score(high_score)


## A point on the arena's edge, away from the player, so a new wave never
## spawns an enemy on top of them.
func _edge_point() -> Vector2:
	var point := Vector2.ZERO
	for _attempt in range(20):
		match rng.randi_range(0, 3):
			0: point = Vector2(rng.randf_range(arena.position.x, arena.end.x), arena.position.y + ENEMY_SIZE)
			1: point = Vector2(rng.randf_range(arena.position.x, arena.end.x), arena.end.y - ENEMY_SIZE)
			2: point = Vector2(arena.position.x + ENEMY_SIZE, rng.randf_range(arena.position.y, arena.end.y))
			_: point = Vector2(arena.end.x - ENEMY_SIZE, rng.randf_range(arena.position.y, arena.end.y))
		if point.distance_to(player) >= SAFE_SPAWN_DISTANCE:
			return point
	return point


func _free_point() -> Vector2:
	for _attempt in range(20):
		var point := Vector2(
			rng.randf_range(arena.position.x + 30.0, arena.end.x - 30.0),
			rng.randf_range(arena.position.y + 30.0, arena.end.y - 30.0))
		if point.distance_to(player) > 120.0:
			return point
	return arena.get_center()


# ------------------------------------------------------------------ saving
func _load_high_score() -> int:
	var config := ConfigFile.new()
	if config.load(SAVE_PATH) != OK:
		return 0
	return int(config.get_value("scores", "high", 0))


func _save_high_score(value: int) -> void:
	var config := ConfigFile.new()
	config.set_value("scores", "high", value)
	config.save(SAVE_PATH)


# ------------------------------------------------------------------ drawing
func _draw() -> void:
	var size := get_viewport_rect().size
	draw_rect(Rect2(Vector2.ZERO, size), COLOUR_BG)
	for y in range(0, int(size.y), 4):
		draw_rect(Rect2(0, y, size.x, 1), Color(0, 0, 0, 0.035))

	match state:
		State.TITLE:
			_draw_centered(GAME_TITLE, 40, -40, COLOUR_INK)
			_draw_centered(TAGLINE, 20, 6, COLOUR_INK)
			_draw_centered("press enter or tap to start", 16, 60, COLOUR_ACCENT if int(time * 2.0) % 2 == 0 else COLOUR_SOFT)
			_draw_centered("high score %d" % high_score, 14, 100, COLOUR_SOFT)
			return
		State.GAME_OVER:
			_draw_centered("GAME OVER", 40, -30, COLOUR_DANGER)
			_draw_centered("score %d   ·   best %d" % [score, high_score], 18, 14, COLOUR_INK)
			_draw_centered("press enter or tap to try again", 16, 56, COLOUR_ACCENT)
			return
		State.WON:
			_draw_centered("YOU WIN", 40, -30, COLOUR_ACCENT)
			_draw_centered("%s is beaten. score %d" % [BOSS_NAME, score], 18, 14, COLOUR_INK)
			_draw_centered("press enter or tap to play again", 16, 56, COLOUR_INK)
			return

	draw_rect(arena, COLOUR_INK, false, 3.0)
	for point in pickups:
		draw_pickup(point)
	for enemy in enemies:
		draw_enemy(enemy.pos)
	if not boss.is_empty():
		draw_boss(boss.pos)
	if invulnerable == 0.0 or int(time * 12.0) % 2 == 0:
		draw_player(player)

	draw_rect(Rect2(0, 0, size.x, HUD_HEIGHT), COLOUR_INK)
	draw_string(font, Vector2(16, 29), GAME_TITLE, HORIZONTAL_ALIGNMENT_LEFT, -1, 18, COLOUR_BG)
	var hud := "WAVE %d/%d   LIVES %d   SCORE %05d" % [wave, WAVES, lives, score]
	var hud_width := font.get_string_size(hud, HORIZONTAL_ALIGNMENT_LEFT, -1, 18).x
	draw_string(font, Vector2(size.x - 16 - hud_width, 29), hud, HORIZONTAL_ALIGNMENT_LEFT, -1, 18, COLOUR_BG)
	if state == State.PAUSED:
		draw_rect(Rect2(Vector2.ZERO, size), Color(1, 1, 1, 0.7))
		_draw_centered("PAUSED", 36, 0, COLOUR_INK)


func draw_player(at: Vector2) -> void:
	draw_rect(Rect2(at - Vector2.ONE * PLAYER_SIZE, Vector2.ONE * PLAYER_SIZE * 2.0), COLOUR_INK)
	draw_rect(Rect2(at - Vector2(PLAYER_SIZE * 0.5, PLAYER_SIZE * 0.5), Vector2.ONE * PLAYER_SIZE), COLOUR_ACCENT)


func draw_enemy(at: Vector2) -> void:
	draw_rect(Rect2(at - Vector2.ONE * ENEMY_SIZE, Vector2.ONE * ENEMY_SIZE * 2.0), COLOUR_INK, false, 4.0)
	draw_rect(Rect2(at - Vector2(ENEMY_SIZE * 0.4, ENEMY_SIZE * 0.2), Vector2(ENEMY_SIZE * 0.8, ENEMY_SIZE * 0.4)), COLOUR_INK)


func draw_pickup(at: Vector2) -> void:
	var s := PICKUP_SIZE + sin(time * 5.0) * 2.0
	draw_rect(Rect2(at - Vector2.ONE * s, Vector2.ONE * s * 2.0), COLOUR_ACCENT)


func draw_boss(at: Vector2) -> void:
	draw_rect(Rect2(at - Vector2.ONE * BOSS_SIZE, Vector2.ONE * BOSS_SIZE * 2.0), COLOUR_DANGER, false, 6.0)
	draw_rect(Rect2(at - Vector2(BOSS_SIZE * 0.6, BOSS_SIZE * 0.2), Vector2(BOSS_SIZE * 1.2, BOSS_SIZE * 0.4)), COLOUR_DANGER)
	var label := "%s  %d/%d" % [BOSS_NAME, boss.hits, BOSS_HITS]
	draw_string(font, at + Vector2(-BOSS_SIZE, -BOSS_SIZE - 10), label, HORIZONTAL_ALIGNMENT_LEFT, -1, 14, COLOUR_DANGER)


func _draw_centered(text: String, font_size: int, y_offset: float, colour: Color) -> void:
	var size := get_viewport_rect().size
	var width := font.get_string_size(text, HORIZONTAL_ALIGNMENT_LEFT, -1, font_size).x
	draw_string(font, Vector2((size.x - width) * 0.5, size.y * 0.5 + y_offset), text, HORIZONTAL_ALIGNMENT_LEFT, -1, font_size, colour)
