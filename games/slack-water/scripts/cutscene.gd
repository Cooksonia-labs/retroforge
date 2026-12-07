class_name Cutscene
extends Node
## The director. Plays a list of SCENES (the story.json format: a stage, a
## time, weather, a cast and BEATS) as a film: it builds the stage, puts each
## person on a mark, plays what they do, cuts between shots, racks focus,
## letterboxes the frame and subtitles every line.
##
## Nobody places a camera. Each beat asks for a shot -- wide, medium, close,
## over (the shoulder) or two -- or "auto", and the director chooses: a wide
## to open, over-the-shoulder for an exchange, a close-up for a long or
## quiet line, the listener's face for a voice on the radio.
##
## CONTROLS: Space / Enter / click -- next line. Esc -- skip the cutscene.
## At a choice: 1-4, or click an answer.
##
## A scene or a beat with "if": "flag" plays only when that flag is set ("!flag"
## when it is not; a list means all of them). A beat with "who": "choice"
## stops the film and asks; each option may "set" a flag, which the game keeps
## in the save. Every line can have a recorded VOICE (assets/voice/, written by
## tools/make_voices.py); then the line lasts as long as it is spoken, a radio
## line goes through the radio bus, and the speaker's jaw follows the voice.
##
## Signals: finished() once, when the last scene ends or it is skipped;
## choice_made(flag) when the player answers.

signal finished
signal line_spoken(who: String, text: String, radio: bool)
signal choice_made(flag: String)

const POST := preload("res://shaders/post.gdshader")
const ACCENT := Color("#e7b35c")
const READ_CPS := 16.0           # characters a second a subtitle is up for
## Where the hero is in his own clothes, unless a scene says otherwise.
const CIVILIAN_STAGES := ["apartment", "safehouse", "corridor", "cemetery", "oldtown", "market", "cafe", "train", "villa", "visiting", "ferry"]

var people := {}                 # name -> {"look", "civilian"?}
var protagonist := ""
var mission_stage: Callable      # (scene) -> stage dict built in the mission's own level
var world_hook: Callable         # (show: bool) -> the game hides its level while another stage plays
var instant := false             # the self-test: no waiting, no tweens
var subtitles_size := 26
var bars := false                # thin cinema bars (a setting)
var played_beats := 0            # for the self-test
var blocked_shots: Array = []    # for the self-test: shots nobody could see past
var flags: Dictionary = {}       # the game's, shared: what the player has chosen
var voices := {}                 # voice key -> {"path", "seconds", "env": [0..1 at "rate" Hz], "rate"}
var choice_pick := 0             # the self-test: which option to take at every choice
var choices_seen := 0            # for the self-test
var voiced_lines := 0            # for the self-test: lines that found their recording
const BODY_RADIUS := 0.3         # metres: a person, for the line-of-sight check

var _scenes: Array = []
var _scene_i := -1
var _beat_i := -1
var _clock := 0.0
var _length := 0.0
var _stage := {}
var _actors := {}                # name -> wrapper Node3D
var _camera: Camera3D
var _key: OmniLight3D = null
var _attrs: CameraAttributesPractical
var _from := Transform3D()
var _to := Transform3D()
var _last_speaker := ""
var _auto_n := 0
var _playing := false
var _busy := false               # between scenes (fading)

var _ui: CanvasLayer
var _bars: Array[ColorRect] = []
var _fade: ColorRect
var _strap: Label
var _sub_box: PanelContainer
var _sub_name: Label
var _sub_text: Label
var _caption: Label
var _hint: Label
var _choice_box: VBoxContainer
var _choosing: Array = []        # the options on screen, while a choice waits
var _voice: AudioStreamPlayer
var _voice_env: Array = []
var _voice_rate := 30.0
var _speaker: FaceRig = null


func _ready() -> void:
	_build_ui()
	_voice = AudioStreamPlayer.new()
	_voice.bus = _bus("Voice", false)
	add_child(_voice)


## A bus for dialogue, made once: "Voice" plain, "Radio" through a handset --
## the low end and the top cut away and a little grit, so a voice on a phone
## or a radio sounds like one without a second recording.
static func _bus(name: String, radio: bool) -> String:
	if AudioServer.get_bus_index(name) >= 0:
		return name
	AudioServer.add_bus()
	var i := AudioServer.bus_count - 1
	AudioServer.set_bus_name(i, name)
	AudioServer.set_bus_send(i, "Master")
	if radio:
		var hp := AudioEffectHighPassFilter.new()
		hp.cutoff_hz = 420.0
		AudioServer.add_bus_effect(i, hp)
		var lp := AudioEffectLowPassFilter.new()
		lp.cutoff_hz = 3200.0
		AudioServer.add_bus_effect(i, lp)
		var grit := AudioEffectDistortion.new()
		grit.mode = AudioEffectDistortion.MODE_OVERDRIVE
		grit.drive = 0.18
		grit.post_gain = -3.0
		AudioServer.add_bus_effect(i, grit)
	return name


# ------------------------------------------------------------------ playing
func play(scenes: Array) -> void:
	_scenes = scenes.duplicate()
	_scene_i = -1
	_playing = true
	_ui.visible = not instant
	if instant:
		while _playing:
			_next_scene()
		return
	_fade.color.a = 1.0
	_next_scene()


func playing() -> bool:
	return _playing


## The key a recorded line is filed under: the speaker and the words, so the
## same line said twice by the same person is one recording.
## tools/make_voices.py computes the same thing in Python.
static func voice_key(who: String, text: String) -> String:
	return (who + "|" + text).sha1_text().substr(0, 16)


## Does this scene or beat play, given what the player has chosen?
func allowed(d: Dictionary) -> bool:
	var cond = d.get("if", null)
	if cond == null:
		return true
	var all: Array = cond if cond is Array else [cond]
	for c in all:
		var flag := str(c)
		var want := not flag.begins_with("!")
		if not want:
			flag = flag.substr(1)
		if bool(flags.get(flag, false)) != want:
			return false
	return true


func skip() -> void:
	if not _playing:
		return
	# Skipping never skips a decision: jump to the next choice still ahead.
	var ahead := _next_choice()
	if ahead.x < 0:
		_finish()
		return
	_stop_voice()
	_jump(ahead.x, ahead.y)


func _next_choice() -> Vector2i:
	for si in range(maxi(_scene_i, 0), _scenes.size()):
		var scene: Dictionary = _scenes[si]
		if not allowed(scene):
			continue
		var beats: Array = scene.get("beats", [])
		for bi in range(_beat_i + 1 if si == _scene_i else 0, beats.size()):
			if str(beats[bi].get("who", "")) == "choice" and allowed(beats[bi]):
				return Vector2i(si, bi)
	return Vector2i(-1, -1)


func _jump(scene_i: int, beat_i: int) -> void:
	if scene_i != _scene_i:
		_clear_stage()
		_scene_i = scene_i
		var scene: Dictionary = _scenes[_scene_i]
		_stage = _build_stage(scene)
		_place_cast(scene)
	_fade.color.a = 0.0
	_busy = false
	_beat_i = beat_i - 1
	_next_beat()


func _next_scene() -> void:
	_clear_stage()
	_scene_i += 1
	while _scene_i < _scenes.size() and not allowed(_scenes[_scene_i]):
		_scene_i += 1
	if _scene_i >= _scenes.size():
		_finish()
		return
	var scene: Dictionary = _scenes[_scene_i]
	_stage = _build_stage(scene)
	_place_cast(scene)
	_beat_i = -1
	if instant:
		while _beat_i + 1 < scene.get("beats", []).size():
			_next_beat()
		return
	_strap.text = str(scene.get("time", ""))
	_strap.modulate.a = 0.0
	var t := create_tween()
	# A beat of black while a new stage's materials compile, so the first
	# frame anyone sees is the finished picture, not grey stand-in shading.
	t.tween_interval(0.5)
	t.tween_property(_fade, "color:a", 0.0, 0.8)
	t.parallel().tween_property(_strap, "modulate:a", 1.0, 1.2)
	t.tween_interval(2.4)
	t.tween_property(_strap, "modulate:a", 0.0, 1.0)
	_next_beat()


func _finish() -> void:
	_playing = false
	_stop_voice()
	_choosing.clear()
	if _choice_box:
		_choice_box.visible = false
	_clear_stage()
	if is_instance_valid(_ui):
		_ui.visible = false
	finished.emit()


func _process(delta: float) -> void:
	if not _playing or instant or _busy:
		return
	_lips()
	if not _choosing.is_empty():
		return               # the film waits for an answer
	_clock += delta
	var k := clampf(_clock / maxf(_length, 0.01), 0.0, 1.0)
	if _camera and is_instance_valid(_camera):
		# a slow push in, and the faint drift of a hand-held camera
		var tr := _from.interpolate_with(_to, k * k * (3.0 - 2.0 * k))
		var sway := Vector3(sin(_clock * 0.9) * 0.008, sin(_clock * 1.3 + 1.0) * 0.006, 0.0)
		tr.origin += tr.basis * sway
		_camera.global_transform = tr
	if _clock >= _length:
		_next_beat()


func _unhandled_input(event: InputEvent) -> void:
	if not _playing or instant:
		return
	if not _choosing.is_empty():
		if event is InputEventKey and event.pressed and not event.echo:
			var n: int = event.physical_keycode - KEY_1
			if n >= 0 and n < _choosing.size():
				get_viewport().set_input_as_handled()
				_answer(n)
		return               # a choice cannot be skipped or clicked past
	if event.is_action_pressed("pause") or (event is InputEventKey and event.pressed and event.physical_keycode == KEY_ESCAPE):
		get_viewport().set_input_as_handled()
		skip()
	elif event.is_action_pressed("confirm") or (event is InputEventMouseButton and event.pressed):
		get_viewport().set_input_as_handled()
		if not _busy:
			_next_beat()


func _next_beat() -> void:
	var scene: Dictionary = _scenes[_scene_i]
	var beats: Array = scene.get("beats", [])
	_beat_i += 1
	while _beat_i < beats.size() and not allowed(beats[_beat_i]):
		_beat_i += 1
	_stop_voice()
	if _beat_i >= beats.size():
		if instant:
			return
		_busy = true
		_hide_subtitle()
		var t := create_tween()
		t.tween_property(_fade, "color:a", 1.0, 0.6)
		t.tween_callback(func():
			_busy = false
			_next_scene())
		return
	var b: Dictionary = beats[_beat_i]
	played_beats += 1
	if instant:
		b["_played"] = true          # the self-test checks every beat played in some run
	var who := str(b.get("who", ""))
	if who == "choice":
		_ask(b)
		return
	var line = b.get("line")
	var radio := bool(b.get("radio", false))
	var action := str(b.get("do", "idle"))
	# What they do: the speaker on screen acts; a radio voice is heard, and the
	# person on screen listens.
	# Every beat is a cut, so the new pose is taken on the cut rather than
	# blended across it: the shot is framed on the head where it ends up, not
	# halfway between standing and sitting.
	var acting: Node3D = null
	if who != "caption" and not radio and _actors.has(who):
		acting = _actors[who]
	elif radio and _actors.size() == 1 and action != "idle":
		acting = _actors.values()[0]
	if acting:
		Characters.play(acting, action, 0.0)
		var ap := Characters.animation_player(acting)
		if ap:
			ap.advance(0.0)
	if instant:
		if line != null and who != "caption" and voices.has(voice_key(who, str(line))):
			voiced_lines += 1
		_shoot(b, who, radio)
		if who != "caption" and not radio:
			_last_speaker = who
		return
	_clock = 0.0
	var text := str(line) if line != null else ""
	var hold := float(b.get("hold", 0.0))
	if who == "caption":
		_length = maxf(hold, 3.2)
		_show_caption(text)
	elif text != "":
		_length = maxf(hold, 1.1 + text.length() / READ_CPS)
		var spoken := _speak(who, text, radio, b)
		if spoken > 0.0:
			# a recorded line lasts as long as it is spoken, and a breath
			_length = maxf(hold, spoken + 0.45)
		_show_subtitle(who, text, radio)
		line_spoken.emit(who, text, radio)
	else:
		_length = hold if hold > 0.0 else 2.4
		_hide_subtitle()
	_shoot(b, who, radio)
	if who != "caption" and not radio:
		_last_speaker = who


# ------------------------------------------------------------------ choices
## A choice beat: {"who": "choice", "line": "<the question, optional>",
##  "options": [{"text": "…", "set": "<flag>"?}, …]}. The film waits.
func _ask(b: Dictionary) -> void:
	var options: Array = b.get("options", [])
	choices_seen += 1
	if options.is_empty():
		return
	if instant:
		_take(options[clampi(choice_pick, 0, options.size() - 1)])
		return
	_choosing = options
	_hide_subtitle()
	if b.get("line") != null and str(b.get("line")) != "":
		_show_subtitle("", str(b["line"]), false)
	for c in _choice_box.get_children():
		c.queue_free()
	for i in options.size():
		var btn := Button.new()
		btn.text = "%d   %s" % [i + 1, str(options[i].get("text", "…"))]
		btn.alignment = HORIZONTAL_ALIGNMENT_LEFT
		UiKit.style_button(btn, 22)
		btn.pressed.connect(_answer.bind(i))
		_choice_box.add_child(btn)
	_choice_box.visible = true
	Input.mouse_mode = Input.MOUSE_MODE_VISIBLE


func _answer(i: int) -> void:
	if i < 0 or i >= _choosing.size():
		return
	var picked: Dictionary = _choosing[i]
	_choosing = []
	_choice_box.visible = false
	Input.mouse_mode = Input.MOUSE_MODE_HIDDEN
	_take(picked)
	_next_beat()


func _take(option: Dictionary) -> void:
	var flag := str(option.get("set", ""))
	if flag != "":
		flags[flag] = true
	for off in option.get("unset", []):
		flags.erase(str(off))
	choice_made.emit(flag)


# ------------------------------------------------------------------ voices
## Plays a line's recording if it has one; returns its length in seconds, or 0.
func _speak(who: String, text: String, radio: bool, b: Dictionary) -> float:
	_speaker = null
	var v: Dictionary = voices.get(voice_key(who, text), {})
	if v.is_empty() or not ResourceLoader.exists(str(v.get("path", ""))):
		return 0.0
	var stream: AudioStream = load(str(v["path"]))
	if stream == null:
		return 0.0
	_voice.stream = stream
	_voice.bus = _bus("Radio", true) if radio else _bus("Voice", false)
	_voice.play()
	_voice_env = v.get("env", [])
	_voice_rate = float(v.get("rate", 30.0))
	if not radio and _actors.has(who):
		_speaker = Characters.face(_actors[who])
	if _speaker:
		_speaker.mood = mood_of(b)
	return float(v.get("seconds", stream.get_length()))


func _stop_voice() -> void:
	if _voice and _voice.playing:
		_voice.stop()
	if _speaker and is_instance_valid(_speaker):
		_speaker.open = 0.0
	_speaker = null


## The jaw follows the voice's loudness at this moment of the line.
func _lips() -> void:
	if _speaker == null or not is_instance_valid(_speaker) or not _voice.playing or _voice_env.is_empty():
		return
	var i := int(_voice.get_playback_position() * _voice_rate)
	_speaker.open = float(_voice_env[clampi(i, 0, _voice_env.size() - 1)])


## What a face carries for a beat: its own "mood", else one read off the action.
static func mood_of(b: Dictionary) -> String:
	if b.has("mood"):
		return str(b["mood"])
	match str(b.get("do", "")):
		"grieve", "talk_sad", "listen_sad", "phone":
			return "sad"
		"nervous", "talk_nervous", "afraid":
			return "afraid"
		"talk_angry", "listen_angry", "deny":
			return "angry"
		"laugh", "warm":
			return "warm"
	return ""


# ------------------------------------------------------------------ stage and cast
func _build_stage(scene: Dictionary) -> Dictionary:
	var stage_id := str(scene.get("stage", "dock"))
	var weather := str(scene.get("weather", "rain"))
	var st := {}
	if stage_id == "mission" and mission_stage.is_valid():
		st = mission_stage.call(scene)
		st["owned"] = false
	else:
		if world_hook.is_valid():
			world_hook.call(false)
		st = Stages.build(stage_id if Stages.has(stage_id) else "dock", weather)
		st["owned"] = true
		add_child(st["root"])
	if not instant:
		_camera = Camera3D.new()
		_camera.near = 0.05
		_camera.far = 400.0
		_attrs = CameraAttributesPractical.new()
		_camera.attributes = _attrs
		(st["root"] as Node3D).add_child(_camera)
		_camera.current = true
		var post := MeshInstance3D.new()
		var q := QuadMesh.new()
		q.size = Vector2(2, 2)
		post.mesh = q
		var pm := ShaderMaterial.new()
		pm.shader = POST
		pm.render_priority = -128
		post.material_override = pm
		post.extra_cull_margin = 16384.0
		post.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		_camera.add_child(post)
	return st


func _outfit(scene: Dictionary, name: String) -> String:
	var p: Dictionary = people.get(name, {})
	if name != protagonist or not p.has("civilian"):
		return str(p.get("look", "guard_grey"))
	var outfit := str(scene.get("outfit", ""))
	if outfit == "":
		outfit = "civilian" if str(scene.get("stage", "")) in CIVILIAN_STAGES else "mission"
	return str(p["civilian"]) if outfit == "civilian" else str(p.get("look", "operative"))


## Who sits: anyone whose first action in the scene is sitting.
func _first_action(scene: Dictionary, name: String) -> String:
	for b in scene.get("beats", []):
		if str(b.get("who", "")) == name and not bool(b.get("radio", false)):
			return str(b.get("do", "idle"))
	return "idle"


func _place_cast(scene: Dictionary) -> void:
	_actors.clear()
	_last_speaker = ""
	_auto_n = 0
	var cast: Array = scene.get("cast", [])
	var marks: Array = _stage.get("marks", []).duplicate()
	var seats := marks.filter(func(m): return m.get("seat", false))
	var stands := marks.filter(func(m): return not m.get("seat", false))
	var placed := []
	for name in cast:
		var first := _first_action(scene, str(name))
		var sitting := first in ["sit", "sit_talk"]
		var mark: Dictionary = {}
		if sitting and not seats.is_empty():
			mark = seats.pop_front()
		elif not stands.is_empty():
			mark = stands.pop_front()
		elif not seats.is_empty():
			mark = seats.pop_front()
		else:
			mark = {"pos": Vector3(placed.size() * 1.0, 0, 0), "yaw": INF}
		var person := Characters.make(_outfit(scene, str(name)), float(_stage.get("wet", 0.0)))
		(_stage["root"] as Node3D).add_child(person)
		person.position = mark["pos"]
		person.set_meta("mark_yaw", mark.get("yaw", INF))
		_actors[str(name)] = person
		placed.append(person)
		Characters.play(person, first, 0.0)
		# Pose them now, not on the next frame: the first shot is framed on
		# their head, and a seated person's head is not where a standing one's is.
		var ap := Characters.animation_player(person)
		if ap:
			ap.advance(0.0)
	# Face each other: everyone turns to the middle of the others, unless the
	# mark says where to look (a man at a window, a woman at a desk).
	for person in placed:
		var yaw = person.get_meta("mark_yaw", INF)
		if yaw != INF:
			person.rotation.y = deg_to_rad(float(yaw))
			continue
		var others: Array = placed.filter(func(p): return p != person)
		if others.is_empty():
			continue
		var centre := Vector3.ZERO
		for o in others:
			centre += o.position
		centre /= others.size()
		var d: Vector3 = centre - person.position
		person.rotation.y = atan2(-d.x, -d.z)


func _clear_stage() -> void:
	for a in _actors.values():
		if is_instance_valid(a) and not bool(_stage.get("owned", true)):
			a.queue_free()
	_actors.clear()
	if _camera and is_instance_valid(_camera):
		_camera.queue_free()
	_camera = null
	# The face light lives on the stage, which for a mission is the level itself.
	if _key and is_instance_valid(_key):
		_key.queue_free()
	_key = null
	if _stage.has("root") and bool(_stage.get("owned", false)) and is_instance_valid(_stage["root"]):
		_stage["root"].queue_free()
	_stage = {}


# ------------------------------------------------------------------ the camera
func _head(person: Node3D) -> Vector3:
	var sk := Characters.skeleton(person)
	if sk:
		var i := sk.find_bone("Bip01 Head")
		if i >= 0:
			return sk.global_transform * sk.get_bone_global_pose(i).origin + Vector3(0, 0.06, 0)
	return person.global_position + Vector3(0, 1.62, 0)


func _forward(person: Node3D) -> Vector3:
	return -person.global_basis.z.normalized()


func _listener(speaker: String) -> String:
	if _last_speaker != "" and _last_speaker != speaker and _actors.has(_last_speaker):
		return _last_speaker
	for name in _actors:
		if name != speaker:
			return name
	return ""


func _shoot(b: Dictionary, who: String, radio: bool) -> void:
	var shot := str(b.get("shot", "auto"))
	var action := str(b.get("do", "idle"))
	var subject := who
	if radio or who == "caption" or not _actors.has(who):
		# A voice off screen: watch the face of whoever is hearing it.
		subject = _last_speaker if _actors.has(_last_speaker) else (_actors.keys()[0] if not _actors.is_empty() else "")
	if shot == "auto":
		_auto_n += 1
		var text := str(b.get("line", "")) if b.get("line") != null else ""
		if _beat_i == 0 or who == "caption" or subject == "":
			shot = "wide"
		elif radio:
			shot = "close" if _auto_n % 3 != 0 else "medium"
		elif text == "":
			shot = "close" if action in ["grieve", "listen_sad", "phone", "documents"] else "wide"
		elif text.length() > 110:
			shot = "close"
		elif _listener(who) != "" and _auto_n % 4 != 0:
			shot = "over" if _auto_n % 2 == 0 else "close"
		else:
			shot = "medium"
	_frame(shot, subject)


func _frame(shot: String, subject: String) -> void:
	var close_in := not (shot == "wide" or subject == "" or not _actors.has(subject))
	var c := _compose(shot, subject)
	if close_in:
		c = _clear_line(c, subject, shot)
	else:
		c["from"] = _inside_room(c["target"], c["from"])
	if _camera == null:
		return
	var from: Vector3 = c["from"]
	var target: Vector3 = c["target"]
	var focus: float = c["focus"]
	_camera.fov = c["fov"]
	var start := Transform3D(Basis(), from)
	start = start.looking_at(target, Vector3.UP)
	_from = start
	var pushed := from.lerp(target, 0.035 if shot != "wide" else 0.05)
	_to = Transform3D(Basis(), pushed).looking_at(target, Vector3.UP)
	_camera.global_transform = _from
	_light_face(close_in, from, target)
	_attrs.dof_blur_far_enabled = focus > 0.0
	if focus > 0.0:
		_attrs.dof_blur_far_distance = focus + 0.6
		_attrs.dof_blur_far_transition = 2.5
		_attrs.dof_blur_amount = 0.09


## A small soft light beside the lens for every closer shot, as a film crew
## would bring: without it, anyone backlit by a lamp or the city is a
## silhouette whose lines come from a black shape. Off for wide shots, so
## the place keeps its own light.
func _light_face(on: bool, from: Vector3, target: Vector3) -> void:
	if _key == null or not is_instance_valid(_key):
		_key = OmniLight3D.new()
		_key.light_color = Color(1.0, 0.9, 0.8)
		_key.shadow_enabled = false
		_key.light_specular = 0.25
		_key.omni_range = 3.2
		_key.omni_attenuation = 1.4
		(_stage["root"] as Node3D).add_child(_key)
	_key.visible = on
	if not on:
		return
	var to := (target - from)
	var side := to.cross(Vector3.UP).normalized()
	# from the lens's side, a little to one side and above the eyes
	_key.global_position = from.lerp(target, 0.35) + side * 0.6 + Vector3(0, 0.35, 0)
	_key.light_energy = 0.9


## Where the lens goes for a shot, before anything is checked: {from, target,
## fov, focus}. Pure, so the self-test can frame every beat with no camera.
func _compose(shot: String, subject: String) -> Dictionary:
	var from := Vector3.ZERO
	var target := Vector3.ZERO
	var fov := 40.0
	var focus := 0.0
	if shot == "wide" or subject == "" or not _actors.has(subject):
		var w: Array = _stage.get("wide", [Vector3(0, 1.6, 4), Vector3(0, 1.2, 0)])
		from = w[0]
		target = w[1]
		fov = 48.0
		if not _actors.is_empty():
			# Aim at the people, and never from right behind one of them: if
			# anyone stands close to the stage's wide position, pull back along
			# the same direction until the whole group is in front of the lens.
			var centre := Vector3.ZERO
			for a in _actors.values():
				centre += (a as Node3D).global_position
			centre /= _actors.size()
			target = centre + Vector3(0, 1.1, 0)
			var away := from - target
			away.y = 0.0
			if away.length() < 0.1:
				away = Vector3(0, 0, 1)
			var dist := away.length()
			for a in _actors.values():
				var p: Vector3 = (a as Node3D).global_position
				var along := (p - target).dot(away.normalized())
				dist = maxf(dist, along + 2.2)
			from = target + away.normalized() * dist + Vector3(0, from.y - target.y, 0)
	else:
		var s: Node3D = _actors[subject]
		var head := _head(s)
		var fwd := _forward(s)
		var lname := _listener(subject)
		var side := fwd.cross(Vector3.UP).normalized()
		if lname != "":
			var l: Node3D = _actors[lname]
			var to_l := (l.global_position - s.global_position)
			to_l.y = 0.0
			if to_l.length() > 0.01 and side.dot(to_l) < 0.0:
				side = -side
		match shot:
			"close":
				from = head + (fwd * 1.05 + side * 0.45).normalized() * 1.1 + Vector3(0, -0.04, 0)
				target = head + Vector3(0, -0.06, 0)
				fov = 30.0
				focus = from.distance_to(target)
			"medium":
				from = head + (fwd * 1.0 + side * 0.5).normalized() * 2.3 + Vector3(0, -0.15, 0)
				target = head + Vector3(0, -0.35, 0)
				fov = 38.0
				focus = from.distance_to(target)
			"over":
				if lname == "":
					from = head + (fwd + side * 0.4).normalized() * 1.3
					target = head
				else:
					var l: Node3D = _actors[lname]
					var lh := _head(l)
					var back := (lh - head)
					back.y = 0.0
					back = back.normalized()
					var lside := back.cross(Vector3.UP).normalized()
					if lside.dot(side) < 0.0:
						lside = -lside
					from = lh + back * 0.55 + lside * 0.38 + Vector3(0, 0.08, 0)
					target = head + Vector3(0, -0.06, 0)
				fov = 33.0
				focus = from.distance_to(target)
			"two":
				var other := _head(_actors[lname]) if lname != "" else head + fwd
				var mid := (head + other) * 0.5
				var across := (other - head)
				across.y = 0.0
				var perp := across.cross(Vector3.UP).normalized()
				if perp.dot(fwd) < 0.0:
					perp = -perp
				from = mid + perp * maxf(2.4, across.length() * 1.6) + Vector3(0, -0.1, 0)
				target = mid + Vector3(0, -0.2, 0)
				fov = 40.0
				focus = from.distance_to(target)
	return {"from": from, "target": target, "fov": fov, "focus": focus}


## A shot is only any good if nobody is standing in it. Every other person is
## a capsule from the knees to the top of the head; if the line from the lens
## to the subject's face passes through one, swing the camera round the
## subject a step at a time, then lift it, until the line is clear.
func _clear_line(c: Dictionary, subject: String, shot: String) -> Dictionary:
	var target: Vector3 = c["target"]
	var from: Vector3 = c["from"]
	# What must be seen: the subject's face, and in a two-shot the other face too.
	var faces := [[_head(_actors[subject]), subject]]
	var other := _listener(subject)
	if shot == "two" and other != "":
		faces.append([_head(_actors[other]), other])
	var off := from - target
	var want := off.length()
	var tries: Array = [Vector3.ZERO]
	for deg in [15.0, -15.0, 30.0, -30.0, 45.0, -45.0, 60.0, -60.0, 80.0, -80.0, 110.0, -110.0]:
		tries.append(Vector3(0, deg, 0))
	tries.append(Vector3(0.35, 0, 0))
	tries.append(Vector3(0.7, 0, 0))
	for t in tries:
		var f: Vector3 = target + off.rotated(Vector3.UP, deg_to_rad(t.y)) + Vector3(0, t.x, 0)
		f = _inside_room(target, f)
		var got := f.distance_to(target)
		if got < 0.75 or _hidden(f, faces):
			continue
		c["from"] = f
		if got < want - 0.01:
			# Pulled in by a wall: widen the lens so the picture holds the same.
			var half := deg_to_rad(float(c["fov"]) * 0.5)
			c["fov"] = minf(rad_to_deg(2.0 * atan(tan(half) * want / got)), 68.0)
			c["focus"] = got if float(c["focus"]) > 0.0 else 0.0
		return c
	blocked_shots.append("%s of %s in %s" % [shot, subject, str(_scenes[_scene_i].get("stage", "?")) if _scene_i >= 0 and _scene_i < _scenes.size() else "?"])
	return c


## Inside four walls, bring the lens in along its line of sight until it is
## inside them. Outdoors, anywhere goes.
func _inside_room(target: Vector3, f: Vector3) -> Vector3:
	if not _stage.has("room"):
		return f
	var room: Vector3 = _stage["room"]
	var hx := room.x * 0.5 - 0.25
	var hz := room.z * 0.5 - 0.25
	var top := room.y - 0.2
	var k := 1.0
	var d := f - target
	if absf(f.x) > hx and absf(d.x) > 0.001:
		k = minf(k, (signf(d.x) * hx - target.x) / d.x)
	if absf(f.z) > hz and absf(d.z) > 0.001:
		k = minf(k, (signf(d.z) * hz - target.z) / d.z)
	if f.y > top and d.y > 0.001:
		k = minf(k, (top - target.y) / d.y)
	return target + d * clampf(k, 0.0, 1.0)


func _hidden(from: Vector3, faces: Array) -> bool:
	for face in faces:
		if _blocks(from, face[0], face[1]):
			return true
	return false


func _blocks(from: Vector3, to: Vector3, subject: String) -> bool:
	for name in _actors:
		if name == subject:
			continue
		var a: Node3D = _actors[name]
		var base := a.global_position + Vector3(0, 0.45, 0)
		var top := _head(a) + Vector3(0, 0.12, 0)
		var p := Geometry3D.get_closest_points_between_segments(from, to, base, top)
		if p[0].distance_to(p[1]) < BODY_RADIUS:
			return true
	return false


# ------------------------------------------------------------------ the screen
func _build_ui() -> void:
	_ui = CanvasLayer.new()
	_ui.layer = 20
	_ui.visible = false
	add_child(_ui)
	# Thin cinema bars are optional (settings); off by default. Subtitles are
	# never in them: solid white over the picture, with a soft shadow so they
	# read on a bright sky and a dark room alike.
	for top in [true, false]:
		var bar := ColorRect.new()
		bar.color = Color.BLACK
		bar.anchor_left = 0.0
		bar.anchor_right = 1.0
		bar.anchor_top = 0.0 if top else 0.93
		bar.anchor_bottom = 0.07 if top else 1.0
		bar.mouse_filter = Control.MOUSE_FILTER_IGNORE
		bar.visible = bars
		_ui.add_child(bar)
		_bars.append(bar)
	_strap = Label.new()
	_strap.anchor_left = 0.0
	_strap.anchor_top = 0.08
	_strap.offset_left = 64
	_strap.add_theme_font_override("font", UiKit.serif())
	_strap.add_theme_font_size_override("font_size", 24)
	_strap.add_theme_color_override("font_color", Color(0.96, 0.95, 0.92))
	_strap.add_theme_color_override("font_shadow_color", Color(0, 0, 0, 0.75))
	_strap.add_theme_constant_override("shadow_offset_x", 0)
	_strap.add_theme_constant_override("shadow_offset_y", 2)
	_strap.add_theme_constant_override("shadow_outline_size", 10)
	_ui.add_child(_strap)

	_sub_box = PanelContainer.new()
	_sub_box.anchor_left = 0.15
	_sub_box.anchor_right = 0.85
	_sub_box.anchor_top = 0.70
	_sub_box.anchor_bottom = 0.94
	_sub_box.add_theme_stylebox_override("panel", StyleBoxEmpty.new())
	_sub_box.mouse_filter = Control.MOUSE_FILTER_IGNORE
	var v := VBoxContainer.new()
	v.alignment = BoxContainer.ALIGNMENT_END
	v.add_theme_constant_override("separation", 2)
	_sub_box.add_child(v)
	_sub_name = Label.new()
	_sub_name.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_sub_name.add_theme_font_override("font", UiKit.sans(600))
	_sub_name.add_theme_color_override("font_color", ACCENT)
	_sub_name.add_theme_font_size_override("font_size", 15)
	UiKit.shadow(_sub_name, 8)
	v.add_child(_sub_name)
	_sub_text = Label.new()
	_sub_text.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_sub_text.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_sub_text.custom_minimum_size.x = 600
	_sub_text.add_theme_font_override("font", UiKit.sans(500))
	_sub_text.add_theme_font_size_override("font_size", subtitles_size)
	_sub_text.add_theme_color_override("font_color", Color(1, 1, 1))
	UiKit.shadow(_sub_text, 12)
	v.add_child(_sub_text)
	_ui.add_child(_sub_box)
	_sub_box.visible = false

	_caption = Label.new()
	_caption.anchor_left = 0.1
	_caption.anchor_right = 0.9
	_caption.anchor_top = 0.45
	_caption.anchor_bottom = 0.55
	_caption.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_caption.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	_caption.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_caption.add_theme_font_override("font", UiKit.serif())
	_caption.add_theme_font_size_override("font_size", 38)
	_caption.add_theme_color_override("font_color", Color(0.97, 0.96, 0.93))
	UiKit.shadow(_caption, 16)
	_ui.add_child(_caption)
	_caption.modulate.a = 0.0

	_hint = Label.new()
	_hint.text = "SPACE  next      ESC  skip"
	_hint.anchor_left = 1.0
	_hint.anchor_right = 1.0
	_hint.anchor_top = 0.045
	_hint.position.x = -260
	_hint.add_theme_font_override("font", UiKit.sans(500))
	_hint.add_theme_font_size_override("font_size", 12)
	_hint.add_theme_color_override("font_color", Color(1, 1, 1, 0.45))
	UiKit.shadow(_hint, 6)
	_ui.add_child(_hint)

	_choice_box = VBoxContainer.new()
	_choice_box.anchor_left = 0.30
	_choice_box.anchor_right = 0.70
	_choice_box.anchor_top = 0.58
	_choice_box.anchor_bottom = 0.84
	_choice_box.alignment = BoxContainer.ALIGNMENT_END
	_choice_box.add_theme_constant_override("separation", 6)
	_choice_box.visible = false
	_ui.add_child(_choice_box)

	_fade = ColorRect.new()
	_fade.color = Color(0, 0, 0, 0)
	_fade.set_anchors_preset(Control.PRESET_FULL_RECT)
	_fade.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_ui.add_child(_fade)


func set_bars(on: bool) -> void:
	bars = on
	for b in _bars:
		b.visible = on


func set_subtitle_size(px: int) -> void:
	subtitles_size = px
	if _sub_text:
		_sub_text.add_theme_font_size_override("font_size", px)


func _show_subtitle(who: String, text: String, radio: bool) -> void:
	_caption.modulate.a = 0.0
	_sub_box.visible = true
	_sub_name.text = (who.to_upper() + ("   ·   ON THE RADIO" if radio else "")) if who != "" else ""
	_sub_text.text = text


func _hide_subtitle() -> void:
	_sub_box.visible = false


func _show_caption(text: String) -> void:
	_sub_box.visible = false
	_caption.text = text
	var t := create_tween()
	_caption.modulate.a = 0.0
	t.tween_property(_caption, "modulate:a", 1.0, 0.8)
	t.tween_interval(maxf(0.5, _length - 1.6))
	t.tween_property(_caption, "modulate:a", 0.0, 0.8)
