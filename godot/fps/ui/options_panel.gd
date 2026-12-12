## Tela de opções: mira, vídeo e som. Salva e aplica a cada mudança.
class_name OptionsPanel
extends Control

signal closed

var _fps_label: Label

func _ready() -> void:
	set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	theme = UiTheme.make()
	var col := UiTheme.centered_panel(self)
	col.add_child(UiTheme.title("Opções", 36))
	var grid := GridContainer.new()
	grid.columns = 2
	grid.add_theme_constant_override("h_separation", 24)
	grid.add_theme_constant_override("v_separation", 10)
	col.add_child(grid)

	_slider(grid, "Sensibilidade do mouse", 0.3, 8.0, 0.05, Settings.sensitivity, func(v): Settings.sensitivity = v, "%.2f")
	_slider(grid, "Campo de visão", 75, 110, 1, Settings.fov, func(v): Settings.fov = v, "%d°")
	_slider(grid, "Volume", 0, 1, 0.01, Settings.volume, func(v): Settings.volume = v, "%d%%", 100.0)

	var names := ["Baixa (PC fraco)", "Média", "Alta", "Ultra (luz indireta)"]
	_choice(grid, "Qualidade gráfica", names, Settings.QUALITIES.find(Settings.quality), func(i): Settings.quality = Settings.QUALITIES[i])
	var caps := [0, 60, 120, 144, 165, 240]
	var cap_names := caps.map(func(c): return "Sem limite" if c == 0 else str(c))
	_choice(grid, "Limite de FPS", cap_names, maxi(caps.find(Settings.max_fps), 0), func(i): Settings.max_fps = caps[i])
	_check(grid, "Tela cheia", Settings.fullscreen, func(on): Settings.fullscreen = on)
	_check(grid, "VSync", Settings.vsync, func(on): Settings.vsync = on)
	_check(grid, "Mostrar FPS", Settings.show_fps, func(on): Settings.show_fps = on)

	var note := Label.new()
	note.text = "A qualidade gráfica vale a partir da próxima partida."
	note.add_theme_font_size_override("font_size", 15)
	note.modulate = Color(1, 1, 1, 0.55)
	col.add_child(note)
	var back := UiTheme.button("Voltar", func(): closed.emit())
	back.size_flags_horizontal = Control.SIZE_SHRINK_CENTER
	col.add_child(back)
	back.grab_focus.call_deferred()

func _unhandled_input(event: InputEvent) -> void:
	if event is InputEventKey and event.pressed and event.physical_keycode == KEY_ESCAPE:
		get_viewport().set_input_as_handled()
		closed.emit()

func _changed() -> void:
	Settings.apply()
	Settings.save()

func _label(grid: GridContainer, text: String) -> void:
	var l := Label.new()
	l.text = text
	grid.add_child(l)

func _slider(grid: GridContainer, text: String, lo: float, hi: float, step: float, value: float, set_fn: Callable, fmt: String, show_mul := 1.0) -> void:
	_label(grid, text)
	var row := HBoxContainer.new()
	var s := HSlider.new()
	s.min_value = lo; s.max_value = hi; s.step = step; s.value = value
	s.custom_minimum_size = Vector2(260, 28)
	s.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	var v := Label.new()
	v.custom_minimum_size = Vector2(70, 0)
	v.text = fmt % (value * show_mul)
	s.value_changed.connect(func(x):
		set_fn.call(x)
		v.text = fmt % (x * show_mul)
		_changed())
	row.add_child(s); row.add_child(v)
	grid.add_child(row)

func _choice(grid: GridContainer, text: String, items: Array, selected: int, set_fn: Callable) -> void:
	_label(grid, text)
	var o := OptionButton.new()
	for it in items: o.add_item(it)
	o.selected = selected
	o.item_selected.connect(func(i):
		set_fn.call(i)
		_changed())
	grid.add_child(o)

func _check(grid: GridContainer, text: String, value: bool, set_fn: Callable) -> void:
	_label(grid, text)
	var c := CheckButton.new()
	c.button_pressed = value
	c.toggled.connect(func(on):
		set_fn.call(on)
		_changed())
	grid.add_child(c)
