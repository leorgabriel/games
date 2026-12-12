## Partida local: você + 4 bots contra 5 bots. Rounds por eliminação ou tempo, economia,
## loja (B), placar (Tab). Também cuida do tiro no mundo, efeitos e sons.
extends Node

const MAP_ID := "duna"
const TEAM_SIZE := 5
const FREEZE := 5.0
const ROUND_TIME := 115.0
const BUY_TIME := 20.0
const AFTER := 5.0
const WIN_ROUNDS := 13

var world: World
var actors: Array = []
var player: Actor
var controller: PlayerController
var hud: Hud
var bots: Array = []

var score := {"ct": 0, "tr": 0}
var round_num := 0
var phase := "freeze"     # freeze, live, after, over
var phase_end := 0.0
var round_start := 0.0
var loss_streak := {"ct": 0, "tr": 0}
var sounds := {}
var prof := {}
var pause: PauseMenu
var bomb: Bomb
var smokes := []          # {pos, radius, until, node}
var beep_stream: AudioStreamWAV
var step_streams: Array = []
var land_stream: AudioStreamWAV
var tr_target := "A"      # local que os TR vão atacar neste round

const BOT_NAMES := ["Tatu", "Gralha", "Jaguar", "Lontra", "Capivara", "Sucuri", "Quati", "Arara", "Tamanduá"]

## Relógio do jogo: para quando pausado (tudo que mede tempo usa este).
## Soma o tempo do quadro e o da física separados e fica com o maior, para não contar em dobro.
var _t_frame := 0.0
var _t_phys := 0.0

func now() -> float:
	return 100.0 + maxf(_t_frame, _t_phys)


func _ready() -> void:
	randomize()
	process_priority = -100
	process_physics_priority = -100  # relógio anda antes de todo mundo
	world = World.new()
	add_child(world)
	world.build(MAP_ID)
	for s in ["reload", "knife", "bolt", "pump", "shot-ak47", "shot-m4a1", "shot-awp", "shot-shotgun", "headshot"]:
		var path := "res://assets/sounds/%s.%s" % [s, "wav" if s == "headshot" else "mp3"]
		sounds[s] = load(path)

	beep_stream = _tone(1900.0, 0.09)
	for i in 4: step_streams.append(_step_sound(i))
	land_stream = _step_sound(9, 0.16, 1.6)
	bomb = Bomb.new()
	add_child(bomb)
	bomb.setup(self, MAP_ID)
	var my_team: String = Settings.team
	if OS.get_environment("FPS_TEAM") in ["ct", "tr"]: my_team = OS.get_environment("FPS_TEAM")
	if my_team not in ["ct", "tr"]: my_team = ["ct", "tr"].pick_random()
	player = Actor.new()
	player.setup(self, "Você", my_team, false)
	_add_actor(player)
	controller = PlayerController.new()
	add_child(controller)
	controller.setup(self, player)
	var names := BOT_NAMES.duplicate(); names.shuffle()
	for i in TEAM_SIZE * 2 - 1:
		var a := Actor.new()
		var team := player.team if i < TEAM_SIZE - 1 else ("tr" if player.team == "ct" else "ct")
		a.setup(self, names[i % names.size()], team, true)
		_add_actor(a)
		var brain := Bot.new()
		a.add_child(brain)
		brain.setup(self, a)
		bots.append(brain)
	hud = Hud.new()
	add_child(hud)
	hud.setup(self)
	pause = PauseMenu.new()
	add_child(pause)
	pause.setup(self)
	_new_round()
	if OS.has_environment("FPS_TEST_POSE"): _test_pose_setup()
	if OS.has_environment("FPS_SHOT"): _auto_shot()
	if OS.has_environment("FPS_BENCH"): _bench()
	if OS.has_environment("FPS_TEST_NADES"):  # teste visual: fumaça e HE na sua frente
		await get_tree().create_timer(1.0).timeout
		var f := player.aim_dir(); f.y = 0; f = f.normalized()
		var wall := Combat.ray_map(player.eye(), f, world.boxes, 12.0)
		add_smoke(player.body.pos + f * clampf(wall.dist - 2.5, 3.0, 9.0), Grenade.SMOKE_RADIUS, Grenade.SMOKE_TIME)
		await get_tree().create_timer(1.2).timeout
		Effects.explosion(self, player.body.pos + f * clampf(wall.dist - 1.0, 2.0, 5.0), 1.0)

## Benchmark: mede fps, tempo de quadro, de script e draw calls por N segundos e sai.
func _bench() -> void:
	var secs := int(OS.get_environment("FPS_BENCH"))
	await get_tree().create_timer(3.0).timeout
	var fps := []
	var proc := 0.0
	var phys := 0.0
	var draws := 0.0
	var objs := 0.0
	var worst := 0.0
	for i in secs * 4:
		await get_tree().create_timer(0.25).timeout
		fps.append(Engine.get_frames_per_second())
		proc += Performance.get_monitor(Performance.TIME_PROCESS)
		phys += Performance.get_monitor(Performance.TIME_PHYSICS_PROCESS)
		draws += Performance.get_monitor(Performance.RENDER_TOTAL_DRAW_CALLS_IN_FRAME)
		objs += Performance.get_monitor(Performance.RENDER_TOTAL_OBJECTS_IN_FRAME)
	var n := float(fps.size())
	fps.sort()
	print("[bench] fps médio %.0f  pior 1%% %.0f  process %.2f ms  physics %.2f ms  draw calls %.0f  objetos %.0f  nós %d" % [
		fps.reduce(func(a, b): return a + b) / n, fps[0], proc / n * 1000.0, phys / n * 1000.0, draws / n, objs / n,
		Performance.get_monitor(Performance.OBJECT_NODE_COUNT)])
	print("[bench] GPU: ", RenderingServer.get_video_adapter_name())
	var fr: float = prof.get("frames", 1.0)
	for k in prof: if k != "frames": print("[prof] %s %.2f ms/quadro" % [k, prof[k] / fr / 1000.0])
	get_tree().quit()

## Teste: salva um print da tela depois de FPS_SHOT_DELAY segundos e fecha o jogo.
func _auto_shot() -> void:
	var delay := float(OS.get_environment("FPS_SHOT_DELAY")) if OS.has_environment("FPS_SHOT_DELAY") else 5.0
	await get_tree().create_timer(delay).timeout
	if OS.has_environment("FPS_SHOT_PAUSE"):
		pause.open()
		await get_tree().create_timer(0.5, true).timeout
	await RenderingServer.frame_post_draw
	get_viewport().get_texture().get_image().save_png(OS.get_environment("FPS_SHOT"))
	get_tree().quit()

# ---------------- vitrine de animações (FPS_TEST_POSE=1) ----------------
var _pose_actors := []
const _POSE_SPEEDS := [0.0, 1.6, 3.3, 6.35, 2.1]

func _test_pose_setup() -> void:
	phase = "freeze"; phase_end = now() + 9999
	# corredor aberto entre os waypoints (14.9, 2.2) e (7.7, 2.2)
	player.body.pos = Vector3(16.5, 0, 2.2)
	player.yaw = PI / 2.0  # olhando para -X
	player.pitch = -0.08
	var f := Vector3(-1, 0, 0)
	var side := f.cross(Vector3.UP)
	var i := 0
	for b in bots:
		if i >= 5: break
		b.set_physics_process(false)
		var a: Actor = b.me
		a.body.pos = player.body.pos + f * (3.5 + i * 1.6) + side * (0.7 if i % 2 == 0 else -0.7)
		a.yaw = atan2(-side.x, -side.z)  # de perfil para a câmera
		a.body.crouched = i == 4
		a.duck = 1.0 if i == 4 else 0.0
		_pose_actors.append(a)
		i += 1
	for b in bots.slice(5): b.me.visible = false; b.set_physics_process(false); b.me.body.pos = Vector3(0, -50, 0)

func _test_pose_tick() -> void:
	for k in _pose_actors.size():
		var a: Actor = _pose_actors[k]
		var v: float = _POSE_SPEEDS[k]
		a.body.vel = Vector3(-sin(a.yaw), 0, -cos(a.yaw)) * v
		a.body.grounded = true

func _add_actor(a: Actor) -> void:
	add_child(a)
	actors.append(a)
	a.fired.connect(_on_fired)
	a.died.connect(_on_died)
	a.hurt.connect(_on_hurt)

# ---------------- rounds ----------------

func _new_round() -> void:
	round_num += 1
	phase = "freeze"
	phase_end = now() + FREEZE
	for sm in smokes:
		if is_instance_valid(sm.node): sm.node.queue_free()
	smokes.clear()
	for g in get_children():
		if g is Grenade: g.queue_free()
	for team in ["ct", "tr"]:
		var spots := _team_spawns(team)
		var i := 0
		for a in actors:
			if a.team != team: continue
			var s: Dictionary = spots[i % spots.size()]
			i += 1
			if not a.alive:  # morto perde o que tinha
				a.slots.primary = ""
				a.grenades = {"he": 0, "flash": 0, "smoke": 0}
				a.defuse_kit = false
			# nasce olhando para o centro do mapa (o yaw salvo era do mapa original)
			a.spawn(Vector3(s.x, s.get("y", 0.0), s.z), atan2(s.x, s.z))
			if OS.has_environment("FPS_RICH"): a.money = 16000
			if a.is_bot: _bot_buy(a)
			elif OS.has_environment("FPS_WEAPON") and a.slots.primary == "": a.give(OS.get_environment("FPS_WEAPON"))
	bomb.reset(actors)
	tr_target = ["A", "B"][randi() % 2]
	for b in bots: b.new_round()
	if player.team == "tr" and bomb.carrier == player: hud.message("Round %d — você está com a bomba (E no local A ou B)" % round_num, 3.0)
	else: hud.message("Round %d" % round_num, 2.0)

## Os spawns da equipe no canto dela do mapa (TR a noroeste, CT a sudeste), com folga para 5.
func _team_spawns(team: String) -> Array:
	var all := world.spawns(team)
	var corner: Dictionary = all[0]
	var near := all.filter(func(s): return Vector2(s.x - corner.x, s.z - corner.z).length() < 9.0)
	var out := near.duplicate()
	var k := 0
	while out.size() < TEAM_SIZE:
		var base: Dictionary = near[k % near.size()]
		var off := Vector2(1.2, 0).rotated(k * 2.1)
		var cand := {"x": base.x + off.x, "z": base.z + off.y, "yaw": base.yaw, "y": base.get("y", 0.0)}
		if not Movement.blocked_at(Vector3(cand.x, cand.y, cand.z), Data.physics.standingHeight, world.boxes): out.append(cand)
		k += 1
		if k > 40: out.append(base)
	out.shuffle()
	return out

func _bot_buy(a: Actor) -> void:
	if a.slots.primary == "":
		var options := ["ak47", "m4a1"] if a.money >= 3100 else (["shotgun"] if a.money >= 1200 else [])
		if a.money >= 4750 and randf() < 0.2: options = ["awp"]
		if not options.is_empty():
			buy(a, options[randi() % options.size()])
	if a.armor < 100 and a.money >= 1000: buy(a, "kevlar_helmet")
	elif a.armor < 100 and a.money >= 650: buy(a, "kevlar")
	if a.team == "ct" and a.money >= 400 and randf() < 0.6: buy(a, "kit")
	for g in ["smoke", "he", "flash"]:
		if a.money >= 300 and randf() < 0.55: buy(a, g)

func can_buy(a: Actor) -> bool:
	return a.alive and (phase == "freeze" or (phase == "live" and now() - round_start < BUY_TIME))

## Compra: arma (id), granada (he/flash/smoke), "kit", "kevlar" (650) ou "kevlar_helmet" (1000).
func buy(a: Actor, item: String) -> bool:
	var price: int = {"kevlar": 650, "kevlar_helmet": 1000}.get(item, Combat.PRICES.get(item, 0))
	if price == 0 or a.money < price: return false
	if item in Actor.GRENADES:
		if a.grenades[item] >= Actor.GRENADE_MAX[item]: return false
		a.grenades[item] += 1
	elif item == "kit":
		if a.team != "ct" or a.defuse_kit: return false
		a.defuse_kit = true
	elif item.begins_with("kevlar"):
		if a.armor >= 100 and (a.helmet or item == "kevlar"): return false
		a.armor = 100
		if item == "kevlar_helmet": a.helmet = true
	else:
		if a.slots.primary == item: return false
		a.give(item)
	a.money -= price
	return true

func _process(_delta: float) -> void:
	_t_frame += _delta
	var t := now()
	match phase:
		"freeze":
			if t >= phase_end:
				phase = "live"; round_start = t; phase_end = t + ROUND_TIME
		"live":
			var alive := {"ct": 0, "tr": 0}
			for a in actors:
				if a.alive: alive[a.team] += 1
			if alive.ct == 0: _end_round("tr", "Terroristas venceram")
			elif alive.tr == 0 and not bomb.planted: _end_round("ct", "Contraterroristas venceram")
			elif t >= phase_end and not bomb.planted: _end_round("ct", "Tempo esgotado: CT vence")
		"after":
			if t >= phase_end:
				if score.ct >= WIN_ROUNDS or score.tr >= WIN_ROUNDS:
					phase = "over"
					hud.message("%s venceu a partida! (Enter recomeça)" % ("CT" if score.ct > score.tr else "TR"), 999)
				else:
					_new_round()
	if not _pose_actors.is_empty(): _test_pose_tick()
	var t0 := Time.get_ticks_usec()
	for a in actors: a.update_visual(_delta)
	prof["visual"] = prof.get("visual", 0.0) + (Time.get_ticks_usec() - t0)
	prof["frames"] = prof.get("frames", 0.0) + 1
	var now_t := now()
	smokes = smokes.filter(func(sm): return sm.until > now_t)

func _physics_process(dt: float) -> void:
	_t_phys += dt
	var using := {}
	for a in actors: using[a] = a.alive and a.using
	if phase == "live" or (phase == "after" and bomb.planted and not bomb.defused and not bomb.exploded):
		bomb.tick(dt, actors, using)

# ---------------- bomba ----------------

func on_bomb_planted(site: String) -> void:
	phase_end = bomb.explode_at
	hud.message("Bomba plantada no %s!" % site, 3.0)
	print("[bomba] plantada no ", site)

func on_bomb_defused(who: Actor) -> void:
	if phase != "live": return
	who.money = mini(16000, who.money + 300)
	print("[bomba] desarmada por ", who.display_name)
	_end_round("ct", "Bomba desarmada: CT vence")

func on_bomb_exploded() -> void:
	print("[bomba] explodiu")
	if phase == "live": _end_round("tr", "A bomba explodiu: TR vence")

func beep(at: Vector3) -> void:
	var p := AudioStreamPlayer3D.new()
	p.stream = beep_stream
	p.volume_db = -2.0
	p.unit_size = 6.0
	p.max_distance = 60.0
	add_child(p); p.global_position = at; p.play()
	p.finished.connect(p.queue_free)

## Pisada sintetizada: estalo curto de ruído filtrado (areia/pedra) com um baque grave.
static func _step_sound(seed: int, secs := 0.11, weight := 1.0) -> AudioStreamWAV:
	var rate := 22050
	var n := int(rate * secs)
	var rng := RandomNumberGenerator.new(); rng.seed = 1234 + seed
	var data := PackedByteArray(); data.resize(n * 2)
	var lp := 0.0
	var lp2 := 0.0
	var cut := 0.18 + rng.randf() * 0.1
	for i in n:
		var t := float(i) / rate
		var env := exp(-t * (38.0 / weight)) * minf(1.0, t * 900.0)
		var noise := rng.randf_range(-1, 1)
		lp += (noise - lp) * cut            # chiado da areia
		lp2 += (lp - lp2) * 0.05            # baque grave
		var thump := sin(TAU * (70.0 + seed * 7.0) * t) * exp(-t * 45.0)
		var v := (lp * 0.9 + lp2 * 2.5 + thump * 0.5 * weight) * env
		data.encode_s16(i * 2, int(clampf(v, -1, 1) * 14000.0))
	var w := AudioStreamWAV.new()
	w.format = AudioStreamWAV.FORMAT_16_BITS
	w.mix_rate = rate
	w.data = data
	return w

## Passo de alguém. Os seus soam baixinho; os dos outros em 3D, para dar para ouvir de longe.
func footstep(a: Actor, landing := false) -> void:
	var stream: AudioStreamWAV = land_stream if landing else step_streams[randi() % step_streams.size()]
	if a == player:
		var p := AudioStreamPlayer.new()
		p.stream = stream; p.volume_db = -16.0 if not landing else -10.0
		p.pitch_scale = randf_range(0.9, 1.1)
		add_child(p); p.play(); p.finished.connect(p.queue_free)
	else:
		var p := AudioStreamPlayer3D.new()
		p.stream = stream; p.volume_db = 2.0 if not landing else 5.0
		p.pitch_scale = randf_range(0.9, 1.1)
		p.unit_size = 5.0; p.max_distance = 45.0
		add_child(p); p.global_position = a.body.pos + Vector3.UP * 0.1; p.play()
		p.finished.connect(p.queue_free)

static func _tone(freq: float, secs: float) -> AudioStreamWAV:
	var rate := 22050
	var n := int(rate * secs)
	var data := PackedByteArray()
	data.resize(n * 2)
	for i in n:
		var env := minf(1.0, (n - i) / (rate * 0.02))
		var v := int(sin(TAU * freq * i / rate) * 9000.0 * env)
		data.encode_s16(i * 2, v)
	var w := AudioStreamWAV.new()
	w.format = AudioStreamWAV.FORMAT_16_BITS
	w.mix_rate = rate
	w.data = data
	return w

# ---------------- fumaça ----------------

func add_smoke(at: Vector3, radius: float, secs: float) -> void:
	var node := Effects.smoke_puffs(self, at + Vector3.UP * 0.2, radius, secs, Color(0.78, 0.78, 0.76, 0.85), 34)
	# a fumaça bloqueia a visão só depois de abrir (≈1 s)
	smokes.append({"pos": at + Vector3.UP * 1.2, "radius": radius * 0.85, "from": now() + 0.8, "until": now() + secs - 1.0, "node": node})

## O segmento a-b passa por dentro de alguma fumaça?
func in_smoke(a: Vector3, b: Vector3) -> bool:
	var t := now()
	for sm in smokes:
		if t < sm.from: continue
		var c: Vector3 = sm.pos
		var d := b - a
		var len2 := d.length_squared()
		var u := 0.0 if len2 < 1e-6 else clampf((c - a).dot(d) / len2, 0.0, 1.0)
		if (a + d * u).distance_to(c) < sm.radius: return true
	return false

func _end_round(winner: String, text: String) -> void:
	phase = "after"
	phase_end = now() + AFTER
	score[winner] += 1
	var loser := "tr" if winner == "ct" else "ct"
	loss_streak[winner] = 0
	loss_streak[loser] = mini(loss_streak[loser] + 1, 4)
	for a in actors:
		var gain: int = 3250 if a.team == winner else 1400 + 500 * (loss_streak[loser] - 1)
		a.money = mini(16000, a.money + gain)
	hud.message(text, AFTER)
	print("[round] ", round_num, " ", text, " placar ", score)

func restart() -> void:
	score = {"ct": 0, "tr": 0}
	round_num = 0
	for a in actors:
		a.money = 800; a.kills = 0; a.deaths = 0; a.armor = 0; a.helmet = false
		a.slots.primary = ""; a.alive = false
	_new_round()

func live() -> bool:
	return phase == "live"

func frozen() -> bool:
	return phase == "freeze" or phase == "over"

# ---------------- tiro e efeitos ----------------

## Traça um tiro. Acerta o primeiro entre parede e jogador. Devolve o ponto final.
func trace_shot(shooter: Actor, origin: Vector3, dir: Vector3, max_d: float, weapon: String) -> Vector3:
	var wall := Combat.ray_map(origin, dir, world.boxes, max_d)
	var limit: float = minf(wall.dist, max_d)
	var victim: Actor = null
	var region := ""
	for a in actors:
		if a == shooter or not a.alive: continue
		var h := Combat.ray_player(origin, dir, a.body.pos, a.yaw, a.body.crouched, limit)
		if not h.is_empty() and h.dist < limit:
			limit = h.dist; victim = a; region = h.region
	var end := origin + dir * limit
	if victim:
		Effects.blood(self, end, -dir, region == "head")
		if victim.team != shooter.team:
			var d := Combat.damage(weapon, region, limit, victim.armor, victim.helmet)
			victim.take_damage(d.health, d.armor, shooter, region, weapon)
			if shooter == player: hud.hitmarker(region == "head", not victim.alive)
	elif wall.dist < INF and wall.dist <= max_d:
		Effects.impact(self, end, wall.normal, wall.get("material", "stone"))
	return end

func _on_fired(a: Actor, origin: Vector3, ends: Array) -> void:
	var key := "shot-ak47"
	match a.current:
		"m4a1": key = "shot-m4a1"
		"awp": key = "shot-awp"
		"shotgun": key = "shot-shotgun"
		"pistol": key = "shot-m4a1"
	sound(key, a.body.pos, a, 0.0 if a.current != "pistol" else 4.0)
	var w := Combat.weapon(a.current)
	if w.get("action", "") == "bolt": _later_sound("bolt", a, 0.35)
	elif w.get("action", "") == "pump": _later_sound("pump", a, 0.3)
	var muzzle := origin + a.aim_dir() * 0.6 + Vector3.DOWN * 0.12
	if a == player: muzzle = controller.muzzle_position()
	Effects.flash(self, muzzle)
	for e in ends:
		if randf() < 0.5 or a != player: Effects.tracer(self, muzzle, e)

func _later_sound(key: String, a: Actor, delay: float) -> void:
	await get_tree().create_timer(delay).timeout
	sound(key, a.body.pos, a)

func _on_hurt(victim: Actor, attacker: Actor, amount: float, _region: String) -> void:
	if victim == player: hud.damage_flash(amount, attacker)

func _on_died(victim: Actor, killer: Actor, weapon: String, headshot: bool) -> void:
	bomb.drop(victim)
	hud.kill_feed(killer, victim, weapon, headshot)
	print("[kill] ", killer.display_name if killer else "?", " -> ", victim.display_name, " ", weapon, " hs=", headshot)
	if headshot: sound("headshot", victim.body.pos, null, -4.0)

## Toca um som: o seu no ouvido, o dos outros em 3D no lugar.
func sound(key: String, at: Vector3, source: Actor, volume_db := 0.0) -> void:
	var stream = sounds.get(key)
	if stream == null: return
	if source == player:
		var p := AudioStreamPlayer.new()
		p.stream = stream; p.volume_db = volume_db - 4.0
		add_child(p); p.play()
		p.finished.connect(p.queue_free)
	else:
		var p := AudioStreamPlayer3D.new()
		p.stream = stream; p.volume_db = volume_db + 2.0
		p.unit_size = 8.0; p.max_distance = 120.0
		p.attenuation_filter_cutoff_hz = 6000
		add_child(p); p.global_position = at + Vector3.UP * 1.4; p.play()
		p.finished.connect(p.queue_free)
