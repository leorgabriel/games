export type PokerAnimation = { id: string; kind: string; seat?: number; index?: number; cardId?: string; text?: string; duration?: number };

/** Serializes visual events; it never sends or changes a game action. */
export class AnimationQueue {
  private jobs: PokerAnimation[] = [];
  private running = false;
  private disposed = false;
  private seen = new Set<string>();
  constructor(private readonly onEvent: (event: PokerAnimation) => void, private readonly reduced: boolean) {}
  enqueue(event: PokerAnimation) {
    if (this.disposed || this.seen.has(event.id)) return;
    this.seen.add(event.id);
    if (this.seen.size > 100) this.seen = new Set([...this.seen].slice(-50));
    this.jobs.push(event);
    void this.drain();
  }
  private async drain() {
    if (this.running || this.disposed) return;
    this.running = true;
    while (this.jobs.length && !this.disposed) {
      const event = this.jobs.shift()!;
      this.onEvent(event);
      await new Promise((resolve) => window.setTimeout(resolve, this.reduced ? 35 : event.duration ?? 260));
    }
    this.running = false;
  }
  clear() { this.disposed = true; this.jobs = []; }
}

export function animateElement(element: Element | null, keyframes: Keyframe[], duration = 360, reduced = false) {
  if (!element || reduced || !element.animate) return;
  element.animate(keyframes, { duration, easing: "cubic-bezier(.18,.75,.22,1)", fill: "both" });
}
