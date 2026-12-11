/**
 * Estimativa do relógio do servidor no cliente.
 *
 * Cada snapshot traz `at` (instante do tick no relógio do servidor). `at - chegada` é o
 * deslocamento entre os relógios menos a latência de ida, que varia pacote a pacote. O menor
 * valor visto é o pacote que menos atrasou, então a estimativa sobe rápido quando aparece um
 * pacote "adiantado" e só desce devagar (para acompanhar deriva de relógio sem pular com a
 * variação da rede). A variação em si (jitter) é medida e decide o atraso de interpolação:
 * na LAN fica em ~35-50 ms; numa rede ruim cresce até 100 ms.
 *
 * Com isso todo prazo vindo do servidor (recarga, proteção, fim da partida) é convertido com
 * `toLocal()` em vez de ser comparado com Date.now() ou performance.now() do cliente.
 */
export class NetClock {
  /** Relógio do servidor menos `performance.now()` local, em ms. */
  private offset = 0;
  private jitter = 0;
  ready = false;

  constructor(private readonly minDelay = 35, private readonly maxDelay = 100) {}

  /** Uma amostra: instante do servidor e quando chegou aqui (performance.now()). */
  observe(serverAt: number, localNow = performance.now()): void {
    if (!Number.isFinite(serverAt)) return;
    const sample = serverAt - localNow;
    if (!this.ready) { this.offset = sample; this.jitter = 0; this.ready = true; return; }
    const error = sample - this.offset;
    // Diferença grande (servidor reiniciado, aba suspensa): recomeça a estimativa.
    if (Math.abs(error) > 1000) { this.offset = sample; this.jitter = 0; return; }
    this.jitter += (Math.abs(error) - this.jitter) * .05;
    this.offset += error > 0 ? error * .5 : error * .02;
  }

  reset(): void { this.ready = false; this.offset = 0; this.jitter = 0; }

  /** Agora, no relógio do servidor (atrasado pela latência de ida mínima). */
  serverNow(localNow = performance.now()): number { return localNow + this.offset; }

  /** Um instante do servidor convertido para `performance.now()` local. */
  toLocal(serverTime: number): number { return serverTime - this.offset; }

  /** Variação medida da chegada dos pacotes, em ms. */
  get jitterMs(): number { return this.jitter; }

  /** Atraso de interpolação: um intervalo de snapshot mais folga para a variação medida. */
  get interpolationDelay(): number { return Math.max(this.minDelay, Math.min(this.maxDelay, 25 + this.jitter * 2.5)); }

  /** Instante do servidor em que os outros jogadores estão sendo desenhados. */
  renderTime(localNow = performance.now()): number { return this.serverNow(localNow) - this.interpolationDelay; }
}
