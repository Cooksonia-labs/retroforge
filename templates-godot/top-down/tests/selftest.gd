extends SceneTree
## Quovel -- headless self-test for the top-down Godot template.
##
##     godot --headless --path . --script res://tests/selftest.gd
##
## Plays the game with no window and no player: starts it, collects through
## every wave, beats the boss, loses all lives, checks the high score is
## saved, and checks a held touch does not skip the GAME OVER screen. Every
## state is drawn at least once, so a script error in _draw fails here too.
## toolchain/build-godot.sh runs this before every export and refuses to
## export a game that fails it. The export leaves tests/ out of the build.
##
## Prints "quovel selftest: PASS" and exits 0, or one line per failure and
## exits 1. If a game changes its rules, change the expectations here to
## match -- the point is that the game is PLAYED before anyone downloads it.

const STEP := 1.0 / 60.0
const MAX_PICKUPS := 400            # a ceiling, so a broken wave rule fails rather than hangs

var game: Node2D
var failures: Array[String] = []
var catcher := ErrorCatcher.new()


## Every engine or script error raised while the test runs -- including one
## inside _draw, which Godot reports and then carries on from -- fails it.
class ErrorCatcher extends Logger:
	var errors: Array[String] = []
	func _log_error(_function: String, file: String, line: int, code: String, rationale: String,
			_editor_notify: bool, _error_type: int, _script_backtraces: Array[ScriptBacktrace]) -> void:
		errors.append("%s:%d %s %s" % [file, line, code, rationale])


func _initialize() -> void:
	OS.add_logger(catcher)
	game = load("res://main.tscn").instantiate()
	root.add_child(game)
	game.set_process(false)              # the test drives every frame itself
	_main()


func _main() -> void:
	await process_frame                  # let _ready run
	await _run()
	for error in catcher.errors:
		failures.append("engine error: " + error)
	if failures.is_empty():
		print("quovel selftest: PASS")
	else:
		for failure in failures:
			printerr("quovel selftest: FAIL -- ", failure)
	quit(0 if failures.is_empty() else 1)


func check(ok: bool, what: String) -> void:
	if not ok:
		failures.append(what)


func frame() -> void:
	# One frame of the game's own loop, then a real engine frame so _draw runs
	# -- which is where a typo in a draw_* function would otherwise wait for a
	# player to find it.
	game._process(STEP)
	game.queue_redraw()
	await process_frame


func _run() -> void:
	var State = game.State
	check(game.state == State.TITLE, "the game opens on the title screen")
	check(game.arena.size.x > 100.0 and game.arena.size.y > 100.0, "the arena has a playable size")
	await frame()

	# --- a full winning run --------------------------------------------------
	game._start()
	check(game.state == State.PLAYING, "starting moves to PLAYING")
	check(game.lives == game.LIVES, "a new game starts with every life")
	check(game.enemies.size() == 2, "wave 1 has two enemies")
	check(game.pickups.size() == 3, "there are three pickups to collect")
	for enemy in game.enemies:
		check(enemy.pos.distance_to(game.player) >= game.SAFE_SPAWN_DISTANCE - 0.01,
			"no enemy spawns on top of the player")
	await frame()

	var waves_seen := {1: true}
	var collected := 0
	while game.state == State.PLAYING and collected < MAX_PICKUPS:
		game.invulnerable = 999.0        # this half tests progress, not damage
		game.player = game.pickups[0]
		if not game.boss.is_empty():
			game.boss.pos = game.player + Vector2(game.BOSS_SIZE * 2.5, 0)
		game._update_play(STEP)
		collected += 1
		waves_seen[game.wave] = true
		await frame()
	check(waves_seen.size() == game.WAVES, "every wave is reached (saw %d of %d)" % [waves_seen.size(), game.WAVES])
	check(game.state == State.WON, "collecting next to the boss wins the game")
	check(game.score > 0, "winning scores points")
	check(game.high_score == game.score, "a winning score becomes the high score")
	check(game._load_high_score() == game.score, "the high score is saved to disk and reads back")
	await frame()

	# --- pause -----------------------------------------------------------------
	game.finished_at = -INF
	game._start()
	game.state = State.PAUSED
	var before: Vector2 = game.enemies[0].pos
	await frame()
	check(game.state == State.PAUSED and game.enemies[0].pos == before, "nothing moves while paused")
	game.state = State.PLAYING

	# --- a losing run ----------------------------------------------------------
	for hit in range(game.LIVES):
		game.invulnerable = 0.0
		game.enemies[0].pos = game.player
		game._update_play(STEP)
		check(game.lives == game.LIVES - hit - 1, "touching an enemy costs one life (hit %d)" % (hit + 1))
		if hit < game.LIVES - 1:
			check(game.invulnerable > 0.0, "a hit gives a moment of safety")
			game._update_play(STEP)
			check(game.lives == game.LIVES - hit - 1, "no second hit while safe")
	check(game.state == State.GAME_OVER, "losing every life ends the game")
	await frame()

	# --- a held touch must not skip GAME OVER ----------------------------------
	_mouse(true)
	game._start()
	game.lives = 1
	game.invulnerable = 0.0
	await frame()                              # the finger is down while playing
	game.enemies[0].pos = game.player
	game._update_play(STEP)
	check(game.state == State.GAME_OVER, "the last hit ends the game")
	for _i in range(int(game.RESTART_DELAY / STEP) + 5):
		await frame()                          # still holding: must stay on GAME OVER
	check(game.state == State.GAME_OVER, "a finger still held from playing does not restart the game")
	_mouse(false)
	await frame()
	_mouse(true)
	await frame()
	check(game.state == State.PLAYING, "a fresh tap on GAME OVER starts a new game")
	_mouse(false)


func _mouse(down: bool) -> void:
	var event := InputEventMouseButton.new()
	event.button_index = MOUSE_BUTTON_LEFT
	event.pressed = down
	event.position = Vector2(5, 5)
	Input.parse_input_event(event)
	Input.flush_buffered_events()
