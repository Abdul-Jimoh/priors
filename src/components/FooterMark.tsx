'use client';

import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { useEffect, useRef } from 'react';
import styles from './footer.module.css';

gsap.registerPlugin(ScrollTrigger);

/** The large wordmark at the very bottom, which rises out of the page edge as you reach the end. */
export function FooterMark() {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!el.current || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const letters = el.current.querySelectorAll('span');
    const tw = gsap.fromTo(letters, { yPercent: 70 }, {
      yPercent: 0, ease: 'none', stagger: 0.04,
      scrollTrigger: { trigger: el.current, start: 'top bottom', end: 'bottom bottom', scrub: 0.6 },
    });
    return () => { tw.scrollTrigger?.kill(); tw.kill(); };
  }, []);
  return (
    <div ref={el} className={styles.mark} aria-hidden>
      {'Priors'.split('').map((c, i) => <span key={i}>{c}</span>)}
    </div>
  );
}
