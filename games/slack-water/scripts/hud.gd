class_name Hud
extends CanvasLayer
## Everything drawn over the 3D view: the meters a stealth game is played by
## (light, noise, how close a guard is to spotting you), the gear, the
## objectives, the radio, and the full screens around a mission -- campaign,
## briefing, pause, result. Built in code so a forged game needs no editor.

const INK := Color("#0b1017")
const PAPER := Color("#f4f2ec")
const DIM := Color(1, 1, 1, 0.55)
const AMBER := Color("#e7b35c")
const GREEN := Color("#7fe3a1")
const RED := Color("#ff5a4e")
const BLUE := Color("#7cc7ff")

var game
var player: Node

var _root: Control
var _overlay: Control
var _shade: ColorRect
var _scrim: TextureRect
var _overlay_box: VBoxContainer
var _play: Control
var _light_bar: ProgressBar
var _noise_bar: ProgressBar
var _detect_bar: ProgressBar
var _health_bar: ProgressBar
var _health_row: Control
var _nv_bar: ProgressBar
var _stance: Label
var _weapon: Label
var _ammo: Label
var _gear: Label
var _obj_title: Label
var _left_box: Control
var _drive_box: Control
var _drive_who: Label
var _drive_gap: Label
var _drive_hits: Label
var _drive_speed: Label
var _objectives: Label
var _clock: Label
var _alarms: Label
var _prompt_key: PanelContainer
var _prompt: Label
var _hold: ProgressBar
var _subtitle_name: Label
var _subtitle: Label
var _radio_name: Label
var _radio: Label
var _radio_box: Control
var _toast: Label
var _nv: ColorRect
var _hurt: ColorRect
var _crosshair: ColorRect
var _noise := 0.0
var _radio_clock := 0.0
var _subtitle_clock := 0.0
var _toast_clock := 0.0
var _accent := AMBER
var _card: Label


func _ready() -> void:
	layer = 10
	_root = Control.new()
	_root.set_anchors_preset(Control.PRESET_FULL_RECT)
	_root.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(_root)
	_build_effects()
	_build_play()
	_build_overlay()
	_build_card()


# ------------------------------------------------------------------ in play
## Nothing in a box. The corners carry what you need and stay quiet until it
## changes: the objective top left, the alarm count and any clock top right,
## your stance and the light on you bottom left, your gear bottom right.
## Health and the detection line appear only when they matter.
func _build_play() -> void:
	_play = Control.new()
	_play.set_anchors_preset(Control.PRESET_FULL_RECT)
	_play.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_root.add_child(_play)

	var obj := VBoxContainer.new()
	obj.add_theme_constant_override("separation", 2)
	_place(obj, 0.0, 0.0, Rect2(48, 40, 560, 120))
	_obj_title = UiKit.label(obj, "OBJECTIVE", 12, AMBER, null, 3)
	_obj_title.visible = false          # until there is an objective under it
	_objectives = UiKit.label(obj, "", 18, PAPER, UiKit.sans(500))
	_objectives.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_objectives.custom_minimum_size.x = 520

	var corner := VBoxContainer.new()
	corner.alignment = BoxContainer.ALIGNMENT_BEGIN
	_place(corner, 1.0, 0.0, Rect2(-420, 40, 372, 140))
	_clock = UiKit.label(corner, "", 34, PAPER, UiKit.sans(300))
	_clock.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	_alarms = UiKit.label(corner, "", 12, DIM, null, 3)
	_alarms.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT

	# bottom left: how you stand, how lit, how loud -- and health when hurt
	var left := VBoxContainer.new()
	left.add_theme_constant_override("separation", 6)
	left.alignment = BoxContainer.ALIGNMENT_END
	_place(left, 0.0, 1.0, Rect2(48, -150, 320, 110))
	_left_box = left
	_stance = UiKit.label(left, "WALK", 13, PAPER, null, 3)
	_light_bar = _meter(left, "LIGHT", AMBER)
	_noise_bar = _meter(left, "NOISE", BLUE)
	_health_bar = _meter(left, "HEALTH", RED)
	_health_row = _health_bar.get_parent()

	# bottom right: the weapon in hand, rounds, and the rest of the kit
	var right := VBoxContainer.new()
	right.alignment = BoxContainer.ALIGNMENT_END
	right.add_theme_constant_override("separation", 0)
	_place(right, 1.0, 1.0, Rect2(-360, -160, 312, 120))
	var ammo_row := HBoxContainer.new()
	ammo_row.alignment = BoxContainer.ALIGNMENT_END
	ammo_row.add_theme_constant_override("separation", 12)
	right.add_child(ammo_row)
	_weapon = UiKit.label(ammo_row, "PELLET GUN", 12, DIM, null, 3)
	_weapon.size_flags_vertical = Control.SIZE_SHRINK_END
	_ammo = UiKit.label(ammo_row, "0", 40, PAPER, UiKit.sans(300))
	_gear = UiKit.label(right, "", 12, DIM, null, 2)
	_gear.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	_nv_bar = UiKit.line_bar(Color("#9dff8a"), 160, 3)
	_nv_bar.size_flags_horizontal = Control.SIZE_SHRINK_END
	right.add_child(_nv_bar)
	right.visible = false

	# driving: who you are after and how far ahead, top centre; your speed,
	# bottom right. Nothing else.
	_drive_box = VBoxContainer.new()
	_drive_box.add_theme_constant_override("separation", 0)
	_place(_drive_box, 0.5, 0.0, Rect2(-260, 48, 520, 110))
	_drive_who = UiKit.label(_drive_box, "", 12, AMBER, null, 3)
	_drive_who.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_drive_gap = UiKit.label(_drive_box, "", 40, PAPER, UiKit.sans(300))
	_drive_gap.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_drive_hits = UiKit.label(_drive_box, "", 14, PAPER, null, 6)
	_drive_hits.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_drive_box.visible = false
	_drive_speed = UiKit.label(null, "", 40, PAPER, UiKit.sans(300))
	_place(_drive_speed, 1.0, 1.0, Rect2(-320, -110, 272, 60))
	_drive_speed.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	_drive_speed.visible = false

	# top centre: a single red line that grows as someone notices you
	_detect_bar = UiKit.line_bar(RED, 360, 3)
	_place(_detect_bar, 0.5, 0.0, Rect2(-180, 34, 360, 3))

	# the radio and voices: lower third, words only
	_radio_box = VBoxContainer.new()
	(_radio_box as VBoxContainer).add_theme_constant_override("separation", 2)
	_place(_radio_box, 0.5, 1.0, Rect2(-420, -190, 840, 90))
	_radio_name = UiKit.label(_radio_box, "", 13, AMBER, null, 3)
	_radio_name.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_radio = UiKit.label(_radio_box, "", 22, PAPER, UiKit.sans(500))
	_radio.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_radio.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_radio.custom_minimum_size.x = 800
	_radio_box.visible = false

	var sub := VBoxContainer.new()
	sub.add_theme_constant_override("separation", 2)
	_place(sub, 0.5, 1.0, Rect2(-420, -270, 840, 70))
	_subtitle_name = UiKit.label(sub, "", 12, AMBER, null, 3)
	_subtitle_name.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_subtitle = UiKit.label(sub, "", 20, PAPER, UiKit.sans(500))
	_subtitle.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_subtitle.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_subtitle.custom_minimum_size.x = 800

	_crosshair = ColorRect.new()
	_crosshair.color = Color(1, 1, 1, 0.75)
	_crosshair.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_place(_crosshair, 0.5, 0.5, Rect2(-2, -2, 4, 4))

	# the prompt: a key cap and what it does
	var prow := HBoxContainer.new()
	prow.alignment = BoxContainer.ALIGNMENT_CENTER
	prow.add_theme_constant_override("separation", 10)
	_place(prow, 0.5, 0.5, Rect2(-300, 34, 600, 34))
	_prompt_key = PanelContainer.new()
	var ks := StyleBoxFlat.new()
	ks.bg_color = Color(1, 1, 1, 0.08)
	ks.border_color = Color(1, 1, 1, 0.75)
	ks.set_border_width_all(1)
	ks.set_corner_radius_all(4)
	ks.content_margin_left = 8
	ks.content_margin_right = 8
	ks.content_margin_top = 1
	ks.content_margin_bottom = 1
	_prompt_key.add_theme_stylebox_override("panel", ks)
	_prompt_key.mouse_filter = Control.MOUSE_FILTER_IGNORE
	prow.add_child(_prompt_key)
	UiKit.label(_prompt_key, "E", 14, PAPER, UiKit.sans(600))
	_prompt = UiKit.label(prow, "", 18, PAPER, UiKit.sans(500))
	prow.visible = false
	_hold = UiKit.line_bar(GREEN, 220, 3)
	_place(_hold, 0.5, 0.5, Rect2(-110, 74, 220, 3))
	_hold.visible = false

	_toast = UiKit.label(_play, "", 15, AMBER, null, 4)
	_toast.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_place(_toast, 0.5, 0.5, Rect2(-320, -150, 640, 30))
	_play.visible = false


func bind_player(p: Node) -> void:
	player = p


func update_play(delta: float) -> void:
	if player == null:
		return
	_play.visible = true
	_light_bar.value = player.visibility
	_noise = maxf(0.0, _noise - delta * 0.9)
	_noise_bar.value = _noise
	var hp: float = player.health / Player.MAX_HEALTH
	_health_bar.value = hp
	_health_row.visible = hp < 0.999
	_nv_bar.value = game.nv_battery / 100.0
	_nv_bar.visible = game.nv_on or game.nv_battery < 99.0
	var spotted := 0.0
	for g in game.guards:
		if not g.knocked_out() and not g.passive:
			spotted = maxf(spotted, 1.0 if g.state == Guard.State.ALERT else g.awareness)
	for c in game.cameras:
		spotted = maxf(spotted, c.awareness)
	_detect_bar.value = spotted
	_detect_bar.modulate.a = clampf(spotted * 4.0, 0.0, 1.0)
	var stance_text: String = str(player.stance).to_upper()
	if player.carrying:
		stance_text += "  ·  CARRYING"
	_stance.text = stance_text + ("  ·  HIDDEN" if player.visibility < 0.2 else "")
	_weapon.get_parent().get_parent().visible = game.pellets > 0 or game.rounds > 0 or game.noisemakers > 0
	if game.weapon == "sidearm":
		_weapon.text = "SIDEARM"
		_ammo.text = str(game.rounds)
	else:
		_weapon.text = "PELLET GUN"
		_ammo.text = str(game.pellets)
	var kit := PackedStringArray()
	kit.append("NOISE MAKERS  %d" % game.noisemakers)
	if game.rounds > 0 and game.weapon != "sidearm":
		kit.append("SIDEARM  %d  (Q)" % game.rounds)
	_gear.text = "     ".join(kit)
	var lines := PackedStringArray()
	for o in game.objectives:
		if o["done"] or (o.get("hidden", false) and not game.objective_ready(o)):
			continue
		lines.append(str(o.get("text", o["id"])) + ("  (optional)" if o.get("optional", false) else ""))
		if lines.size() >= 2:
			break
	_objectives.text = "\n".join(lines)
	_obj_title.visible = not lines.is_empty()
	if game.escape_left >= 0.0:
		_clock.text = "%d:%02d" % [int(game.escape_left) / 60, int(game.escape_left) % 60]
		_clock.add_theme_color_override("font_color", RED if game.escape_left < 30.0 else PAPER)
	else:
		_clock.text = ""
	var alarm_text := ""
	if not game.combat and game.max_alarms < 1000:
		alarm_text = "ALARMS  %d / %d" % [int(game.stats["alarms"]), game.max_alarms]
	if game.tail_lost > 0.0:
		alarm_text += "    LOSING THEM"
	_alarms.text = alarm_text
	_radio_clock -= delta
	_radio_box.modulate.a = clampf(_radio_clock, 0.0, 1.0)
	_radio_box.visible = _radio_clock > 0.0
	_subtitle_clock -= delta
	_subtitle.get_parent().modulate.a = clampf(_subtitle_clock * 2.0, 0.0, 1.0)
	_toast_clock -= delta
	_toast.modulate.a = clampf(_toast_clock, 0.0, 1.0)
	_hurt.color.a = player.hurt_flash() * 0.9 + (1.0 - hp) * 0.18
	_crosshair.visible = not player.carrying
	if game.drive:
		_left_box.visible = false
		_weapon.get_parent().get_parent().visible = false
		_crosshair.visible = false
		_detect_bar.visible = false
		_alarms.text = ""


## The road: the corners give way to the car you are after.
func set_drive(on: bool) -> void:
	if _drive_box == null:
		return
	_drive_box.visible = on
	_drive_speed.visible = on
	_left_box.visible = not on
	_detect_bar.visible = not on


func drive_update(who: String, gap: float, hits: int, need: int, kmh: float) -> void:
	_drive_who.text = who.to_upper()
	_drive_gap.text = "%d m" % int(round(gap))
	var marks := ""
	for i in need:
		marks += ("●" if i < hits else "○") + " "
	_drive_hits.text = marks.strip_edges()
	_drive_speed.text = "%d km/h" % int(round(kmh))


func noise(radius: float) -> void:
	_noise = maxf(_noise, clampf(radius / 10.0, 0.0, 1.0))


func toast(text: String, colour: Color) -> void:
	_toast.text = text
	_toast.add_theme_color_override("font_color", colour)
	_toast_clock = 1.8


func subtitle(who: String, line: String) -> void:
	_subtitle_name.text = who.to_upper()
	_subtitle.text = line
	_subtitle_clock = 3.0


func radio(from: String, text: String) -> void:
	_radio_name.text = from.to_upper() + "   ·   ON THE RADIO"
	_radio.text = text
	_radio_clock = 7.0
	_radio_box.visible = true


func prompt(text: String, progress: float) -> void:
	# game.gd passes "E: label" or "Hold E: label"
	var t := text
	var hold := t.begins_with("Hold E: ")
	t = t.trim_prefix("E: ").trim_prefix("Hold E: ")
	_prompt.text = ("Hold  —  " if hold else "") + t
	_prompt.get_parent().visible = t != ""
	_hold.visible = progress > 0.0
	_hold.value = progress


func ping(_where: Vector3) -> void:
	toast("NOISE MAKER", AMBER)


func night_vision(on: bool) -> void:
	_nv.visible = on


# ------------------------------------------------------------------ screens
## Every screen is a column of words at the left, over a gradient, over a
## live picture: the title's harbour, or the chapter's own level behind its
## briefing, or the frozen game behind the pause menu.
func _build_overlay() -> void:
	_overlay = Control.new()
	_overlay.set_anchors_preset(Control.PRESET_FULL_RECT)
	_root.add_child(_overlay)
	_shade = ColorRect.new()
	_shade.set_anchors_preset(Control.PRESET_FULL_RECT)
	_shade.mouse_filter = Control.MOUSE_FILTER_IGNORE
	var blur := Shader.new()
	blur.code = """
shader_type canvas_item;
uniform sampler2D screen_tex : hint_screen_texture, filter_linear_mipmap;
uniform float amount = 2.5;
uniform float dim = 0.35;
void fragment() {
	vec3 c = textureLod(screen_tex, SCREEN_UV, amount).rgb;
	COLOR = vec4(c * (1.0 - dim), 1.0);
}
"""
	var bm := ShaderMaterial.new()
	bm.shader = blur
	_shade.material = bm
	_overlay.add_child(_shade)
	_scrim = UiKit.scrim(_overlay, true, 0.88, 0.66)
	var margin := MarginContainer.new()
	margin.anchor_right = 0.6
	margin.anchor_bottom = 1.0
	margin.add_theme_constant_override("margin_left", 96)
	margin.add_theme_constant_override("margin_top", 72)
	margin.add_theme_constant_override("margin_bottom", 72)
	_overlay.add_child(margin)
	var scroll := ScrollContainer.new()
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	margin.add_child(scroll)
	var center := VBoxContainer.new()
	center.alignment = BoxContainer.ALIGNMENT_CENTER
	center.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	center.size_flags_vertical = Control.SIZE_EXPAND_FILL
	scroll.add_child(center)
	_overlay_box = VBoxContainer.new()
	_overlay_box.custom_minimum_size.x = 620
	_overlay_box.add_theme_constant_override("separation", 6)
	center.add_child(_overlay_box)


## blur: the frozen game behind (pause, result); none: a live picture
## (title, briefing); solid: nothing to show behind (credits).
func _clear_overlay(behind := "none") -> void:
	for c in _overlay_box.get_children():
		_overlay_box.remove_child(c)
		c.queue_free()
	_overlay.visible = true
	_play.visible = false
	_shade.visible = behind != "none"
	(_shade.material as ShaderMaterial).set_shader_parameter("amount", 0.0 if behind == "solid" else 2.5)
	(_shade.material as ShaderMaterial).set_shader_parameter("dim", 1.0 if behind == "solid" else 0.35)


func hide_overlay() -> void:
	_overlay.visible = false
	_play.visible = true


func _eyebrow(text: String) -> Label:
	return UiKit.label(_overlay_box, text, 13, AMBER, null, 4)


func _title(text: String, size := 72) -> Label:
	var l := UiKit.label(_overlay_box, text, size, PAPER, UiKit.serif())
	l.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	return l


func _body(text: String, size := 17, colour := Color(1, 1, 1, 0.82)) -> Label:
	var l := UiKit.label(_overlay_box, text, size, colour, UiKit.sans(400))
	l.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	l.custom_minimum_size.x = 560
	return l


## The title screen.
func show_menu(campaign: Dictionary, missions: Array, unlocked: int, _best: Dictionary) -> void:
	_clear_overlay()
	_eyebrow("A QUOVEL GAME")
	_title(str(campaign.get("title", "QUOVEL")).to_upper(), 84)
	_body(str(campaign.get("tagline", "")), 16, DIM)
	_gap(28)
	var first: Button
	if unlocked > 1 and unlocked <= missions.size():
		first = _button("Continue", game.continue_game)
		UiKit.label(_overlay_box, "      Chapter %d  ·  %s" % [unlocked, str(missions[unlocked - 1].get("title", ""))], 13, DIM)
	var fresh := _button("New game", game.new_game)
	if first == null:
		first = fresh
	_button("Chapters", show_chapters.bind(missions, unlocked))
	_button("Settings", show_settings.bind(show_menu.bind(campaign, missions, unlocked, _best)))
	_button("Quit", func(): game.get_tree().quit())
	_focus.call_deferred(first)


## Chapter select: the four acts, each chapter a line with where and when.
func show_chapters(missions: Array, unlocked: int) -> void:
	_clear_overlay("blur")
	_eyebrow("CHAPTERS")
	_title("The story so far", 52)
	_gap(10)
	var acts: Array = game.story.get("acts", [])
	var per_act: Array = [8, 6, 5, 2] if missions.size() == 21 and acts.size() == 4 else []
	var first: Button = null
	var act_i := 0
	var act_left: int = per_act[0] if not per_act.is_empty() else 0
	for i in missions.size():
		if not per_act.is_empty() and (i == 0 or act_left == 0):
			if i > 0:
				act_i += 1
				act_left = per_act[act_i]
			_gap(6)
			UiKit.label(_overlay_box, str(acts[act_i].get("name", "")).to_upper(), 12, AMBER, null, 3)
		act_left -= 1
		var m: Dictionary = missions[i]
		var record: Dictionary = game.best.get(str(m.get("id", i)), {})
		var suffix := ""
		if not record.is_empty():
			suffix = "     %s" % record["rating"]
		var b := _button("%02d    %s%s" % [i + 1, str(m.get("title", "Mission")), suffix], game.choose_mission.bind(i), 18)
		b.tooltip_text = str(m.get("setting", ""))
		b.disabled = i >= unlocked
		if b.disabled:
			b.text = "%02d    —" % (i + 1)
		elif first == null:
			first = b
	_gap(12)
	var back := _button("Back", game.show_menu)
	_focus.call_deferred(first if first else back)


func show_settings(back: Callable) -> void:
	_clear_overlay("blur")
	_eyebrow("SETTINGS")
	_title("Settings", 52)
	_gap(10)
	var rows := [["sensitivity", "Mouse sensitivity", 0.3, 2.5], ["brightness", "Brightness", 0.6, 1.8],
		["subtitles", "Subtitle size", 18, 44], ["master", "Volume", 0.0, 1.0], ["music", "Music", 0.0, 1.0],
		["voices", "Voices", 0.0, 1.0]]
	for row in rows:
		if not game.settings.has(row[0]):
			continue
		var line := HBoxContainer.new()
		line.add_theme_constant_override("separation", 18)
		_overlay_box.add_child(line)
		var l := UiKit.label(line, str(row[1]), 16, PAPER)
		l.custom_minimum_size.x = 200
		var slider := HSlider.new()
		slider.min_value = float(row[2])
		slider.max_value = float(row[3])
		slider.step = (float(row[3]) - float(row[2])) / 40.0
		slider.value = float(game.settings[row[0]])
		slider.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		slider.custom_minimum_size = Vector2(300, 32)
		var key: String = row[0]
		slider.value_changed.connect(func(v: float): game.set_setting(key, int(v) if key == "subtitles" else v))
		line.add_child(slider)
	_gap(8)
	if game.settings.has("bars"):
		_button(("■  " if game.settings["bars"] else "□  ") + "Cinema bars in cutscenes",
			func(): game.set_setting("bars", not game.settings["bars"]); show_settings(back), 17)
	if game.settings.has("quality"):
		_button("Graphics  ·  " + str(game.settings["quality"]).capitalize(),
			func(): game.set_setting("quality", "ultra" if game.settings["quality"] == "high" else "high"); show_settings(back), 17)
	_gap(8)
	UiKit.label(_overlay_box, "DIFFICULTY", 12, AMBER, null, 3)
	for d in game.DIFFICULTY:
		_button(("●  " if game.settings["difficulty"] == d else "○  ") + str(game.DIFFICULTY[d]["label"]),
			func(): game.set_setting("difficulty", d); show_settings(back), 16)
	_gap(12)
	var done := _button("Back", back)
	_focus.call_deferred(done)


## The chapter card, over the chapter's own level.
func show_briefing(mission: Dictionary, objectives: Array, chapter := 0) -> void:
	_clear_overlay()
	_eyebrow(("CHAPTER %d" % chapter) if chapter > 0 else str(mission.get("codename", "")).to_upper())
	_title(str(mission.get("title", "")), 64)
	UiKit.label(_overlay_box, str(mission.get("setting", "")), 15, DIM)
	_gap(14)
	for para in mission.get("briefing", []):
		_body(str(para))
		_gap(4)
	_gap(10)
	UiKit.label(_overlay_box, "OBJECTIVES", 12, AMBER, null, 3)
	for o in objectives:
		if o.get("hidden", false):
			continue
		_body("—   " + str(o.get("text", "")) + ("  (optional)" if o.get("optional", false) else ""), 16, PAPER)
	_gap(18)
	var start := _button("Begin", game.begin)
	_button("Title screen", game.show_menu)
	_focus.call_deferred(start)


func show_credits(campaign: Dictionary, story: Dictionary, done: Callable) -> void:
	_clear_overlay("solid")
	_eyebrow("THANK YOU FOR PLAYING")
	_title(str(story.get("title", campaign.get("title", ""))).to_upper(), 72)
	_gap(14)
	var people := PackedStringArray()
	for key in ["protagonist", "handler", "antagonist"]:
		var p = story.get(key, {})
		if p is Dictionary and p.has("name"):
			people.append(str(p["name"]))
	for c in story.get("cast", []):
		people.append(str(c.get("name", "")))
	UiKit.label(_overlay_box, "WITH", 12, AMBER, null, 3)
	_body("   ·   ".join(people), 16, PAPER)
	_gap(14)
	for line in _credit_lines():
		_body(line, 15, DIM)
	_gap(20)
	_focus.call_deferred(_button("Title screen", done))


## The credit lines, true of THIS build: the voice line only when recorded
## voices are actually in it, since without them every line is subtitles.
func _credit_lines() -> Array:
	var lines := ["Made with Quovel  ·  Godot Engine (MIT)",
			"People and motion capture: Microsoft Rocketbox (MIT)"]
	if game and game.cutscene and not game.cutscene.voices.is_empty():
		lines.append("Voices: Qwen3-TTS (Apache-2.0), performed from the script")
	lines.append("Every place, surface, light and note of music: made in code for this game")
	return lines


## The end of a demo build: the campaign's own words, then the title screen.
func show_demo_end(story: Dictionary, demo: Dictionary, done: Callable) -> void:
	_clear_overlay("solid")
	_eyebrow("END OF THE DEMO")
	_title(str(story.get("title", "")).to_upper(), 72)
	_gap(14)
	for line in demo.get("end_card", []):
		_body(str(line), 20, PAPER)
	_gap(14)
	for line in _credit_lines():
		_body(line, 15, DIM)
	_gap(20)
	_focus.call_deferred(_button("Title screen", done))


func show_pause(mission: Dictionary) -> void:
	_clear_overlay("blur")
	_eyebrow("PAUSED")
	_title(str(mission.get("title", "")), 56)
	_gap(14)
	var r := _button("Resume", game.resume)
	if game.has_checkpoint():
		_button("Back to the last checkpoint", game.retry_checkpoint)
	_button("Restart chapter", game.restart)
	_button("Settings", show_settings.bind(show_pause.bind(mission)))
	_button("Title screen", game.show_menu)
	_gap(16)
	_body(_controls_text(), 13, DIM)
	_focus.call_deferred(r)


func show_result(ok: bool, text: String, stats: Dictionary, rating: String) -> void:
	_clear_overlay("blur")
	_eyebrow("CHAPTER COMPLETE" if ok else "CHAPTER FAILED")
	var t := _title(rating.capitalize() if ok else "Not this time", 64)
	t.add_theme_color_override("font_color", PAPER if ok else Color(1, 0.75, 0.72))
	_body(text, 18, PAPER)
	_gap(14)
	var tiles := HBoxContainer.new()
	tiles.add_theme_constant_override("separation", 34)
	_overlay_box.add_child(tiles)
	var secs: float = stats.get("time", 0.0)
	for pair in [["TIME", "%d:%02d" % [int(secs) / 60, int(secs) % 60]], ["ALARMS", str(stats.get("alarms", 0))],
			["TAKEDOWNS", str(stats.get("takedowns", 0))], ["BODIES FOUND", str(stats.get("bodies_found", 0))],
			["LIGHTS OUT", str(stats.get("lights_out", 0))]]:
		var col := VBoxContainer.new()
		tiles.add_child(col)
		UiKit.label(col, pair[1], 30, PAPER, UiKit.sans(300))
		UiKit.label(col, pair[0], 11, DIM, null, 3)
	_gap(20)
	var first: Button
	if ok:
		first = _button("Continue", game.next_mission)
		_button("Replay for a better rating", game.restart)
	else:
		if game.has_checkpoint():
			first = _button("Retry from the last checkpoint", game.retry_checkpoint)
			_button("Restart the chapter", game.restart)
		else:
			first = _button("Retry", game.restart)
	_button("Title screen", game.show_menu)
	_focus.call_deferred(first)


# ------------------------------------------------------------------ cutscenes
func cinematic(on: bool) -> void:
	_play.visible = not on
	if on:
		_overlay.visible = false


func _build_card() -> void:
	_card = UiKit.label(_root, "", 44, PAPER, UiKit.serif())
	_card.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_card.set_anchors_preset(Control.PRESET_CENTER)
	_card.visible = false


func _controls_text() -> String:
	return "WASD move  ·  mouse look  ·  Shift sprint  ·  C crouch  ·  E interact (hold to pick locks and hack)  ·  Left click / F fire  ·  Q switch to the sidearm  ·  V or right click strike  ·  G noise maker  ·  N night vision  ·  P pause\nCutscenes: Space next line  ·  Esc skip  ·  1-4 answer a choice"


# ------------------------------------------------------------------ helpers
## Pins a control to an anchor point (0..1 of the screen) with a rect around
## it, so it stays put at any window size.
func _place(c: Control, ax: float, ay: float, r: Rect2) -> void:
	if c.get_parent() == null:
		_play.add_child(c)
	c.anchor_left = ax
	c.anchor_right = ax
	c.anchor_top = ay
	c.anchor_bottom = ay
	c.offset_left = r.position.x
	c.offset_top = r.position.y
	c.offset_right = r.position.x + r.size.x
	c.offset_bottom = r.position.y + r.size.y
	if c is Control:
		c.mouse_filter = Control.MOUSE_FILTER_IGNORE


## Focus a button once the frame settles -- unless the screen was replaced
## first, which happens when one screen leads straight to another.
func _focus(button: Button) -> void:
	if is_instance_valid(button) and button.is_inside_tree():
		button.grab_focus()


func _build_effects() -> void:
	_nv = ColorRect.new()
	_nv.set_anchors_preset(Control.PRESET_FULL_RECT)
	_nv.mouse_filter = Control.MOUSE_FILTER_IGNORE
	var shader := Shader.new()
	shader.code = """
shader_type canvas_item;
uniform sampler2D screen_tex : hint_screen_texture, filter_linear;
void fragment() {
	vec3 c = texture(screen_tex, SCREEN_UV).rgb;
	float l = pow(clamp(dot(c, vec3(0.3, 0.59, 0.11)) * 1.8, 0.0, 1.0), 0.75);
	float grain = fract(sin(dot(SCREEN_UV * 731.7 + TIME, vec2(12.9898, 78.233))) * 43758.5453);
	float lines = 0.92 + 0.08 * sin(SCREEN_UV.y * 900.0);
	float vignette = smoothstep(0.85, 0.3, length(SCREEN_UV - 0.5));
	COLOR = vec4(vec3(0.3, 1.0, 0.4) * (l * 0.92 + grain * 0.08) * lines * vignette, 1.0);
}
"""
	var mat := ShaderMaterial.new()
	mat.shader = shader
	_nv.material = mat
	_nv.visible = false
	_root.add_child(_nv)
	_hurt = ColorRect.new()
	_hurt.set_anchors_preset(Control.PRESET_FULL_RECT)
	_hurt.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_hurt.color = Color(0.8, 0.05, 0.05, 0.0)
	_root.add_child(_hurt)


func _meter(parent: Node, title: String, colour: Color) -> ProgressBar:
	var row := HBoxContainer.new()
	row.add_theme_constant_override("separation", 12)
	parent.add_child(row)
	var l := UiKit.label(row, title, 10, DIM, null, 3)
	l.custom_minimum_size.x = 64
	var bar := UiKit.line_bar(colour, 170, 3)
	bar.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	row.add_child(bar)
	return bar


func _button(text: String, action: Callable, size := 22) -> Button:
	var b := Button.new()
	b.text = text
	UiKit.style_button(b, size)
	b.custom_minimum_size.y = 40
	b.pressed.connect(action)
	_overlay_box.add_child(b)
	return b


func _gap(px: int) -> void:
	var c := Control.new()
	c.custom_minimum_size.y = px
	_overlay_box.add_child(c)
