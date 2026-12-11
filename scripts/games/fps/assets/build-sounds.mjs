// Gera os sons do FPS com a API da ElevenLabs (chave ELEVENLABS_API_KEY no .env, que não vai para o git)
// e grava em client/public/sounds/fps. Só roda na máquina de quem desenvolve; o jogo usa os .mp3 prontos.
//   node scripts/games/fps/assets/build-sounds.mjs [nome ...]   (sem nomes: gera os que faltam)
//   node scripts/games/fps/assets/build-sounds.mjs --force      (refaz todos)
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
const out = join(root, "client/public/sounds/fps");
mkdirSync(out, { recursive: true });

const env = Object.fromEntries(readFileSync(join(root, ".env"), "utf8").split(/\r?\n/)
  .map((l) => l.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"]*)"?\s*$/)).filter(Boolean).map((m) => [m[1], m[2]]));
const key = env.ELEVENLABS_API_KEY;
if (!key) throw new Error("ELEVENLABS_API_KEY não encontrada no .env");

const SFX = {
  "shot-ak47": ["Single AK-47 assault rifle gunshot, close microphone, sharp loud crack with punchy low end and short tail, dry, video game sound effect, no music", 1.2],
  "shot-m4a1": ["Single M4A1 carbine rifle gunshot with suppressed-style tight crack, punchy, short tail, video game sound effect, no music", 1],
  "shot-awp": ["Single heavy sniper rifle gunshot, huge boom with deep bass and long echo reverb tail, video game sound effect, no music", 2.2],
  "shot-shotgun": ["Single pump-action shotgun blast, deep thunderous boom, loud, short echo, video game sound effect, no music", 1.4],
  "bolt": ["Sniper rifle bolt action cycling, metallic pull back and slam forward, close, no gunshot", 1.1],
  "pump": ["Shotgun pump action racking, shell ejecting, metallic chk-chk, close, no gunshot", 1],
  "reload": ["Rifle magazine reload, magazine release clack, new magazine inserted and slapped, charging handle, close, no gunshot", 1.9],
  "knife": ["Knife slash whoosh through air, fast sharp swing, short", 0.6],
};
// headshot.wav (voz Brian, "HEADSHOT!") foi gerada à parte, tratada com EQ, saturação e reverb curta, e é mantida à mão.

const args = process.argv.slice(2);
const force = args.includes("--force");
const only = args.filter((a) => !a.startsWith("--"));
const wanted = (name) => (only.length ? only.includes(name) : force || !existsSync(join(out, `${name}.mp3`)));

async function save(name, response) {
  if (!response.ok) throw new Error(`${name}: HTTP ${response.status} ${await response.text()}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  writeFileSync(join(out, `${name}.mp3`), bytes);
  console.log(`${name}.mp3  ${(bytes.length / 1024).toFixed(0)} KB`);
}

for (const [name, [prompt, seconds]] of Object.entries(SFX)) {
  if (!wanted(name)) continue;
  await save(name, await fetch("https://api.elevenlabs.io/v1/sound-generation?output_format=mp3_44100_128", {
    method: "POST", headers: { "xi-api-key": key, "content-type": "application/json" },
    body: JSON.stringify({ text: prompt, duration_seconds: seconds, prompt_influence: 0.6 }),
  }));
}
