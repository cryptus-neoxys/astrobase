# Facilities — chapter scroll outline on the u_F axis

_Backlog factor of record for the design shell's facilities scroll (Troop C A/B
streams). Outline only — no code lives here; bindings happen in the design
shell (owned by SWARM-1) against the machine single-sources._

## 0. Definitions

- **u_F** — film-clock fraction `u_F = filmSeconds / totalSeconds ∈ [0, 1]`.
  Every facility segment is filed against u_F so **either film can be swapped
  under the same scroll layout** and cross-fades line up.
- **A stream** — EVEREST engine facilities (`machines/everest/kin.ts`).
  Machine axis: throttle `t ∈ [0, 1.10]`; bands PARK / OPENUP / TOUR / SEAL /
  BURN / OVERDRIVE; explode offset is `explodeOf(t)` (never a second input).
- **B stream** — vehicle facilities (`machines/vehicle/mission.ts`).
  Machine axis: mission clock `t ∈ [0, 500]s`, `u = t/500`; events LIFTOFF →
  SECO from the notional F-9 ladder.
- Total film seconds on record: **EVEREST 66 s**, **VEHICLE 82 s** (60 fps).

## 1. Facilities slate (u_F map)

### A stream — engine facilities (film: everest-film)

| u_F range | Facility chapter | Machine band | Beats (timeline label → simT) | Camera / scroll intent |
| --- | --- | --- | --- | --- |
| 0.000 – 0.212 | **POWERHEAD** cold-review | PARK t<0.1 → OPENUP 0.1–0.25 | poster-park 0.00 · gantry-clear 0.10 · valve-crack 0.18 · openup-exploded 0.25 | Pad hero → slow dolly; gantry landmark holds the frame; nothing burns yet |
| 0.212 – 0.515 | **PREBURNERS** exploded tour | TOUR 0.25–0.45 → SEAL 0.45–0.50 | preburner-tour-a 0.35 · tour-b 0.43 · seal-purge 0.47 · seal-closed 0.50 | Explode tour through pump/preburner spread (`explodeOf`=1), then SEAL re-seat (explode → 0) |
| 0.515 – 0.818 | **CHAMBER** throttle-up | BURN 0.50–1.00 (T_RATED_MAX) | ignition-spark 0.56 · chamber-press 0.66 · mainstage 0.82 · rated-max 1.00 | Ignition bloom; thrust/Pc/pump gauges ramp; camera backs off to wide |
| 0.818 – 1.000 | **NOZZLE** overdrive | OVERDRIVE 1.00–1.10 | overdrive-sheath 1.06 · overdrive-limit 1.10 | Plume sheath bloom (overdrive fraction `f(t)`); slate frame |

### B stream — vehicle facilities (film: vehicle-film)

| u_F range | Facility chapter | Machine events | Beats (label → simT s) | Camera / scroll intent |
| --- | --- | --- | --- | --- |
| 0.000 – 0.366 | **STACK** power-on | LIFTOFF (<70) · MAXQ (<150) · MECO (<158) | poster-pad 0 · liftoff-clear 27 · gimbal-maxq 84 · burndown 137 · meco 158 | Pad tower dolly, max-Q close, burndown wide; engines 4 → plume scale f(t) |
| 0.366 – 0.634 | **SEP** departure + flip | SEP (<210) · FAIRING (<260) · BOOSTBACK (<280) | sep-ring 179 · fairing-jettison 213 · boostback-start 246 · boostback-end 280 | Upper departs on its own ladder; fairing halves part; booster flip begins |
| 0.634 – 1.000 | **RECOVERY** return | APOGEE (<370) · ENTRY (<450) · LANDING (<495) · TOUCHDOWN (≤500) | booster-apogee 324 · coast-om 364 · entry-burn 406 · landing-burn 485 · touchdown-slate 500 | Booster ballistics ladder; legs deploy from the machine clock; slate at touchdown |

Lower half of A/B u_F should stay roughly aligned when both films sit in one
layout (engine CHAMBER cycles while vehicle RECOVERY returns) — deliberate:
the "hot hardware" halves of both A/B streams share the same scroll half.

## 2. Scroll contract (shell-side, not film-side)

1. **One input per facility** — the scroll maps to `filmSeconds` and nothing
   else; every visible number is a function of the machine `t` delivered by
   the timeline mapping. Two-input UIs (throttle + scrub) are banned.
2. **Posting rules** — segments pin at chapter boundaries (the table above),
   step between beats ~0.05 s of film per scroll tick until the next frame,
   and cross-fade only where both streams' chapters share u_F edges.
3. **Gauge chips** mount from `mountHud()` copy props; badges carry the
   confidence tier exactly as tagged in the machine sources: THRUST/Pc/PUMP —
   `[EST]`, OX pump speed `[INV]`, EXPLODE/EVENT/props `[DER]`.
4. **Frame-0 rule** — before hydration and between captures, the poster beat
   (timeline keyframe[0], `poster: true`, u_F = 0) is the static thumbnail;
   SSR shell renders the title + `t=0` gauges only (text, no canvas).

## 3. Data etiquette

- No artifacts in this doc get built: outputs stay in `teardown-out/`
  (`*.mp4`, film HTMLs, stills, posters under `public/posters/generated/`).
- `scripts/no-artifacts-committed.sh` is the CI gate for the whole slate;
  the .gitignore film-slate block must not be trimmed.
- Ownership: `sims/*`, `scripts/*`, `public/posters/*source*`, `docs/*`
  (this file). Design shell, `machines/*`, `src/client/*` are untouched.
