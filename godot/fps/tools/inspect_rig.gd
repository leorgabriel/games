extends SceneTree
func _initialize() -> void:
	var s: Node = load("res://assets/models/ct.glb").instantiate()
	root.add_child(s)
	print("meta root: ", s.get_meta_list())
	for n in s.find_children("*", "", true, false):
		if n.get_meta_list().size() > 0: print("meta em ", n.name, ": ", n.get_meta_list(), " ", n.get_meta("extras") if n.has_meta("extras") else "")
	var sk: Skeleton3D = s.find_children("*", "Skeleton3D", true, false)[0]
	var names := []
	for i in sk.get_bone_count(): names.append(sk.get_bone_name(i))
	print("ossos: ", names)
	quit()
