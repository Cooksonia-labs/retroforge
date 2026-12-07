extends SceneTree
## Renders stills of a story's cutscenes without playing the game:
##   godot --path . --script res://tools/cutscene_probe.gd -- <story.json> <slot> <out dir> [beat stride]
## slot: prologue, epilogue, or m03-intro / m08-outro.
var cs: Cutscene
var out := ""
var stride := 3
var frames := 0
var shots := 0
var waiting := 0

func _init() -> void:
	var args := OS.get_cmdline_user_args()
	var story: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(args[0]))
	var slot: String = args[1]
	out = args[2]
	if args.size() > 3:
		stride = int(args[3])
	DirAccess.make_dir_recursive_absolute(out)
	var scenes: Array = []
	if slot == "prologue" or slot == "epilogue":
		scenes = story[slot]
	else:
		var n := int(slot.substr(1, 2))
		scenes = story["missions"][n - 1]["cutscenes"][slot.substr(4)]
	cs = Cutscene.new()
	for key in ["protagonist", "handler", "antagonist"]:
		cs.people[story[key]["name"]] = story[key]
	for c in story.get("cast", []):
		cs.people[c["name"]] = c
	cs.protagonist = story["protagonist"]["name"]
	root.add_child.call_deferred(cs)
	cs.ready.connect(func(): cs.play(scenes))
	cs.finished.connect(func(): quit())

func _process(_d: float) -> bool:
	if cs == null or not cs.is_inside_tree() or not cs.playing():
		return false
	frames += 1
	# hold each beat for a few frames (TAA, fog), save one in `stride`, move on
	waiting += 1
	if waiting >= 14:
		waiting = 0
		if cs.played_beats % stride == 1 or stride == 1:
			root.get_texture().get_image().save_png(out.path_join("%03d.png" % cs.played_beats))
			print("shot ", cs.played_beats)
		cs._next_beat()
	return false
