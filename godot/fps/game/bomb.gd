## A bomba: um TR leva, planta num local (A ou B) segurando E por 3 s, ela explode em 40 s.
## O CT desarma segurando E por 10 s (5 s com kit). Se o portador morre, ela cai no chão.
class_name Bomb
extends Node3D

const SITES := {"duna": [["A", Vector3(-16.5, 0, -17.1)], ["B", Vector3(22.0, 0, -1.1)]]}
const SITE_RADIUS := 3.5
const PLANT_TIME := 3.0
const DEFUSE_TIME := 10.0
const DEFUSE_KIT_TIME := 5.0
const FUSE := 40.0
const USE_RANGE := 1.6
const BLAST_RADIUS := 18.0
const BLAST_DAMAGE := 500.0

var game: Node
var sites := []            # [nome, posição]
var carrier: Actor = null
var ground_pos := Vector3.ZERO
var on_ground := false
var planted := false
var planted_site := ""
var plant_pos := Vector3.ZERO
var explode_at := 0.0
var defused := false
var exploded := false
var planting: Actor = null
var plant_progress := 0.0
var defusing: Actor = null
var defuse_progress := 0.0
var next_beep := 0.0

var model: MeshInstance3D
var light: OmniLight3D

func setup(g: Node, map_id: String) -> void:
	game = g
	sites = SITES.get(map_id, [])
	for s in sites:
		var lbl := Label3D.new()
		lbl.text = s[0]
		lbl.font_size = 220
		lbl.modulate = Color(1, 0.35, 0.25, 0.55)
		lbl.billboard = BaseMaterial3D.BILLBOARD_ENABLED
		lbl.no_depth_test = false
		lbl.position = s[1] + Vector3.UP * 3.2
		add_child(lbl)
		# círculo pintado no chão
		var dec := Decal.new()
		dec.size = Vector3(SITE_RADIUS * 2, 2, SITE_RADIUS * 2)
		dec.texture_albedo = _ring_texture()
		dec.position = s[1]
		dec.modulate = Color(1, 0.3, 0.2, 0.6)
		add_child(dec)
	model = MeshInstance3D.new()
	var box := BoxMesh.new(); box.size = Vector3(0.32, 0.12, 0.22)
	model.mesh = box
	var mat := StandardMaterial3D.new(); mat.albedo_color = Color("#3b3f2a"); mat.roughness = 0.7
	model.material_override = mat
	add_child(model)
	light = OmniLight3D.new()
	light.light_color = Color(1, 0.1, 0.05); light.omni_range = 2.0; light.light_energy = 0.0
	model.add_child(light)
	light.position = Vector3(0, 0.12, 0)

static func _ring_texture() -> ImageTexture:
	var n := 128
	var img := Image.create(n, n, false, Image.FORMAT_RGBA8)
	for y in n:
		for x in n:
			var r := Vector2(x - n / 2.0 + 0.5, y - n / 2.0 + 0.5).length() / (n / 2.0)
			var a := 0.0
			if r < 1.0 and r > 0.9: a = 1.0
			elif r <= 0.9: a = 0.12
			img.set_pixel(x, y, Color(1, 1, 1, a))
	return ImageTexture.create_from_image(img)

## Início do round: entrega a bomba a um TR vivo, ao acaso.
func reset(actors: Array) -> void:
	planted = false; defused = false; exploded = false; on_ground = false
	planting = null; defusing = null; plant_progress = 0; defuse_progress = 0
	planted_site = ""
	var trs := actors.filter(func(a): return a.team == "tr" and a.alive)
	carrier = trs[randi() % trs.size()] if not trs.is_empty() else null

func site_at(pos: Vector3) -> String:
	for s in sites:
		if Vector2(pos.x - s[1].x, pos.z - s[1].z).length() <= SITE_RADIUS: return s[0]
	return ""

func site_pos(name: String) -> Vector3:
	for s in sites:
		if s[0] == name: return s[1]
	return Vector3.ZERO

func time_left() -> float:
	return maxf(0.0, explode_at - game.now())

## Portador morreu: a bomba cai onde ele estava.
func drop(a: Actor) -> void:
	if a != carrier: return
	carrier = null
	on_ground = true
	ground_pos = a.body.pos

## Chamado a cada tick. using = quem está segurando E (dicionário actor -> bool).
func tick(dt: float, actors: Array, using: Dictionary) -> void:
	var t: float = game.now()
	# pegar a bomba do chão
	if on_ground and not planted:
		for a in actors:
			if a.alive and a.team == "tr" and Vector2(a.body.pos.x - ground_pos.x, a.body.pos.z - ground_pos.z).length() < 1.0:
				carrier = a; on_ground = false
				break
	# plantar
	if not planted and carrier and carrier.alive:
		var site := site_at(carrier.body.pos)
		if site != "" and using.get(carrier, false) and carrier.body.grounded and game.live():
			if planting != carrier:
				planting = carrier; plant_progress = 0.0
			plant_progress += dt
			if plant_progress >= PLANT_TIME:
				planted = true
				planted_site = site
				plant_pos = carrier.body.pos
				explode_at = t + FUSE
				next_beep = t
				carrier = null
				planting = null
				game.on_bomb_planted(planted_site)
		else:
			planting = null; plant_progress = 0.0
	# desarmar
	if planted and not defused and not exploded:
		var who: Actor = null
		for a in actors:
			if a.alive and a.team == "ct" and using.get(a, false) and a.eye().distance_to(plant_pos) < USE_RANGE + 0.6:
				who = a; break
		if who:
			if defusing != who:
				defusing = who; defuse_progress = 0.0
			defuse_progress += dt
			var need := DEFUSE_KIT_TIME if who.defuse_kit else DEFUSE_TIME
			if defuse_progress >= need:
				defused = true
				defusing = null
				game.on_bomb_defused(who)
		else:
			defusing = null; defuse_progress = 0.0
		if not defused and t >= explode_at:
			exploded = true
			_explode(actors)
		# bipe cada vez mais rápido
		if t >= next_beep and not defused:
			game.beep(plant_pos)
			var left := time_left()
			next_beep = t + clampf(left / 20.0, 0.12, 1.0)
			light.light_energy = 3.0
	light.light_energy = move_toward(light.light_energy, 0.0, dt * 12.0)
	_update_model()

func _explode(actors: Array) -> void:
	Effects.explosion(game, plant_pos + Vector3.UP * 0.5, 3.0)
	for a in actors:
		if not a.alive: continue
		var d: float = a.body.pos.distance_to(plant_pos)
		if d < BLAST_RADIUS:
			var dmg := BLAST_DAMAGE * pow(1.0 - d / BLAST_RADIUS, 2.0)
			a.take_damage(dmg, 0.0, null, "chest", "bomb")
	game.on_bomb_exploded()

func _update_model() -> void:
	model.visible = planted and not exploded or on_ground
	if planted: model.global_position = plant_pos + Vector3.UP * 0.06
	elif on_ground: model.global_position = ground_pos + Vector3.UP * 0.06

## Progresso (0..1) do que o ator está fazendo agora, para a barra na tela.
func progress_for(a: Actor) -> float:
	if planting == a: return plant_progress / PLANT_TIME
	if defusing == a: return defuse_progress / (DEFUSE_KIT_TIME if a.defuse_kit else DEFUSE_TIME)
	return -1.0
