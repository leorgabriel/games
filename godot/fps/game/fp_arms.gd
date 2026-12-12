## Mãos em primeira pessoa (porta de client/src/games/fps/armModel.ts e weaponModels.ts).
## A mão do cabo é o punho fechado avulso (hands.glb); a de apoio é o braço inteiro com
## esqueleto (arms.glb), levado ao guarda-mão por cinemática inversa de dois ossos.
class_name FpArms

## Agarres no espaço da arma: ponto, eixo do vão do punho e para onde a palma olha.
static func grip_at(y: float, z: float, lean := 0.3) -> Dictionary:
	return {"at": Vector3(0, y, z), "along": Vector3(0, -1, lean), "palm": Vector3(-0.9, -0.1, 0.35)}
static func foregrip_at(y: float, z: float) -> Dictionary:
	return {"at": Vector3(0, y, z), "along": Vector3(0, 0, 1), "palm": Vector3(0.12, 1, 0)}

static func view(id: String) -> Dictionary:
	match id:
		"ak47": return {"offset": Vector3(-0.02, 0.02, 0.1), "yaw": 0.05, "right": grip_at(-0.075, 0.02), "left": foregrip_at(0.019, -0.33)}
		"m4a1": return {"offset": Vector3(-0.02, 0.02, 0.08), "yaw": 0.05, "right": grip_at(-0.095, 0.02), "left": foregrip_at(0.0, -0.33)}
		"awp": return {"offset": Vector3(-0.02, 0.03, 0.12), "yaw": 0.05, "right": grip_at(-0.11, 0.025), "left": foregrip_at(-0.07, -0.49)}
		"shotgun": return {"offset": Vector3(-0.02, 0.02, 0.12), "yaw": 0.05, "right": grip_at(-0.035, -0.03, 0.45), "left": foregrip_at(-0.022, -0.34)}
		"pistol": return {"offset": Vector3(-0.07, 0.08, -0.04), "yaw": 0.08, "full_arm": true, "right": grip_at(-0.045, 0.0, 0.25)}
		"knife": return {"offset": Vector3(-0.035, 0.06, -0.02), "yaw": 0.34, "pitch": 0.5, "roll": -0.25, "full_arm": true,
			"right": {"at": Vector3(0, 0, 0.055), "along": Vector3(0, 0, 1), "palm": Vector3(-0.75, 0.66, 0)}}
		_:  # granadas: na mão direita, à frente
			return {"offset": Vector3(-0.04, 0.05, 0.06), "yaw": 0.2, "full_arm": true, "right": {"at": Vector3(0.0, -0.01, -0.03), "along": Vector3(0, -1, 0.2), "palm": Vector3(-0.9, 0, 0.3)}}

## Base ortonormal com primary no Y e secondary puxando o X.
static func frame(primary: Vector3, secondary: Vector3) -> Basis:
	var y := primary.normalized()
	var x := (secondary - y * secondary.dot(y)).normalized()
	return Basis(x, y, x.cross(y))

# medidas do punho fechado de hands.glb (weaponModels.ts)
const FIST_CHANNEL := Vector3(0.0282, 0, 0.0175)
const FIST_PALM := Vector3(0.867, 0, -0.498)
const HAND_SCALE := 0.86
const CHEST := Vector3(-0.2, -0.22, 0.45)   # onde o ombro estaria, no espaço do grupo da arma
const GLOVE := Color("#4a433c")
const SLEEVE := {"ct": Color("#5d6a7d"), "tr": Color("#6b5a3c")}

## O punho avulso agarrando 'g', no espaço da arma.
static func place_fist(g: Dictionary) -> Node3D:
	var hand: Node3D = load("res://assets/models/hands.glb").instantiate()
	_glove(hand)
	var rot := frame(g.along, g.palm) * frame(Vector3(0, -1, 0), FIST_PALM).transposed()
	var ch := rot * (FIST_CHANNEL * HAND_SCALE)
	hand.transform = Transform3D(rot * Basis.from_scale(Vector3.ONE * HAND_SCALE), g.at - ch)
	return hand

static func _glove(n: Node) -> void:
	for m in n.find_children("*", "MeshInstance3D", true, false):
		var mat := StandardMaterial3D.new()
		mat.albedo_color = GLOVE
		mat.roughness = 0.78
		m.material_override = mat

# ---------------- braço inteiro com IK ----------------

class Arm:
	var root: Node3D
	var scene: Node3D
	var skel: Skeleton3D
	var side := "left"
	var upper := -1
	var fore := -1
	var hand := -1
	var shoulder := -1
	var upper_len := 0.0
	var fore_len := 0.0
	var channel := Vector3.ZERO   # vão do punho no espaço do osso da mão
	var along := Vector3.ZERO
	var palm := Vector3.ZERO
	var ready := false

	func _w(i: int) -> Transform3D:
		return skel.global_transform * skel.get_bone_global_pose(i)

	func _set_world(i: int, xf: Transform3D) -> void:
		skel.set_bone_global_pose(i, skel.global_transform.affine_inverse() * xf)

	## Mede o braço (precisa estar na árvore).
	func measure() -> void:
		var spec: Dictionary = CharacterRig.rigs().arms.hands[side]
		hand = skel.find_bone(spec.bone)
		fore = skel.get_bone_parent(skel.get_bone_parent(hand))
		upper = skel.find_bone(("Right" if side == "right" else "Left") + "Arm")
		shoulder = skel.get_bone_parent(upper)
		if hand < 0 or fore < 0 or upper < 0: return
		upper_len = _w(upper).origin.distance_to(_w(fore).origin)
		fore_len = _w(fore).origin.distance_to(_w(hand).origin)
		var wh := _w(hand)
		var sb := scene.global_basis
		var ch_world := scene.global_transform * Vector3(spec.channel[0], spec.channel[1], spec.channel[2])
		channel = wh.affine_inverse() * ch_world
		var rot_inv := wh.basis.orthonormalized().inverse()
		along = (rot_inv * (sb.orthonormalized() * Vector3(spec.along[0], spec.along[1], spec.along[2]))).normalized()
		palm = (rot_inv * (sb.orthonormalized() * Vector3(spec.palm[0], spec.palm[1], spec.palm[2]))).normalized()
		ready = true

	func _aim(joint: int, child: int, goal: Vector3) -> void:
		var wj := _w(joint)
		var from := (_w(child).origin - wj.origin).normalized()
		var to := (goal - wj.origin).normalized()
		if from.dot(to) > 0.99999: return
		var q := Quaternion(from, to)
		_set_world(joint, Transform3D(Basis(q) * wj.basis, wj.origin))

	## Leva a mão ao agarre (no mundo). Devolve o quanto faltou para alcançar.
	func place(at: Vector3, g_along: Vector3, g_palm: Vector3) -> Vector3:
		var wh := _w(hand)
		var s := wh.basis.get_scale()
		var hand_rot := FpArms.frame(g_along, g_palm) * FpArms.frame(along, palm).transposed()
		var hand_at := at - hand_rot * (channel * s)
		var sh := _w(upper).origin
		var axis := hand_at - sh
		var reach := upper_len + fore_len
		var dist := clampf(axis.length(), 1e-4, reach)
		axis = axis.normalized()
		var along_axis := (dist * dist + upper_len * upper_len - fore_len * fore_len) / (2.0 * dist)
		var outward := sqrt(maxf(0.0, upper_len * upper_len - along_axis * along_axis))
		var pole: Vector3 = root.global_basis.orthonormalized() * (Vector3(0.55, -1, 0.15) if side == "right" else Vector3(-0.55, -1, 0.15))
		pole -= axis * pole.dot(axis)
		if pole.length_squared() < 1e-8: pole = Vector3(axis.y, -axis.x, 0)
		pole = pole.normalized()
		var elbow := sh + axis * along_axis + pole * outward
		_aim(upper, fore, elbow)
		_aim(fore, hand, hand_at)
		var nh := _w(hand)
		_set_world(hand, Transform3D(hand_rot.scaled_local(s), nh.origin))
		return hand_at - _w(hand).origin

	func shift(delta: Vector3) -> void:
		var ws := _w(shoulder)
		ws.origin += delta
		_set_world(shoulder, ws)

	func reach(at: Vector3, g_along: Vector3, g_palm: Vector3) -> void:
		for i in 3:
			var miss := place(at, g_along, g_palm)
			if miss.length_squared() < 1e-6: return
			shift(miss)
		place(at, g_along, g_palm)

## Braço de um lado só, com a manga do time. O outro lado fica escondido.
static func make_arm(team: String, side: String) -> Arm:
	var a := Arm.new()
	a.side = side
	a.root = Node3D.new()
	a.scene = load("res://assets/models/arms.glb").instantiate()
	a.root.add_child(a.scene)
	a.skel = a.scene.find_children("*", "Skeleton3D", true, false)[0]
	for m in a.scene.find_children("*", "MeshInstance3D", true, false):
		var parts := (m.name as String).split("__")
		if parts.size() > 2 and parts[2] != side: m.visible = false
		m.extra_cull_margin = 4.0
		for s in m.mesh.get_surface_count():
			var src = m.mesh.surface_get_material(s)
			var mat := StandardMaterial3D.new()
			var is_cloth := src is BaseMaterial3D and (("leeve" in (src as Resource).resource_name) or ("loth" in (src as Resource).resource_name) or ("hirt" in (src as Resource).resource_name))
			if is_cloth:
				mat.albedo_color = SLEEVE[team]
				mat.roughness = 0.9
			else:
				mat.albedo_color = GLOVE
				mat.roughness = 0.78
			m.set_surface_override_material(s, mat)
	return a
