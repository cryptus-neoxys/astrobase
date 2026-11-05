// sims/lib/film.ts — shared film-harness contract for both island entries.
//
// A film main.ts calls `bootFilm()` once and receives a runtime object; the
// film provides its own PURE beat renderer `render(t)` where t is the machine
// domain (everest [0,1.10], vehicle [0,500]s). Everything visible must derive
// from that t (plus unit geometry) — no clock reads, no Math.random, no fetch.
//
// Contract with sims/build.mjs + sims/capture.mjs:
//   * frame-0 = thumbnail rule: keyframe[0] (t:0, poster:true) is rendered
//     SYNCHRONOUSLY at boot, before any RAF; window.__SIM_READY__ flips true.
//   * window.SIM = { render(sec), freeze(), isFrozen, posterSec, info }.
//     render() takes FILM seconds and maps them through timeline keyframes.
//   * autoplay RAF loop is skipped when location.hash contains "freeze"
//     (capture sets this); SIM.freeze() can also stop it at any time.

/** Piecewise-linear sample of the timeline: seconds -> machine simT + beat context. */
export interface TimelineSample {
  simT: number;
  chapter: string;
  chapterIndex: number;
  label: string;
}

export type BeatRenderer = (simT: number) => void;

export interface Timeline {
  film: string;
  fps: number;
  seconds: number;
  keyframes: Array<{
    t: number;
    simT: number;
    label: string;
    poster?: boolean;
    chapter: string;
  }>;
}

const CHAPTERS = (tl: Timeline): string[] => {
  const out: string[] = [];
  for (const kf of tl.keyframes) if (!out.includes(kf.chapter)) out.push(kf.chapter);
  return out;
};

/** Pure seconds -> simT mapping through the keyframe spine. */
export function sampleTimeline(tl: Timeline, sec: number): TimelineSample {
  const kfs = tl.keyframes;
  const s = Math.min(Math.max(sec, kfs[0].t), kfs[kfs.length - 1].t);
  let i = 0;
  while (i < kfs.length - 2 && kfs[i + 1].t <= s) i++;
  const a = kfs[i];
  const b = kfs[i + 1];
  const u = b.t === a.t ? 0 : (s - a.t) / (b.t - a.t);
  // chapter holds at the LAST keyframe whose chapter was active when crossing
  // the chapter boundary — keyframes always open a chapter, so `b` owns it.
  const chapters = CHAPTERS(tl);
  return {
    simT: a.simT + (b.simT - a.simT) * u,
    chapter: b.chapter,
    chapterIndex: Math.max(chapters.indexOf(b.chapter), 0),
    label: u < 0.5 ? a.label : b.label,
  };
}

/** Consumer-agnostic DOM HUD scaffold (title card + readout chips grid). */
export function mountHud(root: HTMLElement, filmLabel: string) {
  const wrap = document.createElement('div');
  wrap.id = 'hud';
  wrap.style.cssText = `position:fixed;inset:0;pointer-events:none;color:#cfe1ff;
    font-size:12px;line-height:1.35;text-shadow:0 1px 6px rgba(4,8,18,.9);
    display:flex;flex-direction:column;justify-content:space-between;padding:18px 22px;`;
  const title = document.createElement('div');
  title.style.cssText = 'display:flex;gap:10px;align-items:baseline;letter-spacing:.14em;';
  const chipGrid = document.createElement('div');
  chipGrid.style.cssText =
    'display:grid;grid-auto-flow:column;gap:18px;align-self:center;justify-items:start;';
  const legendLine = document.createElement('div');
  legendLine.style.cssText = 'opacity:.55;letter-spacing:.1em;';
  wrap.append(title, chipGrid, legendLine);
  root.appendChild(wrap);

  const legend = (axis: string) => {
    legendLine.textContent = `BADGES  [SRC] source   [DER] derived   [EST] analyst estimate   [INV] invariant   ·   ${axis}`;
  };

  const chips = new Map<string, { set(text: string): void; kill(): void }>();
  const chip = (key: string, badge: string): { set: (t: string) => void; kill: () => void } => {
    const box = document.createElement('span');
    box.style.cssText = 'font-variant-numeric:tabular-nums;white-space:nowrap;';
    const tag = document.createElement('b');
    tag.style.cssText = 'opacity:.8;font-weight:600;margin-right:6px;';
    tag.textContent = `[${badge}]`;
    const val = document.createElement('span');
    box.append(tag, val);
    chipGrid.appendChild(box);
    chips.set(key, {
      set: (t: string) => {
        val.textContent = t;
      },
      kill: () => {
        box.remove();
        chips.delete(key);
      },
    });
    return chips.get(key)!;
  };

  return {
    setTitle(parts: string) {
      title.textContent = parts;
      title.setAttribute('data-slate', filmLabel);
    },
    chip,
    legend,
    grid: chipGrid,
  };
}

/** Install window.SIM + boot poster + optional RAF autoplay. */
export function installSIM(tl: Timeline, renderBeat: BeatRenderer) {
  const poster = tl.keyframes[0];
  const chapters = CHAPTERS(tl);
  let frozen = false;
  let lastSec = poster.t;
  let raf = 0;

  const renderSec = (sec: number) => {
    lastSec = sec;
    renderBeat(sampleTimeline(tl, sec).simT);
  };

  // frame-0 = thumbnail rule: poster beat painted synchronously at boot.
  renderSec(poster.t);
  (window as any).__SIM_READY__ = true;

  const start = () => {
    if (frozen || location.hash.includes('freeze')) return;
    const t0 = performance.now();
    const tick = (now: number) => {
      if (frozen) return;
      const sec = Math.min(((now - t0) / 1000) % tl.seconds, tl.seconds);
      renderSec(sec);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  };

  (window as any).SIM = {
    info: { film: tl.film, seconds: tl.seconds, fps: tl.fps, chapters, posterSec: poster.t },
    posterSec: poster.t,
    get lastSec() {
      return lastSec;
    },
    get isFrozen() {
      return frozen;
    },
    freeze() {
      frozen = true;
      cancelAnimationFrame(raf);
      return lastSec;
    },
    render(sec: number) {
      // capture drives frames manually; resolve after paint is fully submitted
      return new Promise<void>((res) => {
        requestAnimationFrame(() => {
          renderSec(sec);
          res();
        });
      });
    },
  };

  start();
}
