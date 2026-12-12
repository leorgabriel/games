## Dados do jogo vindos de data/*.json (exportados do jogo web por
## scripts/games/fps/export-godot-data.ts) e o mapa de teclas.
extends Node

var maps: Dictionary
var weapons: Dictionary
var recoil: Dictionary
var physics: Dictionary
var hitboxes: Array
var multipliers: Dictionary

func _load(path: String) -> Variant:
	return JSON.parse_string(FileAccess.get_file_as_string(path))

func _init() -> void:
	maps = _load("res://data/maps.json")
	var w: Dictionary = _load("res://data/weapons.json")
	weapons = w.weapons
	recoil = w.recoil
	# Pistola de início de round (o jogo web não tinha): semiautomática, precisa parada.
	weapons["pistol"] = {"id": "pistol", "name": "Pistola", "slot": "secondary", "damage": 30, "armorRatio": 1.0,
		"magazine": 12, "reserve": 48, "reloadMs": 2200, "fireMs": 150, "range": 60, "pellets": 1, "automatic": false,
		"baseSpread": 0.003, "moveSpread": 0.05, "spreadPerShot": 0.006, "crouchFactor": 0.8, "recoilRecoverMs": 300,
		"recoilScale": 0.02, "punch": 0.012, "deployMs": 350}
	for g in [["he", "Granada HE"], ["flash", "Flash"], ["smoke", "Fumaça"]]:
		weapons[g[0]] = {"id": g[0], "name": g[1], "slot": "grenade", "damage": 0, "armorRatio": 1.0, "magazine": 0,
			"reserve": 0, "reloadMs": 0, "fireMs": 900, "range": 0, "pellets": 0, "automatic": false, "baseSpread": 0.0,
			"moveSpread": 0.0, "spreadPerShot": 0.0, "crouchFactor": 1.0, "recoilRecoverMs": 0, "recoilScale": 0.0,
			"punch": 0.0, "deployMs": 400}
		recoil[g[0]] = [[0, 0]]
	recoil["pistol"] = [[0, 0], [0.2, 1.2], [-0.3, 2.2], [0.4, 3.0], [-0.4, 3.6], [0.3, 4.0]]
	var b: Dictionary = _load("res://data/body.json")
	physics = b.physics
	hitboxes = b.hitboxes
	multipliers = b.multipliers
	_bind_keys()

func _key(action: String, code: Key) -> void:
	if not InputMap.has_action(action): InputMap.add_action(action)
	var e := InputEventKey.new()
	e.physical_keycode = code
	InputMap.action_add_event(action, e)

func _mouse(action: String, button: MouseButton) -> void:
	if not InputMap.has_action(action): InputMap.add_action(action)
	var e := InputEventMouseButton.new()
	e.button_index = button
	InputMap.action_add_event(action, e)

func _bind_keys() -> void:
	_key("forward", KEY_W); _key("back", KEY_S); _key("left", KEY_A); _key("right", KEY_D)
	_key("jump", KEY_SPACE); _mouse("jump", MOUSE_BUTTON_WHEEL_DOWN)
	_key("crouch", KEY_CTRL); _key("walk", KEY_SHIFT)
	_key("reload", KEY_R); _key("slot1", KEY_1); _key("slot2", KEY_2); _key("slot3", KEY_3); _key("slot4", KEY_4)
	_key("buy", KEY_B); _key("scores", KEY_TAB); _key("use", KEY_E)
	_mouse("fire", MOUSE_BUTTON_LEFT); _mouse("alt", MOUSE_BUTTON_RIGHT)
