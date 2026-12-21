"use client";

import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";

export type Quality = "auto" | "full" | "balanced";

/** Only enabled inside the local comparison harness. No listener in normal visits. */
export function useComparisonControls() {
  const [paused, setPaused] = useState(false);
  const [quality, setQuality] = useState<Quality>("auto");
  useEffect(() => {
    if (!new URLSearchParams(location.search).has("comparison")) return;
    const receive = (event: MessageEvent) => {
      if (window.parent === window || event.source !== window.parent || !document.referrer) return;
      if (event.origin !== new URL(document.referrer).origin || event.data?.type !== "portfolio:compare") return;
      const { command, value } = event.data;
      if (command === "pause" && typeof value === "boolean") setPaused(value);
      if (command === "quality" && ["auto", "full", "balanced"].includes(value)) setQuality(value);
      if (command === "view" && ["Top", "Front", "Angle"].includes(value)) {
        const buttons = document.querySelectorAll<HTMLButtonElement>('[aria-label="Camera angle"] button');
        Array.from(buttons).find((button) => button.textContent?.trim() === value)?.click();
      }
      if (command === "spot" && ["home", "about", "skills", "projects", "contact"].includes(value)) {
        window.dispatchEvent(new Event(`desk:${value}`));
      }
      if (command === "night" && typeof value === "boolean") {
        document.querySelector<HTMLButtonElement>(`[aria-label="Switch to ${value ? "night" : "day"}"]`)?.click();
      }
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, []);
  return { paused, quality };
}

/** Read the previous completed render; never take over R3F's render loop. */
export function ComparisonProbe({ paused }: { paused: boolean }) {
  const enabled = useRef(false);
  const resumed = useRef(true);
  const sample = useRef({ frames: 0, elapsed: 0, calls: 0, triangles: 0 });
  useEffect(() => {
    resumed.current = true;
  }, [paused]);
  useEffect(() => {
    enabled.current = window.parent !== window && !!document.referrer && new URLSearchParams(location.search).has("comparison");
  }, []);
  useFrame(({ gl }, delta) => {
    if (!enabled.current) return;
    const stats = sample.current;
    // Exclude the pause/resume gap from the next sampling window.
    if (resumed.current) {
      resumed.current = false;
      stats.frames = stats.elapsed = stats.calls = stats.triangles = 0;
      return;
    }
    stats.frames++;
    stats.elapsed += delta;
    stats.calls += gl.info.render.calls;
    stats.triangles += gl.info.render.triangles;
    if (stats.elapsed < 1) return;
    window.parent.postMessage({
      type: "portfolio:stats",
      fps: Math.round(stats.frames / stats.elapsed),
      frameMs: +(stats.elapsed * 1000 / stats.frames).toFixed(1),
      calls: Math.round(stats.calls / stats.frames),
      triangles: Math.round(stats.triangles / stats.frames),
      dpr: gl.getPixelRatio(),
      ready: !document.documentElement.classList.contains("desk-loading"),
    }, new URL(document.referrer).origin);
    stats.frames = stats.elapsed = stats.calls = stats.triangles = 0;
  }, -100);
  return null;
}

/**
 * A best guess, before the first frame, at whether this device should start on
 * the lighter budget: few cores, little memory, data saver, or a phone-sized
 * touch screen. The frame-rate monitor can still lift it once it has measured.
 */
export function detectLowEnd(): boolean {
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  const cores = nav.hardwareConcurrency || 8;
  const memory = nav.deviceMemory ?? 8;
  const phone = matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) < 768;
  return cores <= 4 || memory <= 4 || nav.connection?.saveData === true || phone;
}

/* how long frames keep running back to back after input or a prop change */
const WAKE_MS = 4000;

/**
 * Shared between the frame driver and the shadow budget. "Awake" means frames
 * run back to back: while loading, during input, and for a few seconds after,
 * so tweens and drops can settle. Otherwise the scene is idle.
 */
export class FramePacer {
  private ready = false;
  awakeUntil = 0;

  markReady() {
    this.ready = true;
    this.wake();
  }

  get awake() {
    return !this.ready || performance.now() < this.awakeUntil;
  }

  wake(ms = WAKE_MS) {
    this.awakeUntil = Math.max(this.awakeUntil, performance.now() + ms);
  }
}

const INPUT_EVENTS = ["pointermove", "pointerdown", "pointerup", "wheel", "keydown", "touchstart", "touchmove", "scroll"] as const;

/* frame-rate sampling while awake: 250 ms windows, judged five at a time */
const WINDOW_MS = 250;
const WINDOWS = 5;
const FPS_LOW = 45;
const FPS_HIGH = 58;
const FACTOR_STEP = 0.2;

/**
 * Drives a `frameloop="demand"` canvas. While awake it requests every frame and
 * measures the frame rate (idle frames are slow on purpose, so they never count).
 * While idle it ticks ambient motion (fish, leaves) at `ambientFps`, and after
 * `stopAfterMs` of idling (if set) it stops rendering until the next input.
 */
export function FrameDriver({
  pacer,
  enabled,
  ambientFps,
  stopAfterMs,
  initialFactor,
  onFactor,
}: {
  pacer: FramePacer;
  enabled: boolean;
  ambientFps: number;
  stopAfterMs: number | null;
  initialFactor: number;
  onFactor?: (factor: number) => void;
}) {
  const invalidate = useThree((s) => s.invalidate);
  const timer = useRef(0);
  const monitor = useRef({ frames: [] as number[], windows: [] as number[], factor: initialFactor });

  useEffect(() => {
    const onInput = () => {
      pacer.wake();
      invalidate();
    };
    INPUT_EVENTS.forEach((type) => window.addEventListener(type, onInput, { passive: true }));
    return () => INPUT_EVENTS.forEach((type) => window.removeEventListener(type, onInput));
  }, [pacer, invalidate]);

  useEffect(() => {
    if (!enabled) return;
    pacer.wake();
    invalidate();
  }, [enabled, pacer, invalidate]);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  useFrame(() => {
    const now = performance.now();
    const m = monitor.current;
    if (pacer.awake) {
      invalidate();
      if (!onFactor) return;
      m.frames.push(now);
      const span = now - m.frames[0];
      if (span < WINDOW_MS) return;
      m.windows.push(((m.frames.length - 1) / span) * 1000);
      m.frames = [now];
      if (m.windows.length < WINDOWS) return;
      const slow = m.windows.filter((fps) => fps < FPS_LOW).length;
      const fast = m.windows.filter((fps) => fps >= FPS_HIGH).length;
      m.windows = [];
      const before = m.factor;
      if (slow > WINDOWS * 0.75) m.factor = Math.max(0, m.factor - FACTOR_STEP);
      else if (fast > WINDOWS * 0.75) m.factor = Math.min(1, m.factor + FACTOR_STEP);
      if (m.factor !== before) onFactor(m.factor);
      return;
    }
    /* idle: a window broken by idle frames would read as a slow device */
    m.frames = [];
    m.windows = [];
    if (ambientFps <= 0 || timer.current) return;
    if (stopAfterMs !== null && now - pacer.awakeUntil > stopAfterMs) return;
    /* the requested frame lands on the next vsync, so leave room for that wait */
    timer.current = window.setTimeout(() => {
      timer.current = 0;
      invalidate();
    }, Math.max(0, 1000 / ambientFps - 12));
  });

  return null;
}

/**
 * Takes over drawing (a positive priority stops R3F's own render) so that
 * frames before `open` still run every useFrame, which settles the camera and
 * the desk, but draw nothing. The canvas is invisible while loading, and drawing
 * it then would compile shaders and upload textures synchronously, one long
 * frozen frame per batch of assets that arrives.
 */
export function RenderGate({ open }: { open: boolean }) {
  useFrame(({ gl, scene, camera }) => {
    if (open) gl.render(scene, camera);
  }, 1);
  return null;
}

/*
 * Uploads are queued for the GPU process, which works through them on its own.
 * Queue too much and the next upload blocks the page until it catches up (one
 * ~500 ms freeze on whichever texture happens to be next), so after this many
 * pixels, or this much main-thread time, wait for the GPU without blocking.
 */
const UPLOAD_SLICE_PIXELS = 3 * 1024 * 1024;
const UPLOAD_SLICE_MS = 8;
/* give up waiting on a fence after this long (a lost context never signals) */
const FENCE_TIMEOUT_MS = 3000;

const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0));

/* resolve once the GPU has finished everything queued so far, yielding meanwhile */
async function gpuCaughtUp(gl: WebGLRenderingContext | WebGL2RenderingContext) {
  if (!("fenceSync" in gl)) return nextTask();
  const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!sync) return nextTask();
  gl.flush();
  const start = performance.now();
  try {
    /* WebGL only updates a fence's status between tasks, so poll across them */
    do await nextTask();
    while (!gl.isContextLost() && gl.getSyncParameter(sync, gl.SYNC_STATUS) !== gl.SIGNALED && performance.now() - start < FENCE_TIMEOUT_MS);
  } finally {
    gl.deleteSync(sync);
  }
}

function texturePixels(t: THREE.Texture) {
  const image = t.image as { width?: number; height?: number } | undefined;
  return (image?.width ?? 0) * (image?.height ?? 0);
}

/* every texture the scene's materials use, render targets aside */
function sceneTextures(scene: THREE.Scene) {
  const textures = new Set<THREE.Texture>();
  scene.traverse((object) => {
    const material = (object as THREE.Mesh).material;
    if (!material) return;
    for (const m of Array.isArray(material) ? material : [material]) {
      for (const value of Object.values(m)) {
        const t = value as THREE.Texture | null;
        if (t?.isTexture && t.image && !t.isRenderTargetTexture) textures.add(t);
      }
    }
  });
  return textures;
}

/**
 * Get the scene ready to draw while the loader still covers it, so the first
 * visible frame doesn't freeze:
 *  1. upload textures a few at a time, before shaders compile (uploads queued
 *     behind GPU compile work wait for it), letting the GPU finish each batch
 *     before queueing the next;
 *  2. compile every material in parallel (KHR_parallel_shader_compile), hidden
 *     objects included: three only compiles what is visible, and anything left
 *     out compiles synchronously the first time it shows;
 *  3. draw one frame for what compileAsync can't reach (the shadow pass's depth
 *     shaders, which are small).
 */
export async function warmScene(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  cancelled: () => boolean,
  onProgress?: (p: number) => void,
) {
  const gl = renderer.getContext();
  let slice = performance.now();
  let pixels = 0;
  for (const t of sceneTextures(scene)) {
    if (cancelled()) return;
    renderer.initTexture(t);
    pixels += texturePixels(t);
    if (pixels >= UPLOAD_SLICE_PIXELS || performance.now() - slice > UPLOAD_SLICE_MS) {
      await gpuCaughtUp(gl);
      slice = performance.now();
      pixels = 0;
    }
  }
  onProgress?.(94);

  const hidden: THREE.Object3D[] = [];
  scene.traverse((o) => {
    if (!o.visible) hidden.push(o);
  });
  hidden.forEach((o) => (o.visible = true));
  try {
    if (typeof renderer.compileAsync === "function") await renderer.compileAsync(scene, camera);
    else renderer.compile(scene, camera);
  } finally {
    hidden.forEach((o) => (o.visible = false));
  }
  if (cancelled()) return;
  onProgress?.(98);

  await nextTask();
  if (cancelled()) return;
  renderer.render(scene, camera);
}

/**
 * Re-render a light's shadow map at most `hz` times a second (Infinity: every
 * rendered frame). A dark light skips its pass once the map exists; the map has
 * to exist because lit materials sample it.
 */
export function paceShadow(shadow: THREE.LightShadow, lit: boolean, hz: number, clock: { t: number }, dt: number) {
  if (!shadow.map) {
    shadow.autoUpdate = true;
    return;
  }
  if (!lit) {
    shadow.autoUpdate = false;
    return;
  }
  if (hz === Infinity) {
    shadow.autoUpdate = true;
    return;
  }
  shadow.autoUpdate = false;
  clock.t += dt;
  if (clock.t >= 1 / hz) {
    clock.t = 0;
    shadow.needsUpdate = true;
  }
}

/**
 * The sun's shadow map is the costliest pass. It renders every frame only while
 * awake on full quality; balanced caps it at 30 Hz, and idle ambient frames
 * (swaying leaves) refresh it at 10–15 Hz.
 */
export function ShadowBudget({ balanced, pacer }: { balanced: boolean; pacer: FramePacer }) {
  const clock = useRef({ t: 0 });
  const light = useRef<THREE.DirectionalLight | null>(null);
  useFrame(({ scene }, delta) => {
    const sun = light.current ?? (scene.getObjectByName("desk-sun") as THREE.DirectionalLight | undefined);
    if (!sun) return;
    light.current = sun;
    const shadow = sun.shadow;
    const size = balanced ? 1024 : 2048;
    if (shadow.mapSize.x !== size) {
      shadow.map?.dispose();
      shadow.map = null;
      shadow.mapSize.set(size, size);
      shadow.needsUpdate = true;
    }
    const hz = pacer.awake ? (balanced ? 30 : Infinity) : balanced ? 10 : 15;
    paceShadow(shadow, true, hz, clock.current, delta);
  });
  return null;
}
