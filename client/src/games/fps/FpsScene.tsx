import { useEffect, useRef } from "react";
import type { Socket } from "socket.io-client";
import * as THREE from "three";
import { fpsMap, type FpsBox, type FpsMapId, type FpsTeam } from "../../../../games/fps/shared/map";
import { eyeHeight, FPS_MAX_PITCH, FPS_PHYSICS, horizontalSpeed, type FpsInput } from "../../../../games/fps/shared/movement";
import { inaccuracy, recoilAt } from "../../../../games/fps/shared/recoil";
import type { FpsSnapshot, FpsSnapshotPlayer } from "../../../../games/fps/shared/types";
import { FPS_WEAPONS, loadoutWeapons, weaponForKey, type FpsLoadout, type FpsWeaponId } from "../../../../games/fps/shared/weapons";
import { FpsSync } from "./FpsSync";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { ACTION_TIMING, buildAvatarWeapon, buildViewModel, preloadWeapons, setWeaponEnvironment, type AvatarWeapon, type ViewModel } from "./weaponModels";
import { instantiateCharacter, loadCharacter, poseCharacter, preloadCharacters, STRIDE_PER_METER, TEAM_COLOR, type CharacterRig } from "./characterModel";
import { FpsAudio } from "./FpsAudio";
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
  socket: Socket | null; myId: string; myIndex: number; ping: number | null;
  mapId: FpsMapId; myTeam: FpsTeam;
  enabled?: boolean; paused?: boolean; settings: FpsSettings; loadout: FpsLoadout;
  onPause: () => void; onLockChange: (locked: boolean) => void;
  /** `scale`: fração da resolução nativa em uso pela resolução dinâmica (1 = cheia). */
  onCombat: (snapshot: FpsSnapshot) => void; onFps: (fps: number, scale: number) => void; onChatOpen: () => void;
  onScope: (level: number) => void;
};

function surface(base: string, fleck: string): THREE.CanvasTexture {
  const canvas = document.createElement("canvas"); canvas.width = canvas.height = 128;
  const ctx = canvas.getContext("2d")!; ctx.fillStyle = base; ctx.fillRect(0, 0, 128, 128);
  let seed = 23017;
  for (let i = 0; i < 650; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const x = seed % 128; seed = (seed * 1664525 + 1013904223) >>> 0;
    const y = seed % 128; ctx.globalAlpha = .025 + (seed % 7) / 100; ctx.fillStyle = fleck; ctx.fillRect(x, y, 1, 1);
  }
  ctx.globalAlpha = 1;
  const texture = new THREE.CanvasTexture(canvas); texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace; texture.anisotropy = 2; return texture;
}

type Paint = (ctx: CanvasRenderingContext2D, size: number, random: () => number) => void;
/** Textura procedural repetível, semeada para sair igual em toda máquina. */
function painted(size: number, paint: Paint, seed = 911): THREE.CanvasTexture {
  const canvas = document.createElement("canvas"); canvas.width = canvas.height = size;
  let state = seed;
  const random = () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 0x1_0000_0000; };
  paint(canvas.getContext("2d")!, size, random);
  const texture = new THREE.CanvasTexture(canvas); texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace; texture.anisotropy = 4; return texture;
}
const grain = (ctx: CanvasRenderingContext2D, size: number, random: () => number, colors: string[], count: number, alpha: number) => {
  for (let i = 0; i < count; i++) { ctx.globalAlpha = alpha * (0.4 + random()); ctx.fillStyle = colors[i % colors.length]; ctx.fillRect(random() * size, random() * size, 1 + random() * 2, 1 + random() * 2); }
  ctx.globalAlpha = 1;
};
/** Blocos de arenito assentados em fiadas desencontradas (2 m x 2 m por repetição). */
const sandstonePaint: Paint = (ctx, size, random) => {
  ctx.fillStyle = "#b99a6c"; ctx.fillRect(0, 0, size, size);
  const rows = 5, rowH = size / rows;
  for (let row = 0; row < rows; row++) {
    const blocks = 3, blockW = size / blocks, shift = row % 2 ? blockW / 2 : 0;
    for (let b = -1; b < blocks; b++) {
      const x = b * blockW + shift, y = row * rowH;
      const light = 0.88 + random() * 0.22;
      ctx.fillStyle = `rgb(${Math.round(205 * light)},${Math.round(174 * light)},${Math.round(124 * light)})`;
      ctx.fillRect(x + 2, y + 2, blockW - 4, rowH - 4);
      ctx.fillStyle = "rgba(255,240,205,.18)"; ctx.fillRect(x + 2, y + 2, blockW - 4, 3);
      ctx.fillStyle = "rgba(90,60,30,.18)"; ctx.fillRect(x + 2, y + rowH - 6, blockW - 4, 4);
    }
  }
  grain(ctx, size, random, ["#f6e2b8", "#7d6142", "#d9bb8a"], 2600, 0.12);
};
/** Reboco gasto: base clara, manchas e partes descascadas mostrando o tijolo. */
const plasterPaint: Paint = (ctx, size, random) => {
  ctx.fillStyle = "#d8c3a0"; ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 40; i++) {
    ctx.globalAlpha = 0.05 + random() * 0.08; ctx.fillStyle = random() > 0.5 ? "#a98b62" : "#efe0c2";
    ctx.beginPath(); ctx.ellipse(random() * size, random() * size, 8 + random() * 40, 6 + random() * 26, random() * 3, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
  for (let i = 0; i < 5; i++) {
    const x = random() * size, y = random() * size, w = 18 + random() * 30, h = 10 + random() * 16;
    ctx.fillStyle = "#a9805a"; ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = "rgba(80,55,35,.35)"; ctx.strokeRect(x + .5, y + .5, w, h);
  }
  // Barra mais escura perto do chão (a textura repete a cada 4 m; a base fica embaixo).
  const fade = ctx.createLinearGradient(0, size * 0.78, 0, size); fade.addColorStop(0, "rgba(120,90,60,0)"); fade.addColorStop(1, "rgba(120,90,60,.35)");
  ctx.fillStyle = fade; ctx.fillRect(0, size * 0.78, size, size * 0.22);
  grain(ctx, size, random, ["#fff3dc", "#8c7050"], 2200, 0.1);
};
/** Tábuas pintadas de verde-azulado, tinta descascada e ferragens escuras. */
const doorPaint: Paint = (ctx, size, random) => {
  const planks = 6, w = size / planks;
  for (let i = 0; i < planks; i++) {
    const shade = 0.85 + random() * 0.2;
    ctx.fillStyle = `rgb(${Math.round(52 * shade)},${Math.round(112 * shade)},${Math.round(110 * shade)})`;
    ctx.fillRect(i * w, 0, w - 2, size);
    ctx.fillStyle = "#3b2a1c"; ctx.fillRect(i * w + w - 2, 0, 2, size);
    for (let k = 0; k < 6; k++) { ctx.fillStyle = "#8a6440"; ctx.fillRect(i * w + random() * w * 0.7, random() * size, 3 + random() * 10, 2 + random() * 16); }
  }
  ctx.fillStyle = "#2a2622";
  for (const y of [size * 0.18, size * 0.78]) ctx.fillRect(0, y, size, 7);
  grain(ctx, size, random, ["#a7d0c6", "#22312e"], 1500, 0.12);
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

export function FpsScene({ socket, myId, myIndex, ping, mapId, myTeam, enabled = true, paused = false, settings, loadout, onPause, onLockChange, onCombat, onFps, onChatOpen, onScope }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const onLockChangeRef = useRef(onLockChange); onLockChangeRef.current = onLockChange;
  const onCombatRef = useRef(onCombat); onCombatRef.current = onCombat;
  const pingRef = useRef(ping); pingRef.current = ping;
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

    const groundTexture = surface("#b08f66", "#f1d8a7"); groundTexture.repeat.set(extent / 4, extent / 4);
    const mapMaterial = (map: THREE.Texture, roughness: number): THREE.Material => preset.pbrMap
      ? new THREE.MeshStandardMaterial({ map, roughness })
      : new THREE.MeshLambertMaterial({ map });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(extent, extent), mapMaterial(groundTexture, 1));
    ground.rotation.x = -Math.PI / 2; ground.position.y = -.025; scene.add(ground);

    // Cada material: textura e tamanho da repetição em metros.
    const surfaces: Record<Exclude<FpsBox["material"], "clip">, [THREE.Texture, number, number]> = {
      sand: [surface("#c0a277", "#f9e2b5"), 3, .96],
      stone: [surface("#8d8274", "#d4bd9d"), 3, .95],
      clay: [surface("#ac7b58", "#e6ac80"), 3, .96],
      wood: [surface("#7d5c45", "#d5ab76"), 1.5, .88],
      sandstone: [painted(256, sandstonePaint, 411), 2.5, .95],
      plaster: [painted(256, plasterPaint, 733), 4, .97],
      door: [painted(128, doorPaint, 97), 2.2, .85],
    };
    const mapGeometries: THREE.BufferGeometry[] = [];
    const mapMaterials: THREE.Material[] = [];
    // Mapa com modelo próprio: desenha a malha original; as caixas (só colisão) ficam de fora.
    for (const name of MAP.model ? [] : Object.keys(surfaces) as (keyof typeof surfaces)[]) {
      const boxes = MAP.boxes.filter((item) => item.material === name);
      if (!boxes.length) continue;
      const [texture, tile, roughness] = surfaces[name];
      const geometry = mergedBoxes(boxes, tile); const material = mapMaterial(texture, roughness);
      mapGeometries.push(geometry); mapMaterials.push(material);
      scene.add(new THREE.Mesh(geometry, material));
    }

    const modelTextures: THREE.Texture[] = [];
    let mapDisposed = false;
    if (MAP.model) {
      // O GLB vem com UV em metros e uma malha por tipo de superfície (nome do nó).
      const look: Record<string, [THREE.Texture, number, number] | undefined> = {
        floor: surfaces.sand, wall: surfaces.plaster, prop: surfaces.wood, wood: surfaces.wood, trunk: [surfaces.wood[0], 0.8, .9],
      };
      new GLTFLoader().loadAsync(MAP.model).then((gltf) => {
        if (mapDisposed) return;
        gltf.scene.traverse((object) => {
          if (!(object instanceof THREE.Mesh)) return;
          const source = object.material as THREE.MeshStandardMaterial;
          const surfaceLook = look[object.name];
          let material: THREE.Material;
          if (surfaceLook) {
            const texture = surfaceLook[0].clone(); texture.repeat.set(1 / surfaceLook[1], 1 / surfaceLook[1]); texture.needsUpdate = true;
            modelTextures.push(texture);
            material = mapMaterial(texture, surfaceLook[2]);
            if (object.name === "trunk") (material as THREE.MeshLambertMaterial).color.set("#8a6a52");
          } else {
            // Folhagem, postes e detalhes pintados: cor lisa do arquivo (os pintados, mais sóbrios).
            const color = source.color.clone();
            if (object.name.startsWith("accent")) color.lerp(new THREE.Color("#8d8577"), .45);
            material = preset.pbrMap
              ? new THREE.MeshStandardMaterial({ color, roughness: .9, side: source.side })
              : new THREE.MeshLambertMaterial({ color, side: source.side });
          }
          source.dispose(); object.material = material;
          mapGeometries.push(object.geometry); mapMaterials.push(material);
        });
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
    const tracers = makeEffects(12, 2, (geometry) => new THREE.Line(geometry, tracerMaterial));
    const sparks = makeEffects(8, 6, (geometry) => new THREE.Points(geometry, sparkMaterial.hit));
    let nextTracer = 0, nextSpark = 0;
    const tracerDirection = new THREE.Vector3(), tracerStart = new THREE.Vector3(), tracerEnd = new THREE.Vector3();
    const showTracer = (start: THREE.Vector3, end: THREE.Vector3, now: number) => {
      const effect = tracers[nextTracer++ % tracers.length];
      const array = effect.attribute.array as Float32Array;
      start.toArray(array, 0); end.toArray(array, 3);
      effect.attribute.needsUpdate = true; effect.object.visible = true; effect.hideAt = now + 70;
    };
    const showSparks = (at: { x: number; y: number; z: number }, headshot: boolean) => {
      const effect = sparks[nextSpark++ % sparks.length];
      const array = effect.attribute.array as Float32Array;
      for (let i = 0; i < 6; i++) {
        array[i * 3] = at.x + (Math.random() - .5) * .4;
        array[i * 3 + 1] = at.y + 1.1 + Math.random() * .5;
        array[i * 3 + 2] = at.z + (Math.random() - .5) * .4;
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

    const sync = new FpsSync(myId, myIndex, MAP, myTeam);
    const ownSpawns = MAP.spawns.filter((point) => point.team === myTeam);
    const spawn = (ownSpawns.length ? ownSpawns : MAP.spawns)[myIndex % (ownSpawns.length || MAP.spawns.length)];
    let yaw = spawn.yaw, pitch = 0;
    type Avatar = {
      group: THREE.Group; weapons: Map<FpsWeaponId, AvatarWeapon>; lastX: number; lastZ: number; stepAt: number;
      /** Peças articuladas, quando o modelo do soldado já chegou. */
      rig: CharacterRig | null;
      /** Fase da passada e altura anterior, para animar o andar e perceber o salto. */
      stride: number; lastY: number; airborne: boolean;
      /** 0 a 1 suavizado: o avatar agacha e levanta sem pular de tamanho. */
      crouch: number;
      /** Quando o último tiro dele saiu, para o coice, o clarão e o traçado. */
      firedAt: number; flashUntil: number; tracedAt: number;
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
      const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: groundTexture, transparent: true, depthWrite: false }));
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
    let drawUntil = 0, fireKick = 0, reloadUntil = 0;

    const audio = new FpsAudio(() => settingsRef.current.volume, preset.hrtf);

    // ---------- avatares ----------
    const makeAvatar = (player: FpsSnapshotPlayer) => {
      const group = new THREE.Group();
      const team = player.team;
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
        rig: null, stride: 0, lastY: player.y, airborne: false, crouch: player.crouched ? 1 : 0, firedAt: 0, flashUntil: 0, tracedAt: 0,
      };
      const refresh = () => { entry.materials = null; };
      // Enquanto o soldado não chega, a arma fica numa mão solta na altura do peito.
      const hand = new THREE.Group(); hand.position.set(.15, 1.25, -.1); group.add(hand);
      for (const id of Object.keys(FPS_WEAPONS) as FpsWeaponId[]) {
        const held = buildAvatarWeapon(id, refresh); held.visible = false; hand.add(held); weapons.set(id, held);
      }

      loadCharacter(team).then((asset) => {
        if (disposed) return;
        for (const box of boxes) { group.remove(box); box.geometry.dispose(); (box.material as THREE.Material).dispose(); }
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
      ctx.fillStyle = TEAM_COLOR[player.team]; ctx.fillRect(0, 52, 256, 4);
      ctx.fillStyle = "#f5f0df"; ctx.font = "bold 28px sans-serif"; ctx.textAlign = "center";
      ctx.fillText(player.name, 128, 40, 240);
      const texture = new THREE.CanvasTexture(label); texture.colorSpace = THREE.SRGBColorSpace;
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: true, depthWrite: false }));
      sprite.position.y = 2.15; sprite.scale.set(1.1, .28, 1); group.add(sprite);

      scene.add(group);
      avatars.set(player.id, entry);
    };
    const disposeAvatar = (entry: { group: THREE.Group }) => {
      entry.group.traverse((object) => {
        // A geometria do modelo real é compartilhada com as outras instâncias.
        if (object instanceof THREE.Mesh && !object.userData.sharedAsset) object.geometry.dispose();
        if (object instanceof THREE.Sprite) { object.material.map?.dispose(); object.material.dispose(); }
      });
      scene.remove(entry.group);
    };

    // ---------- rede ----------
    // Sons com atraso (a mecânica da arma depois do tiro): guardados para serem cancelados
    // quando a cena fecha, senão um disparo no fim da partida toca com o jogo já desmontado.
    const timers = new Set<number>();
    const later = (ms: number, run: () => void) => {
      const id = window.setTimeout(() => { timers.delete(id); run(); }, ms);
      timers.add(id);
    };
    const lastEvents = new Map<string, number>();
    let serverShotIndex = 0;
    let alive = true;
    const onSnapshot = (snapshot: FpsSnapshot) => {
      onCombatRef.current(snapshot);
      serverShotIndex = snapshot.combat.shotIndex;
      alive = snapshot.combat.alive;
      if (snapshot.combat.weapon !== selectedWeapon) switchModel(snapshot.combat.weapon, false);
      if (snapshot.combat.reloadUntil > Date.now()) reloadUntil = snapshot.combat.reloadUntil;
      if (!snapshot.combat.alive && snapshot.combat.event?.type === "death") spectatingId = snapshot.combat.event.actorId;
      else if (snapshot.combat.alive) spectatingId = undefined;

      for (const player of snapshot.players) {
        const event = player.event;
        if (!event || event.id <= (lastEvents.get(player.id) ?? 0)) continue;
        lastEvents.set(player.id, event.id);
        const where = { x: player.x, y: player.y + 1.3, z: player.z };
        if (player.id !== myId) {
          if (event.type === "shot" || event.type === "knife") {
            // Tiro de outro jogador: coice no corpo dele, clarão no cano e traçado da bala.
            const entry = avatars.get(player.id);
            if (entry) { entry.firedAt = performance.now(); if (event.type === "shot") entry.flashUntil = entry.firedAt + 55; }
          }
          if (event.type === "shot") {
            audio.shot(event.weapon ?? player.weapon, where);
            const action = FPS_WEAPONS[event.weapon ?? player.weapon].action;
            if (action) later(ACTION_TIMING[action].delay, () => (action === "bolt" ? audio.bolt(where) : audio.pump(where)));
          }
          if (event.type === "knife") audio.knife(where);
          if (event.type === "reload") audio.reload(where);
          if (event.type === "death") audio.death(where);
        }
        if (event.targetId === myId && (event.type === "hit" || event.type === "headshot")) audio.whiz(where);
        if (event.actorId === myId && (event.type === "hit" || event.type === "headshot")) audio.impact(event.type === "headshot");
        // Anúncio de "Headshot!" quando o seu tiro na cabeça mata.
        if (event.actorId === myId && event.type === "death" && event.region === "head" && settingsRef.current.announcer) audio.announce("Headshot!");
        if (event.type === "hit" || event.type === "headshot") showSparks(player, event.type === "headshot");
      }
      if (!sync.ready) {
        const mine = snapshot.players.find((player) => player.id === myId);
        if (mine) { yaw = mine.yaw; pitch = mine.pitch; }
      }
      sync.receive(snapshot);
      const active = new Set<string>();
      for (const player of snapshot.players) {
        if (player.id === myId) continue;
        active.add(player.id);
        if (!avatars.has(player.id)) makeAvatar(player);
      }
      for (const [id, entry] of avatars) if (!active.has(id)) { disposeAvatar(entry); avatars.delete(id); }
      host.dataset.remoteAvatars = String(avatars.size);
    };
    const resetConnection = () => sync.resetConnection();
    socket?.on("snapshot", onSnapshot);
    socket?.on("disconnect", resetConnection);
    socket?.on("connect", resetConnection);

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
    const lockChange = () => { onLockChangeRef.current(locked()); keys.clear(); };

    let scopeLevel = 0;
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

    const switchModel = (id: FpsWeaponId, emit = true) => {
      if (id === selectedWeapon) return;
      currentModel.group.visible = false;
      selectedWeapon = id;
      currentModel = viewModelFor(id);
      currentModel.group.visible = true;
      scopeLevel = 0; onScopeRef.current(0);
      localShotIndex = 0; lastLocalShotAt = 0;
      drawUntil = performance.now() + 320;
      if (emit) socket?.emit("combat", { type: "weapon", weapon: id });
      audio.draw();
    };

    const keyDown = (event: KeyboardEvent) => {
      if (!locked()) return;
      if (event.code === "Escape") { onPauseRef.current(); return; }
      if (event.code === "Enter") { event.preventDefault(); onChatOpenRef.current(); document.exitPointerLock(); return; }
      if (["KeyW", "KeyA", "KeyS", "KeyD", "Space", "ShiftLeft", "ShiftRight", "ControlLeft", "ControlRight"].includes(event.code)) event.preventDefault();
      keys.add(event.code);
      if (event.code === "Space" && !event.repeat) jumpQueued = true;
      if (event.code === "KeyR") {
        socket?.emit("combat", { type: "reload" });
        const weapon = FPS_WEAPONS[selectedWeapon];
        if (weapon.magazine) { reloadUntil = performance.now() + weapon.reloadMs; audio.reload(); }
      }
      // Morto, as teclas numericas servem para o equipamento (tratado no HUD), nao para trocar de arma.
      if (alive && ["Digit1", "Digit2", "Digit3"].includes(event.code)) {
        const weapon = weaponForKey(loadoutRef.current, Number(event.code.slice(-1)));
        if (weapon) switchModel(weapon);
      }
    };
    const keyUp = (event: KeyboardEvent) => keys.delete(event.code);
    const blur = () => { keys.clear(); jumpQueued = false; };
    const click = () => { void audio.resume(); void lockPointer(renderer.domElement, settingsRef.current.rawInput); };

    // ---------- tiro ----------
    let fireSeq = 0, firing: number | undefined;
    let localShotIndex = 0, lastLocalShotAt = 0;
    let recoilYaw = 0, recoilPitch = 0, targetRecoilYaw = 0, targetRecoilPitch = 0;
    let flashUntil = 0;

    const fire = (heavy = false) => {
      const weapon = FPS_WEAPONS[selectedWeapon];
      const now = performance.now();
      if (now < reloadUntil) return;
      // Previsão do recuo: a mira sobe no clique, sem esperar o servidor, usando a mesma tabela.
      localShotIndex = !lastLocalShotAt || now - lastLocalShotAt > weapon.recoilRecoverMs ? 0 : localShotIndex + 1;
      lastLocalShotAt = now;
      const kick = recoilAt(selectedWeapon, localShotIndex);
      targetRecoilYaw = kick.yaw; targetRecoilPitch = kick.pitch;

      socket?.emit("combat", { type: "fire", seq: ++fireSeq, yaw, pitch, shotAt: Date.now() - Math.min(100, (pingRef.current ?? 0) / 2), heavy });
      void audio.resume();
      if (selectedWeapon === "knife") { audio.knife(); currentModel.onFire(heavy); return; }
      audio.shot(selectedWeapon);
      currentModel.onFire(false);
      // Coice de vista: sobe na hora e volta sozinho. A AWP dá um tranco; a M4 quase nada.
      punchPitch += weapon.punch;
      punchYaw += (Math.random() - .5) * weapon.punch * .7;
      // Ferrolho da AWP, bomba da escopeta: uma engatilhada por tiro, no mesmo tempo do movimento.
      if (weapon.action) later(ACTION_TIMING[weapon.action].delay, () => (weapon.action === "bolt" ? audio.bolt() : audio.pump()));
      fireKick = now;
      flashUntil = now + 55;
      if (scopeLevel) { scopeLevel = 0; onScopeRef.current(0); }

      camera.getWorldDirection(tracerDirection);
      tracerStart.copy(camera.position).addScaledVector(tracerDirection, .7);
      tracerEnd.copy(tracerStart).addScaledVector(tracerDirection, Math.min(26, weapon.range));
      showTracer(tracerStart, tracerEnd, now);
    };

    const mouseDown = (event: MouseEvent) => {
      if (!locked()) return;
      if (event.button === 2) {
        if (selectedWeapon === "knife") { fire(true); return; }
        const zoom = FPS_WEAPONS[selectedWeapon].zoom;
        if (zoom) {
          scopeLevel = (scopeLevel + 1) % (zoom.length + 1);
          socket?.emit("combat", { type: "scope", level: scopeLevel });
          onScopeRef.current(scopeLevel);
          audio.scope();
        }
        return;
      }
      if (event.button !== 0 || firing) return;
      fire();
      if (FPS_WEAPONS[selectedWeapon].automatic) firing = window.setInterval(() => fire(), FPS_WEAPONS[selectedWeapon].fireMs);
    };
    const mouseUp = (event: MouseEvent) => { if (event.button === 0 && firing) { window.clearInterval(firing); firing = undefined; } };
    const contextMenu = (event: MouseEvent) => event.preventDefault();

    renderer.domElement.addEventListener("click", click);
    renderer.domElement.addEventListener("mousedown", mouseDown);
    renderer.domElement.addEventListener("contextmenu", contextMenu);
    document.addEventListener("pointerlockchange", lockChange);
    document.addEventListener("mousemove", mouse);
    window.addEventListener("mouseup", mouseUp);
    window.addEventListener("keydown", keyDown);
    window.addEventListener("keyup", keyUp);
    window.addEventListener("blur", blur);

    // ---------- laço ----------
    let fpsFrames = 0, fpsSince = performance.now(), stepSoundAt = 0, walkPhase = 0, appliedFov = -1;
    // Estado só visual do movimento: agachamento em curso, coice de vista, inclinação lateral,
    // e o salto/pouso percebidos no último quadro.
    let duckBlend = 0, punchPitch = 0, punchYaw = 0, cameraRoll = 0, jumpedNow = false, landedWith = 0;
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
        const input: FpsInput = {
          forward: active ? Number(keys.has("KeyW")) - Number(keys.has("KeyS")) : 0,
          right: active ? Number(keys.has("KeyD")) - Number(keys.has("KeyA")) : 0,
          yaw,
          jump: active && jumpQueued,
          crouch: active && (keys.has("ControlLeft") || keys.has("ControlRight")),
          walk: active && (keys.has("ShiftLeft") || keys.has("ShiftRight")),
        };
        const before = sync.body;
        if (enabledRef.current && !pausedRef.current) sync.step(input, pitch, socket);
        // Saída do chão e volta ao chão, vistas entre dois passos da física: é daqui que saem
        // o som do salto, o baque do pouso e a afundada da câmera.
        if (before.grounded && !sync.body.grounded && sync.body.vy > 0) jumpedNow = true;
        if (!before.grounded && sync.body.grounded) landedWith = Math.max(landedWith, -before.vy);
        jumpQueued = false; accumulator -= FPS_PHYSICS.tickSeconds;
      }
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

      // Agachar: a caixa muda na hora (o servidor manda), só a vista desce suave.
      duckBlend += ((body.crouched ? 1 : 0) - duckBlend) * (1 - Math.exp(-delta / FPS_PHYSICS.duckSeconds));
      // Coice de vista: volta sozinho e não entra na pontaria (ver `punch` em weapons.ts).
      const settle = Math.exp(-7 * delta);
      punchPitch *= settle; punchYaw *= settle;
      // Inclinação ao andar de lado, como o cl_rollangle do Source: o corpo pende para fora
      // da curva. Sai da velocidade projetada no eixo lateral do olhar.
      const lateral = body.vx * Math.cos(yaw) - body.vz * Math.sin(yaw);
      const wantedRoll = -Math.max(-1, Math.min(1, lateral / 5.08)) * .026;
      cameraRoll += (wantedRoll - cameraRoll) * (1 - Math.exp(-9 * delta));

      camera.position.set(body.x + sync.visualX + sway * Math.cos(yaw),
        body.y + sync.visualY + eyeHeight(duckBlend) + bob,
        body.z + sync.visualZ - sway * Math.sin(yaw));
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
      viewHolder.visible = !scopeLevel && !spectated;
      viewCamera.quaternion.copy(camera.quaternion);
      currentModel.setFlash(now < flashUntil);
      currentModel.setSkin(settingsRef.current.akSkin);
      currentModel.update(now);

      // Mira dinâmica a partir da imprecisão real da arma.
      const chosen = settingsRef.current.crosshair;
      const cone = inaccuracy(selectedWeapon, { speed, grounded: body.grounded, crouched: body.crouched, shotIndex: Math.max(localShotIndex, serverShotIndex) });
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
      const wallClock = Date.now();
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
        entry.crouch += ((pose.crouched ? 1 : 0) - entry.crouch) * (1 - Math.exp(-delta / FPS_PHYSICS.duckSeconds));
        const squash = 1 - entry.crouch * (1 - FPS_PHYSICS.crouchingHeight / FPS_PHYSICS.standingHeight);
        group.scale.y = pose.alive ? squash : .5;
        group.rotation.z = pose.alive ? 0 : Math.PI / 2;
        const holding = pose.alive ? pose.weapon : null;
        if (holding !== entry.held) { for (const [weaponId, held] of weapons) held.visible = weaponId === holding; entry.held = holding; }
        const travelled = Math.hypot(pose.x - entry.lastX, pose.z - entry.lastZ);
        const remoteSpeed = travelled / Math.max(delta, 1e-3);
        // Fora do chão: a altura muda rápido sem ser degrau. É o que dá para saber daqui,
        // porque o instantâneo da rede não traz o `grounded` dos outros.
        const climb = (pose.y - entry.lastY) / Math.max(delta, 1e-3);
        entry.airborne = pose.alive && Math.abs(climb) > 1.8;
        entry.lastX = pose.x; entry.lastZ = pose.z; entry.lastY = pose.y;
        if (pose.alive && !pose.walking && remoteSpeed > 1.4 && now >= entry.stepAt) {
          audio.step({ x: pose.x, y: pose.y + .2, z: pose.z }, Math.min(1, remoteSpeed / FPS_PHYSICS.maxSpeed));
          entry.stepAt = now + (pose.crouched ? 620 : 420);
        }

        // Passada: a fase avança com o caminho andado, então a perna não corre no lugar.
        if (pose.alive && !entry.airborne) entry.stride += travelled * STRIDE_PER_METER;
        const held = holding ? weapons.get(holding) : undefined;
        const flash = held?.userData.flash;
        if (flash) flash.visible = now < entry.flashUntil;
        if (entry.rig) {
          poseCharacter(entry.rig, {
            speed: pose.alive ? remoteSpeed : 0,
            stride: entry.stride,
            crouch: entry.crouch,
            pitch: pose.alive ? pose.pitch : 0,
            airborne: entry.airborne,
            kick: pose.alive ? Math.max(0, 1 - (now - entry.firedAt) / 150) : 0,
          });
        }
        // Traçado do tiro inimigo, saindo da boca do cano na direção em que ele olha.
        // Um por disparo: sem a marca, um quadro rápido gastaria vários traçados no mesmo tiro.
        if (flash && entry.firedAt !== entry.tracedAt && now < entry.flashUntil) {
          entry.tracedAt = entry.firedAt;
          flash.getWorldPosition(tracerStart);
          tracerDirection.set(-Math.sin(pose.yaw) * Math.cos(pose.pitch), Math.sin(pose.pitch), -Math.cos(pose.yaw) * Math.cos(pose.pitch));
          tracerEnd.copy(tracerStart).addScaledVector(tracerDirection, 26);
          showTracer(tracerStart, tracerEnd, now);
        }
        if (!entry.materials) collectAvatarMaterials(entry);
        const shielded = pose.protectedUntil > wallClock;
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
      cancelAnimationFrame(frame); observer.disconnect();
      renderer.domElement.removeEventListener("click", click);
      renderer.domElement.removeEventListener("mousedown", mouseDown);
      renderer.domElement.removeEventListener("contextmenu", contextMenu);
      document.removeEventListener("pointerlockchange", lockChange);
      document.removeEventListener("mousemove", mouse);
      window.removeEventListener("mouseup", mouseUp);
      window.removeEventListener("keydown", keyDown);
      window.removeEventListener("keyup", keyUp);
      window.removeEventListener("blur", blur);
      if (firing) window.clearInterval(firing);
      for (const id of timers) window.clearTimeout(id);
      socket?.off("snapshot", onSnapshot); socket?.off("disconnect", resetConnection); socket?.off("connect", resetConnection);
      audio.close();
      if (locked()) document.exitPointerLock();
      crosshair.remove();
      const used = new Set<THREE.Material>([sparkMaterial.hit, sparkMaterial.headshot]);
      for (const root of [scene, viewScene]) root.traverse((object) => {
        if (object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points) {
          if (!object.userData.sharedAsset) object.geometry.dispose();
          for (const material of Array.isArray(object.material) ? object.material : [object.material]) used.add(material);
        }
        if (object instanceof THREE.Sprite) { object.material.map?.dispose(); used.add(object.material); }
      });
      for (const material of used) { if (material instanceof THREE.MeshStandardMaterial || material instanceof THREE.MeshLambertMaterial) material.map?.dispose(); material.dispose(); }
      setWeaponEnvironment(undefined); weaponEnvironment.dispose();
      renderer.dispose(); renderer.domElement.remove();
    };
  }, [socket, myId, myIndex, mapId, myTeam]);

  return <div className="fps-canvas-host" ref={hostRef} aria-label={`Cena 3D de ${fpsMap(mapId).name}`} />;
}
