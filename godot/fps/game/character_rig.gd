## Soldado em terceira pessoa com animação procedural (base: client/src/games/fps/characterModel.ts).
## O GLB tem esqueleto e nenhuma animação gravada: aqui cada osso principal é girado por quadro.
## Andar, correr, andar devagar, agachar, pular, pousar, recuo do tiro, tranco ao levar tiro,
## respiração parado e queda da morte saem todos do mesmo conjunto de juntas.
class_name CharacterRig
extends Node3D

const JOINTS := ["hips", "spine", "head", "armL", "armR", "legL", "legR", "shinL", "shinR", "handR"]
const HELD_BY := {"hips": "", "spine": "hips", "head": "spine", "armL": "spine", "armR": "spine",
	"legL": "hips", "legR": "hips", "shinL": "legL", "shinR": "legR", "handR": ""}
const BASE_STEP := 0.3          # meio passo (m) andando normal
const MAX_DROP := 0.05
const CROUCH_DROP := 0.42
const TEAM_COLOR := {"ct": Color("#4b8ff0"), "tr": Color("#f08a2c")}

var skel: Skeleton3D
var idx := {}
var rest_world := {}     # giro de repouso de cada junta, no espaço do boneco
var from_parent := {}    # inverso do giro de repouso do pai, no espaço do boneco
var turn := {}
var hip_at := Vector3.ZERO
var hip_down := Vector3.DOWN
var hip := 0.9
var thigh := 0.45
var shin := 0.45
var hand_node: Node3D
var ok := false

static var _rigs: Dictionary

static func rigs() -> Dictionary:
	if _rigs.is_empty():
		_rigs = JSON.parse_string(FileAccess.get_file_as_string("res://data/rigs.json"))
	return _rigs

## Meio passo conforme a velocidade: devagar é passo curto, correndo é passada longa.
static func step_len(speed: float) -> float:
	return BASE_STEP * clampf(0.55 + speed / 9.0, 0.6, 1.3)

## Quanto a fase da passada avança por metro andado. A cena integra isto com a distância
## percorrida: assim o pé plantado não escorrega em nenhuma velocidade.
static func stride_rate(speed: float) -> float:
	return (PI / 2.0) / step_len(speed)

func setup(team: String) -> void:
	var scene: Node3D = load("res://assets/models/%s.glb" % team).instantiate()
	add_child(scene)
	var sks := scene.find_children("*", "Skeleton3D", true, false)
	if sks.is_empty(): return
	skel = sks[0]
	var tint := Color.WHITE.lerp(TEAM_COLOR[team], 0.35)
	for m in scene.find_children("*", "MeshInstance3D", true, false):
		m.extra_cull_margin = 2.0
		var n := (m.name as String).to_lower()
		if "cloth" in n or "shirt" in n or "pant" in n or "uniform" in n or "outfit" in n:
			for s in m.mesh.get_surface_count():
				var mat = m.mesh.surface_get_material(s)
				if mat is BaseMaterial3D:
					var c: BaseMaterial3D = mat.duplicate()
					c.albedo_color = c.albedo_color * tint
					m.set_surface_override_material(s, c)
	var joints: Dictionary = rigs().get(team, {}).get("joints", {})
	for j in JOINTS:
		var i := skel.find_bone(joints.get(j, ""))
		if i < 0:
			push_warning("osso %s não encontrado no modelo %s" % [j, team])
			return
		idx[j] = i
	# do espaço do esqueleto para o espaço deste nó (o boneco): o GLB costuma ter escala e giro
	var k := Transform3D()
	var node: Node = skel
	while node != self and node != null:
		if node is Node3D: k = (node as Node3D).transform * k
		node = node.get_parent()
	var k_rot := k.basis.get_rotation_quaternion()
	var world := func(i: int) -> Transform3D: return k * skel.get_bone_global_rest(i)
	for j in JOINTS:
		var i: int = idx[j]
		rest_world[j] = k_rot * skel.get_bone_global_rest(i).basis.get_rotation_quaternion()
		var p := skel.get_bone_parent(i)
		var parent_rot := k_rot * (skel.get_bone_global_rest(p).basis.get_rotation_quaternion() if p >= 0 else Quaternion.IDENTITY)
		from_parent[j] = parent_rot.inverse()
		turn[j] = Quaternion.IDENTITY
	var hip_pos: Vector3 = ((world.call(idx.legL) as Transform3D).origin + (world.call(idx.legR) as Transform3D).origin) * 0.5
	var knee: Vector3 = ((world.call(idx.shinL) as Transform3D).origin + (world.call(idx.shinR) as Transform3D).origin) * 0.5
	hip = hip_pos.y; thigh = hip_pos.y - knee.y; shin = knee.y
	hip_at = skel.get_bone_pose_position(idx.hips)
	var hp := skel.get_bone_parent(idx.hips)
	var parent_xf: Transform3D = world.call(hp) if hp >= 0 else k
	hip_down = parent_xf.basis.inverse() * Vector3.DOWN
	var attach := BoneAttachment3D.new()
	skel.add_child(attach)
	attach.bone_name = skel.get_bone_name(idx.handR)
	hand_node = Node3D.new()
	attach.add_child(hand_node)
	ok = true

func _aim(j: String, pitch: float, yaw := 0.0, roll := 0.0) -> void:
	var wanted := Quaternion.from_euler(Vector3(pitch, yaw, roll))
	turn[j] = wanted
	var q: Quaternion = from_parent[j]
	var holder: String = HELD_BY[j]
	if holder != "": q = q * (turn[holder] as Quaternion).inverse()
	q = q * wanted * rest_world[j]
	skel.set_bone_pose_rotation(idx[j], q.normalized())

## Onde o pé está no ciclo: x = para a frente (negativo, o boneco olha para -Z), y = altura.
static func _foot(phase: float, step: float, lift: float) -> Vector2:
	var u := fposmod(phase, TAU)
	if u < PI:
		return Vector2(step * (2.0 * u / PI - 1.0), 0.0)
	var t := (u - PI) / PI
	return Vector2(step * (1.0 - 2.0 * t), lift * sin(PI * t))

## Ângulos de coxa e canela para o pé cair em (foot_y, foot_z) a partir do quadril.
func _solve(hip_y: float, foot_y: float, foot_z: float) -> Vector2:
	var dy := foot_y - hip_y
	var dist := clampf(Vector2(dy, foot_z).length(), 1e-4, thigh + shin)
	var line := atan2(-foot_z, -dy)
	var at_hip := acos(clampf((dist * dist + thigh * thigh - shin * shin) / (2 * dist * thigh), -1, 1))
	var at_foot := acos(clampf((dist * dist + shin * shin - thigh * thigh) / (2 * dist * shin), -1, 1))
	return Vector2(line + at_hip, -(at_hip + at_foot))

## p: speed, stride, crouch (0..1), pitch, airborne, kick (0..1), buckle (0..1),
##    flinch (Vector3: pitch, roll, head), land (0..1), reload (0..1), time
func pose(p: Dictionary) -> void:
	if not ok: return
	var speed: float = p.speed
	var gait := clampf(speed / 1.4, 0, 1)
	var run := clampf((speed - 3.6) / 2.6, 0, 1)      # 0 andando, 1 correndo
	var crouch := clampf(p.crouch, 0, 1)
	var buckle: float = p.get("buckle", 0.0)
	var flinch: Vector3 = p.get("flinch", Vector3.ZERO)
	var land: float = p.get("land", 0.0)
	var t: float = p.get("time", 0.0)
	var step := step_len(speed)
	var lift := 0.1 + 0.1 * run
	var drop := 0.0
	var ll: Vector2
	var lr: Vector2
	if buckle > 0:
		drop = buckle * 0.42
		ll = _solve(hip - drop, 0, -0.08); lr = _solve(hip - drop, 0, 0.06)
	elif p.airborne:
		ll = Vector2(0.65, -1.0); lr = Vector2(0.25, -1.25)
	else:
		var fl := _foot(p.stride, step, lift) * gait
		var fr := _foot(p.stride + PI, step, lift) * gait
		var reach := thigh + shin
		var need := func(f: Vector2) -> float: return hip - sqrt(maxf(0.01, reach * reach - f.x * f.x)) - f.y
		drop = minf(MAX_DROP + 0.04 * run, maxf(0.0, maxf(need.call(fl), need.call(fr))))
		if crouch > 0:
			drop = maxf(drop, crouch * CROUCH_DROP)
			fl.x += crouch * 0.18; fr.x -= crouch * 0.2
		drop += land * 0.16    # pouso: os joelhos cedem
		ll = _solve(hip - drop, fl.y, fl.x); lr = _solve(hip - drop, fr.y, fr.x)
	skel.set_bone_pose_position(idx.hips, hip_at + hip_down * drop)
	var swing := 0.0 if p.airborne else sin(p.stride) * gait
	var breathe := sin(t * 1.7) * 0.012 * (1.0 - gait)
	var lean: float = crouch * 0.42 - p.kick * 0.05 + (0.0 if p.airborne else 0.05 * gait + 0.16 * run) \
		+ buckle * 0.35 + flinch.x + land * 0.15 + breathe
	_aim("hips", 0, swing * 0.06 * (1.0 + run))
	_aim("spine", lean, -swing * (0.09 + 0.08 * run), flinch.y + swing * 0.03 * run)
	_aim("head", clampf(p.pitch * 0.75, -0.7, 0.7) + flinch.x * 0.8 + flinch.z - lean * 0.4, 0, flinch.y * 1.2)
	# braços: miram com o tronco; correndo, a arma desce (pronto-baixo); recarga abaixa e vira
	var reload: float = p.get("reload", 0.0)
	var arms: float = lean + clampf(p.pitch * 0.6, -0.5, 0.6) - p.kick * 0.16 + swing * (0.1 + 0.1 * run) \
		+ run * 0.35 + reload * 0.45
	_aim("armL", arms, reload * 0.3)
	_aim("armR", arms, -reload * 0.15)
	_aim("legL", ll.x); _aim("legR", lr.x)
	_aim("shinL", ll.x + ll.y); _aim("shinR", lr.x + lr.y)
