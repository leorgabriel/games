/**
 * Marcador de acerto na mira.
 *
 * - provisional: o raycast local achou alguém no clique (leve, curto). Só uma previsão.
 * - body / head / kill: o servidor confirmou (evento `hit` do próprio tiro).
 *
 * `HitmarkerState` é a parte pura: decide se um novo gatilho reinicia a animação. Uma
 * previsão nunca apaga uma confirmação ainda visível, e uma confirmação mais fraca não
 * rebaixa uma mais forte que acabou de aparecer (o 2º chumbo da escopeta não apaga o kill).
 */
export type HitmarkerKind = "provisional" | "body" | "head" | "kill";

const RANK: Record<HitmarkerKind, number> = { provisional: 0, body: 1, head: 2, kill: 3 };
export const HITMARKER_DURATION: Record<HitmarkerKind, number> = { provisional: 140, body: 260, head: 340, kill: 560 };

export class HitmarkerState {
  kind: HitmarkerKind | null = null;
  startedAt = 0;

  /** Visível agora (com o tipo) ou null. */
  current(now: number): HitmarkerKind | null {
    return this.kind && now - this.startedAt < HITMARKER_DURATION[this.kind] ? this.kind : null;
  }

  /** Pede um marcador; devolve o tipo a mostrar se a animação deve (re)começar, ou null. */
  trigger(kind: HitmarkerKind, now: number): HitmarkerKind | null {
    const shown = this.current(now);
    if (shown && RANK[kind] < RANK[shown]) return null;
    this.kind = kind;
    this.startedAt = now;
    return kind;
  }

  /** Converte um acerto confirmado no tipo do marcador. */
  static confirmed(headshot: boolean, killed: boolean): HitmarkerKind {
    return killed ? "kill" : headshot ? "head" : "body";
  }
}

/** O X em DOM, centrado na mira. A animação é toda em CSS: aqui só se troca a classe. */
export class Hitmarker {
  readonly element: HTMLDivElement;
  private readonly state = new HitmarkerState();

  constructor(host: HTMLElement) {
    this.element = document.createElement("div");
    this.element.className = "fps-hitmarker";
    this.element.setAttribute("aria-hidden", "true");
    for (let i = 0; i < 4; i++) this.element.appendChild(document.createElement("i"));
    host.appendChild(this.element);
  }

  show(kind: HitmarkerKind, now: number): void {
    const accepted = this.state.trigger(kind, now);
    if (!accepted) return;
    this.element.dataset.kind = accepted;
    // Reinicia a animação CSS: tira a classe, força o layout uma vez, devolve.
    this.element.classList.remove("on");
    void this.element.offsetWidth;
    this.element.classList.add("on");
  }

  dispose(): void { this.element.remove(); }
}
