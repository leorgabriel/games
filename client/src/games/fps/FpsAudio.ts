import type { FpsWeaponId } from "../../../../games/fps/shared/weapons";

type Vec3 = { x: number; y: number; z: number };

/**
 * Perfil sonoro de cada arma. O tiro é montado em camadas — estalo (ruído agudo), corpo
 * (oscilador grave em queda), baque de sub-grave e cauda (ruído filtrado, fazendo as vezes de
 * reverberação) — porque no Counter-Strike o som é informação de jogo: dá para saber qual arma
 * dispara e de onde. Quem tem `echo` ganha também um retorno atrasado, o estouro batendo nas
 * paredes: é o que faz a AWP soar como um rifle grande e não como um fuzil qualquer.
 */
type ShotProfile = {
  body: number; crack: number; tail: number; gain: number;
  /** Sub-grave (Hz) e seu peso: o soco que se sente no peito. */
  sub?: number; subGain?: number;
  /** Corte da cauda: mais baixo, eco mais distante e mais longo. */
  tailFreq?: number;
  /** Retorno do estouro: atraso em segundos e peso. */
  echo?: [number, number];
};
const profiles: Record<FpsWeaponId, ShotProfile> = {
  ak47: { body: 110, crack: 2400, tail: 0.34, gain: 1, sub: 70, subGain: 0.18, tailFreq: 900 },
  m4a1: { body: 140, crack: 2900, tail: 0.28, gain: 0.9, sub: 85, subGain: 0.14, tailFreq: 1000 },
  // AWP: estouro seco e muito mais alto, baque de sub-grave e cauda longa com dois retornos.
  awp: { body: 58, crack: 2300, tail: 1, gain: 1.55, sub: 40, subGain: 0.5, tailFreq: 520, echo: [0.13, 0.4] },
  shotgun: { body: 72, crack: 1500, tail: 0.6, gain: 1.3, sub: 52, subGain: 0.34, tailFreq: 700, echo: [0.1, 0.22] },
  knife: { body: 320, crack: 4200, tail: 0.1, gain: 0.5 },
};

/** Gravações geradas por scripts/games/fps/assets/build-sounds.mjs (ElevenLabs). */
const SAMPLE_NAMES = ["shot-ak47", "shot-m4a1", "shot-awp", "shot-shotgun", "bolt", "pump", "reload", "knife", "headshot"] as const;
type SampleName = (typeof SAMPLE_NAMES)[number];
const SAMPLE_VOLUME: Record<SampleName, number> = {
  "shot-ak47": 0.9, "shot-m4a1": 0.85, "shot-awp": 1, "shot-shotgun": 0.95, bolt: 0.7, pump: 0.7, reload: 0.7, knife: 0.6, headshot: 1,
};

export class FpsAudio {
  private context: AudioContext;
  private noise: AudioBuffer;
  private readonly samples = new Map<SampleName, AudioBuffer>();
  private voice: AudioBufferSourceNode | null = null;

  /** `hrtf`: posicionamento binaural (melhor, mas pesa na CPU); sem ele, panorâmica estéreo simples. */
  constructor(private readonly volume: () => number, private readonly hrtf = true) {
    this.context = new AudioContext();
    const length = Math.floor(this.context.sampleRate * 0.5);
    this.noise = this.context.createBuffer(1, length, this.context.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let index = 0; index < length; index++) data[index] = Math.random() * 2 - 1;
    void this.loadSamples();
  }

  /** Baixa e decodifica os .mp3; enquanto não chegam (ou se faltarem), vale o som sintetizado. */
  private async loadSamples(): Promise<void> {
    await Promise.all(SAMPLE_NAMES.map(async (name) => {
      try {
        const response = await fetch(`${import.meta.env.BASE_URL}sounds/fps/${name}${name === "headshot" ? ".wav" : ".mp3"}`);
        if (!response.ok) return;
        this.samples.set(name, await this.context.decodeAudioData(await response.arrayBuffer()));
      } catch { /* sem o arquivo, fica o som sintetizado */ }
    }));
  }

  /** Toca a gravação, se já carregada. Devolve se tocou. */
  private play(name: SampleName, at?: Vec3, gain = 1): AudioBufferSourceNode | null {
    const buffer = this.samples.get(name);
    if (!buffer || !this.ready()) return null;
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    // Pequena variação de tom em cada disparo, para o tiro repetido não soar como um loop.
    source.playbackRate.value = name.startsWith("shot-") ? 0.97 + Math.random() * 0.06 : 1;
    const level = this.context.createGain();
    level.gain.value = Math.min(1.5, this.volume() * 2.2 * SAMPLE_VOLUME[name] * gain);
    source.connect(level); level.connect(this.sink(at));
    source.start();
    return source;
  }

  resume(): Promise<void> | void {
    if (this.context.state === "suspended") return this.context.resume();
  }

  close(): void {
    if (this.context.state !== "closed") void this.context.close();
  }

  private listenerAt = -1;
  private readonly listenerPose = new Float64Array(6).fill(Number.NaN);

  /**
   * Posiciona o ouvinte para o áudio 3D acompanhar a câmera.
   *
   * Cada gravação em `AudioParam.value` vira um evento na linha do tempo do parâmetro, que só
   * é consumido quando o áudio processa. Gravar a cada quadro com o contexto suspenso (antes do
   * primeiro clique, ou quando o navegador segura o áudio) ou mais rápido que o áudio enchia essa
   * fila sem limite, e cada gravação ficava mais lenta: o FPS caía minuto a minuto. Por isso só
   * grava com o áudio rodando, no máximo uma vez por bloco de áudio, e só quando a pose mudou.
   */
  listener(position: Vec3, yaw: number, pitch: number): void {
    const context = this.context;
    if (context.state !== "running" || context.currentTime === this.listenerAt) return;
    const pose = this.listenerPose;
    const next = [position.x, position.y, position.z, -Math.sin(yaw), Math.sin(pitch), -Math.cos(yaw)];
    let changed = false;
    for (let index = 0; index < 6; index++) if (!(Math.abs(next[index] - pose[index]) < 1e-3)) { changed = true; break; }
    if (!changed) return;
    pose.set(next);
    this.listenerAt = context.currentTime;
    const listener = context.listener;
    if (listener.positionX) {
      listener.positionX.value = next[0]; listener.positionY.value = next[1]; listener.positionZ.value = next[2];
      listener.forwardX.value = next[3]; listener.forwardY.value = next[4]; listener.forwardZ.value = next[5];
    } else {
      // Firefox não tem os AudioParams do ouvinte; usa a API antiga.
      listener.setPosition(next[0], next[1], next[2]);
      listener.setOrientation(next[3], next[4], next[5], 0, 1, 0);
    }
  }

  private ready(): boolean {
    return this.context.state !== "closed" && this.volume() > 0;
  }

  /** Destino do som: posicionado no mundo quando há coordenada, senão direto no ouvinte. */
  private sink(at?: Vec3): AudioNode {
    if (!at) return this.context.destination;
    const panner = this.context.createPanner();
    panner.panningModel = this.hrtf ? "HRTF" : "equalpower";
    panner.distanceModel = "inverse";
    panner.refDistance = 3;
    panner.maxDistance = 70;
    panner.rolloffFactor = 1.1;
    panner.positionX.value = at.x;
    panner.positionY.value = at.y;
    panner.positionZ.value = at.z;
    panner.connect(this.context.destination);
    // Cada som 3D ganha o próprio panner; solto do destino depois do som mais longo (~0,6 s),
    // para não acumular nós ligados durante a partida.
    window.setTimeout(() => panner.disconnect(), 1500);
    return panner;
  }

  private burst(destination: AudioNode, options: { frequency: number; q: number; type: BiquadFilterType; gain: number; decay: number; delay?: number }): void {
    const now = this.context.currentTime + (options.delay ?? 0);
    const source = this.context.createBufferSource();
    source.buffer = this.noise;
    const filter = this.context.createBiquadFilter();
    filter.type = options.type;
    filter.frequency.value = options.frequency;
    filter.Q.value = options.q;
    const gain = this.context.createGain();
    gain.gain.setValueAtTime(Math.max(0.0001, options.gain), now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + options.decay);
    source.connect(filter); filter.connect(gain); gain.connect(destination);
    source.start(now); source.stop(now + options.decay + 0.02);
  }

  private tone(destination: AudioNode, options: { from: number; to: number; type: OscillatorType; gain: number; decay: number; delay?: number }): void {
    const now = this.context.currentTime + (options.delay ?? 0);
    const oscillator = this.context.createOscillator();
    oscillator.type = options.type;
    oscillator.frequency.setValueAtTime(options.from, now);
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(20, options.to), now + options.decay);
    const gain = this.context.createGain();
    gain.gain.setValueAtTime(Math.max(0.0001, options.gain), now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + options.decay);
    oscillator.connect(gain); gain.connect(destination);
    oscillator.start(now); oscillator.stop(now + options.decay + 0.02);
  }

  shot(weapon: FpsWeaponId, at?: Vec3): void {
    if (!this.ready()) return;
    if (this.play(`shot-${weapon}` as SampleName, at, weapon === "awp" ? 1.2 : 1)) return;
    const profile = profiles[weapon] ?? profiles.ak47;
    const destination = this.sink(at);
    const level = this.volume() * profile.gain;
    this.burst(destination, { frequency: profile.crack, q: 0.8, type: "highpass", gain: level * 0.5, decay: 0.05 });
    this.tone(destination, { from: profile.body, to: profile.body * 0.4, type: "sawtooth", gain: level * 0.34, decay: 0.12 });
    if (profile.sub) this.tone(destination, { from: profile.sub, to: profile.sub * 0.45, type: "sine", gain: level * profile.subGain!, decay: 0.2 });
    this.burst(destination, { frequency: profile.tailFreq ?? 900, q: 0.6, type: "lowpass", gain: level * 0.16, decay: profile.tail, delay: 0.02 });
    if (profile.echo) {
      const [delay, weight] = profile.echo;
      this.burst(destination, { frequency: (profile.tailFreq ?? 900) * 0.8, q: 0.7, type: "lowpass", gain: level * 0.18 * weight, decay: profile.tail * 0.7, delay });
      this.burst(destination, { frequency: (profile.tailFreq ?? 900) * 0.6, q: 0.7, type: "lowpass", gain: level * 0.1 * weight, decay: profile.tail, delay: delay * 2.6 });
    }
  }

  /** Ferrolho da AWP: o repuxe e o fecho, metálicos e pesados. */
  bolt(at?: Vec3): void {
    if (!this.ready() || this.play("bolt", at)) return;
    const destination = this.sink(at);
    const level = this.volume() * 0.34;
    this.burst(destination, { frequency: 2500, q: 2.6, type: "bandpass", gain: level, decay: 0.07 });
    this.burst(destination, { frequency: 1500, q: 1.8, type: "bandpass", gain: level * 0.7, decay: 0.05, delay: 0.1 });
    this.burst(destination, { frequency: 1900, q: 3, type: "bandpass", gain: level * 1.1, decay: 0.06, delay: 0.3 });
  }

  /** Engatilhada da escopeta: a bomba indo atrás (casquinha fora) e voltando à frente. */
  pump(at?: Vec3): void {
    if (!this.ready() || this.play("pump", at)) return;
    const destination = this.sink(at);
    const level = this.volume() * 0.4;
    this.burst(destination, { frequency: 1100, q: 1.2, type: "bandpass", gain: level, decay: 0.09 });
    this.burst(destination, { frequency: 3000, q: 2.4, type: "bandpass", gain: level * 0.45, decay: 0.05, delay: 0.04 });
    this.burst(destination, { frequency: 820, q: 1, type: "bandpass", gain: level * 1.15, decay: 0.11, delay: 0.21 });
    this.burst(destination, { frequency: 2400, q: 2.2, type: "bandpass", gain: level * 0.4, decay: 0.05, delay: 0.25 });
  }

  /** Impulso do salto: pano e equipamento, discreto. */
  jump(at?: Vec3): void {
    if (!this.ready()) return;
    this.burst(this.sink(at), { frequency: 420, q: 0.8, type: "lowpass", gain: this.volume() * 0.1, decay: 0.07 });
  }

  /** Pouso: baque grave com peso proporcional à queda, mais o tinido do equipamento. */
  land(intensity = 1, at?: Vec3): void {
    if (!this.ready()) return;
    const destination = this.sink(at);
    const level = this.volume() * 0.26 * Math.min(1.4, intensity);
    this.tone(destination, { from: 150, to: 60, type: "triangle", gain: level, decay: 0.16 });
    this.burst(destination, { frequency: 300, q: 0.9, type: "lowpass", gain: level * 0.8, decay: 0.12 });
    if (intensity > 1) this.burst(destination, { frequency: 2600, q: 2.5, type: "bandpass", gain: level * 0.3, decay: 0.07, delay: 0.02 });
  }

  knife(at?: Vec3): void {
    if (!this.ready() || this.play("knife", at)) return;
    const destination = this.sink(at);
    this.burst(destination, { frequency: 3600, q: 1.4, type: "bandpass", gain: this.volume() * 0.3, decay: 0.11 });
  }

  reload(at?: Vec3): void {
    if (!this.ready() || this.play("reload", at)) return;
    const destination = this.sink(at);
    const level = this.volume() * 0.3;
    this.burst(destination, { frequency: 1700, q: 2.2, type: "bandpass", gain: level, decay: 0.05 });
    this.burst(destination, { frequency: 1200, q: 2.4, type: "bandpass", gain: level * 0.9, decay: 0.06, delay: 0.19 });
    this.burst(destination, { frequency: 2200, q: 2, type: "bandpass", gain: level, decay: 0.05, delay: 0.42 });
  }

  draw(): void {
    if (!this.ready()) return;
    this.burst(this.context.destination, { frequency: 2000, q: 1.8, type: "bandpass", gain: this.volume() * 0.22, decay: 0.07 });
  }

  scope(): void {
    if (!this.ready()) return;
    this.tone(this.context.destination, { from: 880, to: 1320, type: "square", gain: this.volume() * 0.08, decay: 0.05 });
  }

  /** Passo: o volume acompanha a velocidade, então correr entrega a posição. */
  step(at?: Vec3, intensity = 1): void {
    if (!this.ready()) return;
    const destination = this.sink(at);
    this.burst(destination, { frequency: 520, q: 0.9, type: "lowpass", gain: this.volume() * 0.2 * intensity, decay: 0.1 });
  }

  /** Confirmação de acerto, só para quem atirou. Mais aguda no tiro na cabeça. */
  /**
   * Locutor: voz grave e lenta dizendo a frase (síntese de voz do navegador, em inglês).
   * Em navegador sem síntese de voz, não faz nada. Uma frase por vez: a nova corta a anterior.
   */
  announce(text: string): void {
    if (text === "Headshot!" && this.samples.has("headshot")) {
      try { this.voice?.stop(); } catch { /* já terminou */ }
      this.voice = this.play("headshot");
      return;
    }
    const speech = typeof window !== "undefined" ? window.speechSynthesis : undefined;
    if (!speech || this.volume() <= 0) return;
    const line = new SpeechSynthesisUtterance(text);
    const voices = speech.getVoices().filter((voice) => voice.lang.toLowerCase().startsWith("en"));
    line.voice = voices.find((voice) => /male|david|daniel|george|guy|mark/i.test(voice.name)) ?? voices[0] ?? null;
    line.lang = "en-US"; line.pitch = 0.35; line.rate = 0.82;
    line.volume = Math.min(1, this.volume() * 2.4);
    speech.cancel(); speech.speak(line);
  }

  impact(headshot: boolean): void {
    if (!this.ready()) return;
    this.tone(this.context.destination, { from: headshot ? 1500 : 820, to: headshot ? 1100 : 600, type: "triangle", gain: this.volume() * 0.22, decay: 0.09 });
  }

  /** Confirmação de acerto no corpo: um "tick" seco e curto, sem posição (é do HUD). */
  hitTick(): void {
    if (!this.ready()) return;
    const v = this.volume();
    this.tone(this.context.destination, { from: 2300, to: 1700, type: "square", gain: v * 0.06, decay: 0.035 });
    this.burst(this.context.destination, { frequency: 5200, q: 2.5, type: "bandpass", gain: v * 0.16, decay: 0.03 });
  }

  /** Tiro na cabeça: o "dink" metálico do capacete, dois parciais desafinados que soam juntos. */
  headDink(): void {
    if (!this.ready()) return;
    const v = this.volume();
    this.tone(this.context.destination, { from: 3150, to: 2950, type: "sine", gain: v * 0.2, decay: 0.28 });
    this.tone(this.context.destination, { from: 4470, to: 4300, type: "sine", gain: v * 0.09, decay: 0.18 });
    this.burst(this.context.destination, { frequency: 6500, q: 1.5, type: "highpass", gain: v * 0.14, decay: 0.025 });
  }

  /** Abate confirmado: dois toques graves subindo. */
  killConfirm(): void {
    if (!this.ready()) return;
    const v = this.volume();
    this.tone(this.context.destination, { from: 520, to: 500, type: "triangle", gain: v * 0.2, decay: 0.12 });
    this.tone(this.context.destination, { from: 780, to: 760, type: "triangle", gain: v * 0.2, decay: 0.2, delay: 0.07 });
  }

  /** Bala batendo no cenário perto de quem ouve: estalo baixo, metálico na porta. */
  bulletImpact(at: Vec3, metal: boolean): void {
    if (!this.ready()) return;
    const v = this.volume();
    const sink = this.sink(at);
    if (metal) this.tone(sink, { from: 1900, to: 1200, type: "triangle", gain: v * 0.08, decay: 0.12 });
    this.burst(sink, { frequency: metal ? 3800 : 1400, q: 1.2, type: "bandpass", gain: v * 0.13, decay: 0.06 });
  }

  /** Bala passando perto de quem levou o tiro. */
  whiz(at?: Vec3): void {
    if (!this.ready()) return;
    this.burst(this.sink(at), { frequency: 2600, q: 3.2, type: "bandpass", gain: this.volume() * 0.18, decay: 0.09 });
  }

  death(at?: Vec3): void {
    if (!this.ready()) return;
    this.tone(this.sink(at), { from: 320, to: 90, type: "triangle", gain: this.volume() * 0.26, decay: 0.3 });
  }
}
