## Tiro: cone de imprecisão, padrão de recuo, raio contra o mapa e hitboxes.
## Porta de games/fps/shared/recoil.ts e hitboxes.ts.
class_name Combat

const AIR_SPREAD := 4.0

## Nomes próprios do jogo (os ids internos continuam os do jogo web).
const NAMES := {"ak47": "Fuzil K", "m4a1": "Fuzil M", "awp": "Precisão", "shotgun": "Escopeta", "knife": "Faca", "pistol": "Pistola", "he": "Granada HE", "flash": "Flash", "smoke": "Fumaça", "bomb": "Bomba"}
const PRICES := {"ak47": 2700, "m4a1": 3100, "awp": 4750, "shotgun": 1200, "he": 300, "flash": 200, "smoke": 300, "kit": 400}

static func weapon(id: String) -> Dictionary:
	return Data.weapons[id]

static func recoil_at(id: String, shot: int) -> Vector2:
	var pat: Array = Data.recoil[id]
	var e: Array = pat[clampi(shot, 0, pat.size() - 1)]
	var s: float = weapon(id).recoilScale
	return Vector2(e[0] * s, e[1] * s)  # x = yaw, y = pitch

## Raio do cone (rad): parar ajuda, agachar ajuda, pular arruína, spray piora.
static func inaccuracy(id: String, speed: float, grounded: bool, crouched: bool, shot: int, scoped: bool) -> float:
	var w := weapon(id)
	var moving := clampf(speed / Data.physics.maxSpeed, 0.0, 1.0)
	var cone: float = w.baseSpread + w.moveSpread * moving + w.spreadPerShot * maxi(0, shot)
	if w.has("zoom") and not scoped: cone += w.get("unscopedSpread", 0.0)
	if not grounded: return (cone + w.moveSpread) * AIR_SPREAD
	if crouched and speed < 0.5: cone *= w.crouchFactor
	return cone

static func spread_dir(dir: Vector3, cone: float) -> Vector3:
	if cone <= 0: return dir
	var a := randf() * TAU
	var r := sqrt(randf()) * cone
	var right := dir.cross(Vector3.UP).normalized()
	var up := right.cross(dir).normalized()
	return (dir + right * cos(a) * r + up * sin(a) * r).normalized()

## Entrada do raio numa caixa (slab). INF se não acerta.
static func slab(o: Vector3, d: Vector3, lo: Vector3, hi: Vector3, max_d: float) -> float:
	var tmin := 0.0
	var tmax := max_d
	for i in 3:
		if absf(d[i]) < 1e-9:
			if o[i] < lo[i] or o[i] > hi[i]: return INF
			continue
		var t1 := (lo[i] - o[i]) / d[i]
		var t2 := (hi[i] - o[i]) / d[i]
		if t1 > t2:
			var tmp := t1; t1 = t2; t2 = tmp
		tmin = maxf(tmin, t1); tmax = minf(tmax, t2)
		if tmin > tmax: return INF
	return tmin

## Raio contra o mapa: devolve {dist, normal} ou dist = INF.
static func ray_map(o: Vector3, d: Vector3, boxes: Array, max_d: float) -> Dictionary:
	var best := max_d
	var hit_box = null
	for b in boxes:
		var t := slab(o, d, b.lo, b.hi, best)
		if t < best:
			best = t; hit_box = b
	# chão
	if d.y < -1e-6:
		var tf := -o.y / d.y
		if tf > 0 and tf < best:
			return {"dist": tf, "normal": Vector3.UP, "material": "ground"}
	if hit_box == null: return {"dist": INF}
	var p := o + d * best
	var n := Vector3.ZERO
	var c: Vector3 = (hit_box.lo + hit_box.hi) * 0.5
	var half: Vector3 = (hit_box.hi - hit_box.lo) * 0.5
	var q := (p - c) / half.max(Vector3(1e-4, 1e-4, 1e-4))
	var ax := 0
	if absf(q.y) > absf(q[ax]): ax = 1
	if absf(q.z) > absf(q[ax]): ax = 2
	n[ax] = signf(q[ax])
	return {"dist": best, "normal": n, "material": hit_box.material}

## Raio contra as hitboxes de um jogador em pos, olhando yaw. {dist, region} ou vazio.
static func ray_player(o: Vector3, d: Vector3, pos: Vector3, yaw: float, crouched: bool, max_d: float) -> Dictionary:
	var sy: float = Data.physics.crouchingHeight / Data.physics.standingHeight if crouched else 1.0
	# leva o raio para o espaço local do jogador (gira -yaw em Y)
	var basis := Basis(Vector3.UP, -yaw)
	var lo_o := basis * (o - pos)
	var lo_d := basis * d
	var best := max_d
	var region := ""
	for hb in Data.hitboxes:
		var c := Vector3(hb.x, hb.y * sy, hb.z)
		var h := Vector3(hb.halfX, hb.halfY * sy, hb.halfZ)
		var t := slab(lo_o, lo_d, c - h, c + h, best)
		if t < best:
			best = t; region = hb.region
	if region == "": return {}
	return {"dist": best, "region": region}

## Dano com colete: armorRatio decide quanto passa; capacete protege a cabeça.
static func damage(id: String, region: String, dist: float, armor: int, helmet: bool) -> Dictionary:
	var w := weapon(id)
	var dmg: float = w.damage * Data.multipliers[region]
	# queda leve com a distância
	dmg *= clampf(1.0 - dist / (w.range * 4.0), 0.6, 1.0)
	var protected := armor > 0 and (region != "head" or helmet) and region != "leg"
	if not protected: return {"health": dmg, "armor": 0}
	var to_health: float = dmg * w.armorRatio * 0.5
	var to_armor := (dmg - to_health) * 0.5
	if to_armor > armor:
		to_health = dmg - armor * 2.0
		to_armor = armor
	return {"health": to_health, "armor": to_armor}
