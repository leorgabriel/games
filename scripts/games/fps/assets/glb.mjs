// Gravador mínimo de GLB (glTF 2.0 binário) para os conversores de modelos do FPS.
// Recebe geometrias do three.js já indexadas, em metros, e devolve o arquivo pronto.

export function createGlb() {
  const chunks = [];
  let byteLength = 0;
  const bufferViews = [], accessors = [], images = [], textures = [], materials = [], meshes = [], nodes = [], skins = [];

  const pushView = (bytes, target) => {
    const padding = (4 - (byteLength % 4)) % 4;
    if (padding) { chunks.push(Buffer.alloc(padding)); byteLength += padding; }
    bufferViews.push({ buffer: 0, byteOffset: byteLength, byteLength: bytes.byteLength, ...(target ? { target } : {}) });
    chunks.push(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)); byteLength += bytes.byteLength;
    return bufferViews.length - 1;
  };
  const pushAccessor = (array, type, componentType, target, extra = {}) => {
    const size = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type];
    accessors.push({ bufferView: pushView(array, target), componentType, count: array.length / size, type, ...extra });
    return accessors.length - 1;
  };

  return {
    /** JPEG/PNG embutido; devolve o índice da textura. */
    addTexture(bytes, mimeType = "image/jpeg") {
      images.push({ bufferView: pushView(bytes), mimeType });
      textures.push({ sampler: 0, source: images.length - 1 });
      return textures.length - 1;
    },
    addMaterial(material) { materials.push(material); return materials.length - 1; },
    /** Um nó com uma malha de um material. UV é opcional (o V é invertido para a convenção do glTF). */
    addMesh(name, geometry, material) {
      const position = geometry.getAttribute("position");
      let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < position.count; i++) {
        for (let axis = 0; axis < 3; axis++) {
          const value = position.array[i * 3 + axis];
          if (value < min[axis]) min[axis] = value;
          if (value > max[axis]) max[axis] = value;
        }
      }
      const attributes = {
        POSITION: pushAccessor(Float32Array.from(position.array), "VEC3", 5126, 34962, { min, max }),
        NORMAL: pushAccessor(Float32Array.from(geometry.getAttribute("normal").array), "VEC3", 5126, 34962),
      };
      const uvAttribute = geometry.getAttribute("uv");
      if (uvAttribute) {
        const uv = Float32Array.from(uvAttribute.array);
        for (let i = 1; i < uv.length; i += 2) uv[i] = 1 - uv[i];
        attributes.TEXCOORD_0 = pushAccessor(uv, "VEC2", 5126, 34962);
      }
      const index = geometry.index.array;
      const indices = position.count > 65535 ? Uint32Array.from(index) : Uint16Array.from(index);
      meshes.push({ name, primitives: [{ attributes, indices: pushAccessor(indices, "SCALAR", indices instanceof Uint32Array ? 5125 : 5123, 34963), material }] });
      nodes.push({ name, mesh: meshes.length - 1 });
      return { mesh: meshes.length - 1, node: nodes.length - 1, attributes };
    },
    /**
     * Esqueleto: um nó por osso, na mesma hierarquia, mais as matrizes inversas de repouso.
     * Os ossos entram com a pose em que o arquivo está — é ela que as inversas desfazem —, e
     * quem usar o modelo move os nós a partir daí.
     *
     * `bones` é a lista do three (skeleton.bones) já com matrixWorld em dia, e `toMeters` a
     * matriz que leva o arquivo para as unidades do jogo (os FBX vêm em centímetros).
     *
     * `rest` são as matrizes de mundo da pose em que os vértices foram gravados; sem ela vale
     * a pose atual. As duas só diferem quando o conversor já deixou algum osso posado — os
     * dedos fechados dos braços, por exemplo —, e é a diferença entre elas que o jogo mostra:
     * inversa do repouso desfaz, nó posado refaz.
     */
    addSkin(THREE, bones, toMeters, rest) {
      const índice = new Map(bones.map((bone, i) => [bone.uuid, i]));
      const primeiro = nodes.length;
      const mundo = bones.map((bone) => toMeters.clone().multiply(bone.matrixWorld));
      const repouso = bones.map((bone, i) => (rest ? toMeters.clone().multiply(rest[i]) : mundo[i]));
      const inversas = new Float32Array(bones.length * 16);
      const local = new THREE.Matrix4(), posição = new THREE.Vector3(), giro = new THREE.Quaternion(), escala = new THREE.Vector3();
      bones.forEach((bone, i) => {
        inversas.set(repouso[i].clone().invert().elements, i * 16);
        // Transformação local: em relação ao osso pai, ou ao mundo se este osso é raiz da lista.
        const pai = índice.get(bone.parent?.uuid);
        local.copy(pai === undefined ? mundo[i] : mundo[pai].clone().invert().multiply(mundo[i]));
        local.decompose(posição, giro, escala);
        const filhos = bone.children.filter((c) => índice.has(c.uuid)).map((c) => primeiro + índice.get(c.uuid));
        nodes.push({
          name: bone.name,
          translation: posição.toArray().map((v) => +v.toFixed(6)),
          rotation: giro.toArray().map((v) => +v.toFixed(6)),
          scale: escala.toArray().map((v) => +v.toFixed(6)),
          ...(filhos.length ? { children: filhos } : {}),
        });
      });
      const raízes = bones.filter((bone) => índice.get(bone.parent?.uuid) === undefined).map((bone) => primeiro + índice.get(bone.uuid));
      skins.push({
        joints: bones.map((_, i) => primeiro + i),
        inverseBindMatrices: pushAccessor(inversas, "MAT4", 5126),
        ...(raízes.length === 1 ? { skeleton: raízes[0] } : {}),
      });
      return { skin: skins.length - 1, joints: bones.map((_, i) => primeiro + i), roots: raízes };
    },
    /** Liga uma malha já criada a um esqueleto, com os pesos da pele de cada vértice. */
    bindSkin(meshIndex, nodeIndex, skinIndex, geometry) {
      const joints = geometry.getAttribute("skinIndex"), weights = geometry.getAttribute("skinWeight");
      const attributes = meshes[meshIndex].primitives[0].attributes;
      attributes.JOINTS_0 = pushAccessor(Uint16Array.from(joints.array), "VEC4", 5123, 34962);
      attributes.WEIGHTS_0 = pushAccessor(Float32Array.from(weights.array), "VEC4", 5126, 34962);
      nodes[nodeIndex].skin = skinIndex;
    },
    /** Monta o arquivo; `extras` vai para scene.extras (vira userData da cena no GLTFLoader). */
    toBuffer(sceneName, extras) {
      const gltf = {
        asset: { version: "2.0", generator: "scripts/games/fps/assets" },
        scene: 0,
        // Só os nós sem pai entram na cena: os ossos filhos já vêm pela hierarquia.
        scenes: [{ name: sceneName, nodes: nodes.map((_, i) => i).filter((i) => !nodes.some((n) => n.children?.includes(i))), ...(extras ? { extras } : {}) }],
        nodes, meshes, materials, accessors, bufferViews,
        ...(skins.length ? { skins } : {}),
        ...(textures.length ? { textures, images, samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }] } : {}),
        buffers: [{ byteLength }],
      };
      const pad = (data, fill) => Buffer.concat([data, Buffer.alloc((4 - (data.length % 4)) % 4, fill)]);
      const json = pad(Buffer.from(JSON.stringify(gltf)), 0x20);
      const bin = pad(Buffer.concat(chunks), 0);
      const header = Buffer.alloc(12);
      header.writeUInt32LE(0x46546c67, 0); header.writeUInt32LE(2, 4); header.writeUInt32LE(12 + 8 + json.length + 8 + bin.length, 8);
      const chunkHeader = (length, type) => { const b = Buffer.alloc(8); b.writeUInt32LE(length, 0); b.writeUInt32LE(type, 4); return b; };
      return Buffer.concat([header, chunkHeader(json.length, 0x4e4f534a), json, chunkHeader(bin.length, 0x004e4942), bin]);
    },
  };
}

/** Prepara o three.js para rodar o FBXLoader no Node (sem DOM; imagens ignoradas). */
export async function loadFbxTools(root) {
  const { pathToFileURL } = await import("node:url");
  const path = await import("node:path");
  const three = (file) => import(pathToFileURL(path.join(root, "node_modules/three", file)).href);
  globalThis.self ??= globalThis;
  globalThis.window ??= globalThis;
  globalThis.document ??= { createElementNS: () => ({ style: {}, addEventListener() {}, removeEventListener() {}, setAttribute() {} }) };
  const THREE = await three("build/three.module.js");
  const { FBXLoader } = await three("examples/jsm/loaders/FBXLoader.js");
  const { mergeVertices } = await three("examples/jsm/utils/BufferGeometryUtils.js");
  THREE.TextureLoader.prototype.load = () => new THREE.Texture();
  const parseFbx = (buffer) => {
    const warn = console.warn;
    console.warn = () => {}; // avisos de mapas Phong que o glTF não usa
    try { return new FBXLoader().parse(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength), ""); }
    finally { console.warn = warn; }
  };
  return { THREE, mergeVertices, parseFbx };
}
