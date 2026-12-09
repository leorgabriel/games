import { useEffect, useRef } from "react";
import type { Socket } from "socket.io-client";
import * as THREE from "three";
import { patioMap } from "../../../../games/fps/shared/map";
import { FPS_PHYSICS, type FpsInput } from "../../../../games/fps/shared/movement";
import type { FpsSnapshot, FpsSnapshotPlayer } from "../../../../games/fps/shared/types";
import { FPS_WEAPONS, type FpsWeaponId } from "../../../../games/fps/shared/weapons";
import { FpsSync } from "./FpsSync";
import type { FpsSettings } from "./fpsSettings";

type Props = { socket: Socket | null; myId: string; myIndex: number; ping: number | null; enabled?: boolean; paused?: boolean; settings: FpsSettings; onPause: () => void; onLockChange: (locked: boolean) => void; onCombat: (snapshot: FpsSnapshot) => void; onFps: (fps: number) => void; onChatOpen: () => void };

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

export function FpsScene({ socket, myId, myIndex, ping, enabled = true, paused = false, settings, onPause, onLockChange, onCombat, onFps, onChatOpen }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const onLockChangeRef = useRef(onLockChange);
  onLockChangeRef.current = onLockChange;
  const onCombatRef = useRef(onCombat); onCombatRef.current = onCombat;
  const pingRef = useRef(ping); pingRef.current = ping;
  const enabledRef = useRef(enabled); enabledRef.current = enabled;
  const pausedRef = useRef(paused); pausedRef.current = paused;
  const settingsRef = useRef(settings); settingsRef.current = settings;
  const onPauseRef = useRef(onPause); onPauseRef.current = onPause;
  const onFpsRef = useRef(onFps); onFpsRef.current = onFps;
  const onChatOpenRef = useRef(onChatOpen); onChatOpenRef.current = onChatOpen;
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const scene = new THREE.Scene(); scene.background = new THREE.Color("#9aa9a3"); scene.fog = new THREE.Fog("#9aa9a3", 33, 95);
    const camera = new THREE.PerspectiveCamera(settingsRef.current.fov, 1, .06, 130);
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5)); renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.6;
    host.appendChild(renderer.domElement);
    const hemi = new THREE.HemisphereLight("#dceafa", "#9d714c", 2.1); scene.add(hemi);
    const sun = new THREE.DirectionalLight("#ffe5b7", 2.5); sun.position.set(-15, 28, -9); scene.add(sun);
    const groundTexture = surface("#a88661", "#f1d8a7"); groundTexture.repeat.set(16, 16);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(64, 64), new THREE.MeshStandardMaterial({ map: groundTexture, roughness: 1 }));
    ground.rotation.x = -Math.PI / 2; ground.position.y = -.025; scene.add(ground);
    const materials = {
      sand: new THREE.MeshStandardMaterial({ map: surface("#b99b72", "#f9e2b5"), roughness: .96 }),
      stone: new THREE.MeshStandardMaterial({ map: surface("#796e62", "#d4bd9d"), roughness: .95 }),
      clay: new THREE.MeshStandardMaterial({ map: surface("#ad7156", "#e6ac80"), roughness: .96 }),
      wood: new THREE.MeshStandardMaterial({ map: surface("#775947", "#d5ab76"), roughness: .88 }),
    };
    const unitBox = new THREE.BoxGeometry(1,1,1); const transform = new THREE.Object3D();
    for(const materialName of ["sand","stone","clay","wood"] as const){
      const boxes=patioMap.boxes.filter((item)=>item.material===materialName);const instances=new THREE.InstancedMesh(unitBox,materials[materialName],boxes.length);
      boxes.forEach((item,index)=>{transform.position.set(item.x,item.y+item.height/2,item.z);transform.scale.set(item.width,item.height,item.depth);transform.updateMatrix();instances.setMatrixAt(index,transform.matrix);});
      instances.instanceMatrix.needsUpdate=true;instances.computeBoundingSphere();scene.add(instances);
    }
    const woodBoxes=patioMap.boxes.filter((item)=>item.material==="wood");
    const straps=new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshStandardMaterial({color:"#d1b486",roughness:1}),woodBoxes.length);
    woodBoxes.forEach((item,index)=>{transform.position.set(item.x,item.y+item.height*.68,item.z);transform.scale.set(item.width+.012,.08,item.depth+.012);transform.updateMatrix();straps.setMatrixAt(index,transform.matrix);});straps.instanceMatrix.needsUpdate=true;straps.computeBoundingSphere();scene.add(straps);
    const decorMaterial = new THREE.MeshStandardMaterial({ color: "#cbb18b", roughness: 1 });
    for (const [x, z] of [[-27, -13], [27, 13], [-27, 13], [27, -13]]) {
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(.2, .28, 4.5, 8), decorMaterial); pillar.position.set(x, 2.25, z); scene.add(pillar);
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(.24, 8, 6), new THREE.MeshBasicMaterial({ color: "#ffe7ae" })); lamp.position.set(x, 4.45, z); scene.add(lamp);
    }
    const spawn = patioMap.spawns[myIndex % patioMap.spawns.length];
    const sync = new FpsSync(myId, myIndex);
    let yaw = spawn.yaw; let pitch = 0;
    const avatars = new Map<string, THREE.Group>();
    let spectatingId: string | undefined;
    let fireSeq = 0; let selectedWeapon: FpsWeaponId = "rifle";
    const weapon = new THREE.Group();
    const weaponMat = new THREE.MeshStandardMaterial({ color: "#303a39", metalness: .55, roughness: .45 });
    const stock = new THREE.Mesh(new THREE.BoxGeometry(.16,.13,.38), weaponMat); stock.position.set(.32,-.25,-.55); weapon.add(stock);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(.025,.025,.42,8),weaponMat); barrel.rotation.x=Math.PI/2; barrel.position.set(.32,-.23,-.87); weapon.add(barrel);
    const magazine = new THREE.Mesh(new THREE.BoxGeometry(.095,.22,.13),new THREE.MeshStandardMaterial({color:"#202925",metalness:.3,roughness:.7}));magazine.position.set(.32,-.38,-.58);magazine.rotation.x=-.12;weapon.add(magazine);
    const sight = new THREE.Mesh(new THREE.BoxGeometry(.1,.065,.12),new THREE.MeshStandardMaterial({color:"#18211f",metalness:.35,roughness:.5}));sight.position.set(.32,-.16,-.67);weapon.add(sight);
    const muzzleFlash = new THREE.Mesh(new THREE.SphereGeometry(.075, 8, 6), new THREE.MeshBasicMaterial({ color: "#ffd36b" })); muzzleFlash.position.set(.32, -.22, -1.08); muzzleFlash.visible = false; weapon.add(muzzleFlash);
    camera.add(weapon); scene.add(camera);
    const audio = new AudioContext();
    const lastEvents = new Map<string, number>();
    const playSound = (kind: string, position?: {x:number;y:number;z:number}, selected: FpsWeaponId = "rifle") => {
      if (settingsRef.current.volume <= 0 || audio.state === "closed") return;
      const at = audio.currentTime; const oscillator = audio.createOscillator(); const gain = audio.createGain();
      const panner = audio.createPanner(); panner.panningModel = "HRTF"; panner.distanceModel = "inverse"; panner.refDistance = 2; panner.maxDistance = 45; panner.rolloffFactor = 1.2;
      panner.positionX.value = position?.x ?? camera.position.x; panner.positionY.value = position?.y ?? camera.position.y; panner.positionZ.value = position?.z ?? camera.position.z;
      const volume = settingsRef.current.volume * (kind === "step" ? .12 : .42); gain.gain.setValueAtTime(volume, at); gain.gain.exponentialRampToValueAtTime(.001, at + (kind === "shot" ? .11 : .16));
      const base = selected === "shotgun" ? 75 : selected === "sniper" ? 48 : selected === "pistol" ? 145 : selected === "smg" ? 115 : 92;
      oscillator.type = kind === "shot" ? "sawtooth" : "triangle"; oscillator.frequency.setValueAtTime(kind === "shot" ? base : kind === "hit" ? 520 : kind === "step" ? 80 : 240, at); oscillator.frequency.exponentialRampToValueAtTime(kind === "shot" ? base * .48 : 90, at + .12);
      oscillator.connect(gain); gain.connect(panner); panner.connect(audio.destination); oscillator.start(at); oscillator.stop(at + .17);
    };
    const makeAvatar = (player: FpsSnapshotPlayer) => {
      const group = new THREE.Group();
      const suit = new THREE.MeshStandardMaterial({ color: player.color, roughness: .8 });
      const skin = new THREE.MeshStandardMaterial({ color: "#e5bc92", roughness: .9 });
      const dark = new THREE.MeshStandardMaterial({ color: "#2b3430", roughness: .95 });
      const part = (w: number, h: number, d: number, x: number, y: number, z: number, material: THREE.Material) => {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material); mesh.position.set(x, y, z); group.add(mesh);
      };
      part(.66, .79, .32, 0, 1.13, 0, suit);
      part(.2, .72, .24, -.19, .37, 0, dark); part(.2, .72, .24, .19, .37, 0, dark);
      part(.18, .7, .21, -.44, 1.08, 0, suit); part(.18, .7, .21, .44, 1.08, 0, suit);
      const avatarGun = new THREE.Group(); const gunBody = new THREE.Mesh(new THREE.BoxGeometry(.12,.11,.48),dark); gunBody.position.set(.35,1.2,-.25); avatarGun.add(gunBody); const gunBarrel=new THREE.Mesh(new THREE.CylinderGeometry(.018,.018,.28,6),dark);gunBarrel.rotation.x=Math.PI/2;gunBarrel.position.set(.35,1.21,-.61);avatarGun.add(gunBarrel);group.add(avatarGun);
      const head = new THREE.Mesh(new THREE.SphereGeometry(.25, 10, 8), skin); head.position.y = 1.75; group.add(head);
      const visor = new THREE.Mesh(new THREE.BoxGeometry(.39, .1, .08), dark); visor.position.set(0, 1.78, -.23); group.add(visor);
      const label = document.createElement("canvas"); label.width = 256; label.height = 64;
      const ctx = label.getContext("2d")!; ctx.fillStyle = "#071a17dd"; ctx.fillRect(0, 8, 256, 48);
      ctx.fillStyle = "#f5f0df"; ctx.font = "bold 28px sans-serif"; ctx.textAlign = "center"; ctx.fillText(player.name, 128, 40, 240);
      const texture = new THREE.CanvasTexture(label); texture.colorSpace = THREE.SRGBColorSpace;
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: true, depthWrite: false }));
      sprite.position.y = 2.18; sprite.scale.set(1.1, .28, 1); group.add(sprite);
      scene.add(group); avatars.set(player.id, group);
    };
    const disposeAvatar = (group: THREE.Group) => {
      group.traverse((object) => { if (object instanceof THREE.Mesh || object instanceof THREE.Sprite) {
        if (object instanceof THREE.Mesh) object.geometry.dispose();
        const material = object.material;
        if (material instanceof THREE.SpriteMaterial) material.map?.dispose();
        material.dispose();
      } });
      scene.remove(group);
    };
    const onSnapshot = (snapshot: FpsSnapshot) => {
      onCombatRef.current(snapshot);
      selectedWeapon=snapshot.combat.weapon;
      if(!snapshot.combat.alive&&snapshot.combat.event?.type==="death")spectatingId=snapshot.combat.event.actorId;
      else if(snapshot.combat.alive)spectatingId=undefined;
      for (const player of snapshot.players) {
        const event = player.event; if (!event || event.id <= (lastEvents.get(player.id) ?? 0)) continue;
        lastEvents.set(player.id, event.id);
        if (player.id !== myId && ["shot", "reload", "death"].includes(event.type)) playSound(event.type === "shot" ? "shot" : event.type, player, player.weapon);
        if (event.type === "hit" || event.type === "headshot") playSound("hit", player);
        if(event.type==="hit"||event.type==="headshot") { const points=new Float32Array(18); for(let i=0;i<6;i++){points[i*3]=player.x+(Math.random()-.5)*.45;points[i*3+1]=player.y+1.2+Math.random()*.5;points[i*3+2]=player.z+(Math.random()-.5)*.45;} const geo=new THREE.BufferGeometry();geo.setAttribute("position",new THREE.BufferAttribute(points,3));const sparks=new THREE.Points(geo,new THREE.PointsMaterial({color:event.type==="headshot"?"#ffdf77":"#f5a56d",size:.09,transparent:true,opacity:.95}));scene.add(sparks);window.setTimeout(()=>{scene.remove(sparks);geo.dispose();(sparks.material as THREE.Material).dispose();},240); }
      }
      if (!sync.ready) {
        const mine = snapshot.players.find((player) => player.id === myId);
        if (mine) { yaw = mine.yaw; pitch = mine.pitch; }
      }
      sync.receive(snapshot);
      const activeIds = new Set<string>();
      for (const player of snapshot.players) {
        if (player.id === myId) continue;
        activeIds.add(player.id);
        if (!avatars.has(player.id)) makeAvatar(player);
      }
      for (const [id, avatar] of avatars) if (!activeIds.has(id)) { disposeAvatar(avatar); avatars.delete(id); }
      host.dataset.remoteAvatars = String(avatars.size);
    };
    const onDisconnect = () => sync.resetConnection();
    const onConnect = () => sync.resetConnection();
    socket?.on("snapshot", onSnapshot);
    socket?.on("disconnect", onDisconnect);
    socket?.on("connect", onConnect);
    const keys = new Set<string>(); let jumpQueued = false; let frame = 0; let previous = performance.now(); let accumulator = 0;
    const resize = () => { const width = host.clientWidth; const height = host.clientHeight; if (!width || !height) return; camera.aspect = width / height; camera.updateProjectionMatrix(); renderer.setSize(width, height, false); };
    const observer = new ResizeObserver(resize); observer.observe(host); resize();
    const lockChange = () => { onLockChangeRef.current(document.pointerLockElement === renderer.domElement); keys.clear(); };
    const mouse = (event: MouseEvent) => { if (document.pointerLockElement !== renderer.domElement) return; const sensitivity=settingsRef.current.sensitivity; const nextYaw = yaw - event.movementX * sensitivity; yaw = Math.atan2(Math.sin(nextYaw), Math.cos(nextYaw)); pitch = Math.max(-1.43, Math.min(1.43, pitch - event.movementY * sensitivity)); };
    const keyDown = (event: KeyboardEvent) => { if (event.code === "Escape" && document.pointerLockElement === renderer.domElement) { onPauseRef.current(); return; } if (event.code === "Enter" && document.pointerLockElement === renderer.domElement) { event.preventDefault(); onChatOpenRef.current(); document.exitPointerLock(); return; } if (["KeyW", "KeyA", "KeyS", "KeyD", "Space", "ShiftLeft", "ShiftRight", "ControlLeft", "ControlRight"].includes(event.code)) event.preventDefault(); keys.add(event.code); if (event.code === "Space" && !event.repeat) { jumpQueued = true; playSound("jump"); } };
    const keyUp = (event: KeyboardEvent) => { keys.delete(event.code); };
    const blur = () => { keys.clear(); jumpQueued = false; };
    const click = () => { void audio.resume(); renderer.domElement.requestPointerLock(); };
    let firing: number | undefined; let zoomed=false;
    const fire = () => { socket?.emit("combat", { type: "fire", seq: ++fireSeq, yaw, pitch, shotAt: Date.now() - Math.min(100,(pingRef.current??0)/2) }); void audio.resume(); playSound("shot", undefined, selectedWeapon); muzzleFlash.visible = true; window.setTimeout(() => { muzzleFlash.visible = false; }, 45); weapon.position.z = .13; weapon.rotation.x = -.04; window.setTimeout(() => { weapon.position.z = 0; weapon.rotation.x = 0; }, 95); const direction=new THREE.Vector3(); camera.getWorldDirection(direction); const start=camera.position.clone().addScaledVector(direction,.7); const end=start.clone().addScaledVector(direction,Math.min(20,FPS_WEAPONS[selectedWeapon].range)); const tracer=new THREE.Line(new THREE.BufferGeometry().setFromPoints([start,end]),new THREE.LineBasicMaterial({color:"#f4d18a",transparent:true,opacity:.52})); scene.add(tracer); window.setTimeout(()=>{scene.remove(tracer);tracer.geometry.dispose();(tracer.material as THREE.Material).dispose();},75); };
    const mouseDown = (event: MouseEvent) => { if(event.button===2&&document.pointerLockElement===renderer.domElement&&selectedWeapon==="sniper"){zoomed=true;return;} if (event.button !== 0 || document.pointerLockElement !== renderer.domElement || firing) return; fire(); if(selectedWeapon==="smg"||selectedWeapon==="rifle")firing=window.setInterval(fire,FPS_WEAPONS[selectedWeapon].fireMs); };
    const mouseUp = (event: MouseEvent) => { if(event.button===2)zoomed=false;if(event.button===0 && firing){window.clearInterval(firing);firing=undefined;} };
    const contextMenu=(event:MouseEvent)=>event.preventDefault();
    const combatKey = (event: KeyboardEvent) => { if (document.pointerLockElement !== renderer.domElement) return; if (event.code === "KeyR") { socket?.emit("combat", { type: "reload" }); playSound("reload"); } if ("12345".includes(event.key)) { selectedWeapon=["pistol", "smg", "rifle", "shotgun", "sniper"][Number(event.key)-1] as FpsWeaponId; socket?.emit("combat", { type: "weapon", weapon: selectedWeapon }); weapon.rotation.y = .16; window.setTimeout(()=>{weapon.rotation.y=0;},100); } };
    renderer.domElement.addEventListener("click", click); document.addEventListener("pointerlockchange", lockChange); document.addEventListener("mousemove", mouse);
    renderer.domElement.addEventListener("mousedown", mouseDown); renderer.domElement.addEventListener("contextmenu",contextMenu); window.addEventListener("mouseup",mouseUp); window.addEventListener("keydown", combatKey);
    window.addEventListener("keydown", keyDown); window.addEventListener("keyup", keyUp); window.addEventListener("blur", blur);
    let fpsFrames=0, fpsSince=performance.now(), stepSoundAt=0, walkPhase=0, appliedFov=-1;
    const loop = (now: number) => {
      frame = requestAnimationFrame(loop); const delta = Math.min(.1, (now - previous) / 1000); accumulator = Math.min(.1, accumulator + delta); previous = now;
      fpsFrames++; if(now-fpsSince>=500){onFpsRef.current(Math.round(fpsFrames*1000/(now-fpsSince)));fpsFrames=0;fpsSince=now;}
      const active = enabledRef.current && !pausedRef.current && document.pointerLockElement === renderer.domElement;
      while (accumulator >= FPS_PHYSICS.tickSeconds) {
        const input: FpsInput = { forward: active ? Number(keys.has("KeyW")) - Number(keys.has("KeyS")) : 0,
          right: active ? Number(keys.has("KeyD")) - Number(keys.has("KeyA")) : 0, yaw,
          jump: active && jumpQueued, crouch: active && (keys.has("ControlLeft") || keys.has("ControlRight")),
          walk: active && (keys.has("ShiftLeft") || keys.has("ShiftRight")) };
        if (enabledRef.current && !pausedRef.current) sync.step(input, pitch, socket); jumpQueued = false; accumulator -= FPS_PHYSICS.tickSeconds;
      }
      sync.smoothVisual(delta);
      const body = sync.body;
      const nextFov=settingsRef.current.fov-(zoomed&&selectedWeapon==="sniper"?22:0);if(nextFov!==appliedFov){camera.fov=nextFov;camera.updateProjectionMatrix();appliedFov=nextFov;}
      const moving=active&&(keys.has("KeyW")||keys.has("KeyA")||keys.has("KeyS")||keys.has("KeyD")); walkPhase+=delta*(moving?10:2); const bob=moving?Math.sin(walkPhase)*.018:0;
      camera.position.set(body.x + sync.visualX, body.y + sync.visualY + (body.crouched ? FPS_PHYSICS.eyeCrouching : FPS_PHYSICS.eyeStanding)+bob, body.z + sync.visualZ);
      const spectated=spectatingId?sync.remotePlayer(spectatingId,now):null;
      camera.rotation.order = "YXZ"; camera.rotation.y = spectated?.yaw ?? yaw; camera.rotation.x = spectated?.pitch ?? pitch;
      if(spectated)camera.position.set(spectated.x,spectated.y+1.5,spectated.z);
      if(active&&moving&&now>=stepSoundAt&&(keys.has("KeyW")||keys.has("KeyS"))&&!keys.has("ShiftLeft")&&!keys.has("ShiftRight")){playSound("step");stepSoundAt=now+420;}
      weapon.position.y=-.02+Math.abs(bob)*.55;
      const listener=audio.listener; listener.positionX.value=camera.position.x;listener.positionY.value=camera.position.y;listener.positionZ.value=camera.position.z;listener.forwardX.value=-Math.sin(yaw);listener.forwardY.value=Math.sin(pitch);listener.forwardZ.value=-Math.cos(yaw);
      for (const id of sync.remoteIds()) {
        const pose = sync.remotePlayer(id, now); const avatar = avatars.get(id);
        if (!pose || !avatar) continue;
        avatar.visible = pose.connected;
        avatar.position.set(pose.x, pose.y, pose.z);
        avatar.rotation.y = pose.yaw;
        avatar.scale.y = pose.alive ? pose.crouched ? .72 : 1 : .62;
        avatar.rotation.z = pose.alive ? 0 : Math.PI/2;
        avatar.position.y += pose.alive ? Math.sin(now*.006+pose.x)*.018 : -.3;
        avatar.traverse((object)=>{if(object instanceof THREE.Mesh){const mats=Array.isArray(object.material)?object.material:[object.material];for(const material of mats)if(material instanceof THREE.MeshStandardMaterial){material.emissive.set(pose.protectedUntil>Date.now()?"#25d7bc":"#000000");material.emissiveIntensity=pose.protectedUntil>Date.now()?.35:0;material.transparent=!pose.alive;material.opacity=pose.alive?1:.58;}}});
      }
      renderer.render(scene, camera);
    };
    frame = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(frame); observer.disconnect(); renderer.domElement.removeEventListener("click", click);
      document.removeEventListener("pointerlockchange", lockChange); document.removeEventListener("mousemove", mouse);
      renderer.domElement.removeEventListener("mousedown", mouseDown); renderer.domElement.removeEventListener("contextmenu",contextMenu); window.removeEventListener("mouseup",mouseUp); if(firing)window.clearInterval(firing); window.removeEventListener("keydown", combatKey);
      window.removeEventListener("keydown", keyDown); window.removeEventListener("keyup", keyUp); window.removeEventListener("blur", blur);
      socket?.off("snapshot", onSnapshot); socket?.off("disconnect", onDisconnect); socket?.off("connect", onConnect);
      audio.close();
      if (document.pointerLockElement === renderer.domElement) document.exitPointerLock();
      const usedMaterials = new Set<THREE.Material>();
      scene.traverse((object) => { if (object instanceof THREE.Mesh || object instanceof THREE.LineSegments) {
        object.geometry.dispose(); for (const material of Array.isArray(object.material) ? object.material : [object.material]) usedMaterials.add(material);
      } });
      for (const material of usedMaterials) { if (material instanceof THREE.MeshStandardMaterial) material.map?.dispose(); material.dispose(); }
      renderer.dispose(); renderer.domElement.remove();
    };
  }, [socket, myId]);
  return <div className="fps-canvas-host" ref={hostRef} aria-label="Cena 3D do Pátio de Areia" />;
}
