'use client';

import { gsap } from 'gsap';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CoinGeckoCredit } from '@/components/identity';
import { FATES } from '@/lib/ui/fates';
import styles from './field.module.css';

export interface HeroRecord {
  token: string;
  wallet: string;
  checkedAt: number;
  created: number;
  judged: number;
  /** Whether the launcher's whole history was read. */
  complete: boolean;
  launches: { t: number | null; f: string | null; s: string | null }[];
}

interface Dot {
  /** Where it sits on the timeline of launches, and where it settles among its outcome. Unit square. */
  line: [number, number];
  home: [number, number];
  /** Rank along the timeline, 0 (oldest) to 1 (newest). */
  order: number;
  seed: number;
  size: number;
  color: string;
  alpha: number;
  fate: string | null;
  symbol: string | null;
}

interface Cluster { fate: string; label: string; count: number; x: number; y: number; r: number }

// Where outcome groups settle, biggest first. Unit square, so the layout scales with the canvas.
const SLOTS: [number, number][] = [[0.4, 0.44], [0.77, 0.3], [0.76, 0.71], [0.3, 0.83], [0.17, 0.17], [0.55, 0.12], [0.88, 0.5], [0.56, 0.86]];
const SPREAD = 0.03;

function layout(rec: HeroRecord) {
  const known = new Map(FATES.map((f) => [f.fate as string, f]));
  const byTime = rec.launches.map((l, i) => ({ ...l, i })).sort((a, b) => (a.t ?? 0) - (b.t ?? 0));
  const rank = new Map(byTime.map((l, k) => [l.i, rec.launches.length > 1 ? k / (rec.launches.length - 1) : 0.5]));

  const counts = new Map<string, number>();
  for (const l of rec.launches) if (l.f && known.has(l.f)) counts.set(l.f, (counts.get(l.f) ?? 0) + 1);
  const clusters: Cluster[] = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([fate, count], k) => ({ fate, label: known.get(fate)!.label, count, x: SLOTS[k % SLOTS.length][0], y: SLOTS[k % SLOTS.length][1], r: SPREAD * Math.sqrt(count) + 0.02 }));
  const at = new Map(clusters.map((c) => [c.fate, { c, n: 0 }]));

  // A fixed pseudo-random sequence, so the field looks the same on every visit.
  let s = 7;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);

  const dots: Dot[] = rec.launches.map((l, i) => {
    const order = rank.get(i)!;
    const line: [number, number] = [0.05 + order * 0.9, 0.5 + (rnd() - 0.5) * 0.05];
    const slot = l.f ? at.get(l.f) : undefined;
    if (slot) {
      // Sunflower packing inside the group's circle.
      const k = slot.n++;
      const a = k * 2.39996;
      const d = SPREAD * Math.sqrt(k + 0.5);
      return { line, home: [slot.c.x + Math.cos(a) * d, slot.c.y + Math.sin(a) * d], order, seed: rnd(), size: 9, color: known.get(l.f!)!.color, alpha: 1, fate: l.f, symbol: l.s };
    }
    // Older launches, counted but not judged: a faint dust behind the groups.
    return { line, home: [0.04 + rnd() * 0.92, 0.04 + rnd() * 0.92], order, seed: rnd(), size: 4, color: 'var(--faint)', alpha: 0.45, fate: null, symbol: l.s };
  });
  return { dots, clusters };
}

function rgbOf(cssColor: string, el: Element): [number, number, number] {
  const v = cssColor.startsWith('var(') ? getComputedStyle(el).getPropertyValue(cssColor.slice(4, -1)).trim() : cssColor;
  const m = /^#?([0-9a-f]{6})$/i.exec(v);
  const n = m ? parseInt(m[1], 16) : 0x9c978c;
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

const VERT = `
attribute vec2 a_pos; attribute float a_size; attribute vec4 a_color;
uniform vec2 u_res; uniform float u_dpr;
varying vec4 v_color;
void main() {
  vec2 c = a_pos / u_res * 2.0 - 1.0;
  gl_Position = vec4(c.x, -c.y, 0.0, 1.0);
  gl_PointSize = a_size * u_dpr;
  v_color = a_color;
}`;
const FRAG = `
precision mediump float;
varying vec4 v_color;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.4, d) * v_color.a;
  gl_FragColor = vec4(v_color.rgb * a, a);
}`;

const ease = (x: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);

/**
 * One real record, drawn: every token a launcher made, first laid out along its timeline, then gathered by what
 * happened to each one. Drawn with WebGL, with a 2D-canvas fallback and a still picture for reduced motion.
 */
export function LaunchField({ record }: { record: HeroRecord }) {
  const { dots, clusters } = useMemo(() => layout(record), [record]);
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [settled, setSettled] = useState(false);
  const [hover, setHover] = useState<Dot | null>(null);
  const tip = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = canvas.current!;
    const box = wrap.current!;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const colors = dots.map((d) => rgbOf(d.color, box));
    const state = { line: reduce ? 1 : 0, gather: reduce ? 1 : 0 };
    const mouse = { x: -1e4, y: -1e4 };
    // The dot under the pointer: it holds still while hovered, and the label follows it.
    let hovered = -1;
    // The loop runs only while the field is on screen.
    let visible = false;
    let w = 0, h = 0, dpr = 1, raf = 0, start = performance.now();

    // WebGL can exist yet fail to build the program on some drivers. Try it on a spare canvas first, because a canvas
    // that has handed out a WebGL context can't fall back to 2D.
    const build = (g: WebGLRenderingContext) => {
      const sh = (type: number, src: string) => { const s = g.createShader(type)!; g.shaderSource(s, src); g.compileShader(s); return s; };
      const vs = sh(g.VERTEX_SHADER, VERT), fs = sh(g.FRAGMENT_SHADER, FRAG);
      const p = g.createProgram()!;
      g.attachShader(p, vs);
      g.attachShader(p, fs);
      g.linkProgram(p);
      const ok = g.getShaderParameter(vs, g.COMPILE_STATUS) && g.getShaderParameter(fs, g.COMPILE_STATUS) && g.getProgramParameter(p, g.LINK_STATUS);
      return ok ? p : null;
    };
    const probe = document.createElement('canvas').getContext('webgl');
    const usable = !!probe && build(probe) !== null;
    probe?.getExtension('WEBGL_lose_context')?.loseContext();
    const gl = usable ? el.getContext('webgl', { premultipliedAlpha: true, antialias: true, alpha: true }) : null;
    const prog = gl ? build(gl) : null;
    const ctx = gl && prog ? null : el.getContext('2d');
    const data = new Float32Array(dots.length * 7);
    let draw: () => void;

    if (gl && prog) {
      const g = gl, program = prog;
      g.useProgram(program);
      const buf = g.createBuffer();
      g.bindBuffer(g.ARRAY_BUFFER, buf);
      const attr = (name: string, size: number, offset: number) => {
        const loc = g.getAttribLocation(program, name);
        g.enableVertexAttribArray(loc);
        g.vertexAttribPointer(loc, size, g.FLOAT, false, 28, offset * 4);
      };
      attr('a_pos', 2, 0); attr('a_size', 1, 2); attr('a_color', 4, 3);
      g.enable(g.BLEND);
      g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA);
      const uRes = g.getUniformLocation(program, 'u_res');
      const uDpr = g.getUniformLocation(program, 'u_dpr');
      draw = () => {
        g.viewport(0, 0, el.width, el.height);
        g.clearColor(0, 0, 0, 0);
        g.clear(g.COLOR_BUFFER_BIT);
        g.uniform2f(uRes, w, h);
        g.uniform1f(uDpr, dpr);
        g.bufferData(g.ARRAY_BUFFER, data, g.DYNAMIC_DRAW);
        g.drawArrays(g.POINTS, 0, dots.length);
      };
    } else {
      draw = () => {
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);
        for (let i = 0; i < dots.length; i++) {
          const o = i * 7;
          ctx.globalAlpha = data[o + 6];
          ctx.fillStyle = `rgb(${data[o + 3] * 255},${data[o + 4] * 255},${data[o + 5] * 255})`;
          ctx.beginPath();
          ctx.arc(data[o], data[o + 1], data[o + 2] / 2, 0, Math.PI * 2);
          ctx.fill();
        }
      };
    }

    const frame = (now: number) => {
      const t = (now - start) / 1000;
      for (let i = 0; i < dots.length; i++) {
        const d = dots[i];
        // Each dot appears on the timeline in launch order, then travels to its group, older ones first.
        const appear = ease((state.line * 1.5 - d.order * 0.5) * 1);
        const go = ease(state.gather * 1.6 - d.order * 0.45 - d.seed * 0.15);
        let x = (d.line[0] + (d.home[0] - d.line[0]) * go) * w;
        let y = (d.line[1] + (d.home[1] - d.line[1]) * go) * h;
        if (!reduce) {
          const drift = i === hovered ? 0 : d.fate ? 1.2 : 5;
          x += Math.sin(t * 0.5 + d.seed * 40) * drift * go;
          y += Math.cos(t * 0.4 + d.seed * 30) * drift * go;
          const dx = x - mouse.x, dy = y - mouse.y, dist = Math.hypot(dx, dy);
          if (i !== hovered && dist < 80 && dist > 0.01) {
            const push = (1 - dist / 80) ** 2 * 10;
            x += (dx / dist) * push;
            y += (dy / dist) * push;
          }
        }
        const o = i * 7;
        data[o] = x; data[o + 1] = y;
        data[o + 2] = d.size * (0.4 + 0.6 * appear) * (d.fate ? 1 : 1 + (1 - go) * 0.6) * (i === hovered ? 1.6 : 1);
        data[o + 3] = colors[i][0]; data[o + 4] = colors[i][1]; data[o + 5] = colors[i][2];
        // On the timeline every launch looks alike; colour comes in as it reaches its outcome.
        data[o + 6] = appear * (d.fate ? 0.5 + 0.5 * go : d.alpha + (1 - go) * 0.35);
        if (go < 1 && d.fate) {
          const g = 1 - go;
          data[o + 3] = data[o + 3] * go + 0.42 * g; data[o + 4] = data[o + 4] * go + 0.41 * g; data[o + 5] = data[o + 5] * go + 0.38 * g;
        }
      }
      draw();
      if (hovered >= 0 && tip.current) {
        tip.current.style.left = `${data[hovered * 7]}px`;
        tip.current.style.top = `${data[hovered * 7 + 1]}px`;
      }
      if (!reduce && visible) raf = requestAnimationFrame(frame);
    };

    const resize = () => {
      const r = box.getBoundingClientRect();
      dpr = Math.min(2, window.devicePixelRatio || 1);
      w = r.width; h = r.height;
      el.width = Math.round(w * dpr); el.height = Math.round(h * dpr);
      if (reduce) frame(performance.now());
    };
    const ro = new ResizeObserver(resize);
    ro.observe(box);
    resize();

    let tl: gsap.core.Timeline | null = null;
    const io = new IntersectionObserver(([e]) => {
      if (reduce) return;
      visible = e.isIntersecting;
      if (!visible) {
        cancelAnimationFrame(raf);
        raf = 0;
        return;
      }
      if (!tl) {
        start = performance.now();
        tl = gsap.timeline()
          .to(state, { line: 1, duration: 1.6, ease: 'power2.out' })
          .to(state, { gather: 1, duration: 2.2, ease: 'power2.inOut', onUpdate() { if (state.gather > 0.8) setSettled(true); } }, '+=0.35');
      }
      if (!raf) raf = requestAnimationFrame(frame);
    }, { threshold: [0, 0.25] });
    io.observe(box);
    if (reduce) setSettled(true);

    const onMove = (e: PointerEvent) => {
      const r = box.getBoundingClientRect();
      mouse.x = e.clientX - r.left; mouse.y = e.clientY - r.top;
      if (state.gather < 0.98) return;
      const near = (i: number) => Math.hypot(data[i * 7] - mouse.x, data[i * 7 + 1] - mouse.y);
      // Keep the current dot until the pointer is clearly away from it, so the label doesn't flicker between neighbours.
      if (hovered >= 0 && near(hovered) < 22) return;
      let best = -1, bestD = 16;
      for (let i = 0; i < dots.length; i++) {
        if (!dots[i].fate) continue;
        const dd = near(i);
        if (dd < bestD) { best = i; bestD = dd; }
      }
      if (best !== hovered) {
        hovered = best;
        setHover(best >= 0 ? dots[best] : null);
        if (reduce) frame(performance.now());
      }
    };
    const onLeave = () => { mouse.x = mouse.y = -1e4; hovered = -1; setHover(null); };
    box.addEventListener('pointermove', onMove);
    box.addEventListener('pointerleave', onLeave);

    return () => {
      cancelAnimationFrame(raf);
      tl?.kill();
      io.disconnect();
      ro.disconnect();
      box.removeEventListener('pointermove', onMove);
      box.removeEventListener('pointerleave', onLeave);
    };
  }, [dots]);

  const unjudged = record.launches.length - dots.filter((d) => d.fate).length;
  const day = new Date(record.checkedAt * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

  return (
    <figure className={styles.figure}>
      <div ref={wrap} className={styles.field} data-settled={settled || undefined}>
        <canvas ref={canvas} className={styles.canvas} aria-hidden />
        <span className={styles.axis} aria-hidden>
          <span>Oldest launch</span>
          <span>Newest</span>
        </span>
        <ul className={styles.labels}>
          {clusters.map((c) => (
            <li key={c.fate} style={{ left: `${c.x * 100}%`, top: `${(c.y + c.r) * 100}%` }}>
              <strong>{c.count}</strong> {c.label.toLowerCase()}
            </li>
          ))}
        </ul>
        <span ref={tip} className={styles.tip} hidden={!hover}>
          {hover ? `${hover.symbol ? `${hover.symbol}: ` : ''}${FATES.find((f) => f.fate === hover.fate)?.label.toLowerCase()}` : ''}
        </span>
      </div>
      <figcaption className={styles.caption}>
        <span>
          A real record. Each dot is one of the {record.created} tokens {record.complete ? 'launched by' : 'found in the latest transactions of'} wallet {short(record.wallet)}, the
          launcher behind the token {short(record.token)}. The {record.launches.length - unjudged} newest are coloured by what happened to them;
          the {unjudged} older ones are counted, not judged. Checked {day}.
        </span>
        <span className={styles.captionLinks}>
          <Link href={`/check/${record.token}`} className="link">Open this record</Link>
          <CoinGeckoCredit />
        </span>
      </figcaption>
    </figure>
  );
}
