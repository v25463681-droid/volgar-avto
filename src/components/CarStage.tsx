import { useEffect, useRef } from 'react';

/**
 * Hero car: an original vector illustration (side profile, facing the copy).
 * Honest mechanics: wheels are separate groups whose rotation is derived from
 * the distance travelled (θ = s / r); brake calipers stay fixed while the
 * spokes turn; braking pitches the body nose-down, then it settles.
 * Static camera; one entrance; final frame is the resting composition.
 * Reduced motion / off-screen at mount -> final frame immediately.
 *
 * This is NOT a photoreal 3D model. When the owner sets content.hero.image_url,
 * the Hero shows that photo instead (see Hero.tsx).
 */
const TIRE_R = 56;
const FRONT = { x: 205, y: 268 };
const REAR = { x: 690, y: 268 };
const PIVOT = { x: 448, y: 262 };

// Timeline (ms) — adaptable
const DELAY = 500;
const CRUISE = 480;
const BRAKE = 820;
const SETTLE = 760;
const DIST = 980; // svg units travelled (starts off-stage right)
const V = DIST / (CRUISE + BRAKE / 2); // units per ms
const PITCH_MAX = -1.5; // deg, nose down while braking

function travelled(t: number) {
  if (t <= 0) return 0;
  if (t <= CRUISE) return V * t;
  const tb = Math.min(t - CRUISE, BRAKE);
  const a = V / BRAKE;
  return V * CRUISE + V * tb - 0.5 * a * tb * tb;
}

export function CarStage({ animate = true }: { animate?: boolean }) {
  const carRef = useRef<SVGGElement>(null);
  const bodyRef = useRef<SVGGElement>(null);
  const wheelF = useRef<SVGGElement>(null);
  const wheelR = useRef<SVGGElement>(null);
  const beamRef = useRef<SVGGElement>(null);
  const shadowRef = useRef<SVGGElement>(null);
  const rootRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const apply = (offset: number, spinDeg: number, pitch: number, dip: number, beam: number) => {
      carRef.current?.setAttribute('transform', `translate(${offset.toFixed(2)} 0)`);
      shadowRef.current?.setAttribute('transform', `translate(${offset.toFixed(2)} 0)`);
      bodyRef.current?.setAttribute('transform', `translate(0 ${dip.toFixed(2)}) rotate(${pitch.toFixed(3)} ${PIVOT.x} ${PIVOT.y})`);
      wheelF.current?.setAttribute('transform', `rotate(${spinDeg.toFixed(2)})`);
      wheelR.current?.setAttribute('transform', `rotate(${spinDeg.toFixed(2)})`);
      if (beamRef.current) beamRef.current.style.opacity = beam.toFixed(3);
    };
    const finalFrame = () => apply(0, -(DIST / TIRE_R) * (180 / Math.PI), 0, 0, 0.35);

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const el = rootRef.current;
    const visibleAtMount = (() => {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.bottom > 0 && r.top < window.innerHeight;
    })();
    if (!animate || reduce || !visibleAtMount || document.hidden) { finalFrame(); return; }

    apply(DIST, 0, 0, 0, 1);
    let raf = 0;
    const t0 = performance.now() + DELAY;
    const tick = (now: number) => {
      const t = now - t0;
      if (t < 0) { raf = requestAnimationFrame(tick); return; }
      const s = travelled(t);
      const spin = -(s / TIRE_R) * (180 / Math.PI); // moving left -> counter-clockwise
      let pitch = 0, dip = 0;
      if (t > CRUISE && t <= CRUISE + BRAKE) {
        const k = Math.min(1, (t - CRUISE) / 140);
        pitch = PITCH_MAX * k; dip = 1.6 * k;
      } else if (t > CRUISE + BRAKE) {
        const u = t - CRUISE - BRAKE;
        const decay = Math.exp(-u / 190);
        pitch = PITCH_MAX * decay * Math.cos((2 * Math.PI * u) / 430);
        dip = 1.6 * decay * Math.cos((2 * Math.PI * u) / 430);
      }
      const beam = t < CRUISE + BRAKE ? 1 : Math.max(0.35, 1 - (t - CRUISE - BRAKE) / 600);
      apply(DIST - s, spin, pitch, dip, beam);
      if (t < CRUISE + BRAKE + SETTLE) raf = requestAnimationFrame(tick);
      else finalFrame();
    };
    raf = requestAnimationFrame(tick);
    const onHide = () => { if (document.hidden) { cancelAnimationFrame(raf); finalFrame(); } };
    document.addEventListener('visibilitychange', onHide);
    return () => { cancelAnimationFrame(raf); document.removeEventListener('visibilitychange', onHide); };
  }, [animate]);

  return (
    <svg ref={rootRef} viewBox="0 0 900 360" role="img" aria-label="Чёрный седан в профиль, иллюстрация" focusable="false">
      <defs>
        <linearGradient id="paint" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#4a505a" />
          <stop offset="0.16" stopColor="#1c2027" />
          <stop offset="0.42" stopColor="#0c0e12" />
          <stop offset="0.58" stopColor="#2a2f37" />
          <stop offset="0.66" stopColor="#0d0f13" />
          <stop offset="1" stopColor="#040506" />
        </linearGradient>
        <linearGradient id="paintSheen" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#fff" stopOpacity="0" />
          <stop offset="0.3" stopColor="#dfe6f0" stopOpacity="0.16" />
          <stop offset="0.55" stopColor="#fff" stopOpacity="0.02" />
          <stop offset="0.8" stopColor="#dfe6f0" stopOpacity="0.12" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="glass" x1="0" y1="0" x2="0.3" y2="1">
          <stop offset="0" stopColor="#8d9aac" />
          <stop offset="0.35" stopColor="#2c3644" />
          <stop offset="1" stopColor="#0b0e13" />
        </linearGradient>
        <radialGradient id="disc" cx="0.45" cy="0.4" r="0.7">
          <stop offset="0" stopColor="#9aa1aa" />
          <stop offset="1" stopColor="#4a4f57" />
        </radialGradient>
        <linearGradient id="spoke" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f1f3f6" />
          <stop offset="0.5" stopColor="#9ea5af" />
          <stop offset="1" stopColor="#5d636c" />
        </linearGradient>
        <radialGradient id="headGlow" cx="0" cy="0.5" r="1">
          <stop offset="0" stopColor="#eaf3ff" stopOpacity="0.9" />
          <stop offset="1" stopColor="#eaf3ff" stopOpacity="0" />
        </radialGradient>
        <filter id="soft" x="-20%" y="-200%" width="140%" height="500%"><feGaussianBlur stdDeviation="9" /></filter>
        <filter id="softer" x="-20%" y="-200%" width="140%" height="500%"><feGaussianBlur stdDeviation="3" /></filter>
      </defs>

      {/* shadows travel with the car but are not pitched */}
      <g ref={shadowRef}>
        <ellipse cx="452" cy="322" rx="420" ry="16" fill="#000" opacity="0.32" filter="url(#soft)" />
        <ellipse cx={FRONT.x} cy="323" rx="64" ry="6" fill="#000" opacity="0.55" filter="url(#softer)" />
        <ellipse cx={REAR.x} cy="323" rx="64" ry="6" fill="#000" opacity="0.55" filter="url(#softer)" />
      </g>

      <g ref={carRef}>
        {/* headlight beam (fades after stop) */}
        <g ref={beamRef} style={{ opacity: 0.35 }} aria-hidden="true">
          <path d="M70 220 L-160 180 L-160 290 Z" fill="url(#headGlow)" opacity="0.55" />
        </g>

        <g ref={bodyRef}>
          {/* body */}
          <path
            d="M64 252 C62 228 74 212 104 204 L238 184 C268 178 292 172 312 162 L392 118 C410 108 430 104 460 103 L560 103
               C600 104 628 112 652 126 L712 160 C740 166 790 170 826 178 C842 182 850 196 852 214 L854 250
               C854 268 848 280 834 284 L760 284 A72 72 0 1 0 620 284 L275 284 A72 72 0 1 0 135 284 L86 284 C72 282 64 272 64 252 Z"
            fill="url(#paint)" />
          <path d="M64 252 C62 228 74 212 104 204 L238 184 C268 178 292 172 312 162 L392 118 C410 108 430 104 460 103 L560 103
               C600 104 628 112 652 126 L712 160 C740 166 790 170 826 178 C842 182 850 196 852 214 L854 250 L64 252 Z"
            fill="url(#paintSheen)" />
          {/* shoulder highlight */}
          <path d="M108 210 L238 192 C330 182 600 176 822 186" fill="none" stroke="#e8edf5" strokeOpacity="0.32" strokeWidth="2" />
          <path d="M140 246 L812 240" fill="none" stroke="#fff" strokeOpacity="0.07" strokeWidth="10" />
          {/* glasshouse */}
          <path d="M322 164 L398 124 C414 116 432 112 458 112 L556 112 C590 113 614 120 634 131 L684 160 Z" fill="url(#glass)" />
          <path d="M498 112 L506 112 L512 162 L492 162 Z" fill="#06070a" />
          <path d="M322 164 L684 160" stroke="#0a0b0e" strokeWidth="5" />
          <path d="M330 162 L400 125" stroke="#b9c3d1" strokeOpacity="0.35" strokeWidth="2" />
          {/* door seams & handles */}
          <path d="M318 170 L322 278 M502 166 L500 280" stroke="#000" strokeOpacity="0.55" strokeWidth="1.6" fill="none" />
          <path d="M318 170 L322 278 M502 166 L500 280" stroke="#fff" strokeOpacity="0.06" strokeWidth="1" transform="translate(1.5 0)" fill="none" />
          <rect x="420" y="186" width="34" height="5" rx="2.5" fill="#9aa2ad" opacity="0.7" />
          <rect x="590" y="184" width="34" height="5" rx="2.5" fill="#9aa2ad" opacity="0.7" />
          {/* mirror */}
          <path d="M330 166 C326 156 340 150 356 152 L360 168 Z" fill="#111317" />
          {/* sill */}
          <path d="M275 284 L620 284" stroke="#2c3038" strokeWidth="3" />
          {/* headlight + DRL */}
          <path d="M70 222 C80 212 104 206 128 204 L132 214 C110 218 88 224 72 230 Z" fill="#e9f1ff" />
          <path d="M76 230 C92 224 112 219 130 216" stroke="#9fd0ff" strokeWidth="2" />
          {/* grille / lower intake */}
          <path d="M68 262 L118 262 L116 274 L74 274 Z" fill="#050608" />
          {/* taillight */}
          <path d="M826 182 C840 186 848 194 850 206 L824 202 Z" fill="#b3182b" />
          <path d="M828 190 L848 200" stroke="#ff5a6a" strokeWidth="1.5" />
          {/* wheel wells: dark cavity behind the tyres (no background showing through) */}
          <path d="M135 284 A72 72 0 1 1 275 284 L275 300 L135 300 Z" fill="#050608" />
          <path d="M620 284 A72 72 0 1 1 760 284 L760 300 L620 300 Z" fill="#050608" />
          <path d="M135 284 A72 72 0 1 1 275 284" fill="none" stroke="#3a3f47" strokeOpacity="0.6" strokeWidth="1.5" />
          <path d="M620 284 A72 72 0 1 1 760 284" fill="none" stroke="#3a3f47" strokeOpacity="0.6" strokeWidth="1.5" />
        </g>

        {/* wheels: tire, disc, FIXED caliper, ROTATING spokes */}
        {[{ c: FRONT, ref: wheelF }, { c: REAR, ref: wheelR }].map(({ c, ref }, i) => (
          <g key={i} transform={`translate(${c.x} ${c.y})`}>
            <circle r={TIRE_R} fill="#0a0b0d" />
            <circle r={TIRE_R - 5} fill="none" stroke="#1d2026" strokeWidth="2" />
            <circle r="42" fill="#16181c" />
            <circle r="33" fill="url(#disc)" />
            <circle r="12" fill="#3a3f47" />
            <path d="M-6 -36 C10 -38 26 -30 33 -18 L22 -12 C17 -20 8 -25 -4 -25 Z" fill="#7d848e" stroke="#2a2e35" strokeWidth="1" />
            <g ref={ref}>
              <circle r="41" fill="none" stroke="#c6ccd5" strokeWidth="3.5" />
              {Array.from({ length: 5 }).map((_, k) => (
                <path key={k} transform={`rotate(${k * 72})`} d="M-4 -9 L-9 -39 L9 -39 L4 -9 Z" fill="url(#spoke)" />
              ))}
              <circle r="10" fill="#c9ced6" />
              <circle r="4" fill="#3a3f47" />
            </g>
          </g>
        ))}
      </g>
    </svg>
  );
}
