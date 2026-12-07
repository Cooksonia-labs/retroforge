class_name Hud
extends CanvasLayer
## Everything drawn over the 3D view: the meters a stealth game is played by
## (light, noise, how close a guard is to spotting you), the gear, the
## objectives, the radio, and the full screens around a mission -- campaign,
## briefing, pause, result. Built in code so a forged game needs no editor.

const INK := Color("#0b1017")
const PAPER := Color("#e9e6de")
const DIM := Color("#8a8f98")
const AMBER := Color("#f5a623")
const GREEN := Color("#3ddc84")
const RED := Color("#ff3b30")
const BLUE := Color("#43c6ff")

var game
var player: Node

var _root: Control
var _overlay: PanelContainer
var _overlay_box: VBoxContainer
var _play: Control
var _light_bar: ProgressBar
var _noise_bar: ProgressBar
var _detect_bar: ProgressBar
var _health_bar: ProgressBar
var _nv_bar: ProgressBar
var _stance: Label
var _gear: Label
var _objectives: Label
var _clock: Label
var _prompt: Label
var _hold: ProgressBar
var _subtitle: Label
var _radio_box: PanelContainer
var _radio: Label
var _toast: Label
var _nv: ColorRect
var _hurt: ColorRect
var _crosshair: Label
var _noise := 0.0
var _radio_clock := 0.0
var _subtitle_clock := 0.0
var _toast_clock := 0.0


func _ready() -> void:
	layer = 10
	_root = Control.new()
	_root.set_anchors_preset(Control.PRESET_FULL_RECT)
	_root.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(_root)
	_build_effects()
	_build_play()
	_build_overlay()


# ------------------------------------------------------------------ in play
func _build_play() -> void:
	_play = Control.new()
	_play.set_anchors_preset(Control.PRESET_FULL_RECT)
	_play.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_root.add_child(_play)

	# Bottom left: the stealth meters.
	var meters := _panel(_play, Control.PRESET_BOTTOM_LEFT, Vector2(20, -20))
	var mv := VBoxContainer.new()
	mv.add_theme_constant_override("separation", 6)
	meters.add_child(mv)
	_stance = _label(mv, "WALK", 16, PAPER)
	_light_bar = _meter(mv, "LIGHT", AMBER)
	_noise_bar = _meter(mv, "NOISE", BLUE)
	_health_bar = _meter(mv, "HEALTH", GREEN)

	# Bottom right: gear.
	var gear := _panel(_play, Control.PRESET_BOTTOM_RIGHT, Vector2(-20, -20))
	var gv := VBoxContainer.new()
	gear.add_child(gv)
	_gear = _label(gv, "", 15, PAPER)
	_nv_bar = _meter(gv, "NIGHT VISION", Color("#7CFF6B"))

	# Top left: objectives. Top right: clock and alarms.
	var obj := _panel(_play, Control.PRESET_TOP_LEFT, Vector2(20, 20))
	_objectives = _label(obj, "", 15, PAPER)
	var clock := _panel(_play, Control.PRESET_TOP_RIGHT, Vector2(-20, 20))
	_clock = _label(clock, "", 15, PAPER)
	_clock.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT

	# Top centre: how close anyone is to spotting you.
	var detect := Control.new()
	detect.set_anchors_preset(Control.PRESET_CENTER_TOP)
	detect.position = Vector2(-160, 24)
	detect.size = Vector2(320, 30)
	detect.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_play.add_child(detect)
	_detect_bar = ProgressBar.new()
	_detect_bar.custom_minimum_size = Vector2(320, 8)
	_detect_bar.size = Vector2(320, 8)
	_detect_bar.show_percentage = false
	_detect_bar.max_value = 1.0
	_style_bar(_detect_bar, RED)
	detect.add_child(_detect_bar)

	# The radio sits low in the middle, under the action and clear of the
	# objectives, the clock and the meters.
	_radio_box = PanelContainer.new()
	var rs := StyleBoxFlat.new()
	rs.bg_color = Color(INK, 0.8)
	rs.border_color = Color(AMBER, 0.8)
	rs.border_width_left = 3
	rs.content_margin_left = 14
	rs.content_margin_right = 14
	rs.content_margin_top = 8
	rs.content_margin_bottom = 8
	_radio_box.add_theme_stylebox_override("panel", rs)
	_radio_box.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_play.add_child(_radio_box)
	_radio_box.anchor_left = 0.5
	_radio_box.anchor_right = 0.5
	_radio_box.anchor_top = 1.0
	_radio_box.anchor_bottom = 1.0
	_radio_box.offset_left = -300
	_radio_box.offset_right = 300
	_radio_box.offset_top = -210
	_radio_box.offset_bottom = -150
	_radio = _label(_radio_box, "", 16, PAPER)
	_radio.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_radio_box.visible = false

	_crosshair = _label(_play, "+", 22, Color(1, 1, 1, 0.7))
	_crosshair.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_crosshair.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	_place(_crosshair, 0.5, 0.5, Rect2(-20, -20, 40, 40))

	_prompt = _label(_play, "", 18, PAPER)
	_prompt.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_place(_prompt, 0.5, 0.5, Rect2(-260, 60, 520, 30))
	_hold = ProgressBar.new()
	_place(_hold, 0.5, 0.5, Rect2(-110, 96, 220, 8))
	_hold.max_value = 1.0
	_hold.show_percentage = false
	_style_bar(_hold, GREEN)
	_hold.visible = false

	_subtitle = _label(_play, "", 18, PAPER)
	_subtitle.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_subtitle.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_place(_subtitle, 0.5, 1.0, Rect2(-360, -140, 720, 50))

	_toast = _label(_play, "", 26, AMBER)
	_toast.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_place(_toast, 0.5, 0.5, Rect2(-260, -130, 520, 40))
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
	_health_bar.value = player.health / Player.MAX_HEALTH
	_nv_bar.value = game.nv_battery / 100.0
	var spotted := 0.0
	for g in game.guards:
		if not g.knocked_out():
			spotted = maxf(spotted, 1.0 if g.state == Guard.State.ALERT else g.awareness)
	for c in game.cameras:
		spotted = maxf(spotted, c.awareness)
	_detect_bar.value = spotted
	_detect_bar.visible = spotted > 0.01
	var stance_text: String = str(player.stance).to_upper()
	if player.carrying:
		stance_text += "  ·  CARRYING"
	_stance.text = stance_text + ("  ·  HIDDEN" if player.visibility < 0.2 else "")
	_gear.text = "PELLETS %d    NOISE MAKERS %d" % [game.pellets, game.noisemakers]
	var lines := PackedStringArray()
	for o in game.objectives:
		if o.get("hidden", false) and not game.objective_ready(o):
			continue
		var mark := "[x] " if o["done"] else "[ ] "
		var opt := "  (optional)" if o.get("optional", false) else ""
		lines.append(mark + str(o.get("text", o["id"])) + opt)
	_objectives.text = "OBJECTIVES\n" + "\n".join(lines)
	var t: float = game.stats["time"]
	_clock.text = "%s\n%02d:%02d\nALARMS %d / %d" % [str(game.mission.get("title", "")).to_upper(), int(t) / 60, int(t) % 60, int(game.stats["alarms"]), game.max_alarms]
	_radio_clock -= delta
	_radio_box.visible = _radio_clock > 0.0
	_subtitle_clock -= delta
	if _subtitle_clock <= 0.0:
		_subtitle.text = ""
	_toast_clock -= delta
	_toast.modulate.a = clampf(_toast_clock, 0.0, 1.0)
	_hurt.color.a = player.hurt_flash() * 0.9


func noise(radius: float) -> void:
	_noise = maxf(_noise, clampf(radius / 10.0, 0.0, 1.0))


func toast(text: String, colour: Color) -> void:
	_toast.text = text
	_toast.add_theme_color_override("font_color", colour)
	_toast_clock = 1.8


func subtitle(who: String, line: String) -> void:
	_subtitle.text = "%s: \"%s\"" % [who.to_upper(), line]
	_subtitle_clock = 3.0


func radio(from: String, text: String) -> void:
	_radio.text = "%s  ·  %s" % [from.to_upper(), text]
	_radio_clock = 7.0
	_radio_box.visible = true


func prompt(text: String, progress: float) -> void:
	_prompt.text = text
	_hold.visible = progress > 0.0
	_hold.value = progress


func ping(_where: Vector3) -> void:
	toast("NOISE MAKER", AMBER)


func night_vision(on: bool) -> void:
	_nv.visible = on


# ------------------------------------------------------------------ screens
func _build_overlay() -> void:
	_overlay = PanelContainer.new()
	_overlay.set_anchors_preset(Control.PRESET_FULL_RECT)
	var bg := StyleBoxFlat.new()
	bg.bg_color = Color(INK, 0.93)
	bg.content_margin_left = 60
	bg.content_margin_right = 60
	bg.content_margin_top = 50
	bg.content_margin_bottom = 50
	_overlay.add_theme_stylebox_override("panel", bg)
	_root.add_child(_overlay)
	var center := CenterContainer.new()
	_overlay.add_child(center)
	_overlay_box = VBoxContainer.new()
	_overlay_box.custom_minimum_size.x = 640
	_overlay_box.add_theme_constant_override("separation", 12)
	center.add_child(_overlay_box)


func _clear_overlay() -> void:
	for c in _overlay_box.get_children():
		_overlay_box.remove_child(c)
		c.queue_free()
	_overlay.visible = true
	_play.visible = false


func hide_overlay() -> void:
	_overlay.visible = false
	_play.visible = true


func show_menu(campaign: Dictionary, missions: Array, unlocked: int, best: Dictionary) -> void:
	_clear_overlay()
	_label(_overlay_box, str(campaign.get("title", "QUOVEL STEALTH")).to_upper(), 40, PAPER)
	_label(_overlay_box, str(campaign.get("tagline", "")), 17, DIM).autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_gap(10)
	var first: Button = null
	for i in missions.size():
		var m: Dictionary = missions[i]
		var record: Dictionary = best.get(str(m.get("id", i)), {})
		var suffix := ""
		if not record.is_empty():
			suffix = "   —   best: %s, %02d:%02d" % [record["rating"], int(record["time"]) / 60, int(record["time"]) % 60]
		var b := _button("%d. %s%s" % [i + 1, str(m.get("title", "Mission")), suffix], game.choose_mission.bind(i))
		b.disabled = i >= unlocked
		if b.disabled:
			b.text = "%d. [locked]" % (i + 1)
		elif first == null:
			first = b
	_gap(14)
	_label(_overlay_box, _controls_text(), 14, DIM).autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	if first:
		_focus.call_deferred(first)


func show_briefing(mission: Dictionary, objectives: Array) -> void:
	_clear_overlay()
	_label(_overlay_box, str(mission.get("codename", "")).to_upper(), 15, AMBER)
	_label(_overlay_box, str(mission.get("title", "")), 36, PAPER)
	_label(_overlay_box, str(mission.get("setting", "")), 15, DIM)
	_gap(6)
	for para in mission.get("briefing", []):
		_label(_overlay_box, str(para), 17, PAPER).autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_gap(6)
	_label(_overlay_box, "OBJECTIVES", 14, AMBER)
	for o in objectives:
		if o.get("hidden", false):
			continue
		_label(_overlay_box, "·  " + str(o.get("text", "")) + ("  (optional)" if o.get("optional", false) else ""), 16, PAPER)
	_gap(10)
	var start := _button("Start mission  (Enter)", game.begin)
	_button("Back", game.show_menu)
	_focus.call_deferred(start)


func show_pause(mission: Dictionary) -> void:
	_clear_overlay()
	_label(_overlay_box, "PAUSED", 36, PAPER)
	_label(_overlay_box, str(mission.get("title", "")), 16, DIM)
	_gap(8)
	var r := _button("Resume", game.resume)
	_button("Restart mission", game.restart)
	_button("Quit to campaign", game.show_menu)
	_gap(10)
	_label(_overlay_box, _controls_text(), 14, DIM).autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_focus.call_deferred(r)


func show_result(ok: bool, text: String, stats: Dictionary, rating: String) -> void:
	_clear_overlay()
	_label(_overlay_box, "MISSION COMPLETE" if ok else "MISSION FAILED", 36, GREEN if ok else RED)
	_label(_overlay_box, text, 17, PAPER).autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	if ok:
		_label(_overlay_box, "RATING: " + rating, 28, AMBER)
	var t: float = stats.get("time", 0.0)
	_label(_overlay_box, "Time %02d:%02d    Alarms %d    Takedowns %d    Bodies found %d    Lights out %d" % [
		int(t) / 60, int(t) % 60, stats.get("alarms", 0), stats.get("takedowns", 0),
		stats.get("bodies_found", 0), stats.get("lights_out", 0)], 15, DIM)
	_gap(10)
	var first: Button
	if ok:
		first = _button("Next mission", game.next_mission)
		_button("Replay for a better rating", game.restart)
	else:
		first = _button("Retry", game.restart)
	_button("Campaign", game.show_menu)
	_focus.call_deferred(first)


func _controls_text() -> String:
	return "WASD move · mouse look (arrows turn) · Shift sprint · C crouch · E interact (hold to pick locks and hack) · Left click / F pellet gun: shoot out lamps and cameras · G noise maker · N night vision · P pause.\nStay in the dark. Guards hear running. A body left in the light raises the alarm."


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


func _panel(parent: Control, preset: Control.LayoutPreset, offset: Vector2) -> PanelContainer:
	var p := PanelContainer.new()
	var s := StyleBoxFlat.new()
	s.bg_color = Color(INK, 0.72)
	s.content_margin_left = 14
	s.content_margin_right = 14
	s.content_margin_top = 10
	s.content_margin_bottom = 10
	s.corner_radius_top_left = 2
	s.corner_radius_bottom_right = 2
	p.add_theme_stylebox_override("panel", s)
	p.mouse_filter = Control.MOUSE_FILTER_IGNORE
	parent.add_child(p)
	p.set_anchors_and_offsets_preset(preset, Control.PRESET_MODE_MINSIZE)
	p.grow_horizontal = Control.GROW_DIRECTION_BEGIN if offset.x < 0 else (Control.GROW_DIRECTION_BOTH if preset == Control.PRESET_CENTER_TOP else Control.GROW_DIRECTION_END)
	p.grow_vertical = Control.GROW_DIRECTION_BEGIN if offset.y < 0 else Control.GROW_DIRECTION_END
	p.position += offset
	return p


func _label(parent: Node, text: String, size: int, colour: Color) -> Label:
	var l := Label.new()
	l.text = text
	l.add_theme_font_size_override("font_size", size)
	l.add_theme_color_override("font_color", colour)
	l.add_theme_color_override("font_outline_color", Color(0, 0, 0, 0.8))
	l.add_theme_constant_override("outline_size", 4)
	l.mouse_filter = Control.MOUSE_FILTER_IGNORE
	parent.add_child(l)
	return l


func _meter(parent: Node, title: String, colour: Color) -> ProgressBar:
	var row := HBoxContainer.new()
	row.add_theme_constant_override("separation", 10)
	parent.add_child(row)
	var l := _label(row, title, 12, DIM)
	l.custom_minimum_size.x = 104
	var bar := ProgressBar.new()
	bar.custom_minimum_size = Vector2(180, 10)
	bar.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	bar.max_value = 1.0
	bar.show_percentage = false
	_style_bar(bar, colour)
	row.add_child(bar)
	return bar


func _style_bar(bar: ProgressBar, colour: Color) -> void:
	var bg := StyleBoxFlat.new()
	bg.bg_color = Color(1, 1, 1, 0.12)
	var fill := StyleBoxFlat.new()
	fill.bg_color = colour
	bar.add_theme_stylebox_override("background", bg)
	bar.add_theme_stylebox_override("fill", fill)


func _button(text: String, action: Callable) -> Button:
	var b := Button.new()
	b.text = text
	b.alignment = HORIZONTAL_ALIGNMENT_LEFT
	b.add_theme_font_size_override("font_size", 18)
	b.custom_minimum_size.y = 44
	b.pressed.connect(action)
	_overlay_box.add_child(b)
	return b


func _gap(px: int) -> void:
	var c := Control.new()
	c.custom_minimum_size.y = px
	_overlay_box.add_child(c)
