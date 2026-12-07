class_name Scroller
extends Node3D
## Scenery going past a moving vehicle: every child slides along -Z at
## `speed` and comes back round at the far end of `span`. Used for what is
## seen from a train window.

@export var speed := 18.0
@export var span := 90.0


func _process(delta: float) -> void:
	for child in get_children():
		if child is Node3D:
			var n := child as Node3D
			n.position.z -= speed * delta
			if n.position.z < -span * 0.5:
				n.position.z += span
