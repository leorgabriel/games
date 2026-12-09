import { useEffect, useRef } from "react";
import type { Socket } from "socket.io-client";
import * as THREE from "three";
import { ACTIVE_MAP } from "../../../../games/fps/shared/map";
import { FPS_PHYSICS, horizontalSpeed, type FpsInput } from "../../../../games/fps/shared/movement";
import { inaccuracy, recoilAt } from "../../../../games/fps/shared/recoil";
import type { FpsSnapshot, FpsSnapshotPlayer } from "../../../../games/fps/shared/types";
import { FPS_WEAPONS, loadoutWeapons, type FpsLoadout, type FpsWeaponId } from "../../../../games/fps/shared/weapons";
import { FpsSync } from "./FpsSync";
import { buildAvatarWeapon, buildViewModel, type ViewModel } from "./weaponModels";
import { FpsAudio } from "./FpsAudio";
import type { FpsSettings } from "./fpsSettings";

type Props = {
  socket: Socket | null; myId: string; myIndex: number; ping: number | null;
  enabled?: boolean; paused?: boolean; settings: FpsSettings; loadout: FpsLoadout;
  onPause: () => void; onLockChange: (locked: boolean) => void;
  onCombat: (snapshot: FpsSnapshot) => void; onFps: (fps: number) => void; onChatOpen: () => void;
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

export function FpsScene({ socket, myId, myIndex, ping, enabled = true, paused = false, settings, loadout, onPause, onLockChange, onCombat, onFps, onChatOpen, onScope }: Props) {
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
    const extent = ACTIVE_MAP.halfSize * 2;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#c5b393");
    scene.fog = new THREE.Fog("#c5b393", extent * 0.5, extent * 1.5);
    const camera = new THREE.PerspectiveCamera(settingsRef.current.fov, 1, .06, extent * 2);
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.45;
    host.appendChild(renderer.domElement);

    scene.add(new THREE.HemisphereLight("#e6eefb", "#9d7a52", 2));
    const sun = new THREE.DirectionalLight("#ffe9c2", 2.3); sun.position.set(-25, 40, -15); scene.add(sun);

    const groundTexture = surface("#b08f66", "#f1d8a7"); groundTexture.repeat.set(extent / 4, extent / 4);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(extent, extent), new THREE.MeshStandardMaterial({ map: groundTexture, roughness: 1 }));
    ground.rotation.x = -Math.PI / 2; ground.position.y = -.025; scene.add(ground);

    const materials = {
      sand: new THREE.MeshStandardMaterial({ map: surface("#c0a277", "#f9e2b5"), roughness: .96 }),
      stone: new THREE.MeshStandardMaterial({ map: surface("#8d8274", "#d4bd9d"), roughness: .95 }),
      clay: new THREE.MeshStandardMaterial({ map: surface("#ac7b58", "#e6ac80"), roughness: .96 }),
      wood: new THREE.MeshStandardMaterial({ map: surface("#7d5c45", "#d5ab76"), roughness: .88 }),
    };
    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    const transform = new THREE.Object3D();
    for (const name of ["sand", "stone", "clay", "wood"] as const) {
      const boxes = ACTIVE_MAP.boxes.filter((item) => item.material === name);
      if (!boxes.length) continue;
      const instances = new THREE.InstancedMesh(unitBox, materials[name], boxes.length);
      boxes.forEach((item, index) => {
        transform.position.set(item.x, item.y + item.height / 2, item.z);
        transform.scale.set(item.width, item.height, item.depth);
        transform.updateMatrix(); instances.setMatrixAt(index, transform.matrix);
      });
      instances.instanceMatrix.needsUpdate = true; instances.computeBoundingSphere(); scene.add(instances);
    }

    // ---------- mira desenhada em DOM: atualizada direto, sem re-render do React ----------
    const crosshair = document.createElement("div");
    crosshair.className = "fps-reticle";
    const bars = ["top", "bottom", "left", "right"].map((side) => {
      const bar = document.createElement("i"); bar.dataset.side = side; crosshair.appendChild(bar); return bar;
    });
    const dot = document.createElement("b"); crosshair.appendChild(dot);
    host.appendChild(crosshair);

    const spawn = ACTIVE_MAP.spawns[myIndex % ACTIVE_MAP.spawns.length];
    const sync = new FpsSync(myId, myIndex);
    let yaw = spawn.yaw, pitch = 0;
    const avatars = new Map<string, { group: THREE.Group; weapons: Map<FpsWeaponId, THREE.Group>; lastX: number; lastZ: number; stepAt: number }>();
    let spectatingId: string | undefined;

    // ---------- arma em primeira pessoa ----------
    let selectedWeapon: FpsWeaponId = loadoutRef.current.primary;
    const viewModels = new Map<FpsWeaponId, ViewModel>();
    const viewHolder = new THREE.Group();
    camera.add(viewHolder); scene.add(camera);
    const viewModelFor = (id: FpsWeaponId): ViewModel => {
      let model = viewModels.get(id);
      if (!model) { model = buildViewModel(id); model.group.visible = false; viewHolder.add(model.group); viewModels.set(id, model); }
      return model;
    };
    let currentModel = viewModelFor(selectedWeapon);
    currentModel.group.visible = true;
    let drawUntil = 0, fireKick = 0, reloadUntil = 0;

    const audio = new FpsAudio(() => settingsRef.current.volume);

    // ---------- avatares ----------
    const makeAvatar = (player: FpsSnapshotPlayer) => {
      const group = new THREE.Group();
      const suit = new THREE.MeshStandardMaterial({ color: player.color, roughness: .8 });
      const skin = new THREE.MeshStandardMaterial({ color: "#e5bc92", roughness: .9 });
      const dark = new THREE.MeshStandardMaterial({ color: "#2b3430", roughness: .95 });
      const part = (w: number, h: number, d: number, x: number, y: number, z: number, material: THREE.Material) => {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material); mesh.position.set(x, y, z); group.add(mesh);
      };
      // Proporções alinhadas às hitboxes do servidor (1,83 m de pé).
      part(.46, .49, .32, 0, 1.33, 0, suit);
      part(.38, .21, .29, 0, .98, 0, suit);
      part(.22, .88, .24, -.13, .44, 0, dark); part(.22, .88, .24, .13, .44, 0, dark);
      part(.19, .6, .22, -.32, 1.28, 0, suit); part(.19, .6, .22, .32, 1.28, 0, suit);
      const head = new THREE.Mesh(new THREE.BoxGeometry(.22, .25, .22), skin); head.position.y = 1.7; group.add(head);
      const helmet = new THREE.Mesh(new THREE.BoxGeometry(.25, .12, .25), dark); helmet.position.y = 1.79; group.add(helmet);
      const visor = new THREE.Mesh(new THREE.BoxGeometry(.2, .06, .04), new THREE.MeshStandardMaterial({ color: "#16211d", roughness: .4 }));
      visor.position.set(0, 1.7, -.12); group.add(visor);

      const weapons = new Map<FpsWeaponId, THREE.Group>();
      for (const id of Object.keys(FPS_WEAPONS) as FpsWeaponId[]) {
        const held = buildAvatarWeapon(id); held.visible = false; group.add(held); weapons.set(id, held);
      }

      const label = document.createElement("canvas"); label.width = 256; label.height = 64;
      const ctx = label.getContext("2d")!;
      ctx.fillStyle = "#071a17dd"; ctx.fillRect(0, 8, 256, 48);
      ctx.fillStyle = "#f5f0df"; ctx.font = "bold 28px sans-serif"; ctx.textAlign = "center";
      ctx.fillText(player.name, 128, 40, 240);
      const texture = new THREE.CanvasTexture(label); texture.colorSpace = THREE.SRGBColorSpace;
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: true, depthWrite: false }));
      sprite.position.y = 2.15; sprite.scale.set(1.1, .28, 1); group.add(sprite);

      scene.add(group);
      avatars.set(player.id, { group, weapons, lastX: player.x, lastZ: player.z, stepAt: 0 });
    };
    const disposeAvatar = (entry: { group: THREE.Group }) => {
      entry.group.traverse((object) => {
        if (object instanceof THREE.Mesh) object.geometry.dispose();
        if (object instanceof THREE.Sprite) { object.material.map?.dispose(); object.material.dispose(); }
      });
      scene.remove(entry.group);
    };

    // ---------- rede ----------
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
          if (event.type === "shot") audio.shot(event.weapon ?? player.weapon, where);
          if (event.type === "knife") audio.knife(where);
          if (event.type === "reload") audio.reload(where);
          if (event.type === "death") audio.death(where);
        }
        if (event.targetId === myId && (event.type === "hit" || event.type === "headshot")) audio.whiz(where);
        if (event.actorId === myId && (event.type === "hit" || event.type === "headshot")) audio.impact(event.type === "headshot");
        if (event.type === "hit" || event.type === "headshot") {
          const points = new Float32Array(18);
          for (let i = 0; i < 6; i++) {
            points[i * 3] = player.x + (Math.random() - .5) * .4;
            points[i * 3 + 1] = player.y + 1.1 + Math.random() * .5;
            points[i * 3 + 2] = player.z + (Math.random() - .5) * .4;
          }
          const geometry = new THREE.BufferGeometry();
          geometry.setAttribute("position", new THREE.BufferAttribute(points, 3));
          const sparks = new THREE.Points(geometry, new THREE.PointsMaterial({ color: event.type === "headshot" ? "#ffdf77" : "#f5a56d", size: .09, transparent: true, opacity: .95 }));
          scene.add(sparks);
          window.setTimeout(() => { scene.remove(sparks); geometry.dispose(); (sparks.material as THREE.Material).dispose(); }, 240);
        }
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
    const resize = () => {
      const width = host.clientWidth, height = host.clientHeight;
      if (!width || !height) return;
      camera.aspect = width / height; camera.updateProjectionMatrix(); renderer.setSize(width, height, false);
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
      // Com a luneta erguida a sensibilidade acompanha o zoom, como no CS.
      const scale = zoomFov() / settingsRef.current.fov;
      const sensitivity = settingsRef.current.sensitivity * scale;
      const nextYaw = yaw - event.movementX * sensitivity;
      yaw = Math.atan2(Math.sin(nextYaw), Math.cos(nextYaw));
      pitch = Math.max(-1.43, Math.min(1.43, pitch - event.movementY * sensitivity));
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
        const slot = Number(event.code.slice(-1)) - 1;
        const weapon = loadoutWeapons(loadoutRef.current)[slot];
        if (weapon) switchModel(weapon);
      }
    };
    const keyUp = (event: KeyboardEvent) => keys.delete(event.code);
    const blur = () => { keys.clear(); jumpQueued = false; };
    const click = () => { void audio.resume(); renderer.domElement.requestPointerLock(); };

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
      fireKick = now;
      flashUntil = now + 55;
      if (scopeLevel) { scopeLevel = 0; onScopeRef.current(0); }

      const direction = new THREE.Vector3();
      camera.getWorldDirection(direction);
      const start = camera.position.clone().addScaledVector(direction, .7);
      const end = start.clone().addScaledVector(direction, Math.min(26, weapon.range));
      const tracer = new THREE.Line(new THREE.BufferGeometry().setFromPoints([start, end]),
        new THREE.LineBasicMaterial({ color: "#ffe6a3", transparent: true, opacity: .5 }));
      scene.add(tracer);
      window.setTimeout(() => { scene.remove(tracer); tracer.geometry.dispose(); (tracer.material as THREE.Material).dispose(); }, 70);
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
    const loop = (now: number) => {
      frame = requestAnimationFrame(loop);
      const delta = Math.min(.1, (now - previous) / 1000);
      accumulator = Math.min(.1, accumulator + delta); previous = now;
      fpsFrames++;
      if (now - fpsSince >= 500) { onFpsRef.current(Math.round(fpsFrames * 1000 / (now - fpsSince))); fpsFrames = 0; fpsSince = now; }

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
        if (enabledRef.current && !pausedRef.current) sync.step(input, pitch, socket);
        jumpQueued = false; accumulator -= FPS_PHYSICS.tickSeconds;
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
      walkPhase += delta * (moving ? 10 : 2);
      const bob = moving && body.grounded ? Math.sin(walkPhase) * .018 : 0;
      camera.position.set(body.x + sync.visualX,
        body.y + sync.visualY + (body.crouched ? FPS_PHYSICS.eyeCrouching : FPS_PHYSICS.eyeStanding) + bob,
        body.z + sync.visualZ);
      const spectated = spectatingId ? sync.remotePlayer(spectatingId, now) : null;
      camera.rotation.order = "YXZ";
      camera.rotation.y = spectated?.yaw ?? yaw + recoilYaw;
      camera.rotation.x = spectated?.pitch ?? pitch + recoilPitch;
      if (spectated) camera.position.set(spectated.x, spectated.y + 1.5, spectated.z);

      // Passos próprios: silenciosos com Shift, como no CS.
      if (active && moving && body.grounded && now >= stepSoundAt && !keys.has("ShiftLeft") && !keys.has("ShiftRight")) {
        audio.step(undefined, Math.min(1, speed / FPS_PHYSICS.maxSpeed));
        stepSoundAt = now + (body.crouched ? 620 : 420);
      }

      // Modelo em primeira pessoa: saque, coice e recarga.
      const draw = Math.max(0, (drawUntil - now) / 320);
      const kick = Math.max(0, 1 - (now - fireKick) / 110);
      const reloading = now < reloadUntil;
      viewHolder.position.set(0, -.02 + Math.abs(bob) * .5 - draw * .22 - (reloading ? .12 : 0), kick * .07);
      viewHolder.rotation.set(-kick * .06 - (reloading ? .35 : 0), draw * .5, reloading ? .2 : 0);
      viewHolder.visible = !scopeLevel;
      currentModel.setFlash(now < flashUntil);
      currentModel.update(now);

      // Mira dinâmica a partir da imprecisão real da arma.
      const chosen = settingsRef.current.crosshair;
      const cone = inaccuracy(selectedWeapon, { speed, grounded: body.grounded, crouched: body.crouched, shotIndex: Math.max(localShotIndex, serverShotIndex) });
      const height = host.clientHeight || 720;
      const pixels = chosen.dynamic
        ? Math.min(220, (cone / Math.tan((nextFov * Math.PI / 180) / 2)) * (height / 2))
        : 0;
      const gap = chosen.gap + pixels;
      crosshair.style.setProperty("--fps-ch-color", chosen.color);
      crosshair.style.setProperty("--fps-ch-size", `${chosen.size}px`);
      crosshair.style.setProperty("--fps-ch-thickness", `${chosen.thickness}px`);
      crosshair.style.setProperty("--fps-ch-gap", `${gap.toFixed(1)}px`);
      crosshair.style.opacity = scopeLevel || !active ? "0" : "1";
      dot.style.display = chosen.dot ? "block" : "none";
      bars.forEach((bar) => { bar.style.display = "block"; });

      // Avatares remotos, com a arma correta na mão e passos audíveis.
      for (const id of sync.remoteIds()) {
        const pose = sync.remotePlayer(id, now);
        const entry = avatars.get(id);
        if (!pose || !entry) continue;
        const { group, weapons } = entry;
        group.visible = pose.connected;
        group.position.set(pose.x, pose.y, pose.z);
        group.rotation.y = pose.yaw;
        group.scale.y = pose.alive ? pose.crouched ? FPS_PHYSICS.crouchingHeight / FPS_PHYSICS.standingHeight : 1 : .5;
        group.rotation.z = pose.alive ? 0 : Math.PI / 2;
        for (const [weaponId, held] of weapons) held.visible = pose.alive && weaponId === pose.weapon;
        const travelled = Math.hypot(pose.x - entry.lastX, pose.z - entry.lastZ);
        const remoteSpeed = travelled / Math.max(delta, 1e-3);
        entry.lastX = pose.x; entry.lastZ = pose.z;
        if (pose.alive && !pose.walking && remoteSpeed > 1.4 && now >= entry.stepAt) {
          audio.step({ x: pose.x, y: pose.y + .2, z: pose.z }, Math.min(1, remoteSpeed / FPS_PHYSICS.maxSpeed));
          entry.stepAt = now + (pose.crouched ? 620 : 420);
        }
        group.traverse((object) => {
          if (!(object instanceof THREE.Mesh)) return;
          for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
            if (!(material instanceof THREE.MeshStandardMaterial)) continue;
            const shielded = pose.protectedUntil > Date.now();
            material.emissive.set(shielded ? "#25d7bc" : "#000000");
            material.emissiveIntensity = shielded ? .35 : 0;
            material.transparent = !pose.alive;
            material.opacity = pose.alive ? 1 : .58;
          }
        });
      }

      audio.listener(camera.position, yaw, pitch);
      renderer.render(scene, camera);
    };
    frame = requestAnimationFrame(loop);

    return () => {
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
      socket?.off("snapshot", onSnapshot); socket?.off("disconnect", resetConnection); socket?.off("connect", resetConnection);
      audio.close();
      if (locked()) document.exitPointerLock();
      crosshair.remove();
      const used = new Set<THREE.Material>();
      scene.traverse((object) => {
        if (object instanceof THREE.Mesh || object instanceof THREE.LineSegments || object instanceof THREE.Line) {
          object.geometry.dispose();
          for (const material of Array.isArray(object.material) ? object.material : [object.material]) used.add(material);
        }
        if (object instanceof THREE.Sprite) { object.material.map?.dispose(); used.add(object.material); }
      });
      for (const material of used) { if (material instanceof THREE.MeshStandardMaterial) material.map?.dispose(); material.dispose(); }
      renderer.dispose(); renderer.domElement.remove();
    };
  }, [socket, myId, myIndex]);

  return <div className="fps-canvas-host" ref={hostRef} aria-label={`Cena 3D de ${ACTIVE_MAP.name}`} />;
}
