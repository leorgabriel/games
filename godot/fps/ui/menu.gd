## Menu inicial: escolher o time e jogar, opções, sair.
extends Control

const GAME := "res://game/main.tscn"

var _main: Control

func _ready() -> void:
	# testes e simulações (variáveis FPS_*, ou sem tela) pulam o menu
	if OS.has_environment("FPS_SHOT_MENU"):
		_shot_test.call_deferred()
	else: for k in ["FPS_SHOT", "FPS_BENCH", "FPS_TEST_POSE", "FPS_TEST_NADES", "FPS_TEAM", "FPS_SKIP_MENU"]:
		if OS.has_environment(k):
			_start.call_deferred()
			return
	if DisplayServer.get_name() == "headless":
		_start.call_deferred()
		return
	Input.mouse_mode = Input.MOUSE_MODE_VISIBLE
	set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	theme = UiTheme.make()
	var bg := ColorRect.new()
	bg.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	bg.material = _bg_material()
	add_child(bg)
	_build_main()

func _build_main() -> void:
	_main = Control.new()
	_main.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	add_child(_main)
	var col := UiTheme.centered_panel(_main)
	col.add_child(UiTheme.title("ARENA TÁTICA", 56))
	var sub := Label.new()
	sub.text = "5 contra 5 · bomba · bots"
	sub.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	sub.modulate = Color(1, 1, 1, 0.6)
	col.add_child(sub)
	col.add_child(HSeparator.new())
	var pick := Label.new()
	pick.text = "Escolha seu time"
	pick.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	col.add_child(pick)
	var teams := HBoxContainer.new()
	teams.add_theme_constant_override("separation", 12)
	col.add_child(teams)
	var ct := _team_button("Contraterroristas", "defendem os bombsites", Color("#4f7fd9"), "ct")
	teams.add_child(ct)
	teams.add_child(_team_button("Terroristas", "plantam a bomba", Color("#d9a14f"), "tr"))
	teams.add_child(_team_button("Automático", "time sorteado", Color("#8a93a3"), "auto"))
	col.add_child(HSeparator.new())
	var row := HBoxContainer.new()
	row.alignment = BoxContainer.ALIGNMENT_CENTER
	row.add_theme_constant_override("separation", 12)
	row.add_child(UiTheme.button("Opções", _open_options, 200))
	row.add_child(UiTheme.button("Sair", func(): get_tree().quit(), 200))
	col.add_child(row)
	var hint := Label.new()
	hint.text = "WASD andar · Shift devagar · Ctrl agachar · B loja · E plantar/desarmar · Esc pausa"
	hint.add_theme_font_size_override("font_size", 15)
	hint.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	hint.modulate = Color(1, 1, 1, 0.5)
	col.add_child(hint)
	ct.grab_focus.call_deferred()

func _team_button(name: String, desc: String, color: Color, team: String) -> Button:
	var b := Button.new()
	b.text = "%s\n%s" % [name, desc]
	b.custom_minimum_size = Vector2(230, 110)
	var s := StyleBoxFlat.new()
	s.bg_color = color.darkened(0.55); s.set_corner_radius_all(8)
	s.border_color = color; s.border_width_bottom = 4
	b.add_theme_stylebox_override("normal", s)
	var h := s.duplicate(); h.bg_color = color.darkened(0.3)
	b.add_theme_stylebox_override("hover", h)
	b.add_theme_stylebox_override("focus", h)
	b.pressed.connect(func():
		Settings.team = team
		Settings.save()
		_start())
	return b

## Teste: print do menu (FPS_SHOT_MENU=caminho; FPS_SHOT_OPTIONS=1 abre as opções).
func _shot_test() -> void:
	if OS.has_environment("FPS_SHOT_OPTIONS"): _open_options()
	await get_tree().create_timer(1.5).timeout
	await RenderingServer.frame_post_draw
	get_viewport().get_texture().get_image().save_png(OS.get_environment("FPS_SHOT_MENU"))
	get_tree().quit()

func _open_options() -> void:
	_main.visible = false
	var o := OptionsPanel.new()
	add_child(o)
	o.closed.connect(func():
		o.queue_free()
		_main.visible = true)

func _start() -> void:
	get_tree().change_scene_to_file(GAME)

## Fundo: degradê azul-noite com um brilho de areia embaixo, animado devagar.
func _bg_material() -> ShaderMaterial:
	var sh := Shader.new()
	sh.code = """
shader_type canvas_item;
void fragment() {
	vec2 uv = UV;
	vec3 top = vec3(0.04, 0.06, 0.12);
	vec3 bottom = vec3(0.20, 0.14, 0.09);
	vec3 c = mix(top, bottom, smoothstep(0.2, 1.1, uv.y));
	float glow = exp(-pow((uv.y - 0.82) * 5.0, 2.0)) * (0.5 + 0.5 * sin(uv.x * 3.0 + TIME * 0.2));
	c += vec3(0.25, 0.16, 0.08) * glow * 0.35;
	COLOR = vec4(c, 1.0);
}
"""
	var m := ShaderMaterial.new()
	m.shader = sh
	return m
