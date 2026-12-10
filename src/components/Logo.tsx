// The Priors mark: past launches as small dots leading up to the one in front of you.
export const MARK_DOTS = [
  { cx: 4.5, cy: 24, r: 2.2, tone: 'faint' },
  { cx: 10, cy: 19.5, r: 3, tone: 'faint' },
  { cx: 16, cy: 14.5, r: 3.8, tone: 'mid' },
  { cx: 23, cy: 9.5, r: 6, tone: 'ink' },
] as const;

export function LogoMark({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" className={className} aria-hidden="true" focusable="false">
      {MARK_DOTS.map((d, i) => (
        <circle
          key={i}
          data-dot={i}
          cx={d.cx}
          cy={d.cy}
          r={d.r}
          fill={d.tone === 'faint' ? 'var(--mark-faint, #b9b2a4)' : 'var(--mark-ink, currentColor)'}
          opacity={d.tone === 'mid' ? 0.55 : 1}
        />
      ))}
    </svg>
  );
}
