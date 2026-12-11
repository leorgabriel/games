import { memo, useEffect, useRef } from "react";
import type { Socket } from "socket.io-client";
import * as THREE from "three";
import { fpsMap, type FpsMapId, type FpsTeam } from "../../../../games/fps/shared/map";
import { eyeHeight, FPS_MAX_PITCH, FPS_PHYSICS, horizontalSpeed, stepDuck, type FpsInput } from "../../../../games/fps/shared/movement";
import { raycastWorld } from "../../../../games/fps/shared/raycast";
import { inaccuracy, recoilAt } from "../../../../games/fps/shared/recoil";
import type { FpsAmmoState, FpsEvent, FpsRosterEntry, FpsSnapshot, FpsSnapshotPlayer, FpsVec3 } from "../../../../games/fps/shared/types";
import { FPS_WEAPONS, loadoutWeapons, weaponForKey, type FpsLoadout, type FpsWeaponId } from "../../../../games/fps/shared/weapons";
import { FpsSync } from "./FpsSync";
import type { NetClock } from "./netClock";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { ACTION_TIMING, buildAvatarWeapon, buildViewModel, preloadWeapons, setWeaponEnvironment, type AvatarWeapon, type ViewModel } from "./weaponModels";
import { fallDirection, fallPose, flinchAmount, FALL_MS, CROUCH_DROP, instantiateCharacter, loadCharacter, poseCharacter, preloadCharacters, STRIDE_PER_METER, TEAM_COLOR, type CharacterRig, type FallState } from "./characterModel";
import { raycastPlayer } from "../../../../games/fps/shared/hitboxes";
import { CombatEffects } from "./effects";
import { Hitmarker, HitmarkerState } from "./effects/hitmarker";
import { DamageNumbers } from "./effects/damageNumbers";
import { FpsAudio } from "./FpsAudio";
import { buildFpsMap } from "./map/buildMap";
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

    // ---------- mapa: céu HDR, sol com sombra, chão, caixas ou modelo e props (map/buildMap.ts) ----------
    const world = buildFpsMap(scene, renderer, MAP, preset);

    // ---------- efeitos reaproveitados: nenhum tiro cria geometria, material ou timer ----------
    // Pools fixos em effects/: traçados, sangue, pó/faíscas, furos e manchas (ver effects/index.ts).
    const effects = new CombatEffects(scene, MAP, preset.id);
    const tracerDirection = new THREE.Vector3(), tracerStart = new THREE.Vector3(), tracerEnd = new THREE.Vector3();
    /** Último disparo que já deixou mancha de sangue / som de acerto (a escopeta acerta 9 vezes). */
    let lastSplatShot = -1, lastConfirmShot = -1, lastImpactSoundAt = 0;

    // ---------- mira desenhada em DOM: atualizada direto, sem re-render do React ----------
    const crosshair = document.createElement("div");
    crosshair.className = "fps-reticle";
    for (const side of ["top", "bottom", "left", "right"]) {
      const bar = document.createElement("i"); bar.dataset.side = side; crosshair.appendChild(bar);
    }
    const dot = document.createElement("b"); crosshair.appendChild(dot);
    host.appendChild(crosshair);
    const hitmarker = new Hitmarker(host);
    const damageNumbers = new DamageNumbers(host);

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
      /** Último acerto levado (tranco) e o tranco no espaço do avatar. */
      hitAt: number; flinchPitch: number; flinchRoll: number; flinchHead: number;
      /** Queda da morte: início (0 = vivo), lado e direção do último projétil. */
      diedAt: number; fallSign: 1 | -1; lastHitDir: FpsVec3 | null; respawnedAt: number;
    };
    const fallState: FallState = { tilt: 0, buckle: 0, lift: 0 };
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
    const viewSun = new THREE.DirectionalLight("#ffe9c2", 2.3); viewSun.position.copy(world.sunDirection).multiplyScalar(40); viewScene.add(viewSun);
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
      const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: world.warmUpTexture, transparent: true, depthWrite: false }));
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
      const effectObjects = effects.objects;
      const effectsVisible = effectObjects.map((object) => object.visible);
      for (const object of effectObjects) object.visible = true;
      const compiling = Promise.all([renderer.compileAsync(scene, camera), renderer.compileAsync(viewScene, viewCamera)]);
      effectObjects.forEach((object, index) => { object.visible = effectsVisible[index]; });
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
        hitAt: 0, flinchPitch: 0, flinchRoll: 0, flinchHead: 0, diedAt: 0, fallSign: 1, lastHitDir: null, respawnedAt: 0,
      };
      group.rotation.order = "YXZ"; // o tombo da morte gira em X depois do yaw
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
          const mine = event.shooter === myId;
          const impacts = event.pellets ?? [event];
          // Impacto no cenário para todos os tiros (os próprios também: o ponto é o do servidor).
          for (const impact of impacts) effects.impact(now, impact);
          // Som do impacto perto de quem ouve, baixo e com limite de frequência.
          const first = impacts[0];
          if (first.surface && first.surface !== "player" && first.surface !== "clip" && now - lastImpactSoundAt > 35
            && camera.position.distanceToSquared(tracerEnd.set(first.hitPoint.x, first.hitPoint.y, first.hitPoint.z)) < 28 * 28) {
            lastImpactSoundAt = now;
            audio.bulletImpact(first.hitPoint, first.surface === "door");
          }
          if (mine) return; // traçado, som e clarão do próprio tiro já saíram no clique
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
          for (const impact of impacts) effects.tracer(now, tracerStart, impact.hitPoint, 110);
          return;
        }
        case "hit": {
          // Mancha na parede só uma por disparo (a escopeta acerta várias vezes o mesmo alvo).
          effects.hit(now, event, event.shotId !== lastSplatShot);
          lastSplatShot = event.shotId;
          const entry = avatars.get(event.victim);
          const victim = positions.get(event.victim);
          if (entry && victim) {
            // Tranco no espaço do avatar: componente do projétil ao longo do olhar e de lado.
            const forwardX = -Math.sin(victim.yaw), forwardZ = -Math.cos(victim.yaw);
            const along = event.dir.x * forwardX + event.dir.z * forwardZ;
            const side = event.dir.x * Math.cos(victim.yaw) - event.dir.z * Math.sin(victim.yaw);
            const strength = Math.min(1.4, .55 + event.damage / 60);
            entry.hitAt = now;
            entry.flinchPitch = along * .32 * strength;
            entry.flinchRoll = -side * .22 * strength;
            entry.flinchHead = event.headshot ? along * .5 : 0;
            entry.lastHitDir = event.dir;
            if (event.killed) { entry.diedAt = now; entry.fallSign = fallDirection(victim.yaw, event.dir); }
          }
          if (event.victim === myId) {
            audio.whiz(playerAt(event.shooter) ?? event.point);
            // Vista sacode um pouco ao levar tiro (a vinheta vermelha é do HUD).
            punchPitch += .012 + Math.min(.03, event.damage / 2500);
            punchYaw += (Math.random() - .5) * .02;
          }
          if (event.shooter === myId) {
            hitmarker.show(HitmarkerState.confirmed(event.headshot, event.killed), now);
            if (settingsRef.current.damageNumbers) damageNumbers.spawn(now, event.point, event.damage,event.headshot, event.killed, event.shotId, event.victim);
            // Um som por disparo (a escopeta acerta várias vezes); o abate e a cabeça têm prioridade.
            if (event.killed) audio.killConfirm();
            if (event.shotId !== lastConfirmShot || event.killed) {
              if (event.headshot) audio.headDink(); else if (!event.killed) audio.hitTick();
            }
            lastConfirmShot = event.shotId;
          }
          return;
        }
        case "kill":
          // Anúncio de "Headshot!" quando o seu tiro na cabeça mata.
          if (event.killer === myId && event.headshot && settingsRef.current.announcer) audio.announce("Headshot!");
          if (event.victim === myId) { spectatingId = event.killer !== myId ? event.killer : undefined; triggerHeld = false; }
          else audio.death(playerAt(event.victim));
          {
            // Morte sem o acerto fatal (ex.: o evento hit ficou para trás): cai mesmo assim.
            const entry = avatars.get(event.victim), victim = positions.get(event.victim);
            if (entry && !entry.diedAt) {
              entry.diedAt = now;
              entry.fallSign = victim && entry.lastHitDir ? fallDirection(victim.yaw, entry.lastHitDir) : 1;
            }
          }
          return;
        case "reload":
          if (event.actor !== myId) audio.reload(playerAt(event.actor));
          return;
        case "respawn": {
          const entry = avatars.get(event.actor);
          if (entry) { entry.diedAt = 0; entry.hitAt = 0; entry.respawnedAt = now; }
          if (event.actor !== myId) return;
          // Toda vida começa olhando para onde o ponto de renascimento manda, sem resto da anterior.
          yaw = event.yaw; pitch = 0; spectatingId = undefined;
          nextLocalFireAt = 0; deployUntil = 0; reloadUntil = 0; triggerHeld = false;
          localShotIndex = 0; lastLocalShotAt = 0; targetRecoilYaw = targetRecoilPitch = 0;
          setScope(0);
          return;
        }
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
      if (["KeyW", "KeyA", "KeyS", "KeyD", "Space", "ShiftLeft", "ShiftRight", "ControlLeft", "ControlRight", "KeyC"].includes(event.code) || event.ctrlKey) event.preventDefault();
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
    let predictedDistance = 0;
    const predictPose = { x: 0, y: 0, z: 0, yaw: 0, crouched: false };
    const predictHit = (now: number, direction: THREE.Vector3, maxDistance: number): boolean => {
      const serverNow = clock.serverNow(now);
      predictedDistance = Infinity;
      for (const id of sync.remoteIds()) {
        const pose = sync.remotePlayer(id, now);
        if (!pose || !pose.alive || !pose.connected || pose.protectedUntil > serverNow) continue;
        if (sync.roster.get(id)?.team === myTeam) continue; // sem fogo amigo no servidor
        predictPose.x = pose.x; predictPose.y = pose.y; predictPose.z = pose.z; predictPose.yaw = pose.yaw; predictPose.crouched = pose.crouched;
        const result = raycastPlayer(camera.position, direction, predictPose, Math.min(maxDistance, predictedDistance));
        if (result && result.distance < predictedDistance) predictedDistance = result.distance;
      }
      if (predictedDistance === Infinity) return false;
      hitmarker.show("provisional", now);
      return true;
    };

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
      let reach = hit ? hit.distance : weapon.range;
      // Hitmarker otimista: o mesmo teste de hitbox do servidor, contra os inimigos na posição
      // interpolada que está na tela. O servidor confirma (ou não) pelo evento `hit`.
      if (predictHit(now, tracerDirection, reach)) reach = predictedDistance;
      tracerStart.copy(camera.position).addScaledVector(tracerDirection, .7);
      tracerEnd.copy(camera.position).addScaledVector(tracerDirection, Math.max(.8, Math.min(reach, 60)));
      effects.tracer(now, tracerStart, tracerEnd, 90);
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
          crouch: active && (keys.has("ControlLeft") || keys.has("ControlRight") || keys.has("KeyC")),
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

      effects.update(now, delta);
      camera.updateMatrixWorld();
      damageNumbers.update(now, camera, viewWidth, viewHeight);

      // Avatares remotos, com a arma correta na mão e passos audíveis.
      const serverNow = clock.serverNow(now);
      for (const id of sync.remoteIds()) {
        const pose = sync.remotePlayer(id, now);
        const entry = avatars.get(id);
        if (!pose || !entry) continue;
        const { group, weapons } = entry;
        group.visible = pose.connected;
        // Morte: queda procedural (joelhos cedem, tomba para trás ou para a frente conforme o
        // tiro) e fica deitado até o renascimento. Quem já estava morto ao entrar aparece deitado.
        // O evento chega antes da pose interpolada (que anda atrasada): a queda começa pelo
        // evento e só o renascimento (evento) a desfaz. A folga de 2,5 s cobre um evento perdido.
        if (pose.alive && entry.diedAt && now - entry.diedAt > 2500) entry.diedAt = 0;
        if (!pose.alive && !entry.diedAt && now - entry.respawnedAt > 1000) entry.diedAt = now - FALL_MS;
        const dead = entry.diedAt > 0;
        const living = pose.alive && !dead;
        const fall = dead ? fallPose(now - entry.diedAt, entry.fallSign, fallState) : null;
        group.position.set(pose.x, pose.y + (fall ? fall.lift : 0), pose.z);
        group.rotation.y = pose.yaw;
        group.rotation.x = fall ? fall.tilt : 0;
        // O agachado é uma compressão em Y do corpo inteiro porque é assim que o servidor
        // encolhe as hitboxes (ver hitboxes.ts): o que se vê é exatamente o que se acerta.
        // Só a transição é suavizada, para não haver salto de tamanho.
        entry.crouch = stepDuck(entry.crouch, pose.crouched, delta);
        // As pernas dobram de verdade (poseCharacter desce o quadril); o resto da diferença até a
        // altura da hitbox agachada sai numa compressão leve, para o topo da cabeça bater com ela.
        const standing = FPS_PHYSICS.standingHeight;
        const target = standing - entry.crouch * (standing - FPS_PHYSICS.crouchingHeight);
        const squash = entry.rig ? Math.min(1, target / (standing - entry.crouch * (CROUCH_DROP + 0.06))) : target / standing;
        group.scale.y = living ? squash : 1;
        const flinch = living ? flinchAmount(now - entry.hitAt) : 0;
        const holding = living ? pose.weapon : null;
        if (holding !== entry.held) { for (const [weaponId, held] of weapons) held.visible = weaponId === holding; entry.held = holding; }
        const travelled = Math.hypot(pose.x - entry.lastX, pose.z - entry.lastZ);
        entry.lastX = pose.x; entry.lastZ = pose.z;
        // Velocidade do próprio snapshot, suavizada: a passada não pulsa com a chegada dos pacotes.
        entry.speed += (Math.hypot(pose.vx, pose.vz) - entry.speed) * (1 - Math.exp(-10 * delta));
        const airborne = living && !pose.grounded;
        if (living && !pose.walking && !airborne && entry.speed > 1.4 && now >= entry.stepAt) {
          audio.step({ x: pose.x, y: pose.y + .2, z: pose.z }, Math.min(1, entry.speed / FPS_PHYSICS.maxSpeed));
          entry.stepAt = now + (pose.crouched ? 620 : 420);
        }

        // Passada: a fase avança com o caminho andado, então a perna não corre no lugar.
        if (living && !airborne) entry.stride += Math.min(travelled, 1) * STRIDE_PER_METER;
        const held = holding ? weapons.get(holding) : undefined;
        const flash = held?.userData.flash;
        if (flash) flash.visible = now < entry.flashUntil;
        if (entry.rig) {
          poseCharacter(entry.rig, {
            speed: living ? entry.speed : 0,
            stride: entry.stride,
            crouch: entry.crouch,
            pitch: living ? pose.pitch : 0,
            airborne,
            kick: living ? Math.max(0, 1 - (now - entry.firedAt) / 150) : 0,
            flinchPitch: entry.flinchPitch * flinch,
            flinchRoll: entry.flinchRoll * flinch,
            flinchHead: entry.flinchHead * flinch,
            buckle: fall ? fall.buckle : 0,
          });
        }
        if (!entry.materials) collectAvatarMaterials(entry);
        const shielded = pose.protectedUntil > serverNow;
        const look = `${shielded}|${living}`;
        if (look !== entry.look) {
          entry.look = look;
          for (const material of entry.materials!) {
            material.emissive.set(shielded ? SHIELD_COLOR : BLACK);
            material.emissiveIntensity = shielded ? .35 : 0;
            material.opacity = living ? 1 : .58;
          }
        }
      }

      audio.listener(camera.position, yaw, pitch);
      renderer.clear();
      world.render(camera);
      renderer.clearDepth();
      renderer.render(viewScene, viewCamera);
    };
    frame = requestAnimationFrame(loop);

    return () => {
      disposed = true;
      world.dispose();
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
      hitmarker.dispose(); damageNumbers.dispose();
      effects.dispose();
      for (const entry of avatars.values()) disposeAvatar(entry);
      avatars.clear();
      const used = new Set<THREE.Material>();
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
