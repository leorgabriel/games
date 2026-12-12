## Movimento no estilo GoldSrc, porta direta de games/fps/shared/movement.ts.
## Colisão própria contra caixas alinhadas (AABB): previsível e igual para jogador e bots.
class_name Movement

class Body:
	var pos := Vector3.ZERO      # pés do jogador
	var vel := Vector3.ZERO
	var grounded := true
	var crouched := false

	func copy() -> Body:
		var b := Body.new()
		b.pos = pos; b.vel = vel; b.grounded = grounded; b.crouched = crouched
		return b

## Caixa do mapa: min e max nos três eixos.
class Box:
	var lo: Vector3
	var hi: Vector3
	var material: String
	func _init(l: Vector3, h: Vector3, m: String) -> void:
		lo = l; hi = h; material = m

static var P: Dictionary:
	get: return Data.physics

const EPS := 1e-5

static func eye_height(duck: float) -> float:
	return lerpf(P.eyeStanding, P.eyeCrouching, clampf(duck, 0.0, 1.0))

static func step_duck(duck: float, crouched: bool, dt: float) -> float:
	return duck + ((1.0 if crouched else 0.0) - duck) * (1.0 - exp(-maxf(0.0, dt) / P.duckSeconds))

static func _ov(a0: float, a1: float, b0: float, b1: float) -> bool:
	return a0 < b1 - EPS and a1 > b0 + EPS

static func _hits(x: float, y: float, z: float, h: float, b: Box) -> bool:
	var r: float = P.radius
	return _ov(x - r, x + r, b.lo.x, b.hi.x) and _ov(z - r, z + r, b.lo.z, b.hi.z) and _ov(y, y + h, b.lo.y, b.hi.y)

static func blocked_at(p: Vector3, h: float, boxes: Array) -> bool:
	for b in boxes:
		if _hits(p.x, p.y, p.z, h, b): return true
	return false

static func _can_stand(body: Body, boxes: Array) -> bool:
	for b in boxes:
		if _hits(body.pos.x, body.pos.y + P.crouchingHeight, body.pos.z, P.standingHeight - P.crouchingHeight, b): return false
	return true

static func _support(x: float, z: float, max_y: float, boxes: Array) -> float:
	var r: float = P.radius
	var best := 0.0
	for b in boxes:
		if not _ov(x - r, x + r, b.lo.x, b.hi.x) or not _ov(z - r, z + r, b.lo.z, b.hi.z): continue
		if b.hi.y <= max_y + 1e-6 and b.hi.y > best: best = b.hi.y
	return best

static func _friction(body: Body, t: float) -> void:
	var speed := Vector2(body.vel.x, body.vel.z).length()
	if speed < 0.1:
		body.vel.x = 0; body.vel.z = 0; return
	var control := maxf(speed, P.stopSpeed)
	var scale := maxf(0.0, speed - control * P.friction * t) / speed
	body.vel.x *= scale; body.vel.z *= scale

## Acelera na direção desejada. No ar o "quanto falta" é limitado (air_clamp), mas a
## aceleração usa o desejo cheio: é isso que permite air-strafe e bunny hop.
static func _accelerate(body: Body, dir: Vector2, wish: float, accel: float, t: float, air_clamp: float) -> void:
	var capped := minf(wish, air_clamp)
	var current := body.vel.x * dir.x + body.vel.z * dir.y
	var add := capped - current
	if add <= 0: return
	var s := minf(accel * wish * t, add)
	body.vel.x += s * dir.x; body.vel.z += s * dir.y

## Desliza eixo a eixo. Devolve true se algum eixo bateu.
static func _slide(body: Body, d: Vector2, h: float, boxes: Array) -> bool:
	var r: float = P.radius
	var blocked := false
	var old_x := body.pos.x
	body.pos.x += d.x
	for b in boxes:
		if not _hits(body.pos.x, body.pos.y, body.pos.z, h, b): continue
		if d.x > 0 and old_x + r <= b.lo.x + 1e-4: body.pos.x = b.lo.x - r
		elif d.x < 0 and old_x - r >= b.hi.x - 1e-4: body.pos.x = b.hi.x + r
		else: body.pos.x = old_x
		body.vel.x = 0; blocked = true
	var old_z := body.pos.z
	body.pos.z += d.y
	for b in boxes:
		if not _hits(body.pos.x, body.pos.y, body.pos.z, h, b): continue
		if d.y > 0 and old_z + r <= b.lo.z + 1e-4: body.pos.z = b.lo.z - r
		elif d.y < 0 and old_z - r >= b.hi.z - 1e-4: body.pos.z = b.hi.z + r
		else: body.pos.z = old_z
		body.vel.z = 0; blocked = true
	return blocked

## Um passo de movimento. input: forward, right (-1..1), yaw (rad), jump, crouch, walk.
## Devolve a velocidade de queda no pouso (0 se não pousou), para o tranco da câmera.
static func step(body: Body, input: Dictionary, boxes: Array, dt: float) -> float:
	var t := clampf(dt, 0.0, 1.0 / 30.0)
	body.crouched = input.crouch or (body.crouched and not _can_stand(body, boxes))
	var h: float = P.crouchingHeight if body.crouched else P.standingHeight
	var mv := Vector2(input.right, input.forward)
	if mv.length() > 1: mv = mv.normalized()
	var yaw: float = input.yaw
	var top: float = P.crouchSpeed if body.crouched else (P.walkSpeed if input.walk else P.maxSpeed)
	var wish := Vector2(-sin(yaw) * mv.y + cos(yaw) * mv.x, -cos(yaw) * mv.y - sin(yaw) * mv.x)
	var wlen := wish.length()
	var wish_speed := top * minf(1.0, wlen)

	if body.grounded: _friction(body, t)
	var jumped: bool = input.jump and body.grounded
	if jumped:
		body.vel.y = P.jumpSpeed; body.grounded = false
	if wlen > 1e-6 and wish_speed > 0:
		_accelerate(body, wish / wlen, wish_speed, P.accelerate if body.grounded else P.airAccelerate, t,
			INF if body.grounded else P.airWishClamp)
	if not jumped: body.vel.y -= P.gravity * t
	var mx: float = P.maxVelocity
	body.vel = body.vel.clamp(Vector3(-mx, -mx, -mx), Vector3(mx, mx, mx))

	var start := body.pos
	var start_vel := body.vel
	var d := Vector2(body.vel.x, body.vel.z) * t
	var blocked := _slide(body, d, h, boxes)
	# Degrau: barrado no chão, tenta o mesmo passo um degrau acima.
	if blocked and body.grounded:
		var lifted_y: float = start.y + P.stepSize
		if not blocked_at(Vector3(start.x, lifted_y, start.z), h, boxes):
			var l := body.copy()
			l.pos = Vector3(start.x, lifted_y, start.z); l.vel = start_vel
			_slide(l, d, h, boxes)
			var sup := _support(l.pos.x, l.pos.z, lifted_y, boxes)
			var climbed := sup - start.y
			if climbed > 1e-4 and climbed <= P.stepSize + 1e-6 and not blocked_at(Vector3(l.pos.x, sup, l.pos.z), h, boxes):
				body.pos = Vector3(l.pos.x, sup, l.pos.z)
				body.vel = Vector3(start_vel.x, body.vel.y, start_vel.z)
				body.grounded = true

	var was_grounded := body.grounded
	var fall := -body.vel.y
	var old_y := body.pos.y
	body.pos.y += body.vel.y * t
	body.grounded = false
	if body.pos.y <= 0:
		body.pos.y = 0; body.vel.y = 0; body.grounded = true
	var r: float = P.radius
	for b in boxes:
		if not _ov(body.pos.x - r, body.pos.x + r, b.lo.x, b.hi.x) or not _ov(body.pos.z - r, body.pos.z + r, b.lo.z, b.hi.z): continue
		if body.vel.y <= 0 and old_y >= b.hi.y - 1e-4 and body.pos.y <= b.hi.y:
			body.pos.y = b.hi.y; body.vel.y = 0; body.grounded = true
		elif body.vel.y > 0 and old_y + h <= b.lo.y + 1e-4 and body.pos.y + h >= b.lo.y:
			body.pos.y = b.lo.y - h; body.vel.y = 0
	return fall if (body.grounded and not was_grounded) else 0.0

static func hspeed(body: Body) -> float:
	return Vector2(body.vel.x, body.vel.z).length()
