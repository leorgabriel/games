## Bot: segue rota pelo grafo de waypoints até um objetivo (local da bomba, bomba plantada),
## vê com linha de visão (a fumaça bloqueia, a flash cega), reage com atraso, para para
## atirar e atira em rajadas. TR planta, CT defende e desarma. Às vezes joga granada.
class_name Bot
extends Node

var game: Node
var me: Actor
var path: Array = []          # Vector3 até o objetivo
var goal := Vector3.ZERO
var goal_kind := ""
var replan_at := 0.0
var enemy: Actor = null
var seen_at := 0.0
var last_seen_pos := Vector3.ZERO
var last_seen_at := -10.0
var react := 0.3
var aim_err := Vector2.ZERO
var burst := 0
var strafe := 0.0
var strafe_until := 0.0
var stuck_t := 0.0
var last_pos := Vector3.ZERO
var skill := 0.5
var my_site := "A"
var hold_spot := Vector3.ZERO
var nade_at := 0.0
var _look_at_t := randf() * 0.1
var _seen_cache: Actor = null

func setup(g: Node, a: Actor) -> void:
	game = g; me = a
	skill = randf_range(0.35, 0.75)

func new_round() -> void:
	path.clear()
	enemy = null
	goal_kind = ""
	replan_at = 0.0
	nade_at = game.now() + randf_range(8, 25)
	my_site = game.tr_target if me.team == "tr" else ["A", "B"][randi() % 2]
	var c: Vector3 = game.bomb.site_pos(my_site)
	hold_spot = c + Vector3(randf_range(-2.5, 2.5), 0, randf_range(-2.5, 2.5))

func _goal_kind() -> String:
	var b: Bomb = game.bomb
	if me.team == "tr":
		if b.planted: return "guard"
		if b.carrier == me: return "plant"
		if b.on_ground: return "pickup"
		return "attack"
	if b.planted: return "defuse"
	if game.now() - last_seen_at < 6.0: return "hunt"
	return "hold"

## Para onde ir agora e por quê. Só muda o ponto quando muda o motivo (ou force).
func _choose_goal(force := false) -> void:
	if not force and _goal_kind() == goal_kind: return
	var b: Bomb = game.bomb
	if me.team == "tr":
		if b.planted:
			goal = b.plant_pos + Vector3(randf_range(-3, 3), 0, randf_range(-3, 3)); goal_kind = "guard"
		elif b.carrier == me:
			goal = b.site_pos(my_site); goal_kind = "plant"
		elif b.on_ground:
			goal = b.ground_pos; goal_kind = "pickup"
		else:
			goal = b.site_pos(my_site) + Vector3(randf_range(-3, 3), 0, randf_range(-3, 3)); goal_kind = "attack"
	else:
		if b.planted:
			goal = b.plant_pos; goal_kind = "defuse"
		elif game.now() - last_seen_at < 6.0:
			goal = last_seen_pos; goal_kind = "hunt"
		else:
			goal = hold_spot; goal_kind = "hold"

func _plan() -> void:
	path = game.world.route(me.body.pos, goal)
	replan_at = game.now() + 2.5

func _find_enemy() -> Actor:
	if me.blindness() > 0.35: return null
	var eye := me.eye()
	var fwd := me.aim_dir()
	var best: Actor = null
	var best_d := 1e9
	for a in game.actors:
		if a == me or not a.alive or a.team == me.team: continue
		var target: Vector3 = a.body.pos + Vector3.UP * (1.3 if not a.body.crouched else 0.8)
		var to: Vector3 = target - eye
		var d := to.length()
		if d > 70: continue
		if a != enemy and fwd.dot(to / d) < cos(deg_to_rad(80)): continue
		if not game.world.clear_line(eye, target): continue
		if game.in_smoke(eye, target): continue
		if d < best_d:
			best = a; best_d = d
	return best

func _physics_process(dt: float) -> void:
	var t0 := Time.get_ticks_usec()
	_tick(dt)
	game.prof["bots(fisica)"] = game.prof.get("bots(fisica)", 0.0) + (Time.get_ticks_usec() - t0)

func _tick(dt: float) -> void:
	if not me.alive: return
	var t: float = game.now()
	var frozen: bool = game.frozen()
	var input := {"forward": 0.0, "right": 0.0, "yaw": me.yaw, "jump": false, "crouch": false, "walk": false}
	me.using = false
	# visão 10 vezes por segundo (cada bot numa fase diferente): é o que mais custava na CPU
	if t >= _look_at_t:
		_look_at_t = t + 0.1
		_seen_cache = _find_enemy() if not frozen else null
	var seen: Actor = _seen_cache if (_seen_cache and _seen_cache.alive) else null
	if seen != enemy:
		enemy = seen
		seen_at = t
		react = lerpf(0.55, 0.18, skill) + randf_range(0, 0.15)
		aim_err = Vector2(randf_range(-1, 1), randf_range(-0.5, 1)) * lerpf(0.09, 0.025, skill)
	if me.blindness() > 0.35:
		# cego: gira devagar e anda para trás
		me.yaw += dt * 1.5
		input.forward = -0.5
	elif enemy:
		last_seen_pos = enemy.body.pos; last_seen_at = t
		_fight(dt, t, input)
	elif not frozen:
		_move(dt, t, input)
	input.yaw = me.yaw
	Movement.step(me.body, input, game.world.boxes, dt)
	me.duck = Movement.step_duck(me.duck, me.body.crouched, dt)

func _fight(dt: float, t: float, input: Dictionary) -> void:
	if me.current in Actor.GRENADES: me.switch_to("primary" if me.slots.primary != "" else "pistol")
	var aim_point: Vector3 = enemy.body.pos + Vector3.UP * (1.33 if randf() > skill * 0.5 else 1.65) * (0.55 if enemy.body.crouched else 1.0)
	var to := aim_point - me.eye()
	var dist := to.length()
	# granada HE em quem está longe e parado atrás de algo, de vez em quando
	if me.grenades.he > 0 and dist > 8 and dist < 25 and t > nade_at and t - seen_at > 0.6 and randf() < 0.03:
		_throw_at("he", enemy.body.pos)
		return
	var want_yaw := atan2(-to.x, -to.z) + aim_err.x
	var want_pitch := atan2(to.y, Vector2(to.x, to.z).length()) + aim_err.y
	var turn := 1.0 - exp(-dt * lerpf(6.0, 14.0, skill))
	me.yaw = lerp_angle(me.yaw, want_yaw, turn)
	me.pitch = lerpf(me.pitch, want_pitch, turn)
	aim_err = aim_err.lerp(Vector2.ZERO, 1.0 - exp(-dt * 2.5))
	if me.slots.primary != "" and me.current != me.slots.primary: me.switch_to("primary")
	if me.current != "knife" and me.mag.get(me.current, 0) == 0: me.reload()
	var close := absf(angle_difference(me.yaw, want_yaw)) < 0.08
	if t - seen_at > react and close:
		if Movement.hspeed(me.body) < 1.5 or me.current == "shotgun":
			var w := Combat.weapon(me.current)
			if me.fire(false):
				burst += 1
				if not w.automatic or burst >= randi_range(3, 6):
					burst = 0
					me.next_fire = t + randf_range(0.25, 0.5)
		input.crouch = skill > 0.55 and me.current != "awp" and (int(t * 0.7) % 3 == 0)
	if t > strafe_until and burst == 0:
		strafe = [-1.0, 0.0, 1.0][randi() % 3]
		strafe_until = t + randf_range(0.3, 0.8)
	input.right = strafe if (burst == 0 and me.now() < me.next_fire - 0.05) else 0.0

func _throw_at(kind: String, at: Vector3) -> void:
	me.current = ""
	me.switch_to("grenade")
	while me.current != kind and me.current in Actor.GRENADES:
		var before: String = me.current
		me.switch_to("grenade")
		if me.current == before: break
	if me.current != kind: return
	var to := at - me.eye()
	var flat := Vector2(to.x, to.z).length()
	me.yaw = atan2(-to.x, -to.z)
	me.pitch = clampf(atan2(to.y, flat) + clampf(flat / 40.0, 0.1, 0.6), -0.3, 0.9)
	me.next_fire = 0.0
	me.fire(flat < 10.0)
	nade_at = game.now() + randf_range(6, 15)

func _move(dt: float, t: float, input: Dictionary) -> void:
	var prev_kind := goal_kind
	_choose_goal(goal_kind == "hunt" and t > replan_at)
	if goal_kind != prev_kind or t > replan_at or path.is_empty(): _plan()
	var flat_goal := Vector2(me.body.pos.x - goal.x, me.body.pos.z - goal.z).length()
	var b: Bomb = game.bomb
	# plantar: no local, para e segura E
	if goal_kind == "plant" and b.site_at(me.body.pos) != "" and flat_goal < 2.5:
		me.using = true; input.crouch = true
		return
	# desarmar: chegou perto da bomba
	if goal_kind == "defuse" and me.eye().distance_to(b.plant_pos) < Bomb.USE_RANGE + 0.4:
		me.using = true; input.crouch = true
		var to_b := b.plant_pos - me.eye()
		me.yaw = atan2(-to_b.x, -to_b.z)
		me.pitch = lerpf(me.pitch, -0.6, 0.2)
		return
	# fumaça no local antes de entrar (TR)
	if me.team == "tr" and goal_kind == "attack" and me.grenades.smoke > 0 and flat_goal < 20 and flat_goal > 6 and t > nade_at:
		_throw_at("smoke", goal + Vector3(randf_range(-3, 3), 0, randf_range(-3, 3)))
		return
	# segurando posição: fica parado olhando para a entrada
	if goal_kind in ["hold", "guard"] and flat_goal < 1.2:
		me.pitch = lerpf(me.pitch, 0.0, 0.1)
		me.yaw += sin(t * 0.6 + skill * 10.0) * dt * 0.6
		return
	if path.is_empty(): return
	var next: Vector3 = path[0]
	if Vector2(me.body.pos.x - next.x, me.body.pos.z - next.z).length() < 0.8:
		path.pop_front()
		if path.is_empty(): return
		next = path[0]
	var to := next - me.body.pos
	var want := atan2(-to.x, -to.z)
	me.yaw = lerp_angle(me.yaw, want, 1.0 - exp(-dt * 7.0))
	me.pitch = lerpf(me.pitch, 0.0, 1.0 - exp(-dt * 4.0))
	input.forward = 1.0 if absf(angle_difference(me.yaw, want)) < 1.2 else 0.3
	input.walk = goal_kind in ["hold", "guard"] or (goal_kind == "attack" and flat_goal < 12)
	if me.slots.primary != "" and me.current != me.slots.primary and not me.current in Actor.GRENADES:
		me.switch_to("primary")
	stuck_t += dt
	if stuck_t > 0.8:
		if me.body.pos.distance_to(last_pos) < 0.3:
			input.jump = true
			_plan()
		last_pos = me.body.pos
		stuck_t = 0.0
