'use client';

import { useEffect, useState } from 'react';
import styles from './docnav.module.css';

/** The contents of a long page: numbered links that stay in view and mark the section being read. */
export function DocNav({ items }: { items: { id: string; label: string }[] }) {
  const [active, setActive] = useState(items[0]?.id ?? '');
  useEffect(() => {
    const seen = new Map<string, boolean>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) seen.set(e.target.id, e.isIntersecting);
        const first = items.find((i) => seen.get(i.id));
        if (first) setActive(first.id);
      },
      // A section counts as being read while it crosses the upper part of the screen.
      { rootMargin: '-20% 0px -60% 0px' },
    );
    for (const i of items) {
      const el = document.getElementById(i.id);
      if (el) io.observe(el);
    }
    return () => io.disconnect();
  }, [items]);

  return (
    <nav className={styles.nav} aria-label="On this page">
      <p className={styles.label}>On this page</p>
      <ol>
        {items.map((i, n) => (
          <li key={i.id}>
            <a href={`#${i.id}`} className={active === i.id ? styles.on : undefined} aria-current={active === i.id ? 'location' : undefined}>
              <span className={styles.no}>{String(n + 1).padStart(2, '0')}</span>
              {i.label}
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}
