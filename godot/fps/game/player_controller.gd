## Você: teclado e mouse, câmera em primeira pessoa e a arma na tela.
## O movimento roda a 64 ticks/s; a câmera interpola entre ticks e o mouse gira na hora.
class_name PlayerController
extends Node

var game: Node
var me: Actor
var cam: Camera3D
var vm_cam: Camera3D
var vm_root: Node3D
var vm_model: Node3D
var vm_id := ""
var prev_pos := Vector3.ZERO
var sensitivity := 0.0022
var base_fov := 90.0
var land_kick := 0.0
var bob := 0.0
var sway := Vector2.ZERO
var jump_queued := false
var step_dist := 0.0

func setup(g: Node, a: Actor) -> void:
	game = g; me = a
	cam = Camera3D.new()
	cam.fov = base_fov
	cam.near = 0.03
	cam.cull_mask = 1
	game.add_child(cam)
	cam.current = true
	# arma num viewport próprio por cima da cena: nunca entra na parede
	var container := SubViewportContainer.new()
	container.stretch = true
	container.set_anchors_preset(Control.PRESET_FULL_RECT)
	container.mouse_filter = Control.MOUSE_FILTER_IGNORE
	var layer := CanvasLayer.new()
	layer.layer = 0
	game.add_child(layer)
	layer.add_child(container)
	var vp := SubViewport.new()
	vp.transparent_bg = true
	vp.own_world_3d = true
	vp.msaa_3d = Viewport.MSAA_4X
	container.add_child(vp)
	vm_cam = Camera3D.new()
	vm_cam.fov = 68.0
	vm_cam.near = 0.01
	vp.add_child(vm_cam)
	var light := DirectionalLight3D.new()
	light.rotation = Vector3(deg_to_rad(-40), deg_to_rad(-30), 0)
	light.light_energy = 1.0
	vp.add_child(light)
	var env := Environment.new()
	env.background_mode = Environment.BG_CLEAR_COLOR
	env.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	env.ambient_light_color = Color("#c9c0b0")
	env.ambient_light_energy = 0.45
	env.tonemap_mode = Environment.TONE_MAPPER_ACES
	var we := WorldEnvironment.new(); we.environment = env
	vp.add_child(we)
	vm_root = Node3D.new()
	vm_cam.add_child(vm_root)
	Input.mouse_mode = Input.MOUSE_MODE_CAPTURED
	apply_settings()

## Lê sensibilidade e campo de visão das opções.
func apply_settings() -> void:
	sensitivity = Settings.sensitivity * 0.001
	base_fov = Settings.fov

func _unhandled_input(event: InputEvent) -> void:
	if event is InputEventMouseMotion and Input.mouse_mode == Input.MOUSE_MODE_CAPTURED and me.alive:
		var zoom_scale := cam.fov / base_fov
		me.yaw -= event.relative.x * sensitivity * zoom_scale
		me.pitch = clampf(me.pitch - event.relative.y * sensitivity * zoom_scale, -deg_to_rad(89), deg_to_rad(89))
		sway += Vector2(event.relative.x, event.relative.y) * 0.00025
	elif event is InputEventKey and event.pressed and event.physical_keycode == KEY_ESCAPE:
		if game.hud.menu_open(): return  # a loja fecha sozinha
		get_viewport().set_input_as_handled()
		game.pause.open()
	elif event is InputEventMouseButton and event.pressed and Input.mouse_mode != Input.MOUSE_MODE_CAPTURED and not game.hud.menu_open():
		Input.mouse_mode = Input.MOUSE_MODE_CAPTURED
	elif event.is_action_pressed("jump"):
		jump_queued = true
	elif event.is_action_pressed("slot1"): me.switch_to("primary")
	elif event.is_action_pressed("slot2"): me.switch_to("pistol")
	elif event.is_action_pressed("slot3"): me.switch_to("knife")
	elif event.is_action_pressed("slot4"): me.switch_to("grenade")
	elif event.is_action_pressed("reload"): me.reload()
	elif event.is_action_pressed("alt") and me.alive:
		var w := Combat.weapon(me.current)
		if w.has("zoom"): me.scoped = (me.scoped + 1) % (w.zoom.size() + 1)
		elif me.current == "knife" or me.current in Actor.GRENADES: me.fire(true)
	elif event is InputEventKey and event.pressed and event.physical_keycode == KEY_ENTER and game.phase == "over":
		game.restart()

func _physics_process(dt: float) -> void:
	prev_pos = me.body.pos
	me.using = me.alive and Input.is_action_pressed("use") and Input.mouse_mode == Input.MOUSE_MODE_CAPTURED
	if not me.alive: return
	var frozen: bool = game.frozen()
	var input := {
		"forward": 0.0 if (frozen or game.bomb.progress_for(me) >= 0.0) else Input.get_action_strength("forward") - Input.get_action_strength("back"),
		"right": 0.0 if (frozen or game.bomb.progress_for(me) >= 0.0) else Input.get_action_strength("right") - Input.get_action_strength("left"),
		"yaw": me.yaw,
		"jump": (jump_queued or Input.is_action_pressed("jump")) and not frozen,
		"crouch": Input.is_action_pressed("crouch"),
		"walk": Input.is_action_pressed("walk"),
	}
	jump_queued = false
	var fall := Movement.step(me.body, input, game.world.boxes, dt)
	me.duck = Movement.step_duck(me.duck, me.body.crouched, dt)
	if fall > Data.physics.landSpeed: land_kick = minf(0.12, fall * 0.012)
	# passos (Shift e agachado são silenciosos)
	if me.body.grounded and not input.walk and not me.body.crouched:
		step_dist += Movement.hspeed(me.body) * dt
		if step_dist > 2.2:
			step_dist = 0.0

func _process(delta: float) -> void:
	var t0 := Time.get_ticks_usec()
	_frame(delta)
	game.prof["jogador"] = game.prof.get("jogador", 0.0) + (Time.get_ticks_usec() - t0)

func _frame(delta: float) -> void:
	var frac := Engine.get_physics_interpolation_fraction()
	var pos := prev_pos.lerp(me.body.pos, frac) if me.alive else me.body.pos
	var eye := pos + Vector3.UP * Movement.eye_height(me.duck)
	land_kick = move_toward(land_kick, 0.0, delta * 0.6)
	var speed := Movement.hspeed(me.body)
	if me.body.grounded: bob += delta * speed * 1.7
	var bob_amt := clampf(speed / 6.35, 0, 1) * (1.0 if me.body.grounded else 0.0)
	if not me.alive:
		eye = me.body.pos + Vector3.UP * 0.4
	cam.global_position = eye + Vector3.DOWN * land_kick
	var p := me.pitch + me.punch.y * 2.0
	cam.global_rotation = Vector3(p, me.yaw + me.punch.x * 2.0, 0)
	# zoom da luneta
	var w := Combat.weapon(me.current)
	var target_fov := base_fov
	if me.scoped > 0 and w.has("zoom"): target_fov = w.zoom[me.scoped - 1]
	cam.fov = target_fov
	# tiro: automático segura, semi precisa soltar
	if me.alive and not game.frozen() and Input.mouse_mode == Input.MOUSE_MODE_CAPTURED and not game.hud.menu_open():
		var auto: bool = w.automatic
		if (auto and Input.is_action_pressed("fire")) or Input.is_action_just_pressed("fire"):
			me.fire(false)
	_viewmodel(delta, bob_amt)

const ANCHOR := Vector3(0.2, -0.2, -0.5)
var vm_weapon: Node3D
var vm_arm: FpArms.Arm
var vm_arm_target := {}
var vm_arm_wait := 0

## Monta a arma da tela: modelo, punho direito avulso e braço de apoio com IK.
func _build_viewmodel() -> void:
	if vm_weapon: vm_weapon.queue_free()
	vm_arm = null
	var v := FpArms.view(me.current)
	vm_weapon = Node3D.new()
	vm_weapon.position = v.offset
	vm_weapon.rotation = Vector3(v.get("pitch", 0.0), v.yaw, v.get("roll", 0.0))
	vm_root.add_child(vm_weapon)
	vm_model = WeaponModels.make(me.current)
	vm_weapon.add_child(vm_model)
	var full: bool = v.get("full_arm", false)
	if not full: vm_weapon.add_child(FpArms.place_fist(v.right))
	var g = v.right if full else v.get("left")
	if g != null:
		var side := "right" if full else "left"
		vm_arm = FpArms.make_arm(me.team, side)
		# o ombro fica onde o corpo estaria e não gira com a arma inclinada
		vm_arm.root.transform = Transform3D(vm_weapon.basis.inverse(), vm_weapon.transform.affine_inverse() * FpArms.CHEST)
		vm_weapon.add_child(vm_arm.root)
		var along: Vector3 = g.along
		var palm: Vector3 = g.palm
		if not full:  # mão esquerda: espelha o agarre
			along.x = -along.x; palm.x = -palm.x
		vm_arm_target = {"at": g.at, "along": along.normalized(), "palm": palm.normalized()}
		vm_arm_wait = 2   # mede e posa depois que entrar na árvore

func _place_arm() -> void:
	if vm_arm == null: return
	if not vm_arm.ready: vm_arm.measure()
	if not vm_arm.ready: return
	var xf := vm_weapon.global_transform
	var rot := xf.basis.orthonormalized()
	vm_arm.reach(xf * vm_arm_target.at, rot * vm_arm_target.along, rot * vm_arm_target.palm)

func _viewmodel(delta: float, bob_amt: float) -> void:
	if vm_id != me.current:
		vm_id = me.current
		_build_viewmodel()
		vm_root.position.y = ANCHOR.y - 0.3  # saque: sobe da parte de baixo
	if vm_arm_wait > 0:
		vm_arm_wait -= 1
		if vm_arm_wait == 0: _place_arm()
	sway = sway.lerp(Vector2.ZERO, 1.0 - exp(-delta * 10.0))
	var reloading := me.now() < me.reload_until
	var walk_bob := Vector3(sin(bob) * 0.014 * bob_amt, -absf(cos(bob)) * 0.012 * bob_amt, 0)
	var target := ANCHOR + walk_bob + Vector3(-sway.x, sway.y, 0)
	if me.body.crouched: target += Vector3(-0.02, 0.01, 0.02)
	if reloading: target += Vector3(0, -0.1, 0.04)
	target.z += me.kick * 0.045
	# respiração parado
	target.y += sin(me.now() * 1.6) * 0.003
	vm_root.position = vm_root.position.lerp(target, 1.0 - exp(-delta * 14.0))
	var reload_tilt := 0.0
	if reloading:
		var total: float = Combat.weapon(me.current).reloadMs / 1000.0
		reload_tilt = sin(clampf(1.0 - (me.reload_until - me.now()) / total, 0, 1) * PI)
	vm_root.rotation = Vector3(me.kick * 0.07 - reload_tilt * 0.35, sway.x * 2.0, reload_tilt * 0.5 - sway.x * 1.5)
	vm_root.visible = me.alive and me.scoped == 0
	vm_cam.fov = 70.0

func muzzle_position() -> Vector3:
	var len := 0.75 if me.current in ["ak47", "m4a1"] else (1.1 if me.current == "awp" else (0.9 if me.current == "shotgun" else 0.25))
	return cam.global_position + cam.global_basis * Vector3(0.12, -0.1, -len * 0.6)
