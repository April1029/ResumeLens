import { memo, useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { MASTER_DOC } from '../../../shared/fixtures/demo';
import { LensMark } from '../components/ui';

/**
 * Opening metaphor, played once before the landing hero:
 * a blurred resume page at readable size; the camera pans down it as a lens swoops across in arcs, pausing on phrases. Each phrase it catches
 * snaps into focus, gets a marker sweep, and *stays* sharp, leaving a trail of found evidence.
 * Then the lens settles onto the logo's lens icon (measured from `targetRef`) and the overlay fades away.
 *
 * Highlighted phrases are true facts from the sample resume. Don't use “Led a team of 4”:
 * in the demo data that's the overstated wording ResumeLens flags.
 */
// Two phrases near the top of the page, so the whole opening fits in about 1 second without the camera racing.
const TERMS = ['Python', 'GitHub Actions'];
const TERM_RE = new RegExp(`(${TERMS.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`);
const ACCENT = '#B7A3FF';
const ZOOM = 1.14;
// Timeline (ms). Total = INTRO + TERMS × (TRAVEL + DWELL) + TO_CENTER + HOLD + SETTLE + FADE = 1000.
const INTRO = 80; // page fades in, lens appears
const TRAVEL = 150; // per arc between phrases
const DWELL = 50; // the lens rests on a phrase
const TO_CENTER = 130;
const HOLD = 30;
const SETTLE = 250; // lens → logo
const FADE = 110; // overlay fade after arrival

type Pt = { x: number; y: number };
type Rect = { x: number; y: number; w: number; h: number };
type Seg =
  | { kind: 'travel'; t0: number; t1: number; a: Pt; b: Pt; c: Pt }
  | { kind: 'hold'; t0: number; t1: number; a: Pt; catchIdx?: number };
type Frame = { x: number; y: number; r: number; cam: number; lens: number; page: number; bg: number; settle: number; found: number[] };

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeSine = (t: number) => -(Math.cos(Math.PI * t) - 1) / 2;
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const bezier = (a: Pt, c: Pt, b: Pt, k: number): Pt => ({
  x: (1 - k) * (1 - k) * a.x + 2 * (1 - k) * k * c.x + k * k * b.x,
  y: (1 - k) * (1 - k) * a.y + 2 * (1 - k) * k * c.y + k * k * b.y,
});
/** Control point that bows the path sideways, alternating direction for a swooping feel. */
const arcCtrl = (a: Pt, b: Pt, side: number): Pt => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d = Math.hypot(dx, dy) || 1;
  const bow = Math.min(140, d * 0.32) * side;
  return { x: (a.x + b.x) / 2 + (-dy / d) * bow, y: (a.y + b.y) / 2 + (dx / d) * bow };
};

export function LensOpening({ targetRef, onArrive, onDone }: { targetRef: RefObject<HTMLElement>; onArrive: () => void; onDone: () => void }) {
  const pageRef = useRef<HTMLDivElement>(null);
  const blurRef = useRef<HTMLDivElement>(null);
  const [f, setF] = useState<Frame | null>(null);
  // The page stays at readable size; a camera (`cam`, px) pans it upward to follow the lens down the page.
  const [pageW] = useState(() => Math.round(Math.min(window.innerWidth * 0.92, 620)));
  const [layout, setLayout] = useState({ left: (window.innerWidth - pageW) / 2, top: window.innerHeight * 0.06 });
  const [rects, setRects] = useState<Rect[]>([]); // phrase boxes in page coords, indexed like data-hl
  const cb = useRef({ onArrive, onDone });
  cb.current = { onArrive, onDone };

  useEffect(() => {
    let raf = 0;
    let cancelled = false;
    const finish = () => {
      if (cancelled) return;
      cancelled = true;
      cancelAnimationFrame(raf);
      cb.current.onArrive();
      cb.current.onDone();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && finish();
    window.addEventListener('keydown', onKey);

    const fontsReady = document.fonts?.ready ?? Promise.resolve();
    fontsReady.then(() => {
      if (cancelled || !pageRef.current || !blurRef.current) return;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const H = pageRef.current.offsetHeight;
      const left = (vw - pageW) / 2;
      const top = H < vh * 0.88 ? (vh - H) / 2 : vh * 0.06;
      setLayout({ left, top });
      const maxCam = Math.max(0, top + H - vh * 0.94);
      const R = Math.round(Math.min(80, Math.max(44, pageW * 0.13)));

      // Measure phrases in page coordinates (layout-only, unaffected by the camera transform's current value).
      const pr = pageRef.current.getBoundingClientRect();
      const boxes: Rect[] = [];
      const targets: (Pt & { idx: number })[] = [];
      blurRef.current.querySelectorAll<HTMLElement>('[data-hl]').forEach((el) => {
        const idx = Number(el.dataset.hl);
        const b = el.getBoundingClientRect();
        const x = b.left - pr.left;
        const y = b.top - pr.top;
        boxes[idx] = { x: x - 4, y: y - 2, w: b.width + 8, h: b.height + 4 };
        targets.push({ x: x + b.width / 2, y: y + b.height / 2, idx });
      });
      targets.sort((a, b) => a.y - b.y);
      setRects(boxes);

      // Scan path in page coordinates: start → (arc, dwell) per phrase.
      const segs: Seg[] = [];
      let t = INTRO;
      let at: Pt = { x: pageW * 0.12, y: 40 };
      segs.push({ kind: 'hold', t0: 0, t1: t, a: at });
      targets.forEach((p, i) => {
        segs.push({ kind: 'travel', t0: t, t1: t + TRAVEL, a: at, b: p, c: arcCtrl(at, p, i % 2 ? 1 : -1) });
        t += TRAVEL;
        segs.push({ kind: 'hold', t0: t, t1: t + DWELL, a: p, catchIdx: p.idx });
        t += DWELL;
        at = p;
      });
      const scanEnd = t;
      const settleStart = scanEnd + TO_CENTER + HOLD;
      const arriveAt = settleStart + SETTLE;
      const caughtAt: number[] = [];
      segs.forEach((g) => g.kind === 'hold' && g.catchIdx !== undefined && (caughtAt[g.catchIdx] = g.t0));
      const center = { x: vw / 2, y: vh / 2 };
      const camFor = (p: Pt) => Math.min(maxCam, Math.max(0, top + p.y - vh * 0.45));

      let cam = camFor(segs[0].a);
      let last = performance.now();
      let exitFrom: Pt | null = null; // screen position where the scan ended
      let exitCtrl: Pt | null = null;
      let end: (Pt & { r: number }) | null = null;
      let arrived = false;
      const t0 = last;

      const tick = (now: number) => {
        if (cancelled) return;
        const el = now - t0;
        const dt = now - last;
        last = now;
        let screen: Pt;
        let r = R;
        if (el < scanEnd) {
          const g = segs.find((x) => el < x.t1) ?? segs[segs.length - 1];
          const k = clamp01((el - g.t0) / (g.t1 - g.t0));
          let p: Pt;
          if (g.kind === 'travel') p = bezier(g.a, g.c, g.b, easeSine(k));
          else {
            p = g.a;
            // A small "breath" when the lens catches a phrase.
            if (g.catchIdx !== undefined) r = R * (1 + 0.08 * Math.sin(Math.PI * k));
          }
          // Camera eases toward keeping the lens a little above the middle of the screen.
          cam += (camFor(p) - cam) * (1 - Math.exp(-dt / 200));
          screen = { x: left + p.x, y: top + p.y - cam };
        } else if (el < settleStart) {
          if (!exitFrom) {
            const lastP = targets.length ? targets[targets.length - 1] : segs[0].a;
            exitFrom = { x: left + lastP.x, y: top + lastP.y - cam };
            exitCtrl = arcCtrl(exitFrom, center, 1);
          }
          const k = easeSine(clamp01((el - scanEnd) / TO_CENTER));
          screen = bezier(exitFrom, exitCtrl!, center, k);
        } else {
          if (!end) {
            // Measure the logo icon as late as possible so layout is final.
            const tb = targetRef.current?.getBoundingClientRect();
            end = tb ? { x: tb.left + tb.width / 2, y: tb.top + tb.height / 2, r: tb.width / 2 } : { x: vw / 2, y: 60, r: 20 };
          }
          const k = easeInOut(clamp01((el - settleStart) / SETTLE));
          screen = { x: center.x + (end.x - center.x) * k, y: center.y + (end.y - center.y) * k };
          r = R + (end.r - R) * k;
        }
        const settle = clamp01((el - settleStart) / SETTLE);
        if (!arrived && settle > 0.55) {
          arrived = true;
          cb.current.onArrive();
        }
        setF({
          x: screen.x,
          y: screen.y,
          r,
          cam,
          lens: clamp01((el - 120) / 260),
          page: Math.min(clamp01(el / 350), 1 - clamp01(settle * 1.6)),
          bg: 1 - clamp01((el - settleStart - SETTLE * 0.5) / (SETTLE * 0.5 + FADE)),
          settle: easeInOut(settle),
          // Each phrase starts resolving just before the lens arrives on it.
          found: caughtAt.map((c) => (c === undefined ? 0 : easeInOut(clamp01((el - c + 120) / 320)))),
        });
        if (el >= arriveAt + FADE) {
          finish();
          return;
        }
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKey);
    };
  }, [targetRef, pageW]);

  // Lens center in page coordinates.
  const cam = f?.cam ?? 0;
  const cx = f ? f.x - layout.left : -999;
  const cy = f ? f.y - layout.top + cam : -999;
  const found = f?.found ?? [];
  // Marker progress per phrase, inherited by both sharp layers via CSS variables.
  const vars = Object.fromEntries(TERMS.map((_, i) => [`--hl${i}`, String(found[i] ?? 0)])) as CSSProperties;
  // Found phrases stay sharp: a mask with one box per phrase, opacity = how resolved it is.
  const shown = rects.map((b, i) => ({ b, a: found[i] ?? 0 })).filter((x) => x.b && x.a > 0);
  const maskImage = shown.map(({ a }) => `linear-gradient(rgba(0,0,0,${a}),rgba(0,0,0,${a}))`).join(',');
  const maskSize = shown.map(({ b }) => `${b.w}px ${b.h}px`).join(',');
  const maskPosition = shown.map(({ b }) => `${b.x}px ${b.y}px`).join(',');
  const foundMask: CSSProperties = shown.length
    ? { maskImage, maskSize, maskPosition, maskRepeat: 'no-repeat', WebkitMaskImage: maskImage, WebkitMaskSize: maskSize, WebkitMaskPosition: maskPosition, WebkitMaskRepeat: 'no-repeat' }
    : { opacity: 0 };
  const settle = f?.settle ?? 0;

  return (
    <div className="fixed inset-0 z-50 overflow-hidden" role="presentation">
      <div
        className="absolute inset-0 bg-cream"
        style={{
          opacity: f?.bg ?? 1,
          backgroundImage: 'radial-gradient(rgba(30, 27, 43, 0.06) 1px, transparent 1px)',
          backgroundSize: '20px 20px',
        }}
      />
      <div aria-hidden className="absolute inset-0" style={{ opacity: f?.page ?? 0, transform: `scale(${1 - 0.05 * settle})` }}>
        <div
          ref={pageRef}
          className="absolute overflow-hidden bg-white shadow-[0_10px_40px_rgba(30,27,43,0.12)]"
          style={{ left: layout.left, top: layout.top, width: pageW, borderRadius: 4, transform: `translateY(${-cam}px)`, ...vars }}
        >
          <div ref={blurRef} style={{ filter: `blur(${4.5 + 3 * settle}px)`, opacity: 0.75 }}>
            <ResumeText sharp={false} />
          </div>
          {/* Phrases already found: sharp, unmagnified, in place. */}
          <div className="absolute inset-0 bg-white" style={foundMask}>
            <ResumeText sharp />
          </div>
          {/* What's under the lens right now: sharp and magnified. */}
          <div
            className="absolute inset-0 bg-white"
            style={{
              clipPath: `circle(${f ? f.r / ZOOM : 0}px at ${cx}px ${cy}px)`,
              transform: `scale(${ZOOM})`,
              transformOrigin: `${cx}px ${cy}px`,
            }}
          >
            <ResumeText sharp />
          </div>
        </div>
      </div>

      {f && (
        <LensMark
          size={f.r * 2}
          handle={settle}
          fill={settle}
          className="pointer-events-none fixed"
          style={{ left: f.x - f.r, top: f.y - f.r, opacity: f.lens, filter: `drop-shadow(0 8px 16px rgba(30,27,43,${0.2 * (1 - settle)}))` }}
        />
      )}

      <button
        className="absolute bottom-5 right-5 rounded-md bg-cream/80 px-2 py-1 text-xs font-bold text-slate-500 underline decoration-2 underline-offset-2 hover:text-accent-strong"
        style={{ opacity: f ? Math.min(f.page, 1) : 0 }}
        onClick={() => {
          cb.current.onArrive();
          cb.current.onDone();
        }}
      >
        Skip intro
      </button>
    </div>
  );
}

const ResumeText = memo(function ResumeText({ sharp }: { sharp: boolean }) {
  let n = 0;
  const seen = new Set<string>();
  const mark = (text: string) =>
    text.split(TERM_RE).map((part, i) => {
      if (!TERMS.includes(part) || seen.has(part)) return part;
      seen.add(part);
      const idx = n++;
      return (
        <mark
          key={i}
          data-hl={idx}
          className="whitespace-nowrap rounded-sm bg-transparent px-0.5 text-inherit"
          style={
            sharp
              ? {
                  color: '#1E1B2B',
                  backgroundImage: `linear-gradient(${ACCENT},${ACCENT})`,
                  backgroundRepeat: 'no-repeat',
                  backgroundSize: `calc(var(--hl${idx}, 0) * 100%) 100%`,
                }
              : undefined
          }
        >
          {part}
        </mark>
      );
    });

  return (
    <div className="px-6 py-7 font-serif text-[12px] leading-relaxed text-slate-800 sm:px-10 sm:py-9 sm:text-[13px]">
      <div className="text-center">
        <div className="text-xl font-bold text-ink">{MASTER_DOC.name}</div>
        <div className="mt-0.5 text-[11px] text-slate-500">{MASTER_DOC.contact}</div>
      </div>
      {MASTER_DOC.sections.map((s) => (
        <section key={s.id} className="mt-4">
          <div className="border-b border-slate-300 pb-0.5 text-[11px] font-bold uppercase tracking-wider text-ink">{s.title}</div>
          {s.entries.map((e) => (
            <div key={e.id} className="mt-2">
              {e.title && (
                <div className="flex justify-between gap-3">
                  <span className="font-bold text-ink">{e.title}</span>
                  {e.meta && <span className="shrink-0 text-slate-500">{e.meta}</span>}
                </div>
              )}
              <ul className="mt-0.5 list-disc pl-5">
                {e.bullets.map((b) => (
                  <li key={b.id}>{mark(b.text)}</li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
});
