class_name Audio
extends Node
## The sound: music that crossfades with what is happening, the weather, and
## the effects. Everything is in assets/audio (made by tools/make_audio.py);
## a missing file is silence, never an error, so the self-test runs anywhere.
##
##   music("theme" | "grief" | "calm" | "tension" | "alert" | "fail")
##   ambience(sky, rain)       rain, storm or a dry harbour night
##   sfx("takedown")           one-shots; step() for footsteps

const DIR := "res://assets/audio/"
const FADE := 1.6
const LOOPING := ["theme", "grief", "calm", "tension", "alert"]

var _music_a: AudioStreamPlayer
var _music_b: AudioStreamPlayer
var _amb: AudioStreamPlayer
var _sfx: Array[AudioStreamPlayer] = []
var _current := ""
var _music_level := 0.8
var _master := 1.0
var _cache := {}


func _ready() -> void:
	_music_a = _player(-8.0)
	_music_b = _player(-80.0)
	_amb = _player(-12.0)
	for i in 8:
		_sfx.append(_player(-6.0))


func _player(db: float) -> AudioStreamPlayer:
	var p := AudioStreamPlayer.new()
	p.volume_db = db
	add_child(p)
	return p


func _stream(file: String, loop: bool) -> AudioStream:
	var key := file + ("_loop" if loop else "")
	if _cache.has(key):
		return _cache[key]
	var path := DIR + file + ".ogg"
	var s: AudioStream = null
	if ResourceLoader.exists(path):
		s = load(path)
		if s is AudioStreamOggVorbis:
			s = s.duplicate()
			(s as AudioStreamOggVorbis).loop = loop
	_cache[key] = s
	return s


func set_levels(master: float, music_level: float) -> void:
	_master = master
	_music_level = music_level
	AudioServer.set_bus_volume_db(0, linear_to_db(maxf(master, 0.0001)))
	var active := _music_a if _music_a.playing else _music_b
	if active.playing:
		active.volume_db = _music_db()


func _music_db() -> float:
	return linear_to_db(maxf(_music_level, 0.0001)) - 6.0


## Crossfade to a cue. The same cue again does nothing, so callers need not
## remember what is playing.
func music(cue: String) -> void:
	if cue == _current:
		return
	_current = cue
	var stream := _stream("music_" + cue, cue in LOOPING)
	var out_p := _music_a if _music_a.playing else _music_b
	var in_p := _music_b if out_p == _music_a else _music_a
	if not is_inside_tree():
		return
	if out_p.playing:
		var t := create_tween()
		t.tween_property(out_p, "volume_db", -60.0, FADE)
		t.tween_callback(out_p.stop)
	if stream:
		in_p.stream = stream
		in_p.volume_db = -60.0
		in_p.play()
		var t2 := create_tween()
		t2.tween_property(in_p, "volume_db", _music_db(), FADE)


func ambience(sky: String, rain: float) -> void:
	var file := "amb_storm" if sky == "storm" else ("amb_rain" if rain > 0.05 else "amb_harbour")
	match sky:
		"sea_storm":
			file = "amb_sea"
		"warm_night", "dusk":
			file = "amb_town"
		"snow":
			file = "amb_mountain"
	var s := _stream(file, true)
	if s == null:
		_amb.stop()
		return
	if _amb.stream != s or not _amb.playing:
		_amb.stream = s
		_amb.play()


func stop_ambience() -> void:
	_amb.stop()


func sfx(name: String, db := 0.0) -> void:
	var s := _stream("sfx_" + name, false)
	if s == null:
		return
	for p in _sfx:
		if not p.playing:
			p.stream = s
			p.volume_db = -6.0 + db
			p.pitch_scale = randf_range(0.96, 1.04)
			p.play()
			return


func step(wet: bool, loud: float) -> void:
	sfx("step_wet" if wet else "step", linear_to_db(clampf(loud / 9.0, 0.05, 1.0)))
