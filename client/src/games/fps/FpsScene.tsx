import { memo, useEffect, useRef } from "react";
import type { Socket } from "socket.io-client";
import * as THREE from "three";
import { fpsMap, type FpsBox, type FpsMapId, type FpsTeam } from "../../../../games/fps/shared/map";
import { eyeHeight, FPS_MAX_PITCH, FPS_PHYSICS, horizontalSpeed, stepDuck, type FpsInput } from "../../../../games/fps/shared/movement";
import { raycastWorld } from "../../../../games/fps/shared/raycast";
import { inaccuracy, recoilAt } from "../../../../games/fps/shared/recoil";
import type { FpsAmmoState, FpsEvent, FpsRosterEntry, FpsSnapshot, FpsSnapshotPlayer, FpsVec3 } from "../../../../games/fps/shared/types";
import { FPS_WEAPONS, loadoutWeapons, weaponForKey, type FpsLoadout, type FpsWeaponId } from "../../../../games/fps/shared/weapons";
import { FpsSync } from "./FpsSync";
import type { NetClock } from "./netClock";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { ACTION_TIMING, buildAvatarWeapon, buildViewModel, preloadWeapons, setWeaponEnvironment, type AvatarWeapon, type ViewModel } from "./weaponModels";
import { instantiateCharacter, loadCharacter, poseCharacter, preloadCharacters, STRIDE_PER_METER, TEAM_COLOR, type CharacterRig } from "./characterModel";
import { FpsAudio } from "./FpsAudio";
import { mapSurface, type MapSurface, type MapSurfaceName } from "./mapTextures";
import { lockPointer } from "./pointerLock";
import { qualityPreset, radiansPerCount, type FpsSettings } from "./fpsSettings";

/** Abaixo disso a resolução da cena desce; com folga acima de FPS_RAISE por alguns segundos, sobe. */
const FPS_TARGET_FLOOR = 50;
const FPS_RAISE = 57;

/**
 * A arma em primeira pessoa tem campo de visão próprio, como o `viewmodel_fov` do CS:GO:
 * não deforma com FOV alto e, desenhada num passe separado, não atravessa paredes.
 */
const VIEWMODEL_FOV = 68;
/** Campo de visão de referência do Source para a sensibilidade com zoom. */
const SOURCE_BASE_FOV = 90;
const SHIELD_COLOR = new THREE.Color("#25d7bc");
const BLACK = new THREE.Color(0, 0, 0);

type Props = {
  socket: Socket | null; myId: string;
  mapId: FpsMapId; myTeam: FpsTeam;
  /** Relógio do servidor compartilhado com o HUD (precisa ser a mesma instância durante a partida). */
  clock: NetClock;
  enabled?: boolean; paused?: boolean; settings: FpsSettings; loadout: FpsLoadout;
  onPause: () => void; onLockChange: (locked: boolean) => void;
  /** `scale`: fração da resolução nativa em uso pela resolução dinâmica (1 = cheia). */
  onCombat: (snapshot: FpsSnapshot) => void; onFps: (fps: number, scale: number) => void; onChatOpen: () => void;
  onScope: (level: number) => void;
};

/**
 * Junta as caixas de um material numa geometria só (uma chamada de desenho por material),
 * com UV em metros: a textura mantém a escala em parede comprida ou caixote pequeno.
 */
function mergedBoxes(boxes: FpsBox[], tile: number): THREE.BufferGeometry {
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [];
  const faces: [number, number, number, number[][]][] = [
    // normal (eixo, sinal) e os quatro cantos em fração da caixa (0 ou 1 por eixo)
    [0, 1, 0, [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]]], [0, -1, 0, [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]]],
    [1, 1, 0, [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]]], [1, -1, 0, [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]]],
    [2, 1, 0, [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]]], [2, -1, 0, [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]]],
  ];
  for (const box of boxes) {
    const min = [box.x - box.width / 2, box.y, box.z - box.depth / 2];
    const size = [box.width, box.height, box.depth];
    for (const [axis, sign, , corners] of faces) {
      const base = positions.length / 3;
      for (const corner of corners) {
        const p = [0, 1, 2].map((i) => min[i] + corner[i] * size[i]);
        positions.push(p[0], p[1], p[2]);
        const n = [0, 0, 0]; n[axis] = sign; normals.push(n[0], n[1], n[2]);
        // Paredes: (horizontal, altura); topo e fundo: (x, z). Em metros / tamanho da repetição.
        if (axis === 1) uvs.push(p[0] / tile, p[2] / tile);
        else uvs.push((axis === 0 ? p[2] : p[0]) / tile, p[1] / tile);
      }
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Cena 3D da partida. Memoizada: o HUD do FpsApp redesenha várias vezes por segundo (relógio,
 * FPS, ping) e nada disso deve tocar na cena; as props mutáveis são lidas por ref.
 */
export const FpsScene = memo(function FpsScene({ socket, myId, mapId, myTeam, clock, enabled = true, paused = false, settings, loadout, onPause, onLockChange, onCombat, onFps, onChatOpen, onScope }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const onLockChangeRef = useRef(onLockChange); onLockChangeRef.current = onLockChange;
  const onCombatRef = useRef(onCombat); onCombatRef.current = onCombat;
  const enabledRef = useRef(enabled); enabledRef.current = enabled;
  const pausedRef = useRef(paused); pausedRef.current = paused;
  const settingsRef = useRef(settings); settingsRef.current = settings;
  const loadoutRef = useRef(loadout); loadoutRef.current = loadout;
  const onPauseRef = useRef(onPause); onPauseRef.current = onPause;
  const onFpsRef = useRef(onFps); onFpsRef.current = onFps;
  const onChatOpenRef = useRef(onChatOpen); onChatOpenRef.current = onChatOpen;
  const onScopeRef = useRef(onScope); onScopeRef.current = onScope;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const MAP = fpsMap(mapId);
    const extent = MAP.halfSize * 2;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#c5b393");
    scene.fog = new THREE.Fog("#c5b393", extent * 0.5, extent * 1.5);
    const camera = new THREE.PerspectiveCamera(settingsRef.current.fov, 1, .06, extent * 2);
    // O perfil é lido uma vez: trocar de qualidade remonta a cena (o antialias não muda depois).
    const preset = qualityPreset(settingsRef.current.quality);
    const renderer = new THREE.WebGLRenderer({ antialias: preset.antialias, powerPreference: "high-performance", stencil: false });
    let renderScale: number = preset.startScale;
    const basePixelRatio = () => Math.min(window.devicePixelRatio, preset.maxPixelRatio);
    renderer.setPixelRatio(basePixelRatio() * renderScale);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.45;
    renderer.autoClear = false; // a arma é desenhada por cima, num segundo passe
    host.appendChild(renderer.domElement);

    // Reflexo só para o metal das armas com textura; o mapa continua com a luz de antes.
    const pmrem = new THREE.PMREMGenerator(renderer);
    const weaponEnvironment = pmrem.fromScene(new RoomEnvironment(), .04).texture;
    pmrem.dispose();
    setWeaponEnvironment(weaponEnvironment);

    scene.add(new THREE.HemisphereLight("#e6eefb", "#9d7a52", 2));
    const sun = new THREE.DirectionalLight("#ffe9c2", 2.3); sun.position.set(-25, 40, -15); scene.add(sun);

    // Nos perfis leves a textura vai sem relevo, que é uma leitura a mais por pixel.
    const anisotropy = Math.min(preset.pbrMap ? 8 : 4, renderer.capabilities.getMaxAnisotropy());
    const mapMaterial = (look: MapSurface, map = look.map, bump = look.bump): THREE.Material => preset.pbrMap
      ? new THREE.MeshStandardMaterial({ map, bumpMap: bump, bumpScale: look.bumpScale, roughness: look.roughness })
      : new THREE.MeshLambertMaterial({ map });
    const surfaces = new Map<MapSurfaceName, MapSurface>();
    const surfaceFor = (name: MapSurfaceName): MapSurface => {
      let look = surfaces.get(name);
      if (!look) { look = mapSurface(name, anisotropy); surfaces.set(name, look); }
      return look;
    };

    const groundLook = surfaceFor("ground");
    for (const texture of [groundLook.map, groundLook.bump]) texture.repeat.set(extent / groundLook.tile, extent / groundLook.tile);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(extent, extent), mapMaterial(groundLook));
    ground.rotation.x = -Math.PI / 2; ground.position.y = -.025; scene.add(ground);

    const mapGeometries: THREE.BufferGeometry[] = [];
    const mapMaterials: THREE.Material[] = [];
    // Mapa com modelo próprio: desenha a malha original; as caixas (só colisão) ficam de fora.
    for (const name of MAP.model ? [] : [...new Set(MAP.boxes.map((item) => item.material))]) {
      if (name === "clip") continue;
      const look = surfaceFor(name);
      const geometry = mergedBoxes(MAP.boxes.filter((item) => item.material === name), look.tile);
      const material = mapMaterial(look);
      mapGeometries.push(geometry); mapMaterials.push(material);
      scene.add(new THREE.Mesh(geometry, material));
    }

    const modelTextures: THREE.Texture[] = [];
    let mapDisposed = false;
    if (MAP.model) {
      // O GLB vem com UV em metros e uma malha por tipo de superfície (nome do nó).
      const looks: Record<string, MapSurfaceName | undefined> = {
        floor: "sand", wall: "plaster", prop: "wood", wood: "wood", trunk: "wood",
      };
      new GLTFLoader().loadAsync(MAP.model).then((gltf) => {
        if (mapDisposed) return;
        gltf.scene.traverse((object) => {
          if (!(object instanceof THREE.Mesh)) return;
          const source = object.material as THREE.MeshStandardMaterial;
          const surfaceName = looks[object.name];
          let material: THREE.Material;
          if (surfaceName) {
            const look = surfaceFor(surfaceName);
            const tile = object.name === "trunk" ? 0.8 : look.tile;
            const [map, bump] = [look.map, look.bump].map((source) => {
              const copy = source.clone(); copy.repeat.set(1 / tile, 1 / tile); copy.needsUpdate = true;
              modelTextures.push(copy);
              return copy;
            });
            material = mapMaterial(look, map, bump);
            if (object.name === "trunk") (material as THREE.MeshLambertMaterial).color.set("#8a6a52");
          } else {
            // Folhagem, postes e detalhes pintados: cor do arquivo. Os pintados são blocos
            // grandes: ficam mais sóbrios e ganham a textura de pedra, tingida pela cor.
            const color = source.color.clone();
            const painted = object.name.startsWith("accent");
            let texture: THREE.Texture | null = null;
            if (painted) {
              color.lerp(new THREE.Color("#b9ab92"), .75);
              const look = surfaceFor("sandstone");
              texture = look.map.clone(); texture.repeat.set(1 / look.tile, 1 / look.tile); texture.needsUpdate = true;
              modelTextures.push(texture);
            }
            material = preset.pbrMap
              ? new THREE.MeshStandardMaterial({ color, map: texture, roughness: .9, side: source.side })
              : new THREE.MeshLambertMaterial({ color, map: texture, side: source.side });
          }
          source.dispose(); object.material = material;
          mapGeometries.push(object.geometry); mapMaterials.push(material);
        });
        gltf.scene.scale.set(MAP.modelScale ?? 1, 1, MAP.modelScale ?? 1);
        scene.add(gltf.scene);
      }).catch(() => { /* sem o visual, a partida segue: a colisão está no servidor */ });
    }

    // ---------- efeitos reaproveitados: nenhum tiro cria geometria, material ou timer ----------
    type Effect = { object: THREE.Line | THREE.Points; attribute: THREE.BufferAttribute; hideAt: number };
    const tracerMaterial = new THREE.LineBasicMaterial({ color: "#ffe6a3", transparent: true, opacity: .5 });
    const sparkMaterial = {
      hit: new THREE.PointsMaterial({ color: "#f5a56d", size: .09, transparent: true, opacity: .95 }),
      headshot: new THREE.PointsMaterial({ color: "#ffdf77", size: .09, transparent: true, opacity: .95 }),
    };
    const makeEffects = (count: number, points: number, build: (geometry: THREE.BufferGeometry) => THREE.Line | THREE.Points): Effect[] =>
      Array.from({ length: count }, () => {
        const attribute = new THREE.BufferAttribute(new Float32Array(points * 3), 3).setUsage(THREE.DynamicDrawUsage);
        const geometry = new THREE.BufferGeometry(); geometry.setAttribute("position", attribute);
        const object = build(geometry); object.visible = false; object.frustumCulled = false; scene.add(object);
        return { object, attribute, hideAt: 0 };
      });
    const tracers = makeEffects(24, 2, (geometry) => new THREE.Line(geometry, tracerMaterial));
    const sparks = makeEffects(8, 6, (geometry) => new THREE.Points(geometry, sparkMaterial.hit));
    let nextTracer = 0, nextSpark = 0;
    const tracerDirection = new THREE.Vector3(), tracerStart = new THREE.Vector3(), tracerEnd = new THREE.Vector3();
    const showTracer = (start: THREE.Vector3, end: THREE.Vector3, now: number) => {
      const effect = tracers[nextTracer++ % tracers.length];
      const array = effect.attribute.array as Float32Array;
      start.toArray(array, 0); end.toArray(array, 3);
      effect.attribute.needsUpdate = true; effect.object.visible = true; effect.hideAt = now + 70;
    };
    /** Faíscas no ponto exato do acerto (o `point` do evento hit). */
    const showSparks = (at: FpsVec3, headshot: boolean) => {
      const effect = sparks[nextSpark++ % sparks.length];
      const array = effect.attribute.array as Float32Array;
      for (let i = 0; i < 6; i++) {
        array[i * 3] = at.x + (Math.random() - .5) * .25;
        array[i * 3 + 1] = at.y + (Math.random() - .5) * .25;
        array[i * 3 + 2] = at.z + (Math.random() - .5) * .25;
      }
      effect.attribute.needsUpdate = true;
      effect.object.material = headshot ? sparkMaterial.headshot : sparkMaterial.hit;
      effect.object.visible = true; effect.hideAt = performance.now() + 240;
    };
    const expireEffects = (now: number) => {
      for (const effect of tracers) if (effect.object.visible && now >= effect.hideAt) effect.object.visible = false;
      for (const effect of sparks) if (effect.object.visible && now >= effect.hideAt) effect.object.visible = false;
    };

    // ---------- mira desenhada em DOM: atualizada direto, sem re-render do React ----------
    const crosshair = document.createElement("div");
    crosshair.className = "fps-reticle";
    for (const side of ["top", "bottom", "left", "right"]) {
      const bar = document.createElement("i"); bar.dataset.side = side; crosshair.appendChild(bar);
    }
    const dot = document.createElement("b"); crosshair.appendChild(dot);
    host.appendChild(crosshair);

    // Até o primeiro snapshot a câmera fica no primeiro ponto do time; depois, o servidor manda.
    const sync = new FpsSync(myId, MAP, myTeam, clock);
    const ownSpawns = MAP.spawns.filter((point) => point.team === myTeam);
    const spawn = (ownSpawns.length ? ownSpawns : MAP.spawns)[0];
    let yaw = spawn.yaw, pitch = 0;
    type Avatar = {
      group: THREE.Group; weapons: Map<FpsWeaponId, AvatarWeapon>; lastX: number; lastZ: number; stepAt: number;
      /** Peças articuladas, quando o modelo do soldado já chegou. */
      rig: CharacterRig | null;
      /** Fase da passada e velocidade suavizada (vem do snapshot, não da diferença entre quadros). */
      stride: number; speed: number;
      /** 0 a 1 suavizado: o avatar agacha e levanta sem pular de tamanho. */
      crouch: number;
      /** Quando o último tiro dele saiu, para o coice e o clarão. */
      firedAt: number; flashUntil: number;
      /** Materiais com luz do avatar, coletados quando os modelos chegam (não a cada quadro). */
      materials: THREE.MeshStandardMaterial[] | null;
      /** Último visual aplicado (proteção/morto): os materiais só são tocados quando muda. */
      look: string;
      held: FpsWeaponId | null;
    };
    const avatars = new Map<string, Avatar>();
    /**
     * Os materiais dos avatares nascem transparentes (opacidade 1 enquanto vivos). Assim o
     * fantasma de quem morreu não troca o shader no meio da partida, e a troca de opacidade
     * passa a valer de fato (antes o shader opaco ficava e ignorava a opacidade).
     */
    const collectAvatarMaterials = (entry: Avatar) => {
      const found = new Set<THREE.MeshStandardMaterial>();
      entry.group.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
          if (material instanceof THREE.MeshStandardMaterial) found.add(material);
        }
      });
      for (const material of found) if (!material.transparent) { material.transparent = true; material.needsUpdate = true; }
      entry.materials = [...found];
      entry.look = "";
    };
    let spectatingId: string | undefined;

    // ---------- arma em primeira pessoa ----------
    let selectedWeapon: FpsWeaponId = loadoutRef.current.primary;
    const viewModels = new Map<FpsWeaponId, ViewModel>();
    const viewHolder = new THREE.Group();
    const viewScene = new THREE.Scene();
    const viewCamera = new THREE.PerspectiveCamera(VIEWMODEL_FOV, 1, .01, 10);
    viewCamera.add(viewHolder); viewScene.add(viewCamera);
    // Mesma luz da cena; a câmera da arma gira junto com a do jogador, então o sol bate igual.
    viewScene.add(new THREE.HemisphereLight("#e6eefb", "#9d7a52", 2));
    const viewSun = new THREE.DirectionalLight("#ffe9c2", 2.3); viewSun.position.copy(sun.position); viewScene.add(viewSun);
    scene.add(camera);
    const viewModelFor = (id: FpsWeaponId): ViewModel => {
      let model = viewModels.get(id);
      if (!model) { model = buildViewModel(id, settingsRef.current.akSkin, myTeam); model.group.visible = false; viewHolder.add(model.group); viewModels.set(id, model); }
      return model;
    };
    let currentModel = viewModelFor(selectedWeapon);
    currentModel.group.visible = true;
    // As três armas do equipamento ficam prontas desde já: trocar no meio do tiroteio não monta modelo.
    for (const id of loadoutWeapons(loadoutRef.current)) viewModelFor(id);

    // ---------- aquecimento: shaders compilados e texturas na GPU antes do primeiro inimigo ----------
    // Sem isto, o primeiro avatar visível, a primeira faísca ou a troca para a AK travam o quadro
    // por dezenas de milissegundos enquanto o navegador compila e envia as texturas de 1024 px.
    let disposed = false;
    const warmUpGroup = new THREE.Group();
    const warmUp = async () => {
      const [[ct, tr]] = await Promise.all([preloadCharacters(), preloadWeapons()]);
      if (disposed) return;
      warmUpGroup.add(instantiateCharacter(ct, "ct").root, instantiateCharacter(tr, "tr").root);
      for (const id of Object.keys(FPS_WEAPONS) as FpsWeaponId[]) warmUpGroup.add(buildAvatarWeapon(id));
      // Os clones de arma são montados quando o modelo (já em cache) resolve: espera um ciclo.
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (disposed) return;
      const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: groundLook.map, transparent: true, depthWrite: false }));
      warmUpGroup.add(label);
      const textures = new Set<THREE.Texture>();
      const gather = (root: THREE.Object3D, makeTransparent: boolean) => root.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
          if (!(material instanceof THREE.MeshStandardMaterial)) continue;
          if (makeTransparent) material.transparent = true; // igual aos avatares (ver collectAvatarMaterials)
          for (const map of [material.map, material.normalMap, material.roughnessMap, material.metalnessMap]) if (map) textures.add(map);
        }
      });
      gather(warmUpGroup, true);
      scene.add(warmUpGroup);
      // Tudo que fica escondido entra na compilação só durante esta chamada (que é síncrona).
      const hiddenViews = viewHolder.children.filter((child) => !child.visible);
      const holderWasVisible = viewHolder.visible;
      for (const child of hiddenViews) child.visible = true;
      viewHolder.visible = true;
      gather(viewHolder, false);
      tracers[0].object.visible = sparks[0].object.visible = true;
      const compiling = Promise.all([renderer.compileAsync(scene, camera), renderer.compileAsync(viewScene, viewCamera)]);
      tracers[0].object.visible = sparks[0].object.visible = false;
      for (const child of hiddenViews) child.visible = false;
      viewHolder.visible = holderWasVisible;
      // O grupo fica na cena, invisível: mantém vivos os programas e texturas que os avatares reutilizam.
      warmUpGroup.visible = false;
      for (const texture of textures) renderer.initTexture(texture);
      await compiling;
    };
    warmUp().catch((error) => console.warn("Aquecimento da cena incompleto.", error));
    let drawUntil = 0, fireKick = 0;

    const audio = new FpsAudio(() => settingsRef.current.volume, preset.hrtf);

    // ---------- avatares ----------
    const makeAvatar = (player: FpsSnapshotPlayer, info: FpsRosterEntry) => {
      const group = new THREE.Group();
      const team = info.team;
      const suit = new THREE.MeshStandardMaterial({ color: TEAM_COLOR[team], roughness: .8 });
      const skin = new THREE.MeshStandardMaterial({ color: "#e5bc92", roughness: .9 });
      const dark = new THREE.MeshStandardMaterial({ color: "#2b3430", roughness: .95 });
      // Corpo de caixas enquanto o modelo do soldado carrega (ou se ele faltar).
      const boxes: THREE.Mesh[] = [];
      const part = (w: number, h: number, d: number, x: number, y: number, z: number, material: THREE.Material) => {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material); mesh.position.set(x, y, z); group.add(mesh); boxes.push(mesh);
      };
      // Proporções alinhadas às hitboxes do servidor (1,83 m de pé).
      part(.46, .49, .32, 0, 1.33, 0, suit);
      part(.38, .21, .29, 0, .98, 0, suit);
      part(.22, .88, .24, -.13, .44, 0, dark); part(.22, .88, .24, .13, .44, 0, dark);
      part(.22, .25, .22, 0, 1.7, 0, skin);

      const weapons = new Map<FpsWeaponId, AvatarWeapon>();
      const entry: Avatar = {
        group, weapons, lastX: player.x, lastZ: player.z, stepAt: 0, materials: null, look: "", held: null,
        rig: null, stride: 0, speed: 0, crouch: player.crouched ? 1 : 0, firedAt: 0, flashUntil: 0,
      };
      const refresh = () => { entry.materials = null; };
      // Enquanto o soldado não chega, a arma fica numa mão solta na altura do peito.
      const hand = new THREE.Group(); hand.position.set(.15, 1.25, -.1); group.add(hand);
      for (const id of Object.keys(FPS_WEAPONS) as FpsWeaponId[]) {
        const held = buildAvatarWeapon(id, refresh); held.visible = false; hand.add(held); weapons.set(id, held);
      }

      loadCharacter(team).then((asset) => {
        if (disposed || !avatars.has(player.id)) return;
        for (const box of boxes) { group.remove(box); box.geometry.dispose(); }
        for (const material of [suit, skin, dark]) material.dispose();
        const rig = instantiateCharacter(asset, team);
        group.add(rig.root);
        // A arma passa a pender da mão do soldado: assim ela acompanha o coice do braço.
        group.remove(hand);
        rig.hand.add(hand);
        hand.position.set(0, 0, 0);
        entry.rig = rig;
        refresh();
      }).catch(() => { /* continua com as caixas */ });

      const label = document.createElement("canvas"); label.width = 256; label.height = 64;
      const ctx = label.getContext("2d")!;
      ctx.fillStyle = "#071a17dd"; ctx.fillRect(0, 8, 256, 48);
      ctx.fillStyle = TEAM_COLOR[team]; ctx.fillRect(0, 52, 256, 4);
      ctx.fillStyle = "#f5f0df"; ctx.font = "bold 28px sans-serif"; ctx.textAlign = "center";
      ctx.fillText(info.name, 128, 40, 240);
      const texture = new THREE.CanvasTexture(label); texture.colorSpace = THREE.SRGBColorSpace;
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: true, depthWrite: false }));
      sprite.position.y = 2.15; sprite.scale.set(1.1, .28, 1); group.add(sprite);

      scene.add(group);
      avatars.set(player.id, entry);
    };
    /**
     * Desmonta um avatar. Os materiais dele são cópias próprias (personagem e armas clonam os
     * do modelo), então são descartados; as texturas e geometrias do modelo em cache, não.
     */
    const disposeAvatar = (entry: { group: THREE.Group }) => {
      const materials = new Set<THREE.Material>();
      entry.group.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          // A geometria do modelo real é compartilhada com as outras instâncias.
          if (!object.userData.sharedAsset) object.geometry.dispose();
          for (const material of Array.isArray(object.material) ? object.material : [object.material]) materials.add(material);
        }
        if (object instanceof THREE.Sprite) { object.material.map?.dispose(); materials.add(object.material); }
      });
      for (const material of materials) material.dispose();
      scene.remove(entry.group);
    };

    // ---------- estado de combate do lado do cliente ----------
    // Tudo em performance.now(): os prazos do servidor chegam convertidos por `clock.toLocal`.
    let equipped: FpsLoadout = { ...loadoutRef.current };
    let serverAmmo: FpsAmmoState | null = null;
    let serverShotIndex = 0, serverFireAck = 0;
    let alive = true;
    /** Sequências da sessão (recomeçam com "resync"): disparos e trocas de arma. */
    let fireSeq = 0, weaponSeq = 0;
    let nextLocalFireAt = 0, deployUntil = 0, reloadUntil = 0, reloadRequestedAt = 0;
    let triggerHeld = false;
    let lastEventId = 0;
    let localShotIndex = 0, lastLocalShotAt = 0;
    let recoilYaw = 0, recoilPitch = 0, targetRecoilYaw = 0, targetRecoilPitch = 0;
    let flashUntil = 0;
    let scopeLevel = 0;
    const setScope = (level: number) => { if (scopeLevel === level) return; scopeLevel = level; onScopeRef.current(level); };

    // ---------- rede ----------
    // Sons com atraso (a mecânica da arma depois do tiro): guardados para serem cancelados
    // quando a cena fecha, senão um disparo no fim da partida toca com o jogo já desmontado.
    const timers = new Set<number>();
    const later = (ms: number, run: () => void) => {
      const id = window.setTimeout(() => { timers.delete(id); run(); }, ms);
      timers.add(id);
    };
    /** Sessão nova no servidor: sequências do zero e roster completo no próximo snapshot. */
    const startSession = () => {
      fireSeq = 0; weaponSeq = 0; serverFireAck = 0; lastEventId = 0;
      socket?.emit("resync");
    };
    const positions = new Map<string, FpsSnapshotPlayer>();
    const playerAt = (id: string): FpsVec3 | undefined => { const player = positions.get(id); return player && { x: player.x, y: player.y + 1.3, z: player.z }; };

    const handleEvent = (event: FpsEvent, now: number) => {
      switch (event.type) {
        case "shot": {
          if (event.shooter === myId) return; // os efeitos do próprio tiro já saíram no clique
          const where = event.from;
          const entry = avatars.get(event.shooter);
          if (entry) { entry.firedAt = now; if (event.weapon !== "knife") entry.flashUntil = now + 55; }
          if (event.weapon === "knife") { audio.knife(where); return; }
          audio.shot(event.weapon, where);
          const action = FPS_WEAPONS[event.weapon].action;
          if (action) later(ACTION_TIMING[action].delay, () => (action === "bolt" ? audio.bolt(where) : audio.pump(where)));
          // Traçado da boca do cano até onde a bala parou de verdade (parede, chão ou corpo).
          const flash = entry?.weapons.get(event.weapon)?.userData.flash;
          if (flash && entry?.group.visible) flash.getWorldPosition(tracerStart); else tracerStart.set(where.x, where.y - .15, where.z);
          for (const impact of event.pellets ?? [event]) showTracer(tracerStart, tracerEnd.set(impact.hitPoint.x, impact.hitPoint.y, impact.hitPoint.z), now);
          return;
        }
        case "hit":
          if (event.victim === myId) audio.whiz(playerAt(event.shooter) ?? event.point);
          if (event.shooter === myId) audio.impact(event.headshot);
          showSparks(event.point, event.headshot);
          return;
        case "kill":
          // Anúncio de "Headshot!" quando o seu tiro na cabeça mata.
          if (event.killer === myId && event.headshot && settingsRef.current.announcer) audio.announce("Headshot!");
          if (event.victim === myId) { spectatingId = event.killer !== myId ? event.killer : undefined; triggerHeld = false; }
          else audio.death(playerAt(event.victim));
          return;
        case "reload":
          if (event.actor !== myId) audio.reload(playerAt(event.actor));
          return;
        case "respawn":
          if (event.actor !== myId) return;
          // Toda vida começa olhando para onde o ponto de renascimento manda, sem resto da anterior.
          yaw = event.yaw; pitch = 0; spectatingId = undefined;
          nextLocalFireAt = 0; deployUntil = 0; reloadUntil = 0; triggerHeld = false;
          localShotIndex = 0; lastLocalShotAt = 0; targetRecoilYaw = targetRecoilPitch = 0;
          setScope(0);
          return;
        case "weapon":
          return;
      }
    };

    const onSnapshot = (snapshot: FpsSnapshot) => {
      const now = performance.now();
      if (!sync.ready) {
        const mine = snapshot.players.find((player) => player.id === myId);
        if (mine) { yaw = mine.yaw; pitch = mine.pitch; }
      }
      sync.receive(snapshot, now);
      onCombatRef.current(snapshot);
      const combat = snapshot.combat;
      const wasAlive = alive;
      alive = combat.alive;
      serverShotIndex = combat.shotIndex;
      serverAmmo = combat.ammo;
      serverFireAck = combat.fireAck;
      equipped = combat.equipped;
      if (alive && !wasAlive) weaponSeq = combat.weaponAck;
      // Arma: um snapshot que ainda não viu a troca local não desfaz a troca (bug da arma que voltava).
      if (combat.weapon !== selectedWeapon && (combat.weaponAck >= weaponSeq || (alive && !wasAlive))) switchModel(combat.weapon, false);
      // Recarga: o prazo do servidor, convertido; a previsão local só vale até a resposta chegar.
      if (combat.reloadUntil) reloadUntil = clock.toLocal(combat.reloadUntil);
      else if (reloadUntil && now - reloadRequestedAt > 300) reloadUntil = 0;
      if (!alive) { triggerHeld = false; reloadUntil = 0; setScope(0); }

      positions.clear();
      for (const player of snapshot.players) positions.set(player.id, player);
      for (const event of snapshot.events) {
        if (event.id <= lastEventId) continue;
        lastEventId = event.id;
        handleEvent(event, now);
      }
      for (const player of snapshot.players) {
        if (player.id === myId || avatars.has(player.id)) continue;
        const info = sync.roster.get(player.id);
        if (info) makeAvatar(player, info);
      }
      for (const [id, entry] of avatars) if (!positions.has(id)) { disposeAvatar(entry); avatars.delete(id); }
      host.dataset.remoteAvatars = String(avatars.size);
    };
    const onConnect = () => { sync.resetConnection(); startSession(); };
    const onDisconnect = () => { sync.resetConnection(); triggerHeld = false; };
    socket?.on("snapshot", onSnapshot);
    socket?.on("disconnect", onDisconnect);
    socket?.on("connect", onConnect);
    if (socket?.connected) startSession();

    // ---------- entrada ----------
    const keys = new Set<string>();
    let jumpQueued = false, frame = 0, previous = performance.now(), accumulator = 0;
    let viewHeight = 720, viewWidth = 1280, lastReticle = "";
    const applyResolution = () => {
      renderer.setPixelRatio(basePixelRatio() * renderScale);
      renderer.setSize(viewWidth, viewHeight, false);
    };
    const resize = () => {
      const width = host.clientWidth, height = host.clientHeight;
      if (!width || !height) return;
      viewWidth = width; viewHeight = height;
      camera.aspect = width / height; camera.updateProjectionMatrix();
      viewCamera.aspect = width / height; viewCamera.updateProjectionMatrix();
      applyResolution();
    };

    // ---------- resolução dinâmica ----------
    // A cena (não a interface) desce de resolução quando o FPS cai e sobe quando sobra folga.
    // Se uma subida derrubar o FPS logo em seguida, aquele degrau vira teto por um tempo,
    // para não ficar oscilando entre duas resoluções.
    let adaptFrom = performance.now() + 3000; // ignora a carga inicial (modelos, shaders)
    let goodWindows = 0, raisedAt = 0, ceiling = 1, ceilingUntil = 0;
    const adaptResolution = (fps: number, now: number) => {
      if (now < adaptFrom || document.visibilityState !== "visible") return;
      if (fps < FPS_TARGET_FLOOR && renderScale > preset.minScale) {
        if (now - raisedAt < 3000) { ceiling = renderScale - .05; ceilingUntil = now + 30000; }
        // Queda forte desce dois degraus de uma vez.
        renderScale = Math.max(preset.minScale, renderScale - (fps < 35 ? .2 : .1));
        goodWindows = 0; adaptFrom = now + 1500; applyResolution();
        return;
      }
      const limit = now < ceilingUntil ? ceiling : 1;
      if (fps >= FPS_RAISE && renderScale < limit - .001) {
        if (++goodWindows >= 8) { // 4 s seguidos com folga
          renderScale = Math.min(limit, renderScale + .05);
          goodWindows = 0; raisedAt = now; applyResolution();
        }
      } else goodWindows = 0;
    };
    const observer = new ResizeObserver(resize); observer.observe(host); resize();
    const locked = () => document.pointerLockElement === renderer.domElement;
    let wasLocked = false, suppressPause = false;
    /**
     * O navegador consome o Esc para soltar o mouse e não o entrega à página: a pausa abre aqui,
     * quando o mouse é solto durante o jogo (a não ser que tenha sido para abrir o chat).
     */
    const lockChange = () => {
      const isLocked = locked();
      onLockChangeRef.current(isLocked); keys.clear(); triggerHeld = false;
      if (wasLocked && !isLocked && !suppressPause) onPauseRef.current();
      suppressPause = false; wasLocked = isLocked;
    };

    const zoomFov = () => {
      const zoom = FPS_WEAPONS[selectedWeapon].zoom;
      return scopeLevel && zoom ? zoom[Math.min(scopeLevel, zoom.length) - 1] : settingsRef.current.fov;
    };
    const mouse = (event: MouseEvent) => {
      if (!locked()) return;
      // Escala do Source: graus por contagem = sensibilidade × 0,022. Com a luneta, o giro
      // diminui na proporção do zoom (FOV da luneta / 90) vezes o multiplicador escolhido.
      const chosen = settingsRef.current;
      const zoomScale = scopeLevel ? zoomFov() / SOURCE_BASE_FOV * chosen.zoomSensitivity : 1;
      const step = radiansPerCount(chosen.sensitivity) * zoomScale;
      const nextYaw = yaw - event.movementX * step;
      yaw = Math.atan2(Math.sin(nextYaw), Math.cos(nextYaw));
      pitch = Math.max(-FPS_MAX_PITCH, Math.min(FPS_MAX_PITCH, pitch - event.movementY * step));
    };

    /**
     * Troca o modelo em primeira pessoa. `emit` é a troca pedida pelo jogador (com seq e saque);
     * sem ele é o servidor mandando (renascimento, correção). A cadência e o índice do spray não
     * zeram, como no servidor: trocar e voltar não pula o ferrolho da AWP.
     */
    const switchModel = (id: FpsWeaponId, emit = true) => {
      if (id === selectedWeapon) return;
      const now = performance.now();
      currentModel.group.visible = false;
      selectedWeapon = id;
      currentModel = viewModelFor(id);
      currentModel.group.visible = true;
      setScope(0);
      triggerHeld = false;
      reloadUntil = 0;
      drawUntil = now + 320;
      if (emit) {
        deployUntil = now + FPS_WEAPONS[id].deployMs;
        socket?.emit("combat", { type: "weapon", weapon: id, seq: ++weaponSeq });
      } else deployUntil = 0;
      audio.draw();
    };

    const typing = (event: Event) => event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement;
    const predictedMagazine = () => {
      const ammo = serverAmmo?.[selectedWeapon];
      // Disparos já enviados que o servidor ainda não processou saem da conta.
      return ammo ? ammo.magazine - Math.max(0, fireSeq - serverFireAck) : FPS_WEAPONS[selectedWeapon].magazine;
    };
    const requestReload = (now: number) => {
      const weapon = FPS_WEAPONS[selectedWeapon];
      const ammo = serverAmmo?.[selectedWeapon];
      if (!alive || !enabledRef.current || !weapon.magazine || now < reloadUntil || !ammo || ammo.reserve <= 0 || predictedMagazine() >= weapon.magazine) return;
      socket?.emit("combat", { type: "reload" });
      reloadUntil = now + weapon.reloadMs; reloadRequestedAt = now;
      triggerHeld = false; setScope(0);
      audio.reload();
    };

    const keyDown = (event: KeyboardEvent) => {
      if (!locked() || typing(event)) return;
      if (event.code === "Enter") { event.preventDefault(); suppressPause = true; onChatOpenRef.current(); document.exitPointerLock(); return; }
      if (["KeyW", "KeyA", "KeyS", "KeyD", "Space", "ShiftLeft", "ShiftRight", "ControlLeft", "ControlRight"].includes(event.code)) event.preventDefault();
      keys.add(event.code);
      // Pulo é um pulso: só no aperto (segurar não pula de novo, sem autobhop).
      if (event.code === "Space" && !event.repeat) jumpQueued = true;
      if (event.code === "KeyR" && !event.repeat) requestReload(performance.now());
      // Morto, as teclas numéricas servem para o equipamento (tratado no HUD), não para trocar de arma.
      if (alive && ["Digit1", "Digit2", "Digit3"].includes(event.code)) {
        const weapon = weaponForKey(equipped, Number(event.code.slice(-1)));
        if (weapon) switchModel(weapon);
      }
    };
    const keyUp = (event: KeyboardEvent) => keys.delete(event.code);
    // Roda do mouse também pula (como o "bind mwheeldown +jump" do CS), um pulso por clique da roda.
    const wheel = (event: WheelEvent) => { if (!locked()) return; event.preventDefault(); if (event.deltaY) jumpQueued = true; };
    const blur = () => { keys.clear(); jumpQueued = false; triggerHeld = false; };
    const click = () => { void audio.resume(); void lockPointer(renderer.domElement, settingsRef.current.rawInput); };

    // ---------- tiro ----------
    /**
     * Dispara se o cliente acha que pode: vivo, partida rolando, fora da recarga e do saque,
     * com munição prevista e respeitando a cadência. Só então saem os efeitos locais — o
     * servidor confirma; se recusar, o máximo que se perde é um som.
     */
    const fire = (now: number, heavy = false): boolean => {
      const weapon = FPS_WEAPONS[selectedWeapon];
      if (!alive || !enabledRef.current || pausedRef.current || !locked() || !sync.ready) return false;
      if (now < reloadUntil || now < deployUntil || now < nextLocalFireAt) return false;
      if (weapon.magazine && predictedMagazine() <= 0) { if (weapon.magazine && serverAmmo?.[selectedWeapon].reserve) requestReload(now); return false; }
      const cadence = heavy ? weapon.heavyFireMs ?? weapon.fireMs : weapon.fireMs;
      // A próxima janela conta do horário previsto (não do quadro em que o tiro saiu): a
      // cadência fica exata mesmo com o rAF quantizando o tempo.
      nextLocalFireAt = (now - nextLocalFireAt > cadence ? now : nextLocalFireAt) + cadence;
      // Previsão do recuo: a mira sobe no clique, sem esperar o servidor, usando a mesma tabela.
      localShotIndex = !lastLocalShotAt || now - lastLocalShotAt > weapon.recoilRecoverMs ? 0 : localShotIndex + 1;
      lastLocalShotAt = now;
      const kick = recoilAt(selectedWeapon, localShotIndex);
      targetRecoilYaw = kick.yaw; targetRecoilPitch = kick.pitch;

      socket?.emit("combat", { type: "fire", seq: ++fireSeq, yaw, pitch, viewAt: sync.renderTime(now), heavy });
      void audio.resume();
      if (selectedWeapon === "knife") { audio.knife(); currentModel.onFire(heavy); return true; }
      audio.shot(selectedWeapon);
      currentModel.onFire(false);
      // Coice de vista: sobe na hora e volta sozinho. A AWP dá um tranco; a M4 quase nada.
      punchPitch += weapon.punch;
      punchYaw += (Math.random() - .5) * weapon.punch * .7;
      // Ferrolho da AWP, bomba da escopeta: uma engatilhada por tiro, no mesmo tempo do movimento.
      if (weapon.action) later(ACTION_TIMING[weapon.action].delay, () => (weapon.action === "bolt" ? audio.bolt() : audio.pump()));
      fireKick = now;
      flashUntil = now + 55;
      setScope(0);

      // Traçado previsto até a parede/chão que a mira aponta (o servidor confirma pelo evento).
      camera.getWorldDirection(tracerDirection);
      const hit = raycastWorld(MAP, camera.position, tracerDirection, weapon.range);
      tracerStart.copy(camera.position).addScaledVector(tracerDirection, .7);
      tracerEnd.copy(camera.position).addScaledVector(tracerDirection, Math.max(.8, Math.min(hit ? hit.distance : weapon.range, 60)));
      showTracer(tracerStart, tracerEnd, now);
      return true;
    };

    const mouseDown = (event: MouseEvent) => {
      if (!locked()) return;
      const now = performance.now();
      if (event.button === 2) {
        if (selectedWeapon === "knife") { fire(now, true); return; }
        const zoom = FPS_WEAPONS[selectedWeapon].zoom;
        if (zoom && alive && now >= reloadUntil) {
          const level = (scopeLevel + 1) % (zoom.length + 1);
          setScope(level);
          socket?.emit("combat", { type: "scope", level });
          audio.scope();
        }
        return;
      }
      if (event.button !== 0) return;
      triggerHeld = true;
      fire(now);
    };
    const mouseUp = (event: MouseEvent) => { if (event.button === 0) triggerHeld = false; };
    const contextMenu = (event: MouseEvent) => event.preventDefault();

    renderer.domElement.addEventListener("click", click);
    renderer.domElement.addEventListener("mousedown", mouseDown);
    renderer.domElement.addEventListener("contextmenu", contextMenu);
    document.addEventListener("pointerlockchange", lockChange);
    document.addEventListener("mousemove", mouse);
    window.addEventListener("mouseup", mouseUp);
    window.addEventListener("keydown", keyDown);
    window.addEventListener("keyup", keyUp);
    window.addEventListener("wheel", wheel, { passive: false });
    window.addEventListener("blur", blur);

    // ---------- laço ----------
    let fpsFrames = 0, fpsSince = performance.now(), stepSoundAt = 0, walkPhase = 0, appliedFov = -1;
    // Estado só visual do movimento: agachamento em curso, coice de vista, inclinação lateral,
    // e o salto/pouso percebidos no último quadro.
    let duckBlend = 0, punchPitch = 0, punchYaw = 0, cameraRoll = 0, jumpedNow = false, landedWith = 0;
    const eye = { x: 0, y: 0, z: 0 };
    const loop = (now: number) => {
      frame = requestAnimationFrame(loop);
      const delta = Math.min(.1, (now - previous) / 1000);
      accumulator = Math.min(.1, accumulator + delta); previous = now;
      fpsFrames++;
      if (now - fpsSince >= 500) {
        const measured = Math.round(fpsFrames * 1000 / (now - fpsSince));
        adaptResolution(measured, now);
        onFpsRef.current(measured, renderScale);
        fpsFrames = 0; fpsSince = now;
      }

      const active = enabledRef.current && !pausedRef.current && locked();
      while (accumulator >= FPS_PHYSICS.tickSeconds) {
        // Pausado ou com o mouse solto, a entrada é neutra mas continua indo: o servidor não
        // fica sem entrada (e o corpo não flutua nem segue andando sozinho).
        const input: FpsInput = {
          forward: active ? Number(keys.has("KeyW")) - Number(keys.has("KeyS")) : 0,
          right: active ? Number(keys.has("KeyD")) - Number(keys.has("KeyA")) : 0,
          yaw,
          jump: active && jumpQueued,
          crouch: active && (keys.has("ControlLeft") || keys.has("ControlRight")),
          walk: active && (keys.has("ShiftLeft") || keys.has("ShiftRight")),
        };
        const wasGrounded = sync.body.grounded, fallSpeed = -sync.body.vy;
        const stepped = enabledRef.current && sync.step(input, pitch, socket);
        if (!stepped) sync.hold();
        // Saída do chão e volta ao chão, vistas entre dois passos da física: é daqui que saem
        // o som do salto, o baque do pouso e a afundada da câmera.
        if (stepped && wasGrounded && !sync.body.grounded && sync.body.vy > 0) jumpedNow = true;
        if (stepped && !wasGrounded && sync.body.grounded) landedWith = Math.max(landedWith, fallSpeed);
        jumpQueued = false; accumulator -= FPS_PHYSICS.tickSeconds;
      }
      // Fração do próximo passo já decorrida: a câmera fica entre os dois últimos passos.
      const alpha = accumulator / FPS_PHYSICS.tickSeconds;
      if (jumpedNow) { audio.jump(); jumpedNow = false; }
      if (landedWith > 0) {
        // Queda curta é só um toque; de alto, o baque sacode a vista e se ouve de longe.
        const hard = Math.max(0, (landedWith - FPS_PHYSICS.landSpeed) / 8);
        audio.land(1 + hard * 1.4);
        punchPitch -= 0.03 + hard * 0.09;
        landedWith = 0;
      }
      sync.smoothVisual(delta);
      const body = sync.body;

      // Tiro automático pelo acumulador do próprio quadro (sem setInterval): segue a cadência
      // exata da arma e para junto com o gatilho (soltar, perder o foco, trocar de arma).
      if (triggerHeld && (!FPS_WEAPONS[selectedWeapon].automatic || !active)) triggerHeld = false;
      for (let shots = 0; triggerHeld && shots < 3 && now >= nextLocalFireAt && fire(now); shots++) { /* um quadro longo pode dever mais de um tiro */ }
      // Recarga terminada: o modelo volta mesmo que o snapshot ainda não tenha chegado.
      if (reloadUntil && now >= reloadUntil + 400) reloadUntil = 0;

      // Recuo previsto: sobe no clique e volta sozinho quando o jogador para de atirar.
      const weapon = FPS_WEAPONS[selectedWeapon];
      if (lastLocalShotAt && now - lastLocalShotAt > weapon.recoilRecoverMs) { targetRecoilYaw = 0; targetRecoilPitch = 0; }
      const blend = 1 - Math.exp(-18 * delta);
      recoilYaw += (targetRecoilYaw - recoilYaw) * blend;
      recoilPitch += (targetRecoilPitch - recoilPitch) * blend;

      const nextFov = zoomFov();
      if (nextFov !== appliedFov) { camera.fov = nextFov; camera.updateProjectionMatrix(); appliedFov = nextFov; }

      const speed = horizontalSpeed(body);
      const moving = active && speed > .6;
      // A cadência da passada acompanha a velocidade: andando com Shift o balanço é lento e
      // curto, correndo é rápido e largo — e agachado quase não existe.
      const gait = Math.min(1, speed / FPS_PHYSICS.maxSpeed);
      walkPhase += delta * (moving ? 6 + gait * 7 : 2);
      const amplitude = moving && body.grounded ? (body.crouched ? .008 : .012 + gait * .016) : 0;
      // Duas ondas: a vertical sobe e desce a cada passo, a lateral balança a cada dois.
      const bob = Math.sin(walkPhase * 2) * amplitude;
      const sway = Math.sin(walkPhase) * amplitude * 1.1;

      // Agachar: a caixa muda na hora (o servidor manda), só a vista desce suave — pela mesma
      // exponencial que o servidor usa para a altura do olho no tiro (`stepDuck`).
      duckBlend = stepDuck(duckBlend, body.crouched, delta);
      // Coice de vista: volta sozinho e não entra na pontaria (ver `punch` em weapons.ts).
      const settle = Math.exp(-7 * delta);
      punchPitch *= settle; punchYaw *= settle;
      // Inclinação ao andar de lado, como o cl_rollangle do Source: o corpo pende para fora
      // da curva. Sai da velocidade projetada no eixo lateral do olhar.
      const lateral = body.vx * Math.cos(yaw) - body.vz * Math.sin(yaw);
      const wantedRoll = -Math.max(-1, Math.min(1, lateral / 5.08)) * .026;
      cameraRoll += (wantedRoll - cameraRoll) * (1 - Math.exp(-9 * delta));

      sync.renderBody(alpha, eye);
      camera.position.set(eye.x + sway * Math.cos(yaw), eye.y + eyeHeight(duckBlend) + bob, eye.z - sway * Math.sin(yaw));
      const spectated = spectatingId ? sync.remotePlayer(spectatingId, now) : null;
      camera.rotation.order = "YXZ";
      camera.rotation.y = spectated?.yaw ?? yaw + recoilYaw + punchYaw;
      camera.rotation.x = spectated?.pitch ?? pitch + recoilPitch + punchPitch;
      camera.rotation.z = spectated ? 0 : cameraRoll;
      if (spectated) camera.position.set(spectated.x, spectated.y + 1.5, spectated.z);

      // Passos próprios: silenciosos com Shift, como no CS.
      if (active && moving && body.grounded && now >= stepSoundAt && !keys.has("ShiftLeft") && !keys.has("ShiftRight")) {
        audio.step(undefined, Math.min(1, speed / FPS_PHYSICS.maxSpeed));
        stepSoundAt = now + (body.crouched ? 620 : 420);
      }

      // Modelo em primeira pessoa: saque, coice, recarga e o balanço de quem anda.
      const draw = Math.max(0, (drawUntil - now) / 320);
      // A arma recua na proporção do coice da própria arma, não de um valor fixo para todas.
      const kick = Math.max(0, 1 - (now - fireKick) / 110) * (weapon.punch / .013);
      const reloading = now < reloadUntil;
      viewHolder.position.set(sway * 1.6 - kick * .012,
        -.02 + bob * .9 - draw * .22 - (reloading ? .12 : 0) - punchPitch * .25,
        kick * .05);
      viewHolder.rotation.set(-kick * .05 - (reloading ? .35 : 0), draw * .5 + sway * 2.2, (reloading ? .2 : 0) - cameraRoll * 1.4);
      viewHolder.visible = !scopeLevel && !spectated && alive;
      viewCamera.quaternion.copy(camera.quaternion);
      currentModel.setFlash(now < flashUntil);
      currentModel.setSkin(settingsRef.current.akSkin);
      currentModel.update(now);

      // Mira dinâmica a partir da imprecisão real da arma.
      const chosen = settingsRef.current.crosshair;
      const cone = inaccuracy(selectedWeapon, { speed, grounded: body.grounded, crouched: body.crouched, shotIndex: Math.max(localShotIndex, serverShotIndex), scoped: scopeLevel > 0 });
      const height = viewHeight;
      const pixels = chosen.dynamic
        ? Math.min(220, (cone / Math.tan((nextFov * Math.PI / 180) / 2)) * (height / 2))
        : 0;
      const gap = chosen.gap + pixels;
      // Só toca no DOM quando algo muda: escrever estilo todo quadro força recálculo de CSS.
      const reticle = `${chosen.color}|${chosen.size}|${chosen.thickness}|${gap.toFixed(1)}|${scopeLevel || !active ? 0 : 1}|${chosen.dot}`;
      if (reticle !== lastReticle) {
        lastReticle = reticle;
        crosshair.style.setProperty("--fps-ch-color", chosen.color);
        crosshair.style.setProperty("--fps-ch-size", `${chosen.size}px`);
        crosshair.style.setProperty("--fps-ch-thickness", `${chosen.thickness}px`);
        crosshair.style.setProperty("--fps-ch-gap", `${gap.toFixed(1)}px`);
        crosshair.style.opacity = scopeLevel || !active ? "0" : "1";
        dot.style.display = chosen.dot ? "block" : "none";
      }

      expireEffects(now);

      // Avatares remotos, com a arma correta na mão e passos audíveis.
      const serverNow = clock.serverNow(now);
      for (const id of sync.remoteIds()) {
        const pose = sync.remotePlayer(id, now);
        const entry = avatars.get(id);
        if (!pose || !entry) continue;
        const { group, weapons } = entry;
        group.visible = pose.connected;
        group.position.set(pose.x, pose.y, pose.z);
        group.rotation.y = pose.yaw;
        // O agachado é uma compressão em Y do corpo inteiro porque é assim que o servidor
        // encolhe as hitboxes (ver hitboxes.ts): o que se vê é exatamente o que se acerta.
        // Só a transição é suavizada, para não haver salto de tamanho.
        entry.crouch = stepDuck(entry.crouch, pose.crouched, delta);
        const squash = 1 - entry.crouch * (1 - FPS_PHYSICS.crouchingHeight / FPS_PHYSICS.standingHeight);
        group.scale.y = pose.alive ? squash : .5;
        group.rotation.z = pose.alive ? 0 : Math.PI / 2;
        const holding = pose.alive ? pose.weapon : null;
        if (holding !== entry.held) { for (const [weaponId, held] of weapons) held.visible = weaponId === holding; entry.held = holding; }
        const travelled = Math.hypot(pose.x - entry.lastX, pose.z - entry.lastZ);
        entry.lastX = pose.x; entry.lastZ = pose.z;
        // Velocidade do próprio snapshot, suavizada: a passada não pulsa com a chegada dos pacotes.
        entry.speed += (Math.hypot(pose.vx, pose.vz) - entry.speed) * (1 - Math.exp(-10 * delta));
        const airborne = pose.alive && !pose.grounded;
        if (pose.alive && !pose.walking && !airborne && entry.speed > 1.4 && now >= entry.stepAt) {
          audio.step({ x: pose.x, y: pose.y + .2, z: pose.z }, Math.min(1, entry.speed / FPS_PHYSICS.maxSpeed));
          entry.stepAt = now + (pose.crouched ? 620 : 420);
        }

        // Passada: a fase avança com o caminho andado, então a perna não corre no lugar.
        if (pose.alive && !airborne) entry.stride += Math.min(travelled, 1) * STRIDE_PER_METER;
        const held = holding ? weapons.get(holding) : undefined;
        const flash = held?.userData.flash;
        if (flash) flash.visible = now < entry.flashUntil;
        if (entry.rig) {
          poseCharacter(entry.rig, {
            speed: pose.alive ? entry.speed : 0,
            stride: entry.stride,
            crouch: entry.crouch,
            pitch: pose.alive ? pose.pitch : 0,
            airborne,
            kick: pose.alive ? Math.max(0, 1 - (now - entry.firedAt) / 150) : 0,
          });
        }
        if (!entry.materials) collectAvatarMaterials(entry);
        const shielded = pose.protectedUntil > serverNow;
        const look = `${shielded}|${pose.alive}`;
        if (look !== entry.look) {
          entry.look = look;
          for (const material of entry.materials!) {
            material.emissive.set(shielded ? SHIELD_COLOR : BLACK);
            material.emissiveIntensity = shielded ? .35 : 0;
            material.opacity = pose.alive ? 1 : .58;
          }
        }
      }

      audio.listener(camera.position, yaw, pitch);
      renderer.clear();
      renderer.render(scene, camera);
      renderer.clearDepth();
      renderer.render(viewScene, viewCamera);
    };
    frame = requestAnimationFrame(loop);

    return () => {
      disposed = true; mapDisposed = true;
      for (const texture of modelTextures) texture.dispose();
      for (const look of surfaces.values()) { look.map.dispose(); look.bump.dispose(); }
      cancelAnimationFrame(frame); observer.disconnect();
      renderer.domElement.removeEventListener("click", click);
      renderer.domElement.removeEventListener("mousedown", mouseDown);
      renderer.domElement.removeEventListener("contextmenu", contextMenu);
      document.removeEventListener("pointerlockchange", lockChange);
      document.removeEventListener("mousemove", mouse);
      window.removeEventListener("mouseup", mouseUp);
      window.removeEventListener("keydown", keyDown);
      window.removeEventListener("keyup", keyUp);
      window.removeEventListener("wheel", wheel);
      window.removeEventListener("blur", blur);
      for (const id of timers) window.clearTimeout(id);
      socket?.off("snapshot", onSnapshot); socket?.off("disconnect", onDisconnect); socket?.off("connect", onConnect);
      audio.close();
      if (locked()) document.exitPointerLock();
      crosshair.remove();
      for (const entry of avatars.values()) disposeAvatar(entry);
      avatars.clear();
      const used = new Set<THREE.Material>([sparkMaterial.hit, sparkMaterial.headshot]);
      for (const root of [scene, viewScene]) root.traverse((object) => {
        if (object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points) {
          if (!object.userData.sharedAsset) object.geometry.dispose();
          for (const material of Array.isArray(object.material) ? object.material : [object.material]) used.add(material);
        }
        if (object instanceof THREE.Sprite) used.add(object.material);
      });
      // Só os materiais: as texturas dos modelos ficam no cache dos carregadores (a próxima
      // partida as reaproveita) e as do mapa já foram descartadas acima.
      for (const material of used) material.dispose();
      setWeaponEnvironment(undefined); weaponEnvironment.dispose();
      renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove();
    };
  }, [socket, myId, mapId, myTeam, clock]);

  return <div className="fps-canvas-host" ref={hostRef} aria-label={`Cena 3D de ${fpsMap(mapId).name}`} />;
});
