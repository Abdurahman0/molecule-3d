# Molecule 3D

Showcase web app: type/speak an element or compound → animated 3D build (Bohr atom or VSEPR molecule) + info card; webcam hand-gesture control. No backend.

## Stack
Vite 8 + React 19 + TypeScript 7, three.js via @react-three/fiber + drei + postprocessing, @mediapipe/tasks-vision (HandLandmarker), Web Speech API. Tests: vitest. Lint: oxlint.

## Commands
- `npm run dev` / `npm run build` (tsc + vite; `prebuild`/`predev` copy MediaPipe WASM into `public/mediapipe/`, git-ignored) / `npm test` / `npm run lint`
- `npm run data:molecules` — re-fetch curated molecules from PubChem → `src/data/molecules.json`
- `python3 scripts/build-elements.py <PeriodicTableJSON.json>` → `src/data/elements.json`

## Structure
- `src/lib/chem.ts` — formula parsing, Hill formula, lone pairs, VSEPR per centre, angles, dipole (bond-EN vector sum), principal-axes centring, SDF parser
- `src/lib/resolve.ts` — query → element / curated molecule / PubChem (name, then formula); spoken-formula normalisation
- `src/lib/hands.ts` — hidden-webcam MediaPipe loop → one-euro-smoothed landmarks in `src/lib/handStore.ts` (also gesture classifier, bones). No camera video is ever shown.
- `src/components/VirtualHands.tsx` — 3D hands from landmarks, FIRST-PERSON (x mirrored + depth flipped = user's own hand seen from behind; right hand on the right; bigger palm in the image = deeper into the scene), style `realistic` (default, `RealisticHands.tsx`: skinned WebXR generic-hand GLB, MIT, posed by `src/lib/handRig.ts`; left/right model = user's real hand = opposite of the raw MediaPipe label, sticky per hand) or `hologram` (neon joints/bones); choice in localStorage `m3d-hand-style`. Interaction: pinch/fist on model = grab (move+rotate with hand), two-hand pinch = zoom, open palm = release / hold 1 s pause / 2.5 s reset; writes `view` (`src/lib/view.ts`), highlight via `modelInfo`
- Physical interaction (VirtualHands): per-fingertip screen-space contact against atom colliders (`modelInfo.colliders`, registered by `MoleculeBuild`/`AtomBuild`); grip = any two fingertips (`src/lib/grip.ts`: thumb+any finger, converging neighbour "scissor" pair, or whole-hand grasp; hysteresis + release grace frames) → grab / carry / put down / throw (momentum) / hand-off / two-hand steering wheel + scale; second hand pinching one atom while the other holds = bond stretch; open fingertip swipe = spin, fast touch = poke (atom springs) + push; pinch or point at an atom = tooltip; tap the floor grid = reset; clap = rebuild. Custom physics in `src/lib/physics.ts` (MolBody inertia, AtomSprings, velocity trackers); settings: sound (`m3d-sound`, `src/lib/sfx.ts` WebAudio) and float-back (`m3d-float`).
- Hands always on top: an invisible mesh at renderOrder 999 clears depth (`onBeforeRender`), hands render at 1000.
- Test hook: `window.__m3d = { hands, view, modelInfo, scene, camera, gl, THREE, rigs, slots }`; set `hands.frozen = true` and assign `hands.hands` to inject synthetic landmarks
- `src/components/` — `Scene` (canvas, lights, bloom, shared clock), `AtomBuild`, `MoleculeBuild`, `InfoCard`, `Lewis` (SVG), `HandTracker` (lazy, renders nothing), `VirtualHands`, `HelpOverlay`
- `public/models/hand_landmarker.task` — self-hosted model; `public/fonts/` — Noto Sans for 3D labels (no CDN at runtime except PubChem)

## Gotchas
- Don't enable MSAA on the EffectComposer (`multisampling`): it intermittently rendered an all-black frame during hand grabs (Mesa + SwiftShader). SMAA is used instead. `?nofx` disables post-processing.
- handRig: fingers use the knuckle line as the frame reference (a curled finger is parallel to the palm normal → NaN otherwise); `src/lib/__tests__/handRig.test.ts` covers poses.

## Conventions
- All chemistry values come from data files or PubChem; geometry facts (shape, angles, polarity) are computed from coordinates, not hard-coded. Only exception: VSEPR-generated molecules in `fetch-molecules.mjs` (GEN list) for species PubChem has no 3D conformer for.
- English UI. Dark glass style in `src/App.css`; mobile breakpoint 760px (info card becomes bottom sheet).
- `#q=<query>` in the URL selects the subject (shareable links).

## Deploy
GitHub `Abdurahman0/molecule-3d` (public) → Vercel project `molecule-3d` (scope abdurahmanrahmanbekov-3375's projects); GitHub connected: push to `main` auto-deploys production → https://molecule-3d-builder.vercel.app (also molecule-3d-puce.vercel.app).
