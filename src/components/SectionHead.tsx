import { Words } from './Reveals';
import styles from './section.module.css';

/** The one way every section opens: a small label, a heading whose words rise in, and an optional line under it. */
export function SectionHead({ id, kicker, title, lede }: { id?: string; kicker: string; title: string; lede?: string }) {
  return (
    <header className={styles.head}>
      <p className={styles.kicker} data-reveal>
        <span className={styles.tick} aria-hidden />
        {kicker}
      </p>
      <h2 id={id} className={styles.title} data-reveal="words">
        <Words text={title} />
      </h2>
      {lede && <p className={styles.lede} data-reveal data-delay="0.1">{lede}</p>}
    </header>
  );
}
