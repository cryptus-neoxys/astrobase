# Astrobase Teardown — independent tribute prototype

Recreation inspired by astrobase.in (structure/taste), with original code,
copy, and CG geometry. No 1:1 assets. Not affiliated with Astrobase.

## Rules

- All Twitter/capture artifacts live in git-ignored folders only:
  `teardown-out/`, `public/films/`, `public/posters/generated/`, `captures/`.
  Never commit `*.mp4` or generated film HTML.
- One input drives each machine:
  - `machines/everest/kin.ts` — throttle `t` in [0, 1.10]
  - `machines/vehicle/mission.ts` — mission clock `t` in [0, 500]s
- Confidence badges on every gauge: confirmed / derived / est.

## Tracks (parallel, not waterfall)

- `swarm-design/` — tokens, Astro shell, chrome (TBD by swarm)
- `machines/everest/` — engine model
- `machines/vehicle/` — launcher model
- `sims/` — film harness (outputs to `teardown-out/` only)
