'use client';

import { gsap } from 'gsap';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { LogoMark } from './Logo';
import { lenis } from './SmoothScroll';
import styles from './header.module.css';

const LINKS = [
  { href: '/wallet', label: 'Check a wallet', note: 'See the launchers behind what you hold' },
  { href: '/how-it-works', label: 'How it works', note: 'The rules, the data, and the limits' },
  { href: '/developers', label: 'Developers', note: 'The API and the Blink' },
];

/**
 * The site's header. At the top of a page it sits flat on the paper; once you scroll it gathers into a floating bar.
 * On phones the links move into a full-screen menu.
 */
export function SiteHeader() {
  const pathname = usePathname();
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  const sheet = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Close the menu whenever the page changes.
  useEffect(() => setOpen(false), [pathname]);

  useEffect(() => {
    const el = sheet.current;
    if (!el) return;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (open) {
      lenis()?.stop();
      document.documentElement.style.overflow = 'hidden';
      gsap.killTweensOf(el);
      gsap.set(el, { visibility: 'visible' });
      if (!reduce) {
        gsap.fromTo(el, { clipPath: 'inset(0 0 100% 0)' }, { clipPath: 'inset(0 0 0% 0)', duration: 0.55, ease: 'expo.out' });
        gsap.fromTo(el.querySelectorAll('[data-item]'), { y: 36, opacity: 0 }, { y: 0, opacity: 1, duration: 0.6, ease: 'expo.out', stagger: 0.05, delay: 0.08 });
      }
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          setOpen(false);
          toggle.current?.focus();
        }
      };
      // Any link in the sheet closes it, even one to the page already open (the pathname wouldn't change).
      const onClick = (e: MouseEvent) => {
        if ((e.target as Element).closest('a')) setOpen(false);
      };
      // Widening to the desktop layout hides the sheet, so release the scroll lock with it.
      const wide = matchMedia('(min-width: 861px)');
      const onWide = () => wide.matches && setOpen(false);
      window.addEventListener('keydown', onKey);
      el.addEventListener('click', onClick);
      wide.addEventListener('change', onWide);
      return () => {
        window.removeEventListener('keydown', onKey);
        el.removeEventListener('click', onClick);
        wide.removeEventListener('change', onWide);
      };
    }
    lenis()?.start();
    document.documentElement.style.overflow = '';
    if (reduce) gsap.set(el, { visibility: 'hidden' });
    else gsap.to(el, { clipPath: 'inset(0 0 100% 0)', duration: 0.4, ease: 'expo.inOut', onComplete: () => void gsap.set(el, { visibility: 'hidden' }) });
  }, [open]);

  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);

  return (
    <header className={styles.header} data-scrolled={scrolled || undefined} data-open={open || undefined}>
      <div className={styles.bar}>
        <Link href="/" className={styles.brand} aria-label="Priors, home">
          <LogoMark size={26} className={styles.mark} />
          <span>Priors</span>
        </Link>
        <nav className={styles.links} aria-label="Main">
          {LINKS.map((l) => (
            <Link key={l.href} href={l.href} className={styles.link} aria-current={isActive(l.href) ? 'page' : undefined}>
              {l.label}
            </Link>
          ))}
        </nav>
        <div className={styles.end}>
          <Link href="/#look-up" className={`btn small ${styles.cta}`}>Look up a token</Link>
          <button
            ref={toggle}
            type="button"
            className={styles.toggle}
            aria-expanded={open}
            aria-controls="site-menu"
            onClick={() => setOpen((o) => !o)}
          >
            <span className={styles.toggleText}>{open ? 'Close' : 'Menu'}</span>
            <span className={styles.toggleIcon} aria-hidden />
          </button>
        </div>
      </div>

      <div id="site-menu" ref={sheet} className={styles.sheet} aria-hidden={!open} inert={!open}>
        <nav aria-label="Menu" className={styles.sheetNav}>
          <Link href="/" data-item className={styles.sheetLink} aria-current={pathname === '/' ? 'page' : undefined}>
            <span className={styles.sheetNo}>01</span>
            <span className={styles.sheetLabel}>Look up a token</span>
            <span className={styles.sheetNote}>See the record behind any Solana token</span>
          </Link>
          {LINKS.map((l, i) => (
            <Link key={l.href} href={l.href} data-item className={styles.sheetLink} aria-current={isActive(l.href) ? 'page' : undefined}>
              <span className={styles.sheetNo}>0{i + 2}</span>
              <span className={styles.sheetLabel}>{l.label}</span>
              <span className={styles.sheetNote}>{l.note}</span>
            </Link>
          ))}
        </nav>
        <p data-item className={styles.sheetFoot}>Research, not financial advice. Priors states facts about wallets and never says who owns one.</p>
      </div>
    </header>
  );
}
