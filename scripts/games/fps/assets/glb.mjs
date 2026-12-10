// Gravador mínimo de GLB (glTF 2.0 binário) para os conversores de modelos do FPS.
// Recebe geometrias do three.js já indexadas, em metros, e devolve o arquivo pronto.

export function createGlb() {
  const chunks = [];
  let byteLength = 0;
  const bufferViews = [], accessors = [], images = [], textures = [], materials = [], meshes = [], nodes = [];

  const pushView = (bytes, target) => {
    const padding = (4 - (byteLength % 4)) % 4;
    if (padding) { chunks.push(Buffer.alloc(padding)); byteLength += padding; }
    bufferViews.push({ buffer: 0, byteOffset: byteLength, byteLength: bytes.byteLength, ...(target ? { target } : {}) });
    chunks.push(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)); byteLength += bytes.byteLength;
    return bufferViews.length - 1;
  };
  const pushAccessor = (array, type, componentType, target, extra = {}) => {
    const size = { SCALAR: 1, VEC2: 2, VEC3: 3 }[type];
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
    },
    /** Monta o arquivo; `extras` vai para scene.extras (vira userData da cena no GLTFLoader). */
    toBuffer(sceneName, extras) {
      const gltf = {
        asset: { version: "2.0", generator: "scripts/games/fps/assets" },
        scene: 0,
        scenes: [{ name: sceneName, nodes: nodes.map((_, i) => i), ...(extras ? { extras } : {}) }],
        nodes, meshes, materials, accessors, bufferViews,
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
