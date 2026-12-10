import type { FpsWeaponId } from "../../../../games/fps/shared/weapons";

type Vec3 = { x: number; y: number; z: number };

/**
 * Perfil sonoro de cada arma. O tiro é montado em três camadas — estalo (ruído agudo),
 * corpo (oscilador grave em queda) e cauda (ruído filtrado, fazendo as vezes de reverberação) —
 * porque no Counter-Strike o som é informação de jogo: dá para saber qual arma dispara e de onde.
 */
const profiles: Record<FpsWeaponId, { body: number; crack: number; tail: number; gain: number }> = {
  ak47: { body: 110, crack: 2400, tail: 0.34, gain: 1 },
  m4a1: { body: 140, crack: 2900, tail: 0.28, gain: 0.9 },
  awp: { body: 70, crack: 1800, tail: 0.55, gain: 1.25 },
  shotgun: { body: 80, crack: 1500, tail: 0.5, gain: 1.2 },
  knife: { body: 320, crack: 4200, tail: 0.1, gain: 0.5 },
};

export class FpsAudio {
  private context: AudioContext;
  private noise: AudioBuffer;

  /** `hrtf`: posicionamento binaural (melhor, mas pesa na CPU); sem ele, panorâmica estéreo simples. */
  constructor(private readonly volume: () => number, private readonly hrtf = true) {
    this.context = new AudioContext();
    const length = Math.floor(this.context.sampleRate * 0.5);
    this.noise = this.context.createBuffer(1, length, this.context.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let index = 0; index < length; index++) data[index] = Math.random() * 2 - 1;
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
    const profile = profiles[weapon] ?? profiles.ak47;
    const destination = this.sink(at);
    const level = this.volume() * profile.gain;
    this.burst(destination, { frequency: profile.crack, q: 0.8, type: "highpass", gain: level * 0.5, decay: 0.05 });
    this.tone(destination, { from: profile.body, to: profile.body * 0.4, type: "sawtooth", gain: level * 0.34, decay: 0.12 });
    this.burst(destination, { frequency: 900, q: 0.6, type: "lowpass", gain: level * 0.16, decay: profile.tail, delay: 0.02 });
  }

  knife(at?: Vec3): void {
    if (!this.ready()) return;
    const destination = this.sink(at);
    this.burst(destination, { frequency: 3600, q: 1.4, type: "bandpass", gain: this.volume() * 0.3, decay: 0.11 });
  }

  reload(at?: Vec3): void {
    if (!this.ready()) return;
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
