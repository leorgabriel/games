## Granada em voo: quica nas paredes e no chão. HE explode com dano por distância,
## flash cega quem olha para ela, fumaça solta uma nuvem que bloqueia a visão por 18 s.
class_name Grenade
extends Node3D

const FUSE := {"he": 1.6, "flash": 1.5, "smoke": 1.4}
const HE_RADIUS := 7.0
const HE_DAMAGE := 98.0
const FLASH_RANGE := 30.0
const SMOKE_RADIUS := 3.8
const SMOKE_TIME := 18.0
const RADIUS := 0.06

var game: Node
var kind := "he"
var owner_actor: Actor
var vel := Vector3.ZERO
var born := 0.0
var done := false
var mesh: MeshInstance3D

func setup(g: Node, k: String, who: Actor, from: Vector3, v: Vector3) -> void:
	game = g; kind = k; owner_actor = who; vel = v
	born = game.now()
	position = from
	mesh = MeshInstance3D.new()
	var s := CapsuleMesh.new(); s.radius = 0.035; s.height = 0.11
	mesh.mesh = s
	var m := StandardMaterial3D.new()
	m.albedo_color = {"he": Color("#3d4a2a"), "flash": Color("#8a8f96"), "smoke": Color("#4d5a63")}[k]
	m.metallic = 0.4; m.roughness = 0.5
	mesh.material_override = m
	add_child(mesh)

func _physics_process(dt: float) -> void:
	if done: return
	vel.y -= 9.8 * dt
	var step := vel * dt
	var len := step.length()
	if len > 1e-5:
		var dir := step / len
		var hit := Combat.ray_map(position, dir, game.world.boxes, len + RADIUS)
		if hit.dist < len + RADIUS:
			position += dir * maxf(0.0, hit.dist - RADIUS)
			var n: Vector3 = hit.normal
			vel = vel.bounce(n) * 0.45
			if n.y > 0.7 and absf(vel.y) < 1.0:  # parou no chão: só rola
				vel.y = 0.0
				vel *= 0.8
			if vel.length() > 2.0: game.sound("knife", position, null, -14.0)
		else:
			position += step
	mesh.rotation += Vector3(7, 5, 0) * dt * minf(1.0, vel.length())
	if game.now() - born >= FUSE[kind]:
		_detonate()

func _detonate() -> void:
	print("[granada] ", kind, " de ", owner_actor.display_name if owner_actor else "?")
	done = true
	match kind:
		"he":
			Effects.explosion(game, position, 1.0)
			for a in game.actors:
				if not a.alive: continue
				var d: float = (a.body.pos + Vector3.UP * 0.9).distance_to(position)
				if d < HE_RADIUS and game.world.clear_line(position + Vector3.UP * 0.1, a.body.pos + Vector3.UP * 0.9):
					var dmg := HE_DAMAGE * (1.0 - d / HE_RADIUS)
					var to_armor := 0.0
					if a.armor > 0:
						to_armor = dmg * 0.5 * 0.5
						dmg *= 0.5
					a.take_damage(dmg, to_armor, owner_actor, "chest", "he")
		"flash":
			Effects.flash_burst(game, position)
			for a in game.actors:
				if not a.alive: continue
				var eye: Vector3 = a.eye()
				var d := eye.distance_to(position)
				if d > FLASH_RANGE or not game.world.clear_line(position, eye): continue
				if game.in_smoke(position, eye): continue
				var facing: float = a.aim_dir().dot((position - eye).normalized())
				var strength := clampf(1.0 - d / FLASH_RANGE, 0.2, 1.0) * clampf(0.35 + 0.65 * (facing + 0.3) / 1.3, 0.1, 1.0)
				a.blind(strength * 4.5)
		"smoke":
			game.add_smoke(position, SMOKE_RADIUS, SMOKE_TIME)
	queue_free()
