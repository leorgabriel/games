import * as THREE from "three";

/**
 * Vagas de tamanho fixo para efeitos de vida curta. `acquire` prefere uma vaga livre (a busca
 * anda em anel a partir da última usada) e, com tudo ocupado, recicla a mais antiga. Nada é
 * alocado depois do construtor: é o que deixa os efeitos sem lixo por quadro.
 */
export class SlotPool {
  readonly born: Float64Array;
  readonly until: Float64Array;
  private cursor = 0;
  /** Vagas vivas no último `acquire`/`sweep` (permite pular o update quando não há nada). */
  live = 0;

  constructor(readonly capacity: number) {
    this.born = new Float64Array(capacity);
    this.until = new Float64Array(capacity);
  }

  alive(index: number, now: number): boolean { return this.until[index] > now; }

  /** Ocupa uma vaga até `now + life` e devolve o índice. */
  acquire(now: number, life: number): number {
    let chosen = -1, oldest = 0, oldestBorn = Infinity;
    for (let step = 0; step < this.capacity; step++) {
      const index = (this.cursor + step) % this.capacity;
      if (this.until[index] <= now) { chosen = index; break; }
      if (this.born[index] < oldestBorn) { oldestBorn = this.born[index]; oldest = index; }
    }
    if (chosen < 0) chosen = oldest; else this.live++;
    this.cursor = (chosen + 1) % this.capacity;
    this.born[chosen] = now;
    this.until[chosen] = now + life;
    return chosen;
  }

  /** Fração da vida já passada (0 a 1). */
  progress(index: number, now: number): number {
    const span = this.until[index] - this.born[index];
    return span > 0 ? Math.min(1, Math.max(0, (now - this.born[index]) / span)) : 1;
  }

  /** Recalcula quantas vagas seguem vivas. */
  sweep(now: number): number {
    let live = 0;
    for (let index = 0; index < this.capacity; index++) if (this.until[index] > now) live++;
    this.live = live;
    return live;
  }

  clear(): void { this.until.fill(0); this.born.fill(0); this.live = 0; this.cursor = 0; }
}

/**
 * Transparência por instância num InstancedMesh: um atributo `instanceFade` (0 a 1)
 * multiplica o alfa do material. Um só material e uma só chamada de desenho por camada.
 */
export function withInstanceFade<T extends THREE.Material>(material: T): T {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float instanceFade;\nvarying float vInstanceFade;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvInstanceFade = instanceFade;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vInstanceFade;")
      .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.a *= vInstanceFade;");
  };
  material.customProgramCacheKey = () => "fps-instance-fade";
  return material;
}

export function fadeAttribute(geometry: THREE.BufferGeometry, capacity: number): THREE.InstancedBufferAttribute {
  const attribute = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute("instanceFade", attribute);
  return attribute;
}
