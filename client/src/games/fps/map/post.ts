import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";

/**
 * Pós-processamento do perfil Alta, só no passe do mapa: oclusão ambiente em tela (GTAO, que
 * pega o que a oclusão por vértice não alcança, como avatares e props encostados) e um bloom
 * leve que só acende o sol e o céu perto dele. O OutputPass aplica o tone mapping e o sRGB,
 * como o renderizador faria direto na tela. A arma, desenhada depois por cima num segundo passe
 * do renderizador, fica de fora e não muda.
 */
export class MapPost {
  private readonly composer: EffectComposer;
  private readonly gtao: GTAOPass;
  private readonly bloom: UnrealBloomPass;
  private readonly size = new THREE.Vector2();
  private readonly lastSize = new THREE.Vector2();
  private lastRatio = 0;

  constructor(private readonly renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    renderer.getSize(this.size);
    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(renderer, target);
    this.composer.addPass(new RenderPass(scene, camera));
    this.gtao = new GTAOPass(scene, camera, this.size.x, this.size.y);
    this.gtao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.5, thickness: 1.5, scale: 1, samples: 12 });
    this.gtao.blendIntensity = 0.7;
    this.composer.addPass(this.gtao);
    // Limiar acima das paredes ao sol (~2 em linear): brilha o sol, não o muro.
    this.bloom = new UnrealBloomPass(new THREE.Vector2(this.size.x, this.size.y), 0.22, 0.35, 2.6);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
  }

  /** Acompanha a resolução dinâmica do FpsScene (que mexe só no renderizador). */
  private follow() {
    this.renderer.getSize(this.size);
    const ratio = this.renderer.getPixelRatio();
    if (this.size.equals(this.lastSize) && ratio === this.lastRatio) return;
    this.lastSize.copy(this.size); this.lastRatio = ratio;
    this.composer.setPixelRatio(ratio);
    this.composer.setSize(this.size.x, this.size.y);
  }

  render() {
    this.follow();
    this.composer.render();
  }

  dispose() {
    this.gtao.dispose();
    this.bloom.dispose();
    this.composer.dispose();
    this.composer.renderTarget1.dispose();
    this.composer.renderTarget2.dispose();
  }
}
