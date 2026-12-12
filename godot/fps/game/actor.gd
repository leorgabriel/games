## Um combatente (jogador ou bot): corpo, vida, colete, dinheiro, armas e o tiro.
class_name Actor
extends Node3D

signal fired(actor: Actor, origin: Vector3, ends: Array)
signal died(victim: Actor, killer: Actor, weapon: String, headshot: bool)
signal hurt(victim: Actor, attacker: Actor, amount: float, region: String)

var game: Node            # Game (main.gd)
var display_name := ""
var team := "ct"
var is_bot := true
var body := Movement.Body.new()
var yaw := 0.0
var pitch := 0.0
var duck := 0.0
var health := 100.0
var armor := 0
var helmet := false
var money := 800
var alive := true
var kills := 0
var deaths := 0

# armas: slot -> id; munição por id
var slots := {"primary": "", "pistol": "pistol", "knife": "knife"}
var current := "pistol"
var mag := {}
var reserve := {}
var next_fire := 0.0
var reload_until := 0.0
var shot_index := 0
var last_shot := -10.0
var scoped := 0          # 0 sem luneta, 1 e 2 níveis
var punch := Vector2.ZERO  # coice visual (x yaw, y pitch)
const GRENADES := ["he", "flash", "smoke"]
const GRENADE_MAX := {"he": 1, "flash": 2, "smoke": 1}
var grenades := {"he": 0, "flash": 0, "smoke": 0}
var defuse_kit := false
var blind_until := 0.0
var blind_total := 0.0
var using := false       # segurando E (plantar/desarmar)

# visual de terceira pessoa (bots)
var rig: CharacterRig
var stride := 0.0
var kick := 0.0
var death_time := -1.0
var fall_dir := 1.0
var weapon_model: Node3D
var flinch_at := -10.0
var flinch_dir := Vector3.ZERO   # pitch (frente/trás), roll (lado), cabeça
var fall_side := 0.0
var land := 0.0
var _was_grounded := true
var _air_time := 0.0
var _phase := randf() * 10.0

func now() -> float:
	return game.now()

func setup(g: Node, n: String, t: String, bot: bool) -> void:
	game = g; display_name = n; team = t; is_bot = bot
	if bot:
		rig = CharacterRig.new()
		add_child(rig)
		rig.setup(t)

func give(id: String) -> void:
	var w := Combat.weapon(id)
	var slot: String = "knife" if w.slot == "melee" else ("pistol" if id == "pistol" else "primary")
	slots[slot] = id
	mag[id] = int(w.magazine)
	reserve[id] = int(w.reserve)
	switch_to(slot)

func switch_to(slot: String) -> void:
	var id: String = slots.get(slot, "")
	if slot == "grenade":
		# cada aperto passa para a próxima granada que tiver
		var start := GRENADES.find(current) + 1
		id = ""
		for i in GRENADES.size():
			var g: String = GRENADES[(start + i) % GRENADES.size()]
			if grenades[g] > 0:
				id = g; break
	if id == "" or (current == id): return
	current = id
	scoped = 0
	reload_until = 0.0
	next_fire = maxf(next_fire, now() + Combat.weapon(id).deployMs / 1000.0)
	shot_index = 0
	_attach_weapon_model()

func _attach_weapon_model() -> void:
	if rig == null or rig.hand_node == null: return
	if weapon_model: weapon_model.queue_free()
	weapon_model = WeaponModels.make(current)
	if weapon_model:
		# fica solto (top_level): o osso da mão tem escala e giro do arquivo original
		weapon_model.top_level = true
		rig.add_child(weapon_model)

func spawn(at: Vector3, face: float) -> void:
	body = Movement.Body.new()
	body.pos = at
	yaw = face; pitch = 0.0; duck = 0.0
	health = 100.0
	alive = true
	death_time = -1.0
	visible = true
	shot_index = 0
	reload_until = 0.0
	blind_until = 0.0
	using = false
	for id in mag.keys():
		var w := Combat.weapon(id)
		mag[id] = int(w.magazine); reserve[id] = int(w.reserve)
	if not mag.has("pistol"): give("pistol")
	if not mag.has("knife"): give("knife")
	switch_to("primary" if slots.primary != "" else "pistol")
	_attach_weapon_model()

func eye() -> Vector3:
	return body.pos + Vector3.UP * Movement.eye_height(duck)

func aim_dir(extra := Vector2.ZERO) -> Vector3:
	var y := yaw + extra.x
	var p := pitch + extra.y
	return Vector3(-sin(y) * cos(p), sin(p), -cos(y) * cos(p)).normalized()

func can_fire() -> bool:
	if current in GRENADES: return alive and now() >= next_fire and grenades[current] > 0
	return alive and now() >= next_fire and now() >= reload_until and (current == "knife" or mag.get(current, 0) > 0)

## Cegueira da flash: 0..1 agora.
func blindness() -> float:
	if now() >= blind_until: return 0.0
	return clampf((blind_until - now()) / minf(blind_total, 2.0), 0.0, 1.0)

func blind(secs: float) -> void:
	if now() + secs > blind_until:
		blind_until = now() + secs
		blind_total = secs

func reload() -> void:
	if current == "knife" or current in GRENADES or now() < reload_until: return
	var w := Combat.weapon(current)
	if mag[current] >= w.magazine or reserve[current] <= 0: return
	scoped = 0
	reload_until = now() + w.reloadMs / 1000.0
	game.sound("reload", body.pos, self)
	await get_tree().create_timer(w.reloadMs / 1000.0).timeout
	if not alive or current == "" or not mag.has(current): return
	var need: int = int(w.magazine) - mag[current]
	var take: int = mini(need, reserve[current])
	mag[current] += take; reserve[current] -= take

## Atira. heavy = golpe forte da faca. Devolve true se disparou.
func fire(heavy := false) -> bool:
	if not can_fire(): return false
	var w := Combat.weapon(current)
	var t := now()
	if t - last_shot > w.recoilRecoverMs / 1000.0: shot_index = 0
	else: shot_index += 1
	last_shot = t
	next_fire = t + (w.get("heavyFireMs", w.fireMs) if heavy else w.fireMs) / 1000.0
	kick = 1.0
	if current == "knife":
		_melee(heavy)
		return true
	if current in GRENADES:
		_throw(heavy)
		return true
	mag[current] -= 1
	var rec := Combat.recoil_at(current, shot_index)
	var cone := Combat.inaccuracy(current, Movement.hspeed(body), body.grounded, body.crouched, shot_index, scoped > 0)
	var origin := eye()
	var ends := []
	for p in int(w.pellets):
		var dir := Combat.spread_dir(aim_dir(rec), cone)
		ends.append(game.trace_shot(self, origin, dir, float(w.range), current))
	punch += Vector2(randf_range(-0.3, 0.3) * w.punch, w.punch)
	if w.has("zoom"): scoped = 0  # ferrolho tira da luneta
	fired.emit(self, origin, ends)
	if mag[current] == 0 and reserve[current] > 0: reload()
	return true

## Joga a granada: botão esquerdo longe, direito curto (rolada).
func _throw(soft: bool) -> void:
	var kind := current
	grenades[kind] -= 1
	var dir := aim_dir(Vector2(0, 0.08))
	var speed := 8.0 if soft else 17.0
	var g := Grenade.new()
	game.add_child(g)
	g.setup(game, kind, self, eye() + dir * 0.4, dir * speed + body.vel * 0.6)
	game.sound("pump", body.pos, self, -10.0)
	# acabou essa: vai para a próxima granada ou para a arma
	if grenades[kind] <= 0:
		var before := current
		switch_to("grenade")
		if current == before or not current in GRENADES or grenades.get(current, 0) <= 0:
			current = ""
			switch_to("primary" if slots.primary != "" else "pistol")

func _melee(heavy: bool) -> void:
	var w := Combat.weapon("knife")
	game.sound("knife", body.pos, self)
	var origin := eye()
	var dir := aim_dir()
	var best: Actor = null
	var best_d := float(w.range)
	var region := ""
	for a in game.actors:
		if a == self or not a.alive or a.team == team: continue
		var h := Combat.ray_player(origin, dir, a.body.pos, a.yaw, a.body.crouched, best_d)
		if not h.is_empty():
			best = a; best_d = h.dist; region = h.region
	if best == null: return
	var dmg: float = w.heavyDamage if heavy else w.damage
	# pelas costas: o alvo olha para o mesmo lado que o golpe
	var fwd := Vector3(-sin(best.yaw), 0, -cos(best.yaw))
	if heavy and fwd.dot(Vector3(dir.x, 0, dir.z).normalized()) > 0.5: dmg = 200.0
	best.take_damage(dmg, 0.0, self, region, "knife")

func take_damage(to_health: float, to_armor: float, attacker: Actor, region: String, weapon: String) -> void:
	if not alive: return
	if not is_bot and OS.has_environment("FPS_GOD"): return
	health -= to_health
	armor = maxi(0, armor - int(to_armor))
	hurt.emit(self, attacker, to_health, region)
	# tranco: de frente joga o tronco para trás, de lado inclina, na cabeça a cabeça estala
	if attacker and attacker != self:
		var from := (body.pos - attacker.body.pos)
		from.y = 0
		from = from.normalized() if from.length() > 0.01 else Vector3.FORWARD
		var fwd := Vector3(-sin(yaw), 0, -cos(yaw))
		var right := Vector3(cos(yaw), 0, -sin(yaw))
		var k := clampf(to_health / 40.0, 0.35, 1.0)
		flinch_dir = Vector3(from.dot(fwd) * 0.3 * k, -from.dot(right) * 0.25 * k, (-0.45 if region == "head" else 0.0) * k)
		flinch_at = now()
	if health <= 0:
		health = 0
		alive = false
		deaths += 1
		death_time = now()
		if attacker and attacker != self:
			attacker.kills += 1
			if attacker.team != team: attacker.money = mini(16000, attacker.money + 300)
		if rig:
			var to_me := (body.pos - (attacker.body.pos if attacker else body.pos))
			var fwd := Vector3(-sin(yaw), 0, -cos(yaw))
			fall_dir = 1.0 if to_me.dot(fwd) < 0 else -1.0
			fall_side = randf_range(-1, 1)
		died.emit(self, attacker, weapon, region == "head")

var _step_acc := 0.0
var _step_grounded := true
var _step_air := 0.0

## Passos: correndo no chão faz barulho a cada passada; andando (Shift) e agachado, não.
func _footsteps(delta: float) -> void:
	if not alive: return
	var speed := Movement.hspeed(body)
	if body.grounded and not _step_grounded and _step_air > 0.3: game.footstep(self, true)
	_step_air = 0.0 if body.grounded else _step_air + delta
	_step_grounded = body.grounded
	if not body.grounded or speed < 3.6 or body.crouched:
		_step_acc = minf(_step_acc, 1.0)
		return
	_step_acc += speed * delta
	if _step_acc >= 1.9:
		_step_acc = 0.0
		game.footstep(self)

func update_visual(delta: float) -> void:
	position = body.pos
	_footsteps(delta)
	punch = punch.lerp(Vector2.ZERO, 1.0 - exp(-delta * 9.0))
	kick = maxf(0.0, kick - delta * 6.0)
	if rig == null: return
	rig.rotation.y = yaw
	var speed := Movement.hspeed(body)
	stride += speed * delta * CharacterRig.stride_rate(speed)
	# pouso: detecta a volta ao chão e cede os joelhos um instante
	if body.grounded and not _was_grounded and _air_time > 0.25: land = 1.0
	_air_time = 0.0 if body.grounded else _air_time + delta
	_was_grounded = body.grounded
	land = move_toward(land, 0.0, delta * 4.0)
	var buckle := 0.0
	if not alive:
		var t := clampf((now() - death_time) / 0.6, 0, 1)
		buckle = t / 0.35 if t < 0.35 else 1.0 - (t - 0.35) / 0.65 * 0.55
		var u := clampf((t - 0.12) / 0.88, 0, 1)
		var ang := PI / 2.0 * u * u
		rig.rotation.x = fall_dir * ang
		rig.rotation.z = fall_side * ang * 0.35
		rig.position.y = 0.14 * sin(ang)
		if now() - death_time > 8.0: visible = false
	else:
		rig.rotation.x = 0; rig.rotation.z = 0; rig.position.y = 0
	# tranco ao levar tiro: sobe em 25 ms, some até 150 ms
	var fe := (now() - flinch_at) * 1000.0
	var fa := 0.0
	if fe >= 0 and fe < 150: fa = fe / 25.0 if fe < 25 else 1.0 - (fe - 25.0) / 125.0
	var reload_amt := 0.0
	if now() < reload_until:
		var total: float = Combat.weapon(current).reloadMs / 1000.0
		var r := 1.0 - (reload_until - now()) / maxf(0.1, total)
		reload_amt = sin(clampf(r, 0, 1) * PI)
	if weapon_model and rig.hand_node:
		weapon_model.visible = alive
		weapon_model.global_transform = Transform3D(Basis.from_euler(Vector3(pitch * 0.75 - kick * 0.1 - reload_amt * 0.5, yaw, 0)), rig.hand_node.global_position)
	rig.pose({"speed": speed if alive else 0.0, "stride": stride, "crouch": duck, "pitch": pitch,
		"airborne": not body.grounded and alive, "kick": kick, "buckle": buckle,
		"flinch": flinch_dir * fa, "land": land, "reload": reload_amt, "time": now() + _phase})
