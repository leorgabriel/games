## Opções do jogador, salvas em user://opcoes.cfg e aplicadas na hora.
extends Node

const PATH := "user://opcoes.cfg"
const QUALITIES := ["baixa", "media", "alta", "ultra"]

var sensitivity := 2.2      # ×0.001 rad por pixel
var fov := 90.0
var quality := "alta"
var volume := 0.8           # 0..1
var fullscreen := true
var vsync := false
var max_fps := 0            # 0 = sem limite
var team := "ct"
var show_fps := false

signal changed

func _ready() -> void:
	load_file()
	apply()

func load_file() -> void:
	var c := ConfigFile.new()
	if c.load(PATH) != OK: return
	sensitivity = c.get_value("jogo", "sensibilidade", sensitivity)
	fov = c.get_value("jogo", "fov", fov)
	team = c.get_value("jogo", "time", team)
	quality = c.get_value("video", "qualidade", quality)
	fullscreen = c.get_value("video", "tela_cheia", fullscreen)
	vsync = c.get_value("video", "vsync", vsync)
	max_fps = c.get_value("video", "fps_max", max_fps)
	show_fps = c.get_value("video", "mostrar_fps", show_fps)
	volume = c.get_value("audio", "volume", volume)

func save() -> void:
	var c := ConfigFile.new()
	c.set_value("jogo", "sensibilidade", sensitivity)
	c.set_value("jogo", "fov", fov)
	c.set_value("jogo", "time", team)
	c.set_value("video", "qualidade", quality)
	c.set_value("video", "tela_cheia", fullscreen)
	c.set_value("video", "vsync", vsync)
	c.set_value("video", "fps_max", max_fps)
	c.set_value("video", "mostrar_fps", show_fps)
	c.set_value("audio", "volume", volume)
	c.save(PATH)

## Aplica o que vale para a janela e o som. A qualidade gráfica é lida pelo mapa ao montar
## (e por apply_quality, para trocar no meio da partida).
func apply() -> void:
	if not DisplayServer.get_name() == "headless":
		DisplayServer.window_set_mode(DisplayServer.WINDOW_MODE_FULLSCREEN if fullscreen else DisplayServer.WINDOW_MODE_MAXIMIZED)
		DisplayServer.window_set_vsync_mode(DisplayServer.VSYNC_ENABLED if vsync else DisplayServer.VSYNC_DISABLED)
	Engine.max_fps = max_fps
	AudioServer.set_bus_volume_db(0, linear_to_db(maxf(volume, 0.0001)))
	changed.emit()

## Qualidade efetiva (a variável FPS_QUALITY dos testes manda, se existir).
func q() -> String:
	var env := OS.get_environment("FPS_QUALITY")
	return env if env in QUALITIES else quality

## Configura ambiente, sombra e viewport para a qualidade escolhida.
func apply_quality(env: Environment, sun: DirectionalLight3D, vp: Viewport) -> void:
	var lvl := QUALITIES.find(q())
	env.sdfgi_enabled = lvl >= 3
	env.sdfgi_use_occlusion = true
	env.ssil_enabled = lvl >= 3
	env.ssao_enabled = lvl >= 1
	env.glow_enabled = lvl >= 1
	env.fog_enabled = lvl >= 1
	sun.shadow_enabled = true
	sun.directional_shadow_max_distance = [40.0, 70.0, 90.0, 120.0][lvl]
	RenderingServer.directional_shadow_atlas_set_size([1024, 2048, 4096, 8192][lvl], true)
	RenderingServer.directional_soft_shadow_filter_set_quality([0, 2, 3, 4][lvl] as RenderingServer.ShadowQuality)
	vp.msaa_3d = Viewport.MSAA_2X if lvl >= 3 else Viewport.MSAA_DISABLED
	vp.screen_space_aa = Viewport.SCREEN_SPACE_AA_FXAA
	# baixa: renderiza em 75% e sobe com FSR, para PCs fracos
	vp.scaling_3d_mode = Viewport.SCALING_3D_MODE_FSR if lvl == 0 else Viewport.SCALING_3D_MODE_BILINEAR
	vp.scaling_3d_scale = 0.75 if lvl == 0 else 1.0
