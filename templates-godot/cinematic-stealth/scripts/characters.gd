class_name Characters
extends RefCounted
## The people. Every character is a Microsoft Rocketbox avatar (MIT) -- a
## real-proportioned, textured human on the "Bip01" skeleton -- dressed in
## physically based materials and animated with Rocketbox motion capture.
##
## A LOOK is a catalogue id (story/catalogue.json, assets/rocketbox-manifest.json):
## "operative", "woman_leather_jacket", "guard_grey", ... `make(look)` returns a
## wrapper whose -Z is the way the person faces (Godot's convention; the
## avatars themselves face +Z).
##
## ANIMATIONS have two sets of names on one AnimationPlayer:
##   gameplay  idle, walk, sprint, crouch, crouch_walk, holding-both, holding-right
##   cutscene  act_<action> for every action in the catalogue (act_talk_sad ...)
## Male and female avatars get the matching m_/f_ capture of each.
##
## The avatars are NOT in the repository: tools/fetch_assets.py downloads them
## into assets/rocketbox/. Without them every person is a plain grey stand-in
## of the same size, so the self-test and a fresh checkout still run.

const MANIFEST_PATH := "res://assets/rocketbox-manifest.json"
const ROOT := "res://assets/rocketbox/"
const SHADER := preload("res://shaders/person.gdshader")
const SHADER_CUT := preload("res://shaders/person_cut.gdshader")
const HEIGHT := 1.78

## Lettering printed on a costume that would make its wearer someone they are
## not in this story: the operative's vest says a police unit's name, and he is
## not police. Painted over with the cloth beside it as the texture loads, so
## the vest keeps blank patches. Pixel rectangles on the texture, measured off
## the 2048-pixel Rocketbox file, scaled to whatever size it imports at.
const COVER := {
	"m158_body": [Rect2(892, 530, 257, 106), Rect2(810, 871, 173, 84)],
}
static var _covered := {}

## gameplay name -> manifest action
const GAMEPLAY := {
	"idle": "game_idle", "walk": "game_walk", "sprint": "game_run", "crouch": "crouch",
	"crouch_walk": "game_sneak", "holding-both": "game_idle", "holding-right": "game_alert",
	"search": "game_search",
}

static var _manifest := {}
static var _anims := {}          # "m_walk_slow_01" -> Animation


static func manifest() -> Dictionary:
	if _manifest.is_empty():
		var f := FileAccess.open(MANIFEST_PATH, FileAccess.READ)
		if f:
			var parsed = JSON.parse_string(f.get_as_text())
			if parsed is Dictionary:
				_manifest = parsed
	return _manifest


static func looks() -> Array:
	return manifest().get("avatars", {}).keys()


static func actions() -> Array:
	var out: Array = []
	for k in manifest().get("actions", {}).keys():
		if not str(k).begins_with("game_"):
			out.append(k)
	return out


## True when the avatar files for this look are on disk.
static func available(look: String) -> bool:
	var a: Dictionary = manifest().get("avatars", {}).get(look, {})
	if a.is_empty():
		return false
	return ResourceLoader.exists(_avatar_path(a))


static func _avatar_path(a: Dictionary) -> String:
	return ROOT + "avatars/%s/%s.fbx" % [a["name"], a["name"]]


static func make(look: String, wet := 0.0) -> Node3D:
	var wrapper := Node3D.new()
	wrapper.name = "Person"
	var a: Dictionary = manifest().get("avatars", {}).get(look, {})
	var gender := str(a.get("gender", "m"))
	wrapper.set_meta("look", look)
	wrapper.set_meta("gender", gender)
	var model: Node3D = null
	if not a.is_empty() and ResourceLoader.exists(_avatar_path(a)):
		var scene: PackedScene = load(_avatar_path(a))
		if scene:
			model = scene.instantiate() as Node3D
	if model == null:
		model = _stand_in()
	model.name = "Model"
	model.rotation.y = PI
	wrapper.add_child(model)
	if not a.is_empty():
		_dress(model, ROOT + "avatars/%s" % a["name"], wet)
	_build_animations(wrapper, model, gender)
	# A face that blinks, and a jaw the voice can move (Rocketbox heads carry
	# the bones; a stand-in has none and gets nothing).
	var sk := skeleton(wrapper)
	if sk and sk.find_bone("Bip01 MJaw") >= 0:
		var f := FaceRig.new()
		f.name = "Face"
		sk.add_child(f)
	return wrapper


static func face(wrapper: Node3D) -> FaceRig:
	if wrapper == null or not is_instance_valid(wrapper):
		return null
	var found := wrapper.find_children("Face", "FaceRig", true, false)
	return found[0] as FaceRig if not found.is_empty() else null


## The model inside a wrapper (what the skeleton and meshes hang off).
static func model_of(wrapper: Node3D) -> Node3D:
	return wrapper.get_node_or_null("Model") as Node3D


static func skeleton(wrapper: Node3D) -> Skeleton3D:
	var found := wrapper.find_children("*", "Skeleton3D", true, false)
	return found[0] as Skeleton3D if not found.is_empty() else null


static func animation_player(wrapper: Node) -> AnimationPlayer:
	var found := wrapper.find_children("*", "AnimationPlayer", true, false)
	return found[0] as AnimationPlayer if not found.is_empty() else null


## Plays a cutscene action ("talk_sad") or a gameplay animation ("walk").
static func play(wrapper: Node3D, anim_name: String, blend := 0.35) -> void:
	var ap := animation_player(wrapper)
	if ap == null:
		return
	var key := anim_name if ap.has_animation(anim_name) else "act_" + anim_name
	if not ap.has_animation(key):
		key = "idle"
	if not ap.has_animation(key):
		return
	if ap.current_animation != key:
		ap.play(key, blend)
	_props(wrapper, anim_name)


## Knocked out: fold to the floor and lie still. Rocketbox has no fall
## capture, so it is a short tween of the whole model onto its side.
static func fall(wrapper: Node3D) -> void:
	var ap := animation_player(wrapper)
	if ap:
		ap.play("act_grieve" if ap.has_animation("act_grieve") else "idle", 0.15)
		ap.speed_scale = 0.0
	var model := model_of(wrapper)
	if model == null or not model.is_inside_tree():
		return
	var t := model.create_tween()
	t.set_trans(Tween.TRANS_QUAD).set_ease(Tween.EASE_IN)
	t.tween_property(model, "rotation:x", -PI * 0.5, 0.55)
	t.parallel().tween_property(model, "position:y", 0.16, 0.55)


static func stand(wrapper: Node3D) -> void:
	var model := model_of(wrapper)
	if model:
		model.rotation.x = 0.0
		model.position.y = 0.0
	var ap := animation_player(wrapper)
	if ap:
		ap.speed_scale = 1.0


# ------------------------------------------------------------------ materials
static func _dress(model: Node3D, dir: String, wet: float) -> void:
	for node in model.find_children("*", "MeshInstance3D", true, false):
		var mi := node as MeshInstance3D
		mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON
		if mi.mesh == null:
			continue
		for i in mi.mesh.get_surface_count():
			var src := mi.get_active_material(i)
			var mat_name: String = src.resource_name if src else ""   # e.g. "m158_head"
			var cut := mat_name.find("_")
			if cut < 0:
				continue
			var prefix := mat_name.substr(0, cut)
			var part := mat_name.substr(cut + 1)
			var m := ShaderMaterial.new()
			m.shader = SHADER_CUT if part == "opacity" else SHADER
			var colour := _tex(dir, prefix, part, "color")
			if colour == null:
				continue
			if COVER.has(prefix + "_" + part):
				colour = _cover(colour, prefix + "_" + part)
			m.set_shader_parameter("albedo_tex", colour)
			var n := _tex(dir, prefix, part, "normal")
			if n:
				m.set_shader_parameter("normal_tex", n)
			var s := _tex(dir, prefix, part, "specular")
			if s:
				m.set_shader_parameter("spec_tex", s)
			m.set_shader_parameter("wet", wet)
			if part == "head" or part == "body":
				m.set_shader_parameter("skin_sss", 0.35 if part == "head" else 0.15)
				m.set_shader_parameter("rough_dry", 0.6)
			mi.set_surface_override_material(i, m)


static func set_wet(wrapper: Node3D, wet: float) -> void:
	for node in wrapper.find_children("*", "MeshInstance3D", true, false):
		var mi := node as MeshInstance3D
		if mi.mesh == null:
			continue
		for i in mi.mesh.get_surface_count():
			var m := mi.get_surface_override_material(i)
			if m is ShaderMaterial:
				(m as ShaderMaterial).set_shader_parameter("wet", wet)


static func _cover(tex: Texture2D, key: String) -> Texture2D:
	if _covered.has(key):
		return _covered[key]
	var img := tex.get_image()
	if img == null:
		return tex          # headless: no pixels to paint, and no one to see them
	if img.is_compressed():
		img.decompress()
	img.clear_mipmaps()
	img.convert(Image.FORMAT_RGBA8)
	var k := img.get_width() / 2048.0
	for r in COVER[key]:
		var px := Rect2i(Vector2i((r as Rect2).position * k), Vector2i((r as Rect2).size * k))
		# the average of the cloth in a thin band just above the patch
		var c := Color(0, 0, 0, 0)
		var n := 0
		for x in range(px.position.x, px.end.x, 3):
			for dy in [3, 6, 9, 12]:
				var y: int = px.position.y - dy
				if y >= 0:
					c += img.get_pixel(x, y)
					n += 1
		img.fill_rect(px, c / maxf(n, 1))
	img.generate_mipmaps()
	var out := ImageTexture.create_from_image(img)
	_covered[key] = out
	return out


static func _tex(dir: String, prefix: String, part: String, kind: String) -> Texture2D:
	var p := "%s/Textures/%s_%s_%s.tga" % [dir, prefix, part, kind]
	return load(p) if ResourceLoader.exists(p) else null


# ------------------------------------------------------------------ animation
static func _clip(file_key: String) -> Animation:
	if _anims.has(file_key):
		return _anims[file_key]
	var path := ROOT + "anims/%s.fbx" % file_key
	var anim: Animation = null
	if ResourceLoader.exists(path):
		var scene: PackedScene = load(path)
		var inst := scene.instantiate() if scene else null
		if inst:
			var ap := inst.find_child("AnimationPlayer", true, false) as AnimationPlayer
			if ap and not ap.get_animation_list().is_empty():
				anim = ap.get_animation(ap.get_animation_list()[0]).duplicate(true) as Animation
				# Only the skeleton's tracks: the capture files also animate a
				# motion-extraction helper the avatars do not have.
				for t in range(anim.get_track_count() - 1, -1, -1):
					if not str(anim.track_get_path(t)).begins_with("Skeleton3D"):
						anim.remove_track(t)
				anim.loop_mode = Animation.LOOP_LINEAR
			inst.free()
	_anims[file_key] = anim
	return anim


static func _build_animations(wrapper: Node3D, model: Node3D, gender: String) -> void:
	var ap := animation_player(model)
	if ap == null:
		ap = AnimationPlayer.new()
		ap.name = "AnimationPlayer"
		model.add_child(ap)
	var acts: Dictionary = manifest().get("actions", {})
	var lib := AnimationLibrary.new()
	var add := func(anim_name: String, action: String) -> void:
		var base := str(acts.get(action, ""))
		if base == "":
			return
		var clip := _clip("%s_%s" % [gender, base])
		if clip == null:
			clip = _clip("m_%s" % base)
		if clip:
			lib.add_animation(anim_name, clip)
	for game_name in GAMEPLAY:
		add.call(game_name, GAMEPLAY[game_name])
	for action in acts:
		if not str(action).begins_with("game_"):
			add.call("act_" + str(action), str(action))
	if ap.has_animation_library(""):
		ap.remove_animation_library("")
	ap.add_animation_library("", lib)
	ap.playback_default_blend_time = 0.3
	if ap.has_animation("idle"):
		ap.play("idle")
	wrapper.set_meta("animator", ap)


# ------------------------------------------------------------------ props
## Hand props that some actions need: a phone, an umbrella, a sheaf of papers.
static func _props(wrapper: Node3D, action: String) -> void:
	var sk := skeleton(wrapper)
	if sk == null:
		return
	var hand := sk.find_bone("Bip01 R Hand")
	if hand < 0:
		return
	var holder := sk.get_node_or_null("Props") as BoneAttachment3D
	if holder == null:
		holder = BoneAttachment3D.new()
		holder.name = "Props"
		sk.add_child(holder)
		holder.bone_name = "Bip01 R Hand"
		holder.add_child(_phone())
		holder.add_child(_papers())
		# The umbrella hangs off the person, not the hand: a hand bone turns
		# with every gesture, and an umbrella stays upright over a head.
		var u := _umbrella()
		wrapper.add_child(u)
	holder.get_node("Phone").visible = action == "phone"
	holder.get_node("Papers").visible = action == "documents"
	var umb := wrapper.get_node_or_null("Umbrella")
	if umb:
		umb.visible = action == "umbrella"


static func _mat(c: Color, rough: float, metal := 0.0) -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	m.albedo_color = c
	m.roughness = rough
	m.metallic = metal
	return m


static func _phone() -> Node3D:
	var p := MeshInstance3D.new()
	p.name = "Phone"
	var b := BoxMesh.new()
	b.size = Vector3(0.075, 0.15, 0.009)
	p.mesh = b
	p.material_override = _mat(Color(0.03, 0.03, 0.035), 0.25, 0.6)
	p.position = Vector3(0.07, 0.03, 0.02)
	p.visible = false
	return p


static func _umbrella() -> Node3D:
	var u := Node3D.new()
	u.name = "Umbrella"
	var shaft := MeshInstance3D.new()
	var c := CylinderMesh.new()
	c.top_radius = 0.008
	c.bottom_radius = 0.008
	c.height = 0.85
	shaft.mesh = c
	shaft.material_override = _mat(Color(0.05, 0.05, 0.05), 0.4, 0.8)
	shaft.position = Vector3(0.2, 1.55, -0.12)
	u.add_child(shaft)
	var canopy := MeshInstance3D.new()
	var s := SphereMesh.new()
	s.radius = 0.55
	s.height = 0.3
	s.is_hemisphere = true
	canopy.mesh = s
	var cm := _mat(Color(0.015, 0.015, 0.02), 0.18)
	cm.cull_mode = BaseMaterial3D.CULL_DISABLED
	canopy.material_override = cm
	canopy.position = Vector3(0.12, 1.98, -0.08)
	u.add_child(canopy)
	u.visible = false
	return u


static func _papers() -> Node3D:
	var p := MeshInstance3D.new()
	p.name = "Papers"
	var b := BoxMesh.new()
	b.size = Vector3(0.22, 0.3, 0.01)
	p.mesh = b
	p.material_override = _mat(Color(0.82, 0.8, 0.74), 0.9)
	p.position = Vector3(0.08, 0.05, 0.05)
	p.visible = false
	return p


# ------------------------------------------------------------------ stand-in
## A grey figure of the right size, used when the avatar files are missing.
static func _stand_in() -> Node3D:
	var root := Node3D.new()
	var body := MeshInstance3D.new()
	var cap := CapsuleMesh.new()
	cap.radius = 0.22
	cap.height = 1.5
	body.mesh = cap
	body.position.y = 0.75
	body.material_override = _mat(Color(0.35, 0.36, 0.38), 0.8)
	root.add_child(body)
	var head := MeshInstance3D.new()
	var s := SphereMesh.new()
	s.radius = 0.12
	s.height = 0.24
	head.mesh = s
	head.position.y = 1.62
	head.material_override = body.material_override
	root.add_child(head)
	return root
