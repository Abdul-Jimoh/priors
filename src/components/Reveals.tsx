'use client';

import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { usePathname } from 'next/navigation';
import { Fragment, useEffect } from 'react';

gsap.registerPlugin(ScrollTrigger);

/**
 * Brings marked content in as it reaches the screen. `data-reveal` fades and lifts an element; `data-reveal="words"`
 * raises each word of a heading out of a mask (see `Words`). Content is never hidden by CSS alone, except the first
 * screen (`data-intro`), which a fallback in globals.css shows anyway if this script never runs.
 */
export function Reveals() {
  const pathname = usePathname();
  useEffect(() => {
    const root = document.documentElement;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      root.classList.add('revealed');
      return;
    }
    const ctx = revealIn(document.body);
    root.classList.add('revealed');
    return () => ctx.revert();
  }, [pathname]);
  return null;
}

/**
 * Animates the marked elements inside `scope`. Exported so content that mounts after the page (a finished record) can
 * bring its own sections in the same way; returns a context whose revert() undoes it.
 */
export function revealIn(scope: Element) {
  return gsap.context(() => {
    const items = gsap.utils.toArray<HTMLElement>('[data-reveal]', scope);
    for (const el of items) {
      const words = el.dataset.reveal === 'words';
      const targets = words ? el.querySelectorAll('.w > span') : el;
      const above = el.getBoundingClientRect().top < window.innerHeight;
      gsap.set(el, { autoAlpha: 1 });
      gsap.fromTo(
        targets,
        // y: 0 for words: before this runs, globals.css holds intro words down with a CSS transform, and GSAP would
        // otherwise read that as a starting offset and keep it after the rise (seen on the production build).
        words ? { yPercent: 110, y: 0 } : { y: 28, autoAlpha: 0 },
        {
          ...(words ? { yPercent: 0, y: 0 } : { y: 0, autoAlpha: 1 }),
          duration: words ? 1.1 : 0.9,
          ease: 'expo.out',
          stagger: words ? 0.06 : 0,
          delay: above ? Number(el.dataset.delay ?? 0) : 0,
          scrollTrigger: above ? undefined : { trigger: el, start: 'top 88%', once: true },
          // Once the words are up, drop the masks so nothing at a glyph's edge can be cut off.
          onComplete: words ? () => el.querySelectorAll<HTMLElement>('.w').forEach((w) => (w.style.overflow = 'visible')) : undefined,
        },
      );
    }
  }, scope);
}

/** A heading's words, each in its own mask so `data-reveal="words"` can raise them in turn. */
export function Words({ text }: { text: string }) {
  return (
    <>
      {text.split(' ').map((w, i, all) => (
        <Fragment key={i}>
          <span className="w"><span>{w}</span></span>
          {i < all.length - 1 ? ' ' : null}
        </Fragment>
      ))}
    </>
  );
}
