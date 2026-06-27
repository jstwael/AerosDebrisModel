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

> ⚠️ **The full catalog is not committed to this repo.** `public/data/catalog.json`
> is gitignored: the development set is sourced from **Space-Track**, whose ToS
> forbids redistribution. The four named-event TLE files in `public/data/*.txt`
> are committed (CelesTrak / public).
>
> **You must provide `public/data/catalog.json` before the app shows any
> objects** — locally and for any deploy. See below.

### Generating the catalog

`scripts/fetch-catalog.js` fetches the catalog once and writes
`public/data/catalog.json`. It uses Space-Track credentials kept in a gitignored
`scripts/spacetrack.local.json` (copy `scripts/spacetrack.local.json.example`).
Run it once:

```bash
node scripts/fetch-catalog.js
```

For a **public deployment**, regenerate the catalog from the redistributable
**CelesTrak GP** set (`gp.php?GROUP=...&FORMAT=JSON`) instead of Space-Track, and
commit/upload the resulting `catalog.json` (with attribution to CelesTrak).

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

> **Deploy + data:** because `catalog.json` is gitignored, a host that builds
> from this repo produces a site with **no debris data** (the globe loads but is
> empty). To ship a working deploy, commit a redistributable CelesTrak-sourced
> `catalog.json` (or upload it to the host's `dist/data/`).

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
