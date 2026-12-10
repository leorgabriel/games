import * as THREE from "three";
import type { FpsBox } from "../../../../games/fps/shared/map";

/**
 * Texturas dos mapas, pintadas no próprio navegador: nada para baixar, e saem iguais em toda
 * máquina porque o sorteio é semeado. Cada superfície é desenhada junto com o seu relevo (um
 * segundo desenho em tons de cinza: claro salta, escuro afunda), que é o que faz a junta
 * entre os tijolos pegar sombra em vez de parecer pintada num plano.
 *
 * Tudo se repete sem emenda: o ruído é periódico e o que sai por uma borda entra pela outra.
 */
export type MapSurfaceName = Exclude<FpsBox["material"], "clip"> | "ground";

export type MapSurface = {
  map: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
  /** Quantos metros uma repetição cobre. */
  tile: number;
  roughness: number;
  bumpScale: number;
};

const SIZE = 512;

type Rgb = [number, number, number];
type Random = () => number;

function seeded(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

/** Ruído suave de 0 a 1 que fecha nas bordas. `cells` é a grade da primeira oitava. */
function noise(seed: number, cellsX: number, cellsY = cellsX, octaves = 4): Float32Array {
  const out = new Float32Array(SIZE * SIZE);
  const random = seeded(seed);
  let amplitude = 1, total = 0;
  for (let octave = 0; octave < octaves; octave++) {
    const cx = cellsX << octave, cy = cellsY << octave;
    const grid = Float32Array.from({ length: cx * cy }, random);
    for (let y = 0; y < SIZE; y++) {
      const fy = (y / SIZE) * cy, y0 = Math.floor(fy), ty = fy - y0, sy = ty * ty * (3 - 2 * ty);
      const row0 = (y0 % cy) * cx, row1 = ((y0 + 1) % cy) * cx;
      for (let x = 0; x < SIZE; x++) {
        const fx = (x / SIZE) * cx, x0 = Math.floor(fx), tx = fx - x0, sx = tx * tx * (3 - 2 * tx);
        const x1 = (x0 + 1) % cx;
        const top = grid[row0 + (x0 % cx)] + (grid[row0 + x1] - grid[row0 + (x0 % cx)]) * sx;
        const bottom = grid[row1 + (x0 % cx)] + (grid[row1 + x1] - grid[row1 + (x0 % cx)]) * sx;
        out[y * SIZE + x] += (top + (bottom - top) * sy) * amplitude;
      }
    }
    total += amplitude;
    amplitude *= 0.55;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

type Brush = {
  color: CanvasRenderingContext2D;
  height: CanvasRenderingContext2D;
  random: Random;
  /** Desenha nas nove posições vizinhas: o que passa de uma borda volta pela outra. */
  wrap(draw: () => void): void;
};

const rgb = ([r, g, b]: Rgb, light = 1) => `rgb(${Math.round(r * light)},${Math.round(g * light)},${Math.round(b * light)})`;
const gray = (value: number) => `rgb(${value},${value},${value})`;

/** Fundo com duas cores misturadas por manchas grandes, e grão fino por cima. */
function base(brush: Brush, seed: number, from: Rgb, to: Rgb, level: number, rough = 36): void {
  const patches = noise(seed, 4), fine = noise(seed + 1, 64, 64, 3);
  const color = brush.color.createImageData(SIZE, SIZE), height = brush.height.createImageData(SIZE, SIZE);
  for (let i = 0; i < SIZE * SIZE; i++) {
    const mix = Math.max(0, Math.min(1, (patches[i] - 0.5) * 2.4 + 0.5));
    const speck = (fine[i] - 0.5) * 44;
    for (let c = 0; c < 3; c++) color.data[i * 4 + c] = from[c] + (to[c] - from[c]) * mix + speck;
    const relief = level + (fine[i] - 0.5) * rough * 2;
    height.data[i * 4] = height.data[i * 4 + 1] = height.data[i * 4 + 2] = relief;
    color.data[i * 4 + 3] = height.data[i * 4 + 3] = 255;
  }
  brush.color.putImageData(color, 0, 0);
  brush.height.putImageData(height, 0, 0);
}

/** Grão por cima de tudo, para o que foi desenhado liso não parecer plástico. */
function weather(brush: Brush, seed: number, strength: number): void {
  const stains = noise(seed, 3), fine = noise(seed + 7, 96, 96, 2);
  const image = brush.color.getImageData(0, 0, SIZE, SIZE);
  for (let i = 0; i < SIZE * SIZE; i++) {
    const shade = 1 + ((stains[i] - 0.5) * 0.7 + (fine[i] - 0.5) * 0.9) * strength;
    for (let c = 0; c < 3; c++) image.data[i * 4 + c] *= shade;
  }
  brush.color.putImageData(image, 0, 0);
}

function pebbles(brush: Brush, count: number, min: number, max: number, tones: Rgb[]): void {
  for (let i = 0; i < count; i++) {
    const x = brush.random() * SIZE, y = brush.random() * SIZE;
    const rx = min + brush.random() * (max - min), ry = rx * (0.55 + brush.random() * 0.4), angle = brush.random() * 3;
    const tone = tones[i % tones.length], light = 0.85 + brush.random() * 0.3;
    brush.wrap(() => {
      const oval = (ctx: CanvasRenderingContext2D, dx: number, dy: number, style: string) => {
        ctx.fillStyle = style; ctx.beginPath(); ctx.ellipse(x + dx, y + dy, rx, ry, angle, 0, Math.PI * 2); ctx.fill();
      };
      oval(brush.color, 1.2, 1.8, "rgba(50,32,16,.35)");
      oval(brush.color, 0, 0, rgb(tone, light));
      oval(brush.height, 0, 0, gray(190));
    });
  }
}

function cracks(brush: Brush, count: number, length: number): void {
  for (let i = 0; i < count; i++) {
    let x = brush.random() * SIZE, y = brush.random() * SIZE, angle = brush.random() * Math.PI * 2;
    const points: [number, number][] = [[x, y]];
    for (let k = 0; k < length; k++) {
      angle += (brush.random() - 0.5) * 1.1;
      x += Math.cos(angle) * 9; y += Math.sin(angle) * 9;
      points.push([x, y]);
    }
    brush.wrap(() => {
      for (const [ctx, style, width] of [[brush.color, "rgba(60,38,20,.5)", 1.4], [brush.height, gray(55), 2.2]] as const) {
        ctx.strokeStyle = style; ctx.lineWidth = width; ctx.beginPath();
        points.forEach(([px, py], n) => (n ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
        ctx.stroke();
      }
    });
  }
}

/** Fiadas desencontradas de blocos, com argamassa funda, quina iluminada e sombra embaixo. */
function masonry(brush: Brush, rows: number, columns: number, joint: number, mortar: Rgb, tones: Rgb[]): void {
  brush.color.fillStyle = rgb(mortar); brush.color.fillRect(0, 0, SIZE, SIZE);
  brush.height.fillStyle = gray(60); brush.height.fillRect(0, 0, SIZE, SIZE);
  const rowHeight = SIZE / rows, blockWidth = SIZE / columns;
  for (let row = 0; row < rows; row++) {
    const shift = row % 2 ? blockWidth / 2 : 0;
    for (let column = 0; column < columns; column++) {
      const x = column * blockWidth + shift + joint / 2, y = row * rowHeight + joint / 2;
      const w = blockWidth - joint, h = rowHeight - joint;
      const tone = tones[Math.floor(brush.random() * tones.length)], light = 0.9 + brush.random() * 0.2;
      const relief = 165 + Math.round(brush.random() * 45);
      const corner = 3 + brush.random() * 6;
      brush.wrap(() => {
        for (const [ctx, style] of [[brush.color, rgb(tone, light)], [brush.height, gray(relief)]] as const) {
          ctx.fillStyle = style; ctx.beginPath(); ctx.roundRect(x, y, w, h, corner); ctx.fill();
        }
        brush.color.fillStyle = "rgba(255,238,205,.28)"; brush.color.fillRect(x + corner, y + 1, w - corner * 2, 3);
        brush.color.fillStyle = "rgba(60,38,18,.26)"; brush.color.fillRect(x + corner, y + h - 5, w - corner * 2, 4);
      });
    }
  }
}

/** Tábuas verticais com veios, fresta entre elas e um prego em cada ponta. */
function planks(brush: Brush, count: number, tone: Rgb): void {
  const width = SIZE / count;
  for (let i = 0; i < count; i++) {
    const x = i * width, light = 0.82 + brush.random() * 0.32;
    brush.color.fillStyle = rgb(tone, light); brush.color.fillRect(x, 0, width, SIZE);
    brush.height.fillStyle = gray(175); brush.height.fillRect(x, 0, width, SIZE);
    for (let line = 0; line < 22; line++) {
      const at = x + 4 + brush.random() * (width - 8), wave = 2 + brush.random() * 7, phase = brush.random() * 6;
      const turns = 1 + Math.floor(brush.random() * 3), thick = 0.7 + brush.random() * 2;
      const dark = brush.random() > 0.3;
      for (const [ctx, style] of [[brush.color, dark ? "rgba(45,24,10,.38)" : "rgba(255,220,170,.2)"], [brush.height, gray(dark ? 130 : 195)]] as const) {
        ctx.strokeStyle = style; ctx.lineWidth = thick; ctx.beginPath();
        for (let y = 0; y <= SIZE; y += 8) {
          const px = at + Math.sin((y / SIZE) * Math.PI * 2 * turns + phase) * wave;
          if (y) ctx.lineTo(px, y); else ctx.moveTo(px, y);
        }
        ctx.stroke();
      }
    }
    brush.color.fillStyle = "rgba(30,16,6,.85)"; brush.color.fillRect(x, 0, 4, SIZE);
    brush.height.fillStyle = gray(30); brush.height.fillRect(x, 0, 5, SIZE);
    for (const y of [SIZE * 0.1, SIZE * 0.6]) {
      brush.color.fillStyle = "#2b231d"; brush.color.beginPath(); brush.color.arc(x + width / 2, y, 5, 0, Math.PI * 2); brush.color.fill();
      brush.color.fillStyle = "rgba(255,230,200,.45)"; brush.color.beginPath(); brush.color.arc(x + width / 2 - 1.5, y - 1.5, 1.8, 0, Math.PI * 2); brush.color.fill();
      brush.height.fillStyle = gray(235); brush.height.beginPath(); brush.height.arc(x + width / 2, y, 5, 0, Math.PI * 2); brush.height.fill();
    }
  }
}

type Recipe = { tile: number; roughness: number; bumpScale: number; paint: (brush: Brush) => void };

const RECIPES: Record<MapSurfaceName, Recipe> = {
  // Chão de terra batida com cascalho e rachaduras.
  ground: {
    tile: 5, roughness: 1, bumpScale: 2.5,
    paint(brush) {
      base(brush, 11, [158, 126, 86], [196, 165, 118], 120);
      pebbles(brush, 340, 1.5, 4.5, [[139, 114, 84], [205, 181, 140], [120, 100, 78]]);
      pebbles(brush, 26, 5, 10, [[150, 128, 98], [188, 164, 126]]);
      cracks(brush, 7, 14);
      weather(brush, 12, 0.22);
    },
  },
  sand: {
    tile: 4, roughness: .96, bumpScale: 2,
    paint(brush) {
      base(brush, 21, [184, 152, 106], [212, 183, 134], 125);
      pebbles(brush, 220, 1.2, 3.5, [[160, 134, 98], [224, 202, 160]]);
      weather(brush, 22, 0.18);
    },
  },
  // Blocos de pedra cinzenta, grandes.
  stone: {
    tile: 3, roughness: .93, bumpScale: 4,
    paint(brush) {
      masonry(brush, 5, 3, 9, [86, 77, 66], [[146, 135, 118], [132, 123, 110], [158, 144, 122]]);
      cracks(brush, 12, 7);
      weather(brush, 32, 0.34);
    },
  },
  // Tijolo de barro.
  clay: {
    tile: 2.4, roughness: .96, bumpScale: 3.5,
    paint(brush) {
      masonry(brush, 12, 5, 7, [170, 147, 118], [[164, 100, 68], [178, 112, 76], [148, 92, 66], [182, 126, 88]]);
      cracks(brush, 6, 5);
      weather(brush, 42, 0.32);
    },
  },
  wood: {
    tile: 1.3, roughness: .82, bumpScale: 2.5,
    paint(brush) {
      planks(brush, 5, [142, 98, 60]);
      weather(brush, 52, 0.26);
    },
  },
  sandstone: {
    tile: 2.5, roughness: .95, bumpScale: 4,
    paint(brush) {
      masonry(brush, 5, 3, 8, [138, 108, 72], [[206, 174, 122], [196, 162, 112], [216, 188, 138], [188, 156, 110]]);
      cracks(brush, 8, 7);
      weather(brush, 62, 0.24);
    },
  },
  // Reboco claro, com pedaços caídos mostrando o tijolo por baixo.
  plaster: {
    tile: 5.5, roughness: .97, bumpScale: 2.5,
    paint(brush) {
      masonry(brush, 24, 11, 4, [160, 136, 106], [[168, 112, 78], [150, 100, 72]]);
      // O reboco é pintado à parte e recortado onde caiu.
      const layer = (level: boolean) => {
        const canvas = document.createElement("canvas"); canvas.width = canvas.height = SIZE;
        const other = document.createElement("canvas"); other.width = other.height = SIZE;
        const scratch: Brush = { ...brush, color: canvas.getContext("2d")!, height: other.getContext("2d")! };
        base(scratch, 71, [205, 183, 146], [228, 210, 176], 215, 22);
        return level ? other : canvas;
      };
      const coat = layer(false), coatHeight = layer(true);
      const holes = noise(72, 5, 5, 4);
      for (const [target, source] of [[brush.color, coat], [brush.height, coatHeight]] as const) {
        const ctx = source.getContext("2d")!;
        const image = ctx.getImageData(0, 0, SIZE, SIZE);
        for (let i = 0; i < SIZE * SIZE; i++) image.data[i * 4 + 3] = Math.max(0, Math.min(1, (0.75 - holes[i]) * 40)) * 255;
        ctx.putImageData(image, 0, 0);
        target.drawImage(source, 0, 0);
      }
      cracks(brush, 3, 14);
      weather(brush, 73, 0.2);
    },
  },
  // Tábuas pintadas de verde-azulado, com duas cintas de ferro.
  door: {
    tile: 2.2, roughness: .8, bumpScale: 3,
    paint(brush) {
      planks(brush, 6, [62, 122, 118]);
      for (let i = 0; i < 70; i++) {
        brush.color.fillStyle = "rgba(142,102,66,.85)";
        brush.color.fillRect(brush.random() * SIZE, brush.random() * SIZE, 2 + brush.random() * 9, 4 + brush.random() * 30);
      }
      for (const y of [SIZE * 0.18, SIZE * 0.76]) {
        brush.color.fillStyle = "#2f2a25"; brush.color.fillRect(0, y, SIZE, 30);
        brush.height.fillStyle = gray(225); brush.height.fillRect(0, y, SIZE, 30);
        for (let x = 22; x < SIZE; x += SIZE / 6) {
          brush.color.fillStyle = "#6d6257"; brush.color.beginPath(); brush.color.arc(x, y + 15, 7, 0, Math.PI * 2); brush.color.fill();
          brush.height.fillStyle = gray(255); brush.height.beginPath(); brush.height.arc(x, y + 15, 7, 0, Math.PI * 2); brush.height.fill();
        }
      }
      weather(brush, 82, 0.28);
    },
  },
};

/** Pinta uma superfície. Cada chamada cria texturas novas: quem chama é que as descarta. */
export function mapSurface(name: MapSurfaceName, anisotropy: number): MapSurface {
  const recipe = RECIPES[name];
  const canvas = () => { const element = document.createElement("canvas"); element.width = element.height = SIZE; return element; };
  const color = canvas(), height = canvas();
  const ctx = color.getContext("2d", { willReadFrequently: true })!;
  const relief = height.getContext("2d", { willReadFrequently: true })!;
  recipe.paint({
    color: ctx, height: relief, random: seeded(name.length * 977 + name.charCodeAt(0)),
    wrap(draw) {
      for (const dx of [-SIZE, 0, SIZE]) for (const dy of [-SIZE, 0, SIZE]) {
        ctx.save(); relief.save(); ctx.translate(dx, dy); relief.translate(dx, dy);
        draw();
        ctx.restore(); relief.restore();
      }
    },
  });
  const texture = (source: HTMLCanvasElement) => {
    const result = new THREE.CanvasTexture(source);
    result.wrapS = result.wrapT = THREE.RepeatWrapping;
    result.anisotropy = anisotropy;
    return result;
  };
  const map = texture(color);
  map.colorSpace = THREE.SRGBColorSpace;
  return { map, bump: texture(height), tile: recipe.tile, roughness: recipe.roughness, bumpScale: recipe.bumpScale };
}
