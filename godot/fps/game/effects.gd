## Efeitos curtos: clarão do cano, traçante, faísca e poeira no impacto, marca de bala, sangue.
class_name Effects

static var _decals := []
static var _hole: ImageTexture
const MAX_DECALS := 120

static func _unshaded(color: Color, add := true) -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	m.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	m.albedo_color = color
	m.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	if add: m.blend_mode = BaseMaterial3D.BLEND_MODE_ADD
	m.cull_mode = BaseMaterial3D.CULL_DISABLED
	return m

static func _fade_free(node: Node, time: float) -> void:
	var tw := node.create_tween()
	tw.tween_interval(time)
	tw.tween_callback(node.queue_free)

static func flash(parent: Node, at: Vector3) -> void:
	var light := OmniLight3D.new()
	light.light_color = Color("#ffc47a")
	light.light_energy = 3.0
	light.omni_range = 5.0
	parent.add_child(light)
	light.global_position = at
	var tw := light.create_tween()
	tw.tween_property(light, "light_energy", 0.0, 0.06)
	tw.tween_callback(light.queue_free)
	var q := MeshInstance3D.new()
	var s := SphereMesh.new(); s.radius = 0.06; s.height = 0.12
	q.mesh = s
	q.material_override = _unshaded(Color(1.0, 0.8, 0.4, 0.9))
	q.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	parent.add_child(q)
	q.global_position = at
	_fade_free(q, 0.04)

static func tracer(parent: Node, from: Vector3, to: Vector3) -> void:
	var d := to - from
	var len := d.length()
	if len < 1.0: return
	var mi := MeshInstance3D.new()
	var box := BoxMesh.new()
	box.size = Vector3(0.012, 0.012, minf(len, 4.0))
	mi.mesh = box
	mi.material_override = _unshaded(Color(1.0, 0.85, 0.55, 0.85))
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	parent.add_child(mi)
	mi.global_position = from
	mi.look_at(to, Vector3.UP if absf(d.normalized().y) < 0.99 else Vector3.RIGHT)
	var tw := mi.create_tween()
	var travel := len / 400.0  # bala a 400 m/s visuais
	tw.tween_property(mi, "global_position", to, travel)
	tw.tween_callback(mi.queue_free)

## Pedacinhos que voam e caem, cada um com tween próprio (mais leve e previsível que partículas).
static func _particles(parent: Node, at: Vector3, normal: Vector3, color: Color, amount: int, speed: float, size: float, life: float) -> void:
	var mat := StandardMaterial3D.new()
	mat.albedo_color = color
	mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED if color.v > 0.9 else BaseMaterial3D.SHADING_MODE_PER_PIXEL
	var mesh := SphereMesh.new()
	mesh.radius = 0.012 * size; mesh.height = 0.024 * size
	mesh.radial_segments = 6; mesh.rings = 3
	for i in amount:
		var mi := MeshInstance3D.new()
		mi.mesh = mesh
		mi.material_override = mat
		mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		parent.add_child(mi)
		mi.global_position = at
		var dir := (normal + Vector3(randf_range(-0.7, 0.7), randf_range(-0.4, 0.8), randf_range(-0.7, 0.7))).normalized()
		var v := dir * randf_range(speed * 0.4, speed)
		var t := randf_range(life * 0.6, life)
		var end_pos := at + v * t + Vector3.DOWN * 4.9 * t * t
		var tw := mi.create_tween()
		tw.set_parallel(true)
		tw.tween_property(mi, "global_position", end_pos, t)
		tw.tween_property(mi, "scale", Vector3.ONE * 0.2, t)
		tw.chain().tween_callback(mi.queue_free)

static func impact(parent: Node, at: Vector3, normal: Vector3, material: String) -> void:
	var dust := Color("#c8b089") if material in ["sand", "sandstone", "ground", "clay"] else Color("#9a948c")
	if material in ["wood", "door"]: dust = Color("#7a5634")
	_particles(parent, at + normal * 0.02, normal, dust, 10, 3.0, 2.2, 0.6)
	_particles(parent, at + normal * 0.02, normal, Color(1.0, 0.8, 0.45), 5, 6.0, 0.6, 0.15)
	# marca de bala
	var dec := Decal.new()
	dec.size = Vector3(0.09, 0.1, 0.09)
	if _hole == null:
		var img := Image.create(32, 32, false, Image.FORMAT_RGBA8)
		for y in 32:
			for x in 32:
				var r := Vector2(x - 15.5, y - 15.5).length() / 16.0
				img.set_pixel(x, y, Color(0.06, 0.05, 0.04, pow(clampf(1.0 - r, 0, 1), 0.6) * 0.95))
		_hole = ImageTexture.create_from_image(img)
	dec.texture_albedo = _hole
	parent.add_child(dec)
	dec.global_position = at
	var up := normal
	var side := up.cross(Vector3.FORWARD if absf(up.z) < 0.9 else Vector3.RIGHT).normalized()
	dec.global_basis = Basis(side, up, side.cross(up)).orthonormalized()
	_decals.append(dec)
	while _decals.size() > MAX_DECALS:
		var old = _decals.pop_front()
		if is_instance_valid(old): old.queue_free()

static func blood(parent: Node, at: Vector3, back: Vector3, head: bool) -> void:
	_particles(parent, at, back, Color("#8a0d0d"), 18 if head else 10, 3.5, 2.5, 0.5)

## Explosão: bola de fogo que cresce e some, luz forte, poeira e fumaça escura.
static func explosion(parent: Node, at: Vector3, size: float) -> void:
	var light := OmniLight3D.new()
	light.light_color = Color("#ffb060")
	light.light_energy = 12.0 * size
	light.omni_range = 10.0 * size
	parent.add_child(light)
	light.global_position = at + Vector3.UP * 0.5
	var tl := light.create_tween()
	tl.tween_property(light, "light_energy", 0.0, 0.5)
	tl.tween_callback(light.queue_free)
	var ball := MeshInstance3D.new()
	var sm := SphereMesh.new(); sm.radius = 0.5; sm.height = 1.0
	ball.mesh = sm
	var mat := _unshaded(Color(1.0, 0.6, 0.2, 0.95))
	ball.material_override = mat
	ball.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	parent.add_child(ball)
	ball.global_position = at
	ball.scale = Vector3.ONE * 0.3
	var tb := ball.create_tween()
	tb.set_parallel(true)
	tb.tween_property(ball, "scale", Vector3.ONE * 4.0 * size, 0.25)
	tb.tween_property(mat, "albedo_color:a", 0.0, 0.35)
	tb.chain().tween_callback(ball.queue_free)
	_particles(parent, at, Vector3.UP, Color("#5a4a3a"), int(30 * size), 9.0 * size, 4.0, 1.2)
	_particles(parent, at, Vector3.UP, Color(1.0, 0.75, 0.35), int(20 * size), 14.0 * size, 1.5, 0.5)
	smoke_puffs(parent, at, 1.6 * size, 3.0, Color(0.18, 0.16, 0.14, 0.6), 8)

## Flash: clarão branco rápido.
static func flash_burst(parent: Node, at: Vector3) -> void:
	var light := OmniLight3D.new()
	light.light_color = Color.WHITE
	light.light_energy = 30.0
	light.omni_range = 18.0
	parent.add_child(light)
	light.global_position = at
	var tl := light.create_tween()
	tl.tween_property(light, "light_energy", 0.0, 0.25)
	tl.tween_callback(light.queue_free)

static var _puff_tex: GradientTexture2D

## Textura redonda de borda macia para as nuvens.
static func _puff_texture() -> GradientTexture2D:
	if _puff_tex: return _puff_tex
	var g := Gradient.new()
	g.set_color(0, Color(1, 1, 1, 1))
	g.add_point(0.45, Color(1, 1, 1, 0.75))
	g.set_color(g.get_point_count() - 1, Color(1, 1, 1, 0))
	var t := GradientTexture2D.new()
	t.gradient = g
	t.fill = GradientTexture2D.FILL_RADIAL
	t.fill_from = Vector2(0.5, 0.5)
	t.fill_to = Vector2(1.0, 0.5)
	t.width = 128; t.height = 128
	_puff_tex = t
	return t

## Nuvem de fumaça feita de sprites macios virados para a câmera. Cresce, fica e some.
static func smoke_puffs(parent: Node, at: Vector3, radius: float, life: float, color: Color, count: int) -> Node3D:
	var root := Node3D.new()
	parent.add_child(root)
	root.global_position = at
	var mat := StandardMaterial3D.new()
	mat.albedo_color = color
	mat.albedo_texture = _puff_texture()
	mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	mat.billboard_mode = BaseMaterial3D.BILLBOARD_ENABLED
	mat.billboard_keep_scale = true
	mat.roughness = 1.0
	mat.disable_receive_shadows = false
	var quad := QuadMesh.new(); quad.size = Vector2(2, 2)
	for i in count:
		var mi := MeshInstance3D.new()
		mi.mesh = quad
		mi.material_override = mat
		mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		root.add_child(mi)
		var off := Vector3(randf_range(-1, 1), randf_range(0.0, 0.9), randf_range(-1, 1)) * radius * 0.65
		mi.position = off * 0.15
		mi.scale = Vector3.ONE * 0.2
		var final := radius * randf_range(0.6, 0.95)
		var tw := mi.create_tween()
		tw.set_parallel(true)
		tw.tween_property(mi, "position", off + Vector3.UP * radius * 0.3, 1.3).set_ease(Tween.EASE_OUT).set_trans(Tween.TRANS_CUBIC)
		tw.tween_property(mi, "scale", Vector3.ONE * final, 1.3).set_ease(Tween.EASE_OUT).set_trans(Tween.TRANS_CUBIC)
		# deriva lenta, para a nuvem parecer viva
		tw.chain().tween_property(mi, "position", off + Vector3.UP * radius * 0.4 + Vector3(randf_range(-0.4, 0.4), 0, randf_range(-0.4, 0.4)), maxf(1.0, life - 1.3))
	var fade := root.create_tween()
	fade.tween_interval(maxf(0.0, life - 2.0))
	fade.tween_property(mat, "albedo_color:a", 0.0, 2.0)
	fade.tween_callback(root.queue_free)
	return root
