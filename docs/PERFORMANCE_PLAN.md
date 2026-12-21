# Portfolio performance plan

Goal: the desk hero should load fast and hold a steady frame rate on low-end laptops and mid-range phones, without losing what makes it feel crafted on fast machines.

Assessed 2026-12-21 on branch `codex/reduced-effects` (preview build on Vercel), by reading the code and measuring in a browser.

---

## 1. What was measured

The test machine is **high-end**: 16 cores, RTX 3050 laptop GPU, 8 GB reported memory. A low-end laptop or mid-range Android phone is typically 4–6× slower on the CPU and 5–10× weaker on the GPU, so treat every number below as a best case.

### Load

| Metric | Value | Notes |
|---|---|---|
| Total transfer, first visit | **~8.9 MB** | GLB models alone are 6.9 MB |
| JS transferred | ~600 KB (13 files) | Largest built chunk is 930 KB raw (three.js + drei + r3f) |
| Images (PNG/JPG) | ~1.2 MB | `kyn (1).png` 271 KB, `me2.png` 157 KB, project PNGs |
| Fonts | 177 KB (5 files) | 3 Google families, one with `opsz`+`wdth` axes |
| First contentful paint (warm cache) | 216 ms | The HTML shell is fast |
| Desk ready (warm cache) | **~4.0 s** | Time until the `desk-loading` class goes away |
| Main-thread long tasks during startup | **~2.8 s total**; two at ~850 ms, two at ~460 ms | Shader compiles plus canvas texture generation. On a 4–6× slower CPU this becomes 10–17 s of frozen page |
| Desk ready (cold, pane hidden) | 23 s | Inflated by background-tab throttling, but shows how long the page blocks |

### Runtime (draw calls per frame)

| View | Draw calls / frame | FPS on test machine |
|---|---|---|
| Top, idle, day | **~640** | 60 (p95 frame 17 ms) |
| Front | **~1,020** | 57 (p95 frame **33 ms**) |
| Angle, day | ~730 | 60 |
| Angle, night | ~920 | 60 |
| Angle, night + *Reduce effects* | ~790 | 60 |
| Mobile 375×812 (DPR 2, canvas 750×1624) | ~610 | 58 |

For comparison, a comfortable budget on mid-range mobile is roughly **100–250 draw calls**. The scene is 3–5× over that.

### What that means

1. **The scene redraws ~600–1,000 draw calls every frame, even when nothing moves.** `frameloop` is `"always"` while the hero is on screen, and the sun shadow map re-renders every frame at full quality. This drains battery and heats phones even when the user just reads the text.
2. **The startup freeze is the most visible lag.** About 3 s of main-thread blocking on a fast machine is likely 10 s or more on a low-end one, with the loader frozen.
3. **Downloads are heavy for a hero.** 6.9 MB of GLB with uncompressed geometry and embedded JPEG textures (no Draco/meshopt, no KTX2).
4. **"Reduce effects" helps only a little** (~15% fewer draw calls). It drops DPR and sun shadow resolution, but every mesh, material, animation and zone still renders.
5. **Low-end devices start at full quality.** `PerformanceMonitor` begins at DPR 2 and steps down only after several sampling windows, so the first seconds are the worst ones.

---

## 2. Where the cost comes from (code findings)

| Area | Finding | File |
|---|---|---|
| Render loop | `frameloop="always"` while in view. 11 `useFrame` loops (lighting rig, foliage sway, aquarium ×2, room camera, wall pins, models, flashlight…) keep the scene "dirty" | `DeskCanvas.tsx:427`, `desk/*.tsx` |
| Shadows | `shadows="percentage"` (PCF). Sun 2048² with `shadow-radius=10`, re-rendered every frame unless balanced. Lamp and flashlight spotlights add a full shadow pass each when lit (already skipped when dark: good). **49** `castShadow` sites | `lighting.tsx:136-174`, `Performance.tsx:80-100`, `flashlight.tsx:279` |
| Draw calls | Each small object is its own mesh and material: books, pins, clips, pinboard sheets, room props. Only the wall pegs and aquarium bubbles are instanced | `wall.tsx`, `room.tsx`, `world.ts` |
| Expensive materials | Fish use `MeshPhysicalMaterial` with **clearcoat + iridescence + bump**, one of three.js's costliest shaders | `aquarium.tsx:567` |
| Startup CPU | `textures.ts` (1,130 lines) paints many canvas textures on the main thread up front (pinboard, monitor, phone, cork, fish skins…). Shaders compile synchronously in `Warmup` | `textures.ts`, `DeskCanvas.tsx:~140` |
| Off-camera zones | Aquarium (1,276 lines), pinboard wall, monitor and room all mount and render from the start, even in the Top view where most aren't visible. Two drei `<Html>` overlays add DOM work each frame | `aquarium.tsx`, `wall.tsx`, `room.tsx` |
| Pixel load | DPR up to 2 plus `antialias: true`. Mobile renders 750×1624 with MSAA | `DeskCanvas.tsx:405-427` |
| Assets | `camera.glb` 2.0 MB, `plant.glb` 1.9 MB, `lamp.glb` 1.1 MB, `succulent.glb` 0.7 MB. JPEG textures inside, no geometry compression | `public/models-optimized/` |
| JS | Three animation libraries ship (`gsap`, `motion`, `lenis`). three.js is imported as a namespace (`import * as THREE`) in many files | `package.json` |
| Dead weight | `FreeformCanvas.tsx`, `sections/*`, `RibbonScene`, `FeaturesChapter`/`ProductChapter` aren't reachable from `page.tsx`. `public/` holds ~29 MB, including the raw `public/models/` (9.5 MB, superseded by `models-optimized`) and unused images (`mainbg.svg` 2.7 MB, `mesh-gradient.png`, `bg2.png`, `bgexp.png`, `hero-desk*.jpg`, `Jumpstart-Mockup.png`, `react.png`). This doesn't slow page load, but bloats deploys and the repo | various |

---

## Status

**Phases 1–2 done** (uncommitted on `codex/reduced-effects`), measured on a local production build on the same machine:

| | Before | After |
|---|---|---|
| Idle, full quality | ~600 calls × 60 fps (~38k calls/s) | 30 fps ambient, sun shadow at 15 Hz (~14k calls/s, **−63%**) |
| Idle, Reduce effects | ~790 calls × 60 fps | 12 fps for 8 s, then **0** until the next input |
| Idle, low-end tier | n/a (always started full) | 20 fps for 12 s, then **0** |
| Phone (375×812, DPR 2) | 750×1624 canvas, MSAA, full quality | starts at **468×1015**, no MSAA, balanced; earns quality back only if it measures ≥ 58 fps |
| While interacting | 60 fps | 60 fps (unchanged) |

Deferred to Phase 4: unmounting the aquarium, monitor and pinboard outside their views.

**Phase 3 done** (uncommitted), same machine, production build, warm cache, two runs each:

| | Before | After |
|---|---|---|
| Desk ready | ~4.0 s | **3.3–3.5 s** |
| Main-thread long tasks during startup | ~2.8 s, worst 850 ms | **~1.8 s, worst ~500 ms** |
| First visible frame | ~550–750 ms (shaders compiled on the spot) | **~45 ms** |

What changed:
- Nothing is drawn while the loader covers the canvas (`RenderGate`). Frame logic still runs, so the camera and desk are settled at the reveal.
- `warmScene` uploads textures in 8 ms slices, compiles every material in parallel *including hidden objects* (three's `compileAsync` skips invisible ones, and those used to compile synchronously on the first frame), then draws one hidden frame for the shadow-pass depth shaders.
- The wall, shelf and aquarium mount one task apart instead of in one ~700 ms React commit.
- The four foliage shadow textures paint after mount, one per task, at 512 px instead of 1024 px.

Still left, and where it moves to:
- One ~450–600 ms texture upload. It looked like the camera's diffuse texture, but Phase 5 traced it to a GPU upload backlog (see below) and fixed it.
- A ~450–550 ms hidden warm frame compiling the shadow depth shaders. three can't compile those in parallel; trimming `castShadow` variety (**Phase 4**) shrinks it.
- Moving canvas painting to an `OffscreenCanvas` worker wasn't needed: painting is no longer among the large blocks.
- In a background tab the desk waits until the tab is shown. R3F sizes the canvas through a `ResizeObserver`, which browsers pause for hidden tabs. This happened before Phase 3 too.

**Phase 5 done** (uncommitted), same machine, production build:

| | Before | After |
|---|---|---|
| First-visit transfer | ~8.9 MB | **~3.0 MB** |
| GLB models | 8.2 MB raw, ~6.9 MB transferred | **2.6 MB raw, ~2.1 MB transferred** |
| Images the desk loads | ~1.2 MB of PNG | **~100 KB of WebP** |
| Main-thread long tasks during startup | ~1.8 s, worst ~500 ms | **~1.5 s**, worst ~500 ms (the shadow warm-up only) |
| Desk ready (localhost, so no network time) | 3.3–3.5 s | **3.1–3.3 s** |

On a real connection the smaller downloads matter far more than on localhost: on 4G the models alone drop from roughly 15 s to under 5 s.

What changed:
- `npm run models` (`scripts/compress-models.mjs`, gltf-transform) builds `public/models-web/` from `assets/models-optimized/`. It removes the camera strap the app hid anyway, resizes textures (1024 color on the camera, lamp and plant; 512 for normal and roughness maps and for the small wall props), re-encodes them as WebP, and meshopt-compresses geometry. drei's `useGLTF` already decodes meshopt and WebP, so the loader needed no changes. The gamepad keeps float positions because the app crops it by position. The crop now reads attributes through `getComponent`, so it handles compressed normals and UVs.
- The project screenshots and the portrait are WebP (88–94% smaller). `next/image` already served optimized formats wherever it wasn't marked `unoptimized`, but the desk's canvas textures and the hero portrait loaded the raw PNGs.
- Fonts needed no change: `next/font` already self-hosts Latin subsets with `display: swap`, and only the Latin files are preloaded.
- **The upload stall from Phase 3 is fixed.** It wasn't any one texture: reversing the upload order moved it to a different texture, and each texture uploaded on its own in under 25 ms. Uploads are queued for the GPU process, and once enough piled up, the next upload blocked the page until the GPU caught up. `warmScene` now places a GPU fence after every ~3 megapixels (or 8 ms) of uploads and waits for it across tasks, so the page never blocks on a backlog.

Not done, and why:
- KTX2/Basis textures: they'd need the `toktx` binary and a transcoder in the page. With the upload stall fixed, WebP already covers what KTX2 was meant to solve here. KTX2's remaining benefit is GPU memory (roughly 4–6× less), so it's worth revisiting if low-memory phones crash.
- Loading the wall models after the desk becomes interactive: they're now ~560 KB together, and deferring them would bring back the first-show compile hitch that Phase 3 removed.
- The ~500 ms hidden frame that compiles the shadow shaders is unchanged. three asks for each program's uniforms right after linking it, so they compile one at a time. Turning off `checkShaderErrors` only moved the wait to the next call. **Phase 4** (fewer shadow-casting variants) shrinks it.
- `public/models-optimized/` (8 MB) is now only the script's input. *(Phase 6 moved it to `assets/`.)*

**Phase 4 done**, same machine. Draw calls per rendered frame, counted with every shadow map refreshing (the worst case):

| View | Before | After |
|---|---|---|
| Top, day | 654 | **264** |
| Front, day | 932 | **392** |
| Angle, day | 694 | **295** |
| Angle, night (lamp on) | ~920 | **295** while nothing moves, 413 while dragging under the lamp |
| Front, night (lamp on) | not measured | **392** while nothing moves, 511 while dragging under the lamp |
| Aquarium close-up | — | 194 |

Startup got faster as a side effect: main-thread long tasks during loading went from ~1.5 s (worst ~500 ms) to **~0.85–1.0 s (worst ~190–330 ms)**, and the desk is ready in 2.8–3.1 s. Fewer shadow variants and no transmission pass left fewer shaders for the hidden warm-up frame to compile.

What changed:
- **The camera lens's transmission is gone** (`FitModel`). One small glass lens made three render every opaque object a second time, each frame, to refract it: about 190 draws in every view. A transparent clear coat that keeps the reflections replaces it. The lens is barely visible from any view (the Front view shows the back of the camera).
- **Books draw 8 calls instead of 19.** A `BoxGeometry` draws its six faces separately even when they share a material. `slottedBox` groups the faces that look alike. The page block no longer casts a shadow, since the covers already outline it.
- **`ShadowCull`**: the sun's shadow map spans the whole room, so every caster was redrawn into it, including the wall's 80 pieces in the Top view. Casters in the wall, shelf, aquarium and desk-item zones now cast only while their shadow could reach the view (bounding sphere plus 1.5 units). Toggling `castShadow` compiles nothing.
- **`MergeStatic`** bakes static scenery into one mesh per distinct material look after it mounts. It wraps the wall's pen bin, pin tray, photo string, hanging plants, headphones, keyboard and a peg: 108 meshes become 19 merged ones plus the one-offs.
- **Shadow maps refresh only when something in them moves.** `paceShadow` keeps a signature of the casters inside each light's shadow frustum (rounded, because the physics step rewrites resting items with 1e-16 noise). At night the lamp's pass now runs only while something under it moves. The leaves and window bars are marked `sunOnly`, since they sit above the lamp and the torch, which point down.
- The flashlight's nine grip rings are one geometry.

Not done, and why:
- **Lighter mode ("Reduce effects") isn't at ≤ 250** in the worst case: it has the same draw count as full (Front 392). Its sun shadow refreshes at 30 Hz while active and 10 Hz while idle, so on average Front is about 310. Dropping small casters in that mode would save only ~38 draws and lose visible detail. The next real step is instancing (below).
- **Instancing** the pinned notes (6 notes × 6 parts, animated, with pointer events) and the desk items (52 draws, each draggable, some with animated parts). Both need a component rewrite rather than a wrapper, because `MergeStatic` requires subtrees that never move or change material.
- **Texture atlases**: not needed for the merges done so far, since every merge groups meshes that already share one look.
- **The two drei `<Html>` overlays** stay. They aren't draw calls, and the aquarium's close-up view is already cheap.
- The foliage and window-bar meshes still cost 7 main-pass draws with `colorWrite` off. three tests shadow casters against the main camera's layers, so they can't be hidden from the main pass without losing their shadows.

**Phase 6 done**.

| | Before | After |
|---|---|---|
| JavaScript the page loads | 1,984 KB, 578 KB gzipped | **1,873 KB, 535 KB gzipped** |
| `public/` (deployed) | 32 MB | **3.9 MB** |

- **One motion library.** GSAP was only left driving Lenis's frame loop: ScrollTrigger was used only by the dead sections. Lenis now runs its own loop (`autoRaf`), and `gsap` and `@gsap/react` are uninstalled. `motion` stays for the DOM animations (nav menu, photobooth, reveals).
- **Lenis is off on touch screens** (`pointer: coarse`), as well as with reduced motion. Native scrolling is smoother and cheaper there.
- **Dead code deleted:** `FreeformCanvas`, `CanvasItem`, `RibbonScene`, `DeskScene`, `FeaturesChapter`, `ProductChapter` and all of `sections/`. Nothing reachable from `layout.tsx` or `page.tsx` imported them.
- **Unused `public/` files deleted:** 39 images (`mainbg.svg` 2.7 MB, backgrounds, old tech icons, earlier screenshots), the Satoshi font files (the app loads its fonts through `next/font`), and the create-next-app SVGs. They're still in git history.
- **Model and image sources moved to `assets/`**, which isn't deployed: the raw models (`assets/models/`), the lossless set the compression script reads (`assets/models-optimized/`), and the PNG originals of the six WebP images (`assets/images/`). Both model scripts point there now. `npm run models` rebuilds byte-identical files from the new location.
- **Bundle check.** No analyzer is set up, so the loaded chunks were checked directly. drei is imported by name (7 helpers) and tree-shakes. The largest chunk is three.js core (~910 KB raw), which `WebGLRenderer` pulls in nearly whole. drei's `useGLTF` also bundles the Draco and KTX2 loader code although the models use only meshopt; dropping that would mean replacing `useGLTF` with a hand-built loader, for maybe ~30 KB gzipped.
- `public/performance-comparison.html` stays: it's the before/after page an earlier commit added on purpose.

## 3. The plan

Ordered by **impact on low-end devices ÷ effort**. Each phase is shippable on its own; measure after each one (see §5).

### Phase 0: baseline and tooling (½ day)

- [ ] Write down the §1 numbers, plus a run with Chrome DevTools **CPU 6× slowdown** and a real mid-range Android phone if one is available.
- [ ] Extend the existing `?comparison` probe (`Performance.tsx`) so it also reports long-task time and time-to-ready, then reuse it for every phase.
- [ ] Add a bundle analyzer run (`next build` with the experimental analyzer, or `@next/bundle-analyzer`) to see exactly what's in the 930 KB chunk.

### Phase 1: stop rendering when nothing changes (biggest win, ~1 day)

- [ ] Switch the canvas to **`frameloop="demand"`** and call `invalidate()` from interactions, camera tweens, drags and active animations. Ambient loops (foliage sway, fish, bubbles) either:
  - run at a throttled 30 fps through a single shared ticker that calls `invalidate()`, or
  - pause after ~3 s without user input and resume on pointer move or scroll.
- [ ] Make the **sun shadow static**: `shadow.autoUpdate = false`, and set `needsUpdate = true` only when a desk item moves, the camera view changes, or day/night lerps. This halves draw calls on idle frames.
- [ ] Expected: idle cost goes from ~600 calls × 60 fps to near zero. Battery and thermals improve on every device, and interaction frames get the whole budget.

### Phase 2: pick the right quality from the first frame (~½ day)

- [ ] Detect low-end devices before the first frame: `navigator.hardwareConcurrency <= 4`, `navigator.deviceMemory <= 4`, `matchMedia('(pointer: coarse)')`, small viewport, or `prefers-reduced-motion`. **Start those in balanced** instead of waiting for `PerformanceMonitor` to notice.
- [ ] Cap DPR at **1.5 on mobile** (1.0 on the lowest tier), and turn off `antialias` when DPR ≥ 1.5 (pixel density already hides the jaggies).
- [ ] Give "Reduce effects" (and the auto low tier) real weight:
  - no lamp or flashlight shadows; sun shadow 512–1024², `shadow-radius` 2–4, or `BasicShadowMap`
  - fish use `MeshStandardMaterial` (no clearcoat or iridescence)
  - foliage, fish and bubble animations frozen or at 15–20 fps
  - aquarium, monitor and pinboard detail unmounted until their view is active
- [ ] Expected: low-end devices skip the janky first seconds and get a scene sized for them.

### Phase 3: unblock startup (~1–2 days)

- [ ] **Lazy-generate canvas textures**: paint only what the Top view shows up front. Pinboard, monitor, phone screen and fish skins generate when their zone first becomes visible, or during `requestIdleCallback`.
- [ ] Move the heaviest canvas painting to an **`OffscreenCanvas` in a Web Worker** where the API allows it, then transfer it as an `ImageBitmap` to a `CanvasTexture`.
- [ ] Compile shaders without blocking: `renderer.compileAsync(scene, camera)` (three ≥ r158, uses `KHR_parallel_shader_compile`), and spread `Warmup` over several frames instead of one big task.
- [ ] Show the loader's progress from real milestones so the wait at least *feels* alive.
- [ ] Expected: the ~2.8 s of long tasks drops below ~500 ms; desk-ready time roughly halves.

### Phase 4: cut draw calls (~2–3 days)

- [x] **Merge static geometry** that never moves on its own, grouped by material. *(Done for the wall scenery with `MergeStatic`, books with `slottedBox`, and the flashlight's rings. See Status.)*
- [ ] **Instance repeated props** *(not yet; see Status)* (paper clips, push pins, books, pegboard parts, pinboard sheets) with `InstancedMesh` or drei `<Instances>`.
- [ ] **Atlas** the many small canvas textures into one or two atlases so merged meshes can share a material.
- [x] Trim `castShadow` to the objects that cast visible shadows *(`ShadowCull` by view, shadow maps refresh only when something moves)* (the 49 sites today). Small flat items (clips, cards, sticky notes, sheets) can use a baked contact-shadow decal instead.
- [x] **Mount zones by view** *(frustum culling already skipped off-screen meshes in the main pass; `ShadowCull` now covers the shadow pass)*: aquarium, pinboard wall and room interior render only in the views that see them (or use frustum-based `visible` toggles). Replace the two drei `<Html>` overlays with sprites or DOM outside the canvas.
- [ ] Target: **≤ 250 draw calls** in balanced and ≤ 400 in full, across all views. *(Full: met, 264–392. Balanced: not yet, see Status.)*

### Phase 5: shrink downloads (~1 day)

- [x] Re-encode the GLBs with **gltf-transform** (done as `npm run models`, see Status):
  ```powershell
  npx @gltf-transform/cli optimize assets/models-optimized/camera.glb assets/models-optimized/camera.glb --compress meshopt --texture-compress webp --texture-size 1024
  ```
  (KTX2/ETC1S is even lighter on GPU memory if you add `KTX2Loader`.) With `useGLTF`, enable the meshopt decoder. Expect 6.9 MB → ~1.5–2 MB.
- [ ] Load secondary models (gamepad, duck, elephant, succulent) **after** the desk is interactive, not in the critical loading path. *(Skipped: ~560 KB now, and deferring brings back first-show compile hitches.)*
- [x] Convert project PNGs and `me2.png` to AVIF/WebP (or serve through `next/image` everywhere), sized to their display size.
- [x] Fonts: subset to Latin, check every weight and axis is used, and keep `display: swap`. *(Already the case with `next/font`.)*
- [ ] Expected: first visit drops from ~8.9 MB to roughly 3 MB, with a much faster ready time on 4G.

### Phase 6: JS and housekeeping (~½–1 day)

- [x] Pick one motion library for DOM animation (`motion` *or* `gsap`). Disable `lenis` smooth scroll on touch devices, where native scrolling is smoother and cheaper. *(`motion`; GSAP removed)*
- [x] Use the bundle analyzer from Phase 0 to confirm three.js is tree-shaken. Check that drei imports pull in only what they use. *(Checked the loaded chunks directly; see Status.)*
- [x] Delete unreachable components (`FreeformCanvas`, `sections/*`, `RibbonScene`, unused chapters) and unused `public/` assets (raw `public/models/`, unused images). This shrinks deploys and the repo by ~15 MB or more. *(`public/` 32 MB → 3.9 MB; sources moved to `assets/`)*

---

## 4. Skills to use

### Already installed here (no setup needed)

| Skill | Use it for |
|---|---|
| `investigate-first` | Phase 0: rank the hypotheses with evidence before changing code |
| `vercel-react-best-practices` | Phases 3 and 6: Next.js/React re-render, bundle and data-loading rules from Vercel |
| `improve-animations` | Phases 1 and 2: audit every motion loop and decide what can idle, throttle or go |
| `mobile-native` | Phase 2: mobile viewport, DPR and touch/scroll behaviour |
| `safe-refactor` | Phase 4: merging and instancing geometry without changing how the desk looks |
| `verify-and-stop` | After each phase: prove the budgets in §5 are met, nothing more |
| `/code-review` | Before merging each phase |

### Worth installing (found with `npx skills find`)

| Skill | Installs | Why | Install |
|---|---|---|---|
| `cloudai-x/threejs-skills@threejs-performance` | 27.7K | Three.js-specific draw-call, shadow, instancing and texture guidance. The main one for Phases 1, 4 and 5 | `npx skills add cloudai-x/threejs-skills@threejs-performance -g -y` |
| `cloudai-x/threejs-skills@threejs-react-three-fiber` | 27.2K | R3F patterns: `frameloop="demand"`, `invalidate`, `<Instances>`, `PerformanceMonitor`, drei usage | `npx skills add cloudai-x/threejs-skills@threejs-react-three-fiber -g -y` |
| `addyosmani/web-quality-skills@core-web-vitals` | 41.4K | LCP/INP/CLS measurement and fixes, from a well-known web-performance author (Phases 0, 3 and 5) | `npx skills add addyosmani/web-quality-skills@core-web-vitals -g -y` |
| `vercel-labs/agent-skills@vercel-optimize` | 167K | Official Vercel skill for deploy-side optimization (caching headers, image optimization) on your Vercel project | `npx skills add vercel-labs/agent-skills@vercel-optimize -g -y` |

**Skipped on purpose:** results hosted on `*.surge.sh` (e.g. `threejs-webgl-pro.surge.sh@gsap-performance`, `seo-audit-pro.surge.sh@core-web-vitals`). They show very high install counts but come from anonymous static hosts, not GitHub repos you can inspect. Also skipped: anything under ~1K installs. I checked install counts and authors but not GitHub stars, so glance at each repo before installing.

---

## 5. Budgets (definition of done)

Measure with `?comparison`, DevTools (CPU 6× slowdown, "Fast 4G") and, ideally, one real mid-range Android phone.

| Metric | Today (fast machine) | Target |
|---|---|---|
| First-visit transfer | ~8.9 MB | **≤ 3 MB** |
| Desk ready, warm cache | ~4.0 s | **≤ 2 s** (≤ 5 s at CPU 6×) |
| Startup long tasks | ~2.8 s, worst 850 ms | **≤ 500 ms total, none > 200 ms** |
| Draw calls, balanced, any view | 610–1,020 | **≤ 250** |
| Draw calls, full, any view | 640–1,020 | **≤ 400** |
| GPU work when idle (no input for 3 s) | full scene at 60 fps | **≈ 0** (demand rendering) |
| Low-end p95 frame time during interaction | not measured | **≤ 33 ms** (steady 30 fps or better) |
| Mobile canvas size | 750×1624 (DPR 2) + MSAA | DPR ≤ 1.5, no MSAA |

---

## 6. Suggested order

1. Phase 0 → **Phase 1** → **Phase 2**: fastest, biggest relief for low-end devices. Ship as one PR.
2. **Phase 5** (assets) can run in parallel with anything; it touches only `public/` and the loader setup.
3. **Phase 3** (startup), then **Phase 4** (draw calls): the deepest work, best done one zone at a time (desk → wall → aquarium → room).
4. **Phase 6** last, as cleanup.
