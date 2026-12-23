"use client";

import { useEffect } from "react";
import Lenis from "lenis";

/* Wheel smoothing for mouse and trackpad. Touch screens and reduced-motion
   users keep native scrolling, which is smoother and cheaper there. */
export function SmoothScroll({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const touch = window.matchMedia("(pointer: coarse)").matches;
    if (reduce || touch) return;

    const lenis = new Lenis({
      duration: 1.1,
      easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      smoothWheel: true,
      autoRaf: true,
    });
    document.documentElement.classList.add("lenis", "lenis-smooth");

    const syncLock = () => {
      if (document.documentElement.classList.contains("desk-loading")) lenis.stop();
      else lenis.start();
    };
    syncLock();
    const mo = new MutationObserver(syncLock);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

    return () => {
      mo.disconnect();
      lenis.destroy();
      document.documentElement.classList.remove("lenis", "lenis-smooth");
    };
  }, []);

  return <>{children}</>;
}
