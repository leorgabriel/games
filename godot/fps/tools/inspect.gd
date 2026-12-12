extends SceneTree
func _initialize() -> void:
	for f in ["ak74", "m4", "cheytac", "remington", "ct", "tr", "arms", "hands"]:
		var s: Node = load("res://assets/models/%s.glb" % f).instantiate()
		root.add_child(s)
		var aabb := AABB()
		var first := true
		for m in s.find_children("*", "MeshInstance3D", true, false):
			var a: AABB = m.global_transform * m.get_aabb()
			aabb = a if first else aabb.merge(a); first = false
		var anims := []
		for ap in s.find_children("*", "AnimationPlayer", true, false):
			anims.append_array(ap.get_animation_list())
		var skel := s.find_children("*", "Skeleton3D", true, false).size()
		print(f, " size=", aabb.size, " pos=", aabb.position, " skel=", skel, " anims=", anims)
	quit()
