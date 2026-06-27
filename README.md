# Space Debris Visualizer

An animated 3D globe of the **full trackable on-orbit catalog (~31,700 objects)**
— payloads, rocket bodies, and debris — propagated in real time with SGP4, plus
an interactive **collision-risk pipeline**: spatial density, a kinetic rate
model, a geometric candidate sieve, exhaustive close-approach screening via an
analytic time filter, and an illustrative probability of collision (Pc).

> **Illustrative, not operational.** This is an educational / portfolio project.
> It performs deterministic miss-distance screening on a single public element
> set, with a *synthetic* covariance for Pc. It is **not** an operational
> conjunction-assessment tool and must not be used for collision avoidance.

![Illustrative · SGP4 · CesiumJS](https://img.shields.io/badge/illustrative-not%20operational-orange)

---

## What it does

- **Full-catalog 3D globe** — every trackable object animated on a CesiumJS
  Earth, colored by type (active / inactive payload, rocket body, debris,
  unknown), propagated with [satellite.js](https://github.com/shashwatak/satellite-js)
  SGP4 across a pool of Web Workers.
- **Named debris events** — Cosmos 1408, Fengyun-1C, Iridium 33, Cosmos 2251
  kept as a highlightable layer with per-event info cards.
- **Filters & charts** — by object type, orbit regime (LEO/MEO/GEO/HEO), and
  named events; on-demand charts (by type, regime, altitude shells, country,
  launch year).
- **Collision Risk panel** (the analytical core):
  - **Spatial density** — residence-time-weighted number density n(h) per 50 km
    shell (an eccentric object is counted in proportion to the fraction of its
    period spent in each shell).
  - **Kinetic rate** — per-shell gas-kinetic collision rate ∝ n·N·⟨σ·v_rel⟩,
    with ⟨v_rel⟩ measured from real propagated velocity vectors. Used to rank
    shells, not to predict absolute rates.
  - **Candidate sieve** — two O(1) geometric filters (perigee/apogee overlap,
    orbit-path MOID) funnel the pair space of the top shells.
  - **Close-approach detection** — a bounded adaptive-SGP4 screen, plus a
    **Deep screen** that screens the *entire* candidate pair space through a
    fused radial → MOID → **analytic node-coincidence time filter**, then a fine
    SGP4 search on the survivors. Reports the closest approaches (sortable table
    + globe hotspots) with an illustrative **Pc** per conjunction.
- **Validation harness** (`?validate`) — measures the pipeline against
  self-computed ground truth: propagation cross-check, TCA-search accuracy, and
  conjunction recall (deep screen vs. exhaustive truth).

## Tech stack

Vite + TypeScript · CesiumJS (globe) · satellite.js (SGP4) · Web Workers
(sharded propagation, geometry, and screening). No backend — a static site.

---

## Data

Orbital elements are **OMM JSON** (not TLE — the full catalog includes 6+ digit
catalog numbers that TLE can't represent), joined against the CelesTrak
**SATCAT** for object type / country / launch / operational status.

The app loads the catalog from two possible files, in order:

1. **`public/data/catalog.json`** — the full **Space-Track** set (~31.7k objects:
   payloads, rocket bodies, and all tracked debris). Committed so the deploy shows
   the complete catalog. ⚠️ **Space-Track's ToS restricts bulk redistribution** —
   if that matters for your fork, delete this file and re-add the ignore in
   `.gitignore`; the app then falls back to (2).
2. **`public/data/catalog.public.json`** — a **redistributable CelesTrak** set
   (~19k objects: active payloads incl. the mega-constellations + the four named
   debris clouds, but little general debris/rocket-body coverage, which CelesTrak
   doesn't publish for free). The app falls back to this when `catalog.json` is absent.

The four named-event TLE files in `public/data/*.txt` are committed (public).

### Generating the catalogs

```bash
# Dev set (Space-Track) -> public/data/catalog.json  (gitignored)
#   needs scripts/spacetrack.local.json (copy spacetrack.local.json.example)
node scripts/fetch-catalog.js

# Public set (CelesTrak) -> public/data/catalog.public.json  (committed)
#   no credentials; CelesTrak GP elements + SATCAT metadata, attribution required
node scripts/fetch-catalog-celestrak.js
```

---

## Run locally

```bash
npm install
node scripts/fetch-catalog.js     # writes public/data/catalog.json (needs data access)
npm run dev                       # http://localhost:5173
```

### Validate accuracy (optional)

Append `?validate` to the URL to run the in-page validation suite (propagation
cross-check, TCA accuracy, and deep-screen recall vs. exhaustive ground truth).
It takes ~100 s and prints a report overlay. `?validate-iss` does a lighter ISS
check against a live tracker.

## Build & deploy

```bash
npm run build      # tsc + vite build → dist/
npm run preview    # serve the production build locally
```

The output in `dist/` is a static site (Vite + vite-plugin-cesium copies the
Cesium assets). Deploy `dist/` to any static host (Vercel / Netlify /
GitHub Pages). On **Vercel** the framework auto-detects as Vite; the included
`vercel.json` pins the build command and output directory.

> **Deploy + data:** the full `catalog.json` (~31.7k) is committed, so a host
> building from this repo deploys a **working, fully-populated** site
> automatically. (`catalog.public.json` remains the redistributable fallback.)

## Accuracy & methodology notes

- **Propagation** is SGP4 from each object's own OMM epoch. Validated: the
  OMM/`json2satrec` path matches the independent TLE path within a few km
  (the residual is the element sets' epoch difference — SGP4/TLE is the
  data-imposed ceiling).
- **Close-approach distances** are exact to the adaptive search's refinement
  (sub-meter vs. a dense ground-truth scan). The deep screen recovers the
  large majority of true sub-5 km approaches that a naive MOID-ranked screen
  misses — measured against exhaustive ground truth in the `?validate` harness.
- **Pc is illustrative.** We have no real covariances, so each object gets a
  synthetic RIC covariance that grows with element-set age. The 2-D Foster
  small-area Pc shows *relative* risk and why a large rocket body can outrank a
  closer tiny-debris miss — it is not an operational probability.

## License / credits

Educational project. Orbital data © their providers (Space-Track / CelesTrak —
respect their terms). SGP4 via satellite.js; globe via CesiumJS.
