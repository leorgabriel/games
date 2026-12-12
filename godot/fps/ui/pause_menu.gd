## Pausa (Esc): continuar, opções, trocar de time, menu inicial, sair. Pausa o jogo todo.
class_name PauseMenu
extends CanvasLayer

var game
var _main: Control

func setup(g) -> void:
	game = g
	layer = 50
	process_mode = Node.PROCESS_MODE_ALWAYS
	visible = false

func is_open() -> bool:
	return visible

func toggle() -> void:
	if visible: close()
	else: open()

func open() -> void:
	if visible: return
	visible = true
	get_tree().paused = true
	Input.mouse_mode = Input.MOUSE_MODE_VISIBLE
	for c in get_children(): c.queue_free()
	var root := Control.new()
	root.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	root.theme = UiTheme.make()
	add_child(root)
	var dim := ColorRect.new()
	dim.color = Color(0, 0, 0, 0.45)
	dim.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	root.add_child(dim)
	_main = Control.new()
	_main.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	root.add_child(_main)
	var col := UiTheme.centered_panel(_main)
	col.add_child(UiTheme.title("Pausado", 40))
	var cont := UiTheme.button("Continuar", close)
	col.add_child(cont)
	col.add_child(UiTheme.button("Opções", func(): _options(root)))
	var other: String = "tr" if game.player.team == "ct" else "ct"
	col.add_child(UiTheme.button("Trocar para %s (nova partida)" % other.to_upper(), func():
		Settings.team = other
		Settings.save()
		_go("res://game/main.tscn")))
	col.add_child(UiTheme.button("Menu inicial", func(): _go("res://ui/menu.tscn")))
	col.add_child(UiTheme.button("Sair do jogo", func(): get_tree().quit()))
	cont.grab_focus.call_deferred()

func close() -> void:
	visible = false
	for c in get_children(): c.queue_free()
	get_tree().paused = false
	game.controller.apply_settings()
	Input.mouse_mode = Input.MOUSE_MODE_CAPTURED

func _options(root: Control) -> void:
	_main.visible = false
	var o := OptionsPanel.new()
	root.add_child(o)
	o.closed.connect(func():
		o.queue_free()
		_main.visible = true)

func _go(scene: String) -> void:
	get_tree().paused = false
	get_tree().change_scene_to_file(scene)

func _unhandled_input(event: InputEvent) -> void:
	if visible and event is InputEventKey and event.pressed and event.physical_keycode == KEY_ESCAPE and _main and _main.visible:
		get_viewport().set_input_as_handled()
		close()
