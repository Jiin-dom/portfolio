/**
 * Builds the web copies of the desk models: assets/models-optimized/*.glb in
 * (the lossless output of scripts/optimize-models.mjs),
 * public/models-web/*.glb out. Safe to re-run; the inputs are never touched.
 *
 *   npm run models   (node scripts/compress-models.mjs)
 *
 * Per model:
 *  - drop nodes the scene never shows (the camera strap was hidden at runtime
 *    but still downloaded with its three textures);
 *  - resize textures to what the model's size on screen can use, and re-encode
 *    them as WebP (EXT_texture_webp);
 *  - compress geometry with meshopt (EXT_meshopt_compression), which drei's
 *    useGLTF decodes by default.
 *
 * Node and material names are kept: the app looks some of them up (the lamp's
 * "_light" material, for one).
 */
import { mkdir, stat } from "node:fs/promises";
import path from "node:path";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, EXTMeshoptCompression } from "@gltf-transform/extensions";
import { dedup, meshopt, prune, quantize, reorder, textureCompress } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";
import sharp from "sharp";

const SRC = "assets/models-optimized";
const OUT = "public/models-web";

/*
 * color: base color size; detail: normal and metal/rough size. Small wall props
 * fill a few dozen pixels, so 512 is plenty; the camera, lamp and plant are the
 * big objects in frame and keep 1024 color.
 */
const MODELS = [
  { file: "camera.glb", color: 1024, detail: 512, drop: ["Camera_01_strap"] },
  { file: "lamp.glb", color: 1024, detail: 512 },
  { file: "plant.glb", color: 1024, detail: 512 },
  /* the app crops this mesh by position at runtime, so positions stay unquantized */
  { file: "gamepad.glb", color: 512, detail: 512, keepPositions: true },
  { file: "duck.glb", color: 512, detail: 512 },
  { file: "elephant.glb", color: 512, detail: 512 },
  { file: "succulent.glb", color: 512, detail: 512 },
];

const kb = (n) => `${Math.round(n / 1024)} KB`;

await MeshoptDecoder.ready;
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  "meshopt.decoder": MeshoptDecoder,
  "meshopt.encoder": MeshoptEncoder,
});

await mkdir(OUT, { recursive: true });
let before = 0;
let after = 0;

for (const model of MODELS) {
  const src = path.join(SRC, model.file);
  const out = path.join(OUT, model.file);
  const doc = await io.read(src);
  const root = doc.getRoot();

  for (const name of model.drop ?? []) {
    const node = root.listNodes().find((n) => n.getName() === name);
    if (!node) throw new Error(`${model.file}: no node named ${name}`);
    node.dispose();
  }

  await doc.transform(
    prune(),
    dedup(),
    textureCompress({ encoder: sharp, targetFormat: "webp", slots: /^baseColor/, resize: [model.color, model.color], quality: 82 }),
    textureCompress({ encoder: sharp, targetFormat: "webp", slots: /^normal/, resize: [model.detail, model.detail], quality: 90 }),
    textureCompress({ encoder: sharp, targetFormat: "webp", slots: /^metallicRoughness/, resize: [model.detail, model.detail], quality: 80 }),
  );

  if (model.keepPositions) {
    await doc.transform(reorder({ encoder: MeshoptEncoder }), quantize({ pattern: /^(NORMAL|TEXCOORD)/ }));
    doc
      .createExtension(EXTMeshoptCompression)
      .setRequired(true)
      .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
  } else {
    await doc.transform(meshopt({ encoder: MeshoptEncoder, level: "medium" }));
  }

  await io.write(out, doc);
  const a = (await stat(src)).size;
  const b = (await stat(out)).size;
  before += a;
  after += b;
  console.log(`${model.file.padEnd(14)} ${kb(a).padStart(8)} -> ${kb(b).padStart(7)}`);
}

console.log(`${"total".padEnd(14)} ${kb(before).padStart(8)} -> ${kb(after).padStart(7)}`);
