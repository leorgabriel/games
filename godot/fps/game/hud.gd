## Tela: vida, colete, munição, dinheiro, relógio, placar, mira dinâmica, hitmarker,
## kill feed, mensagens, loja (B) e tabela (Tab).
class_name Hud
extends CanvasLayer

var game: Node
var root: Control
var lbl_health: Label
var lbl_armor: Label
var lbl_ammo: Label
var lbl_money: Label
var lbl_clock: Label
var lbl_score: Label
var lbl_msg: Label
var msg_until := 0.0
var feed: VBoxContainer
var cross: Control
var hit_until := 0.0
var hit_head := false
var hit_kill := false
var dmg_rect: ColorRect
var scope: Control
var buy_panel: PanelContainer
var board: PanelContainer
var board_text: RichTextLabel
var lbl_buy_hint: Label
var blind_rect: ColorRect
var progress: ProgressBar
var lbl_bomb: Label
var lbl_nades: Label
var lbl_fps: Label

func setup(g: Node) -> void:
	game = g
	layer = 5
	root = Control.new()
	root.set_anchors_preset(Control.PRESET_FULL_RECT)
	root.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(root)
	dmg_rect = ColorRect.new()
	dmg_rect.color = Color(0.7, 0, 0, 0)
	dmg_rect.set_anchors_preset(Control.PRESET_FULL_RECT)
	dmg_rect.mouse_filter = Control.MOUSE_FILTER_IGNORE
	root.add_child(dmg_rect)
	blind_rect = ColorRect.new()
	blind_rect.color = Color(1, 1, 1, 0)
	blind_rect.set_anchors_preset(Control.PRESET_FULL_RECT)
	blind_rect.mouse_filter = Control.MOUSE_FILTER_IGNORE
	scope = _Scope.new()
	scope.set_anchors_preset(Control.PRESET_FULL_RECT)
	scope.mouse_filter = Control.MOUSE_FILTER_IGNORE
	root.add_child(scope)
	cross = _Cross.new()
	cross.hud = self
	cross.set_anchors_preset(Control.PRESET_FULL_RECT)
	cross.mouse_filter = Control.MOUSE_FILTER_IGNORE
	root.add_child(cross)
	lbl_health = _label(36, Color("#e8e0c8"), Control.PRESET_BOTTOM_LEFT, Vector2(40, -70))
	lbl_armor = _label(36, Color("#e8e0c8"), Control.PRESET_BOTTOM_LEFT, Vector2(260, -70))
	lbl_ammo = _label(36, Color("#e8e0c8"), Control.PRESET_BOTTOM_RIGHT, Vector2(-300, -70))
	lbl_money = _label(30, Color("#9be07a"), Control.PRESET_BOTTOM_LEFT, Vector2(40, -130))
	lbl_clock = _label(30, Color.WHITE, Control.PRESET_CENTER_TOP, Vector2(-40, 14))
	lbl_score = _label(24, Color.WHITE, Control.PRESET_CENTER_TOP, Vector2(-90, 54))
	lbl_msg = _label(34, Color("#ffd27a"), Control.PRESET_CENTER, Vector2(-300, -220))
	lbl_msg.custom_minimum_size = Vector2(600, 0)
	lbl_msg.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	lbl_buy_hint = _label(18, Color("#cfd8e8"), Control.PRESET_BOTTOM_LEFT, Vector2(40, -170))
	lbl_bomb = _label(24, Color("#ff7a5c"), Control.PRESET_CENTER_TOP, Vector2(-160, 90))
	lbl_bomb.custom_minimum_size = Vector2(320, 0)
	lbl_bomb.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	lbl_nades = _label(20, Color("#cfd8e8"), Control.PRESET_BOTTOM_RIGHT, Vector2(-300, -120))
	progress = ProgressBar.new()
	progress.set_anchors_preset(Control.PRESET_CENTER)
	progress.position = Vector2(-160, 80)
	progress.custom_minimum_size = Vector2(320, 18)
	progress.show_percentage = false
	progress.visible = false
	root.add_child(progress)
	feed = VBoxContainer.new()
	feed.set_anchors_preset(Control.PRESET_TOP_RIGHT)
	feed.position = Vector2(-420, 20)
	feed.custom_minimum_size = Vector2(400, 0)
	root.add_child(feed)
	_build_buy()
	_build_board()
	root.add_child(blind_rect)  # por cima de tudo

func _label(size: int, color: Color, preset: int, offset: Vector2) -> Label:
	var l := Label.new()
	l.add_theme_font_size_override("font_size", size)
	l.add_theme_color_override("font_color", color)
	l.add_theme_color_override("font_shadow_color", Color(0, 0, 0, 0.8))
	l.add_theme_constant_override("shadow_offset_x", 2)
	l.add_theme_constant_override("shadow_offset_y", 2)
	l.set_anchors_preset(preset)
	l.position += offset
	l.mouse_filter = Control.MOUSE_FILTER_IGNORE
	root.add_child(l)
	return l

func _panel() -> PanelContainer:
	var p := PanelContainer.new()
	var sb := StyleBoxFlat.new()
	sb.bg_color = Color(0.05, 0.07, 0.12, 0.92)
	sb.set_corner_radius_all(10)
	sb.set_content_margin_all(18)
	p.add_theme_stylebox_override("panel", sb)
	p.set_anchors_preset(Control.PRESET_CENTER)
	p.visible = false
	root.add_child(p)
	return p

func _build_buy() -> void:
	buy_panel = _panel()
	buy_panel.position = Vector2(-260, -230)
	var box := VBoxContainer.new()
	box.custom_minimum_size = Vector2(520, 0)
	buy_panel.add_child(box)
	var title := Label.new(); title.text = "Loja (B fecha)"
	title.add_theme_font_size_override("font_size", 26)
	box.add_child(title)
	var items := [["ak47", "Fuzil K"], ["m4a1", "Fuzil M"], ["awp", "Precisão"], ["shotgun", "Escopeta"], ["kevlar", "Colete"], ["kevlar_helmet", "Colete + capacete"],
		["he", "Granada HE"], ["flash", "Flash"], ["smoke", "Fumaça"], ["kit", "Kit de desarme (CT)"]]
	var prices := {"kevlar": 650, "kevlar_helmet": 1000}
	for it in items:
		var b := Button.new()
		b.text = "%s  —  $%d" % [it[1], prices.get(it[0], Combat.PRICES.get(it[0], 0))]
		b.add_theme_font_size_override("font_size", 22)
		b.pressed.connect(func():
			if game.can_buy(game.player): game.buy(game.player, it[0]))
		box.add_child(b)

func _build_board() -> void:
	board = _panel()
	board.position = Vector2(-330, -260)
	board_text = RichTextLabel.new()
	board_text.bbcode_enabled = true
	board_text.fit_content = true
	board_text.custom_minimum_size = Vector2(660, 0)
	board_text.add_theme_font_size_override("normal_font_size", 20)
	board.add_child(board_text)

func menu_open() -> bool:
	return buy_panel.visible

func _unhandled_input(event: InputEvent) -> void:
	if buy_panel.visible and event is InputEventKey and event.pressed and event.physical_keycode == KEY_ESCAPE:
		get_viewport().set_input_as_handled()
		buy_panel.visible = false
		Input.mouse_mode = Input.MOUSE_MODE_CAPTURED
	elif event.is_action_pressed("buy"):
		buy_panel.visible = not buy_panel.visible and game.can_buy(game.player)
		Input.mouse_mode = Input.MOUSE_MODE_VISIBLE if buy_panel.visible else Input.MOUSE_MODE_CAPTURED

func message(text: String, secs: float) -> void:
	lbl_msg.text = text
	msg_until = game.now() + secs

func hitmarker(head: bool, kill: bool) -> void:
	hit_until = game.now() + 0.18
	hit_head = head; hit_kill = kill

func damage_flash(amount: float, _from: Actor) -> void:
	dmg_rect.color.a = clampf(dmg_rect.color.a + amount / 120.0, 0, 0.45)

func kill_feed(killer: Actor, victim: Actor, weapon: String, headshot: bool) -> void:
	var l := Label.new()
	var kname: String = killer.display_name if killer else "?"
	l.text = "%s  [%s%s]  %s" % [kname, Combat.NAMES.get(weapon, weapon), " ✚" if headshot else "", victim.display_name]
	l.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	l.add_theme_font_size_override("font_size", 18)
	var c: Color = CharacterRig.TEAM_COLOR[killer.team] if killer else Color.WHITE
	l.add_theme_color_override("font_color", c.lightened(0.3))
	l.add_theme_color_override("font_shadow_color", Color.BLACK)
	feed.add_child(l)
	var tw := l.create_tween()
	tw.tween_interval(5.0)
	tw.tween_callback(l.queue_free)

func _process(delta: float) -> void:
	var t0 := Time.get_ticks_usec()
	_update(delta)
	game.prof["hud"] = game.prof.get("hud", 0.0) + (Time.get_ticks_usec() - t0)

func _update(delta: float) -> void:
	if lbl_fps == null:
		lbl_fps = Label.new()
		lbl_fps.position = Vector2(12, 8)
		lbl_fps.add_theme_font_size_override("font_size", 16)
		lbl_fps.modulate = Color(0.7, 1, 0.7, 0.85)
		root.add_child(lbl_fps)
	lbl_fps.visible = Settings.show_fps
	if lbl_fps.visible: lbl_fps.text = "%d fps" % Engine.get_frames_per_second()
	var p: Actor = game.player
	var t: float = game.now()
	lbl_health.text = "✚ %d" % ceili(p.health)
	lbl_armor.text = ("⛨ %d%s" % [p.armor, " +C" if p.helmet else ""]) if p.armor > 0 else ""
	lbl_money.text = "$ %d" % p.money
	if p.current == "knife": lbl_ammo.text = Combat.NAMES.knife
	elif p.current in Actor.GRENADES: lbl_ammo.text = "%s ×%d" % [Combat.NAMES[p.current], p.grenades[p.current]]
	else: lbl_ammo.text = "%s  %d / %d" % [Combat.NAMES.get(p.current, "Pistola"), p.mag.get(p.current, 0), p.reserve.get(p.current, 0)]
	if t < p.reload_until: lbl_ammo.text += "  (recarregando)"
	var left: float = maxf(0.0, game.phase_end - t)
	lbl_clock.text = "%d:%02d" % [int(left) / 60, int(left) % 60]
	if game.phase == "freeze": lbl_clock.add_theme_color_override("font_color", Color("#7ab8ff"))
	else: lbl_clock.add_theme_color_override("font_color", Color.WHITE)
	lbl_score.text = "CT %d  ×  %d TR" % [game.score.ct, game.score.tr]
	lbl_msg.visible = t < msg_until
	lbl_buy_hint.text = "B: loja" if game.can_buy(p) else ""
	if buy_panel.visible and not game.can_buy(p):
		buy_panel.visible = false
		Input.mouse_mode = Input.MOUSE_MODE_CAPTURED
	dmg_rect.color.a = move_toward(dmg_rect.color.a, 0.0, delta * 0.8)
	scope.visible = p.scoped > 0 and p.alive
	board.visible = Input.is_action_pressed("scores")
	if board.visible: _fill_board()
	cross.queue_redraw()
	blind_rect.color.a = p.blindness() if p.alive else 0.0
	var pr: float = game.bomb.progress_for(p)
	progress.visible = pr >= 0.0
	if pr >= 0.0: progress.value = pr * 100.0
	var b: Bomb = game.bomb
	if b.planted and not b.defused and not b.exploded:
		lbl_bomb.text = "BOMBA NO %s  %.1f s" % [b.planted_site, b.time_left()]
		lbl_clock.text = ""
	elif b.carrier == p:
		lbl_bomb.text = "Você está com a bomba (E no local %s)" % ("A ou B")
	elif p.team == "ct" and b.planted and b.defused:
		lbl_bomb.text = "Bomba desarmada"
	else:
		lbl_bomb.text = ""
	var parts := []
	for g in Actor.GRENADES:
		if p.grenades[g] > 0: parts.append("%s ×%d" % [Combat.NAMES[g], p.grenades[g]])
	if p.defuse_kit: parts.append("Kit")
	lbl_nades.text = "  ".join(parts)

func _fill_board() -> void:
	var s := "[b]Placar[/b]   CT %d × %d TR\n\n" % [game.score.ct, game.score.tr]
	for team in ["ct", "tr"]:
		var col: String = "#7ab8ff" if team == "ct" else "#ffae5c"
		s += "[color=%s][b]%s[/b][/color]\n" % [col, "Contraterroristas" if team == "ct" else "Terroristas"]
		var list: Array = game.actors.filter(func(a): return a.team == team)
		list.sort_custom(func(a, b): return a.kills > b.kills)
		for a in list:
			s += "  %s%s   %d / %d   $%d\n" % [a.display_name, "" if a.alive else " (morto)", a.kills, a.deaths, a.money]
		s += "\n"
	board_text.text = s

class _Cross extends Control:
	var hud: Hud
	func _draw() -> void:
		var p: Actor = hud.game.player
		var c := size / 2.0
		if p.alive and p.scoped == 0 and p.current != "awp":
			var cone := Combat.inaccuracy(p.current, Movement.hspeed(p.body), p.body.grounded, p.body.crouched, p.shot_index if hud.game.now() - p.last_shot < 0.3 else 0, false)
			var gap := 4.0 + cone * 900.0 * (90.0 / 90.0)
			gap = minf(gap, 120.0)
			var col := Color(0.4, 1.0, 0.5, 0.95)
			for d in [Vector2.RIGHT, Vector2.LEFT, Vector2.UP, Vector2.DOWN]:
				draw_line(c + d * gap, c + d * (gap + 9), Color(0, 0, 0, 0.7), 4)
				draw_line(c + d * gap, c + d * (gap + 9), col, 2)
		if hud.game.now() < hud.hit_until:
			var col2 := Color.RED if hud.hit_kill else (Color("#ffcc33") if hud.hit_head else Color.WHITE)
			for d in [Vector2(1, 1), Vector2(-1, 1), Vector2(1, -1), Vector2(-1, -1)]:
				draw_line(c + d * 6, c + d * 14, col2, 2.5)

class _Scope extends Control:
	func _draw() -> void:
		var c := size / 2.0
		var r := size.y * 0.47
		draw_rect(Rect2(Vector2.ZERO, Vector2(c.x - r, size.y)), Color.BLACK)
		draw_rect(Rect2(Vector2(c.x + r, 0), Vector2(size.x - c.x - r, size.y)), Color.BLACK)
		draw_arc(c, r + 200, 0, TAU, 96, Color.BLACK, 400)
		draw_line(Vector2(c.x - r, c.y), Vector2(c.x + r, c.y), Color.BLACK, 1.5)
		draw_line(Vector2(c.x, c.y - r), Vector2(c.x, c.y + r), Color.BLACK, 1.5)
	func _notification(what: int) -> void:
		if what == NOTIFICATION_RESIZED: queue_redraw()
