'use client';

import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import 'lenis/dist/lenis.css';
import { usePathname } from 'next/navigation';
import { useEffect } from 'react';

gsap.registerPlugin(ScrollTrigger);

let current: Lenis | null = null;

/** The page's smooth scroller, or null when the visitor asked for reduced motion. */
export const lenis = () => current;

/** Smooth scrolling driven by GSAP's clock, so scroll-linked animations stay in step with the page. */
export function SmoothScroll() {
  const pathname = usePathname();

  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const l = new Lenis({ lerp: 0.11, anchors: { offset: -96 }, autoRaf: false });
    current = l;
    l.on('scroll', ScrollTrigger.update);
    const tick = (t: number) => l.raf(t * 1000);
    gsap.ticker.add(tick);
    gsap.ticker.lagSmoothing(0);
    return () => {
      gsap.ticker.remove(tick);
      l.destroy();
      current = null;
    };
  }, []);

  // Scroll-linked animations re-measure on every new page.
  useEffect(() => {
    ScrollTrigger.refresh();
  }, [pathname]);

  return null;
}
