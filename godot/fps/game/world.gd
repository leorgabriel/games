## Monta o mapa (caixas com material PBR procedural), a luz e o ambiente.
class_name World
extends Node3D

var map: Dictionary
var boxes: Array = []        # Movement.Box
var half_size := 25.0

const MAT_COLORS := {
	"sand": Color("#b89a70"), "stone": Color("#9a8f80"), "clay": Color("#b8744e"),
	"wood": Color("#8a5a35"), "sandstone": Color("#c9a77a"), "plaster": Color("#e2d6c0"),
	"door": Color("#5d4630"),
}
var _mats := {}

func build(map_id: String) -> void:
	map = Data.maps[map_id]
	half_size = map.halfSize
	var by_mat := {}
	for b in map.boxes:
		var lo := Vector3(b.x - b.width / 2.0, b.y, b.z - b.depth / 2.0)
		var hi := Vector3(b.x + b.width / 2.0, b.y + b.height, b.z + b.depth / 2.0)
		boxes.append(Movement.Box.new(lo, hi, b.material))
		if b.material == "clip": continue
		# junta todas as caixas do mesmo material numa malha só: menos draw calls
		if not by_mat.has(b.material):
			var st := SurfaceTool.new()
			st.begin(Mesh.PRIMITIVE_TRIANGLES)
			by_mat[b.material] = st
		var cube := BoxMesh.new()
		cube.size = hi - lo
		by_mat[b.material].append_from(cube, 0, Transform3D(Basis(), (lo + hi) * 0.5))
	for kind in by_mat:
		var st: SurfaceTool = by_mat[kind]
		st.generate_tangents()
		var mi := MeshInstance3D.new()
		mi.mesh = st.commit()
		mi.material_override = _material(kind)
		add_child(mi)
	_ground()
	_environment()

func _noise_tex(freq: float, seed: int, normal := false) -> NoiseTexture2D:
	var n := FastNoiseLite.new()
	n.frequency = freq
	n.seed = seed
	n.fractal_octaves = 5
	var t := NoiseTexture2D.new()
	t.noise = n
	t.width = 512; t.height = 512
	t.seamless = true
	if normal:
		t.as_normal_map = true
		t.bump_strength = 2.5
	return t

func _material(kind: String) -> StandardMaterial3D:
	if _mats.has(kind): return _mats[kind]
	var m := StandardMaterial3D.new()
	var base: Color = MAT_COLORS.get(kind, Color.GRAY)
	var grad := Gradient.new()
	grad.set_color(0, base.darkened(0.12))
	grad.set_color(1, base.lightened(0.06))
	var alb := _noise_tex(0.02 if kind != "wood" else 0.05, kind.hash())
	alb.color_ramp = grad
	m.albedo_texture = alb
	m.normal_enabled = true
	m.normal_texture = _noise_tex(0.06, kind.hash() + 7, true)
	m.normal_scale = 0.35
	m.roughness = 0.92 if kind != "wood" else 0.8
	m.uv1_triplanar = true
	m.uv1_world_triplanar = true
	m.uv1_scale = Vector3(0.18, 0.18, 0.18)
	_mats[kind] = m
	return m

func _ground() -> void:
	var mi := MeshInstance3D.new()
	var plane := PlaneMesh.new()
	plane.size = Vector2(half_size * 6, half_size * 6)
	mi.mesh = plane
	var m := _material("sand").duplicate()
	m.uv1_scale = Vector3(0.25, 0.25, 0.25)
	mi.material_override = m
	add_child(mi)

func _environment() -> void:
	var sun := DirectionalLight3D.new()
	sun.rotation = Vector3(deg_to_rad(-52), deg_to_rad(-35), 0)
	sun.light_energy = 1.35
	sun.light_color = Color("#fff1d8")
	sun.shadow_enabled = true
	sun.directional_shadow_max_distance = 90.0
	sun.shadow_blur = 1.2
	add_child(sun)

	var env := Environment.new()
	var sky := Sky.new()
	var mat := ProceduralSkyMaterial.new()
	mat.sky_top_color = Color("#3c78c8")
	mat.sky_horizon_color = Color("#d9c9ad")
	mat.ground_horizon_color = Color("#d9c9ad")
	mat.ground_bottom_color = Color("#6d5a45")
	mat.sun_angle_max = 20.0
	sky.sky_material = mat
	env.background_mode = Environment.BG_SKY
	env.sky = sky
	env.ambient_light_source = Environment.AMBIENT_SOURCE_SKY
	env.ambient_light_energy = 0.45
	env.tonemap_mode = Environment.TONE_MAPPER_ACES
	env.tonemap_exposure = 0.9
	env.tonemap_white = 6.0
	env.ssao_enabled = true
	env.ssao_radius = 1.2
	env.ssao_intensity = 2.0
	env.glow_enabled = true
	env.glow_intensity = 0.4
	env.glow_bloom = 0.05
	env.fog_enabled = true
	env.fog_light_color = Color("#d9c9ad")
	env.fog_density = 0.004
	env.fog_aerial_perspective = 0.6
	env.adjustment_enabled = true
	env.adjustment_contrast = 1.08
	env.adjustment_saturation = 1.05
	# SDFGI e SSIL dobram o custo na GPU e quase não mudam este mapa aberto ao sol:
	# só no "ultra". Medido numa GTX 1050 Ti: 56 → 121 fps sem eles.
	Settings.apply_quality(env, sun, get_viewport())
	var off := OS.get_environment("FPS_OFF").split(",")
	if "sdfgi" in off: env.sdfgi_enabled = false
	if "ssil" in off: env.ssil_enabled = false
	if "ssao" in off: env.ssao_enabled = false
	if "glow" in off: env.glow_enabled = false
	if "shadow" in off: RenderingServer.directional_shadow_atlas_set_size(2048, true)
	if "msaa" in off: get_viewport().msaa_3d = Viewport.MSAA_DISABLED
	if "voxel" in OS.get_environment("FPS_ON"): _voxel_gi.call_deferred()
	var we := WorldEnvironment.new()
	we.environment = env
	add_child(we)

## Luz indireta estática: o mapa não muda, então assa uma vez ao carregar.
func _voxel_gi() -> void:
	var gi := VoxelGI.new()
	gi.size = Vector3(half_size * 2.2, 14.0, half_size * 2.2)
	gi.position = Vector3(0, 6.0, 0)
	gi.subdiv = VoxelGI.SUBDIV_128
	add_child(gi)
	var t := Time.get_ticks_msec()
	gi.bake()
	print("[gi] VoxelGI assado em %d ms" % (Time.get_ticks_msec() - t))

func spawns(team: String) -> Array:
	var out := []
	for s in map.spawns:
		if s.team == team: out.append(s)
	return out

func waypoints() -> Array:
	var out := []
	for w in map.waypoints: out.append(Vector3(w.x, w.get("y", 0.0), w.z))
	return out

## Linha de visão livre entre dois pontos?
func clear_line(a: Vector3, b: Vector3) -> bool:
	var d := b - a
	var len := d.length()
	if len < 1e-4: return true
	var hit := Combat.ray_map(a, d / len, boxes, len)
	return hit.dist >= len - 0.05

# ---------------- rotas ----------------

var _nodes: Array = []      # Vector3
var _edges: Array = []      # lista de vizinhos [índice, custo]

## O corpo passa em linha reta de a até b? Testa na altura do joelho e do peito.
func walkable(a: Vector3, b: Vector3) -> bool:
	return clear_line(a + Vector3.UP * 0.5, b + Vector3.UP * 0.5) and clear_line(a + Vector3.UP * 1.3, b + Vector3.UP * 1.3)

func _build_graph() -> void:
	_nodes = waypoints()
	for s in Bomb.SITES.get(map.id, []): _nodes.append(s[1])
	_edges = []
	for i in _nodes.size():
		var list := []
		for j in _nodes.size():
			if i == j: continue
			var d: float = _nodes[i].distance_to(_nodes[j])
			if d < 24.0 and walkable(_nodes[i], _nodes[j]): list.append([j, d])
		_edges.append(list)

func _nearest_visible(p: Vector3) -> int:
	var best := -1
	var best_d := INF
	for i in _nodes.size():
		var d: float = p.distance_to(_nodes[i])
		if d < best_d and walkable(p, _nodes[i]):
			best = i; best_d = d
	if best < 0:
		for i in _nodes.size():
			var d: float = p.distance_to(_nodes[i])
			if d < best_d: best = i; best_d = d
	return best

## Caminho de pontos de 'from' até 'to' (Dijkstra no grafo de waypoints).
func route(from: Vector3, to: Vector3) -> Array:
	if walkable(from, to): return [to]
	if _nodes.is_empty(): _build_graph()
	var s := _nearest_visible(from)
	var g := _nearest_visible(to)
	if s < 0 or g < 0: return [to]
	var dist := {s: 0.0}
	var prev := {}
	var open := [s]
	var done := {}
	while not open.is_empty():
		var bi := 0
		for k in open.size():
			if dist[open[k]] < dist[open[bi]]: bi = k
		var u: int = open[bi]
		open.remove_at(bi)
		if u == g: break
		done[u] = true
		for e in _edges[u]:
			var v: int = e[0]
			if done.has(v): continue
			var nd: float = dist[u] + e[1]
			if not dist.has(v) or nd < dist[v]:
				dist[v] = nd; prev[v] = u
				if not v in open: open.append(v)
	var out := [to]
	var c := g
	while c != s and prev.has(c):
		out.push_front(_nodes[c])
		c = prev[c]
	out.push_front(_nodes[s])
	return out
