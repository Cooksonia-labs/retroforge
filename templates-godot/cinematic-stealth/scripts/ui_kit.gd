class_name UiKit
extends RefCounted
## The look of every word on screen: one place, so the title, the menus, the
## HUD, the subtitles and the choices read as one game.
##
## Type: a modern sans for everything you read in play, a high-contrast serif
## for titles, chapter names and captions -- both SYSTEM fonts, so nothing is
## shipped and nothing is licensed: the first of each list the machine has is
## used (a Mac has Avenir Next and Didot; Windows has Segoe UI and Georgia;
## Linux falls back to Noto or DejaVu).
##
## Text sits on the picture, never in a box: white, with a soft shadow wide
## enough to read on snow and on a black sky.

const WHITE := Color(1, 1, 1)
const SOFT := Color(1, 1, 1, 0.62)
const FAINT := Color(1, 1, 1, 0.38)
const ACCENT := Color("#e7b35c")
const DANGER := Color("#ff5a4e")
const GOOD := Color("#7fe3a1")

const SANS := ["Avenir Next", "Helvetica Neue", "Segoe UI", "Inter", "Noto Sans", "DejaVu Sans", "sans-serif"]
const SERIF := ["Didot", "Bodoni 72", "Baskerville", "Georgia", "Noto Serif", "DejaVu Serif", "serif"]

static var _fonts := {}


static func sans(weight := 400) -> Font:
	var k := "sans%d" % weight
	if not _fonts.has(k):
		var f := SystemFont.new()
		f.font_names = PackedStringArray(SANS)
		f.font_weight = weight
		f.antialiasing = TextServer.FONT_ANTIALIASING_GRAY
		f.subpixel_positioning = TextServer.SUBPIXEL_POSITIONING_AUTO
		_fonts[k] = f
	return _fonts[k]


static func serif(weight := 400) -> Font:
	var k := "serif%d" % weight
	if not _fonts.has(k):
		var f := SystemFont.new()
		f.font_names = PackedStringArray(SERIF)
		f.font_weight = weight
		f.antialiasing = TextServer.FONT_ANTIALIASING_GRAY
		_fonts[k] = f
	return _fonts[k]


## A soft drop shadow, no outline: legible anywhere, without a box.
static func shadow(c: Control, size := 10) -> void:
	c.add_theme_color_override("font_shadow_color", Color(0, 0, 0, 0.78))
	c.add_theme_constant_override("shadow_offset_x", 0)
	c.add_theme_constant_override("shadow_offset_y", 2)
	c.add_theme_constant_override("shadow_outline_size", size)


static func label(parent: Node, text: String, size: int, colour := WHITE, font: Font = null, tracking := 0) -> Label:
	var l := Label.new()
	l.text = text
	l.add_theme_font_override("font", font if font else sans(500))
	l.add_theme_font_size_override("font_size", size)
	l.add_theme_color_override("font_color", colour)
	shadow(l, maxi(6, size / 3))
	if tracking != 0:
		# letter-spacing for small capitals
		var fv := FontVariation.new()
		fv.base_font = font if font else sans(600)
		fv.spacing_glyph = tracking
		l.add_theme_font_override("font", fv)
	l.mouse_filter = Control.MOUSE_FILTER_IGNORE
	if parent:
		parent.add_child(l)
	return l


## A menu or choice button: words only. Hovered or focused, it brightens and
## an accent rule appears at its left.
static func style_button(b: Button, size := 20) -> void:
	b.add_theme_font_override("font", sans(500))
	b.add_theme_font_size_override("font_size", size)
	b.add_theme_color_override("font_color", SOFT)
	b.add_theme_color_override("font_hover_color", WHITE)
	b.add_theme_color_override("font_focus_color", WHITE)
	b.add_theme_color_override("font_pressed_color", ACCENT)
	b.add_theme_color_override("font_disabled_color", Color(1, 1, 1, 0.18))
	b.add_theme_color_override("font_shadow_color", Color(0, 0, 0, 0.7))
	b.add_theme_constant_override("shadow_outline_size", 8)
	b.add_theme_constant_override("shadow_offset_y", 2)
	var idle := StyleBoxFlat.new()
	idle.bg_color = Color(0, 0, 0, 0)
	idle.content_margin_left = 18
	idle.content_margin_right = 18
	idle.content_margin_top = 7
	idle.content_margin_bottom = 7
	var lit := idle.duplicate() as StyleBoxFlat
	lit.border_width_left = 3
	lit.border_color = ACCENT
	lit.bg_color = Color(1, 1, 1, 0.05)
	for state in ["normal", "disabled"]:
		b.add_theme_stylebox_override(state, idle)
	for state in ["hover", "focus", "pressed", "hover_pressed"]:
		b.add_theme_stylebox_override(state, lit)
	b.alignment = HORIZONTAL_ALIGNMENT_LEFT
	b.focus_mode = Control.FOCUS_ALL
	b.mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND


## A gradient from black at one edge to clear, so a column of text can sit
## over a live picture.
static func scrim(parent: Control, from_left := true, strength := 0.82, width := 0.62) -> TextureRect:
	var g := Gradient.new()
	g.set_color(0, Color(0, 0, 0, strength))
	g.set_color(1, Color(0, 0, 0, 0))
	g.add_point(0.45, Color(0, 0, 0, strength * 0.7))
	var t := GradientTexture2D.new()
	t.gradient = g
	t.fill_from = Vector2(0, 0) if from_left else Vector2(1, 0)
	t.fill_to = Vector2(1, 0) if from_left else Vector2(0, 0)
	t.width = 256
	t.height = 4
	var r := TextureRect.new()
	r.texture = t
	r.stretch_mode = TextureRect.STRETCH_SCALE
	r.mouse_filter = Control.MOUSE_FILTER_IGNORE
	r.anchor_left = 0.0 if from_left else 1.0 - width
	r.anchor_right = width if from_left else 1.0
	r.anchor_top = 0.0
	r.anchor_bottom = 1.0
	parent.add_child(r)
	return r


## A thin progress line (health, light, detection): no frame, just the fill
## over a faint track.
static func line_bar(colour: Color, width := 200.0, height := 4.0) -> ProgressBar:
	var bar := ProgressBar.new()
	bar.custom_minimum_size = Vector2(width, height)
	bar.max_value = 1.0
	bar.show_percentage = false
	var bg := StyleBoxFlat.new()
	bg.bg_color = Color(1, 1, 1, 0.14)
	var fill := StyleBoxFlat.new()
	fill.bg_color = colour
	bar.add_theme_stylebox_override("background", bg)
	bar.add_theme_stylebox_override("fill", fill)
	bar.mouse_filter = Control.MOUSE_FILTER_IGNORE
	return bar
