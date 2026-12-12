## Visual comum dos menus: painel escuro translúcido, botões grandes, destaque azul-noite.
class_name UiTheme

const ACCENT := Color("#4f7fd9")
const BG := Color(0.05, 0.07, 0.11, 0.88)

static func make() -> Theme:
	var t := Theme.new()
	t.default_font_size = 22
	var panel := StyleBoxFlat.new()
	panel.bg_color = BG
	panel.set_corner_radius_all(10)
	panel.set_content_margin_all(28)
	panel.border_color = Color(1, 1, 1, 0.08); panel.set_border_width_all(1)
	t.set_stylebox("panel", "PanelContainer", panel)
	for state in ["normal", "hover", "pressed", "focus", "disabled"]:
		var b := StyleBoxFlat.new()
		b.set_corner_radius_all(6)
		b.content_margin_left = 22; b.content_margin_right = 22
		b.content_margin_top = 10; b.content_margin_bottom = 10
		match state:
			"normal": b.bg_color = Color(1, 1, 1, 0.06)
			"hover": b.bg_color = ACCENT.darkened(0.25)
			"pressed": b.bg_color = ACCENT
			"focus": b.bg_color = Color(0, 0, 0, 0); b.border_color = ACCENT; b.set_border_width_all(2)
			"disabled": b.bg_color = Color(1, 1, 1, 0.02)
		t.set_stylebox(state, "Button", b)
	for st in ["normal", "hover", "pressed", "focus", "hover_pressed"]:
		var e := StyleBoxEmpty.new(); e.content_margin_left = 4
		t.set_stylebox(st, "CheckBox", e)
	t.set_color("font_color", "Button", Color("#e6ebf2"))
	t.set_color("font_hover_color", "Button", Color.WHITE)
	t.set_color("font_color", "Label", Color("#e6ebf2"))
	return t

static func title(text: String, size := 44) -> Label:
	var l := Label.new()
	l.text = text
	l.add_theme_font_size_override("font_size", size)
	l.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	return l

static func button(text: String, cb: Callable, min_w := 320) -> Button:
	var b := Button.new()
	b.text = text
	b.custom_minimum_size = Vector2(min_w, 0)
	b.pressed.connect(cb)
	return b

## Caixa centralizada na tela com um painel dentro; devolve a coluna para preencher.
static func centered_panel(parent: Control) -> VBoxContainer:
	var center := CenterContainer.new()
	center.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	parent.add_child(center)
	var panel := PanelContainer.new()
	center.add_child(panel)
	var col := VBoxContainer.new()
	col.add_theme_constant_override("separation", 12)
	panel.add_child(col)
	return col
