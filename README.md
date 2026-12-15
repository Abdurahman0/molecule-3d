# Molecule 3D — interactive atom & molecule builder

Type **or say** an element (`carbon`, `Na`, `gold`) or a compound (`water`, `H2O`, `NH3`, `benzene`, `caffeine`) and watch it get built in 3D:

- **Elements (all 118)** — the nucleus assembles proton by proton, then electrons fly into their Bohr shells. Info card: atomic number, mass, group/period, block, category, electron configuration.
- **Compounds** — atoms fly in one by one, single/double/triple bonds form, and the molecule settles into its real 3D geometry (CPK colours). Info card: VSEPR shape per centre (AXₙEₘ, hybridisation), bond angles measured from the 3D model, polarity with a dipole arrow, molar mass and a 2D Lewis structure.
- **Hand control** (webcam, MediaPipe, runs fully in the browser; the camera video is never shown): your hands appear inside the scene first-person (seen from behind, as if reaching in) as rigged 3D hands (or a neon “Hologram” skeleton). Pinch or close your fist on the model to grab it — it follows your hand's movement and rotation; two-hand pinch spread = zoom; open palm = release, hold = pause / long hold = reset. Mouse/touch orbit always works too.

## Run

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # type-check + production build → dist/
npm test         # vitest (chemistry, parsing, gestures)
```

Camera and microphone need HTTPS (or localhost).

## Data sources

- Element data: [Bowserinator/Periodic-Table-JSON](https://github.com/Bowserinator/Periodic-Table-JSON) (CC BY-SA 3.0) → `src/data/elements.json` (`scripts/build-elements.py`).
- Molecule geometry: [PubChem](https://pubchem.ncbi.nlm.nih.gov/) 3D conformers + 2D depictions (`scripts/fetch-molecules.mjs`). Unknown names/formulas are looked up live on PubChem. A few hypervalent teaching molecules without a PubChem 3D conformer (SF₆, PCl₅, XeF₄, ClF₃, SF₄, XeF₂, BeCl₂, BF₃, H₂) use ideal VSEPR directions with experimental bond lengths.
- Hand tracking: [MediaPipe Hand Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker) (Apache 2.0), self-hosted model + WASM.
- Hand models: `public/models/hands/{left,right}.glb` — “generic-hand” from [immersive-web/webxr-input-profiles](https://github.com/immersive-web/webxr-input-profiles) (`@webxr-input-profiles/assets` 1.0.20), MIT License © 2019 Amazon (copy in `public/models/hands/LICENSE-webxr-input-profiles.md`). Bones are driven from MediaPipe landmarks in `src/lib/handRig.ts`.
- Font: Noto Sans (SIL OFL).
