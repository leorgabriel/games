## Modelos das armas: GLB do jogo web (cano para -Z, origem perto do punho) e uma pistola e
## faca feitas de caixas, que o jogo web não tinha.
class_name WeaponModels

const FILES := {"ak47": "ak74", "m4a1": "m4", "awp": "cheytac", "shotgun": "remington"}

static func _box(parent: Node3D, size: Vector3, at: Vector3, color: Color, metal := 0.6) -> void:
	var mi := MeshInstance3D.new()
	var m := BoxMesh.new(); m.size = size
	mi.mesh = m; mi.position = at
	var mat := StandardMaterial3D.new()
	mat.albedo_color = color; mat.metallic = metal; mat.roughness = 0.45
	mi.material_override = mat
	parent.add_child(mi)

static func make(id: String) -> Node3D:
	if FILES.has(id):
		return load("res://assets/models/%s.glb" % FILES[id]).instantiate()
	var root := Node3D.new()
	if id == "pistol":
		_pistol(root)
	elif id in ["he", "flash", "smoke"]:
		var col: Color = {"he": Color("#3d4a2a"), "flash": Color("#8a8f96"), "smoke": Color("#4d5a63")}[id]
		_box(root, Vector3(0.06, 0.1, 0.06), Vector3(0, 0, -0.05), col, 0.4)
		_box(root, Vector3(0.025, 0.03, 0.025), Vector3(0, 0.065, -0.05), Color("#999"), 0.8)
	elif id == "knife":
		_box(root, Vector3(0.006, 0.03, 0.16), Vector3(0, 0, -0.12), Color("#c9ced6"), 0.9)
		_box(root, Vector3(0.025, 0.03, 0.1), Vector3(0, -0.005, 0.0), Color("#222"), 0.1)
	return root

static func _mat(color: Color, metal: float, rough: float) -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	m.albedo_color = color; m.metallic = metal; m.roughness = rough
	return m

static func _mesh(parent: Node3D, mesh: Mesh, at: Vector3, mat: Material, rot := Vector3.ZERO) -> MeshInstance3D:
	var mi := MeshInstance3D.new()
	mi.mesh = mesh; mi.position = at; mi.rotation = rot
	mi.material_override = mat
	parent.add_child(mi)
	return mi

static func _bx(size: Vector3) -> BoxMesh:
	var b := BoxMesh.new(); b.size = size
	return b

## Pistola semiautomática de polímero: ferrolho de aço com ranhuras, cano aparente,
## armação com trilho, guarda-mato, cabo inclinado com textura, carregador, miras e cão.
## Origem no meio do cabo, cano para -Z (como os GLB das outras armas).
static func _pistol(root: Node3D) -> void:
	var steel := _mat(Color("#2a2c30"), 0.85, 0.32)
	var steel_dark := _mat(Color("#18191c"), 0.8, 0.4)
	var poly := _mat(Color("#1e1f22"), 0.0, 0.7)
	var grip_tex := _mat(Color("#232427"), 0.0, 0.95)
	var bright := _mat(Color("#9aa0a8"), 1.0, 0.2)
	var dot := _mat(Color("#e8f070"), 0.0, 0.4)
	dot.emission_enabled = true; dot.emission = Color("#c8e050"); dot.emission_energy_multiplier = 0.6
	# ferrolho
	_mesh(root, _bx(Vector3(0.028, 0.03, 0.19)), Vector3(0, 0.032, -0.065), steel)
	_mesh(root, _bx(Vector3(0.022, 0.006, 0.18)), Vector3(0, 0.049, -0.065), steel)  # topo chanfrado
	for i in 7:  # ranhuras de manejo atrás
		_mesh(root, _bx(Vector3(0.0295, 0.022, 0.0025)), Vector3(0, 0.032, 0.008 + i * 0.0055 - 0.02), steel_dark)
	_mesh(root, _bx(Vector3(0.029, 0.012, 0.03)), Vector3(0, 0.035, -0.04), steel_dark)  # janela de ejeção
	# cano
	var barrel := CylinderMesh.new(); barrel.top_radius = 0.0065; barrel.bottom_radius = 0.0065; barrel.height = 0.02
	_mesh(root, barrel, Vector3(0, 0.033, -0.163), bright, Vector3(PI / 2, 0, 0))
	var bore := CylinderMesh.new(); bore.top_radius = 0.0042; bore.bottom_radius = 0.0042; bore.height = 0.004
	_mesh(root, bore, Vector3(0, 0.033, -0.1735), _mat(Color.BLACK, 0, 1), Vector3(PI / 2, 0, 0))
	# miras com pontos
	_mesh(root, _bx(Vector3(0.005, 0.008, 0.006)), Vector3(0, 0.056, -0.15), steel_dark)
	_mesh(root, _bx(Vector3(0.0025, 0.0025, 0.002)), Vector3(0, 0.058, -0.1465), dot)
	_mesh(root, _bx(Vector3(0.02, 0.008, 0.007)), Vector3(0, 0.056, 0.02), steel_dark)
	for x in [-0.006, 0.006]:
		_mesh(root, _bx(Vector3(0.0025, 0.0025, 0.002)), Vector3(x, 0.058, 0.0165), dot)
	# armação, trilho e guarda-mato
	_mesh(root, _bx(Vector3(0.026, 0.02, 0.15)), Vector3(0, 0.008, -0.05), poly)
	_mesh(root, _bx(Vector3(0.022, 0.008, 0.05)), Vector3(0, -0.004, -0.1), poly)
	for i in 3:
		_mesh(root, _bx(Vector3(0.024, 0.003, 0.004)), Vector3(0, -0.0085, -0.085 - i * 0.012), steel_dark)
	var guard := TorusMesh.new(); guard.inner_radius = 0.019; guard.outer_radius = 0.024; guard.rings = 16; guard.ring_segments = 8
	_mesh(root, guard, Vector3(0, -0.012, -0.04), poly, Vector3(0, 0, PI / 2)).scale = Vector3(1, 0.55, 1.1)
	_mesh(root, _bx(Vector3(0.006, 0.02, 0.006)), Vector3(0, -0.008, -0.036), steel, Vector3(0.3, 0, 0))  # gatilho
	# cabo inclinado com textura, carregador e base
	var grip := Node3D.new()
	grip.position = Vector3(0, -0.01, 0.0); grip.rotation = Vector3(-0.28, 0, 0)
	root.add_child(grip)
	_mesh(grip, _bx(Vector3(0.03, 0.1, 0.045)), Vector3(0, -0.045, 0.006), grip_tex)
	for i in 6:
		_mesh(grip, _bx(Vector3(0.031, 0.003, 0.034)), Vector3(0, -0.012 - i * 0.014, 0.007), poly)
	_mesh(grip, _bx(Vector3(0.032, 0.012, 0.048)), Vector3(0, -0.1, 0.006), steel_dark)  # base do carregador
	_mesh(grip, _bx(Vector3(0.026, 0.02, 0.014)), Vector3(0, 0.0, 0.03), poly)  # rabo de castor
	# cão
	_mesh(root, _bx(Vector3(0.008, 0.014, 0.008)), Vector3(0, 0.045, 0.034), steel_dark, Vector3(-0.5, 0, 0))
