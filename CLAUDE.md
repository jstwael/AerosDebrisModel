# CLAUDE.md — Space Debris Visualizer

## What we're building
An animated 3D globe showing major space-debris clouds orbiting Earth, plus a
2D altitude-density panel that highlights the most congested orbital shell.
This is an **educational / portfolio project**, not an operational tracking
tool. Favor "finishable and impressive" over "maximally accurate."

## Hard scope (do not expand without being asked)
> **Scope expanded 2026-06-24 (after Phase 8):** the project now visualizes the
> **full trackable catalog (~28k objects)**, not just the four clouds. The
> original four-cloud MVP (Phases 1–7) is complete and stays as a highlighted
> layer. The expansion is broken into Phases 8.1–8.5 (see build order).

**In scope:**
- The **full trackable on-orbit catalog** (~28k objects: payloads, rocket
  bodies, debris), animated on the 3D globe, **colored by object type**.
- The **four named debris events** (Cosmos 1408, Fengyun-1C, Iridium 33,
  Cosmos 2251) kept as a **highlighted layer** with per-event info cards and a
  highlight toggle.
- The ISS (catalog 25544) as a single recognizable reference object.
- A **filter system**: by object type (payload / rocket body / debris), orbit
  regime (LEO/MEO/GEO/HEO), and the named events.
- **On-demand charts**: panels hidden by default, revealed via toolbar buttons.
  Several graphs (altitude histogram + by-type / by-regime / others).
- A **clean, minimal UI**: unobstructed globe by default; panels open on click.

**Explicitly OUT of scope (do not build these):**
- Pairwise conjunction / close-approach screening (O(n²), too fiddly for the timeline).
- A backend, database, or scheduled data refresh. Data is fetched once into static files.
- 2D ground-track maps. Charts are the only 2D views.
- User accounts, settings persistence, or any auth.

## Tech stack (keep it boring on purpose)
- **Vite** + **plain TypeScript** (no React — fewer moving parts).
- **CesiumJS** for the 3D globe (it provides Earth, lighting, and a built-in time clock).
- **satellite.js** for SGP4 orbit propagation.
- Propagation runs in a **Web Worker** to keep the UI smooth.
- Deployed as a **static site** (Netlify / Vercel / GitHub Pages).

## Data source
CelesTrak GP query API. Fetch **once** with a small script, save the result as
static files in the repo. Do NOT fetch from the browser on page load, and do NOT
poll repeatedly — respect CelesTrak's bandwidth.

**Full catalog → OMM/JSON, not TLE.** For the four-cloud MVP we used TLE
(`twoline2satrec`). The full catalog includes objects with 6+ digit catalog
numbers, which **cannot be represented in TLE** — and CelesTrak retires 5-digit
TLE catalog numbers ~2026-07-20 anyway. So the full-catalog pipeline (Phase 8.1)
uses **OMM JSON** via satellite.js's `json2satrec(omm)`. Endpoint:
```
https://celestrak.org/NORAD/elements/gp.php?GROUP=<group>&FORMAT=JSON
```
Fetch the largest free set available (the original four debris groups + the
broad active/debris/rocket-body groups needed to approximate the full catalog).
If a query returns `No GP data found`, the group slug is wrong — check the
current names at https://celestrak.org/NORAD/elements/ before changing code.

**Object classification → SATCAT.** OMM does not carry object type / country /
launch date. Fetch the CelesTrak **SATCAT** (`satcat.csv` or SATCAT API) and
join on `NORAD_CAT_ID` to classify each object (PAYLOAD / ROCKET BODY / DEBRIS /
UNKNOWN) and derive country + launch year for the charts. Name heuristics
(`DEB` → debris, `R/B` → rocket body) are a fallback only.

The original four-cloud TLE files in `public/data/*.txt` remain for the
highlighted named-event layer.

## Propagation pipeline (the correctness-critical part)
For each object, per animation tick:
1. `satrec = satellite.twoline2satrec(line1, line2)`
2. `const pv = satellite.propagate(satrec, date)`  → position is in TEME/ECI (km)
3. `const gmst = satellite.gstime(date)`
4. `const geo = satellite.eciToGeodetic(pv.position, gmst)` → `{ longitude, latitude, height }` (radians, km)
5. Render in Cesium: `Cesium.Cartesian3.fromRadians(geo.longitude, geo.latitude, geo.height * 1000)`

This geodetic→`fromRadians` route avoids manual TEME→ECEF math and is the
reliable path. **Do not skip the GMST step** — without it, everything renders in
plausible-but-wrong positions, which is hard to notice by eye.

### Mandatory validation
Before trusting any positions, propagate the ISS (25544) to "now", convert to
lat/lon, and compare against a live online ISS tracker. It should match within
a fraction of a degree. Write this as a small check and confirm it passes before
moving on. If it's off, the bug is almost always the GMST/frame conversion.

## Performance rules
- Render objects with Cesium's **`PointPrimitiveCollection`**, not one entity per object.
  Group points into a few collections (by object type) so a type toggle is one
  `collection.show`, and color is set per collection.
- Run propagation in **Web Workers**; for the full catalog **shard across N
  workers** (parallel slices) and post transferable `Float64Array`s back.
- **Decouple propagation from render**: cap propagation rate (~25 Hz), skip
  while paused, render at 60 fps regardless. (Established in Phase 8.)
- Baseline: ~21 ms/tick for 2,615 objects single-worker. Full catalog (~28k,
  ~11×) needs multi-worker + possibly LOD/decimation when zoomed out.

## Build order (current phase tracked here)
**Four-cloud MVP (complete):**
1. Scaffold Vite + Cesium; render a static Earth. Git init.
2. Fetch + save Cosmos 1408 TLE data as a static file; parse it.
3. SGP4 in a Web Worker; render Cosmos 1408 as static points; **validate ISS**.
4. Add the other three clouds + ISS, color-coded with a legend.  ← snapshot MVP
5. Wire up Cesium's clock so orbits animate.  ← key milestone
6. Altitude-histogram panel + "most congested shell" callout (expect ~700–1000 km).
7. UI polish: info card per debris event, layer toggles, styling.
8. Performance pass: decouple propagation from render, skip-while-paused. ✓

**Full-catalog expansion (current work):**
- **8.1 — Full-catalog data pipeline.** Fetch the full catalog as OMM **JSON**
  + the SATCAT (type/country/launch). Parse via `json2satrec`. Build per-object
  metadata (type, regime, country, launch year). Keep the four named events
  flagged. Validate ISS still passes through the JSON path.
- **8.2 — Render & animate at scale (multi-worker).** Shard propagation across
  N workers; group points into per-type collections; optimize `applyPositions`;
  profile to a smooth target; add LOD/decimation if needed.
- **8.3 — Filter system.** Filter by object type, orbit regime, and named
  events; color by type; live counts; wire to point visibility.
- **8.4 — UI/UX redesign (minimal, panels on demand).** Clean toolbar/dock;
  all panels (legend, filters, charts, info) hidden by default and toggled
  open; cohesive styling; responsive; unobstructed globe by default.
- **8.5 — Charts dashboard (on demand).** A charts drawer with multiple graphs
  (altitude histogram, by type, by regime, by country, by launch year), hidden
  until opened. Lightweight SVG/HTML.

**Ship:**
9. Deploy as a static site + write README (data source, OMM/SGP4 caveat,
   "illustrative not operational" disclaimer).

> **Current phase: 11 — Accuracy (roadmap; 11.1–11.2 + 11.4–11.5 + 11.6-recall
> complete).** A phased effort to move the model from "illustrative" to
> "physically rigorous + validated." Order: 11.1 validation baseline ✓ · 11.2
> residence-time spatial density ✓ · 11.3 Kessler flux rate + SATCAT RCS sizes
> (RCS part needs a re-fetch; deferred) · 11.4 exhaustive conjunction screening ✓
> · 11.5 probability of collision ✓ · 11.6 final re-validation (deep-screen
> end-to-end recall ✓; SOCRATES external benchmark needs a fetch, deferred).
>
> **Deep-screen end-to-end re-validation (11.6):** the `?validate` harness now,
> after the time-filter prototype, runs the **actual deployed deep screen**
> (`runDeepScreen` over all ~11.8k candidates) and measures its recall against
> the same exhaustive ground truth. Headline before/after: the deep screen
> recovers **~56% of true <5 km approaches in ~49 s vs the deployed MOID cap's
> ~0%** (gate 20 s; a 30 s gate would reach the filter's ~84% ceiling but ~triples
> survivors/runtime, so it isn't the default — see `DEFAULT_GATE_S`). Total
> validation ~100 s. `ValidationReport` gained a `deepScreen` section.
>
> **Probability of collision (11.5):** new `src/pc.ts` — `collisionProbability`
> turns each deep-screen conjunction into an operational-style **Pc** via the
> standard 2-D **Foster small-area approximation**: combine both objects'
> position covariances at TCA, project into the encounter plane (⊥ relative
> velocity), `Pc ≈ HBR²/(2√|C₂|)·exp(−½ μᵀC₂⁻¹μ)` (valid since HBR≪σ). Covariance
> is **synthetic**: per-object RIC 1σ with in-track dominant and growing with the
> element set's **age** (`ricSigmaForAge`; radial 0.2 / in-track 1+age km capped
> at 10 d / cross 0.5 km) — clearly labelled illustrative, not operational. HBR =
> sum of `NOMINAL_RADIUS_KM` (moved to `catalog.ts`, shared with the 10.2 kinetic
> model). The deep worker computes pos+vel at TCA + element age (from OMM EPOCH)
> and emits `pc` per record (radii passed in `init`); `Approach` gained optional
> `pc`; `buildConjReport` adds a sortable **Pc column** + a "highest collision
> probability" line. Demonstrates Pc's point: the **riskiest by Pc** (e.g. an
> SL-3 R/B vs Starlink at ~830 m, Pc≈1.4e-5) is *not* the closest by miss — a
> rocket body's larger HBR outranks a 0 m tiny-debris near-miss. (Only the deep
> screen computes Pc; the bounded 10.4 screen is unchanged.)
>
> **Exhaustive deep screen (11.4 scaled):** new `deepscreen.worker.ts` +
> `deepscreen.ts`, plus a **"Deep screen — all pairs"** button in the Risk panel
> (dynamic import). Each worker holds the full candidate set (geometry + phasing
> + satrecs at t0) and screens the **whole** pair space through fused O(1)
> filters — radial → MOID(≤8 km) → node-coincidence time(≤20 s gate) — then a
> bounded fine SGP4 search (golden-refined) only on survivors, seeded at the
> predicted coincidence time (±45 s). **No MOID cap**, so it recovers the
> approaches the deployed bounded screen drops. **Measured end-to-end: 69.3M
> candidate pairs → 525,078 survivors (0.76%, matching the validation's ~0.7%
> prediction) → 2,419 approaches <5 km (186 <1 km) in 31 s** — vs the bounded
> screen's ~2 <5 km. Reuses `buildConjReport`; `assembleConjResult` extracted
> from `runConjunctions` (records→sorted report) and shared. Pure geometry moved
> to **`orbit-geometry.ts`** (`objectGeom`/`pairMoidKm`, re-exported by sieve) so
> the worker bundle stays DOM/pool-free. `timefilter.ts` gained `nodeTimeBest`
> (gap + seed time `tMid`). Honest note: near-identical co-launched objects
> (e.g. two "TBA" entries) can show a 0 m "approach" — a data artifact, not a bug.
>
> **Analytic time filter — core, validated (11.4):** new `src/timefilter.ts`.
> Two objects can only collide near their mutual node û = n̂_A×n̂_B *and* only if
> both are there at the same time. `objectPhasing(satrec, t0)` derives each
> object's orbit-normal, ascending-node frame, argument of latitude, and mean
> motion from its **SGP4 state at t0** (so the epoch→t0 drift is exact);
> `nodeTimeMinDt(A,B,window)` enumerates each object's ±û crossing times and
> returns the smallest A/B gap — **O(1)/pair, no propagation**. Fixed-plane
> approximation (J2 nodal precession ignored; fine for co-altitude/similar-incl.
> pairs that precess together). The 11.1 harness now measures it against
> exhaustive truth: at a **30 s gate it flags 76% of true <5 km** (84% of <25 km)
> approaches with **median predicted gap 2.9 s**, keeping only **~0.7%** of pairs
> for a fine SGP4 check — vs the MOID-cap's ~0% recall. This proves the approach;
> scaling = a fused worker that runs radial→MOID→time filters over the full
> top-shell pair space, then fine-SGP4 the ~0.7% survivors (est. ~40 s on-demand).
> `ValidationReport` gained a `timeFilter` section.
>
> **Residence-time spatial density (11.2):** `computeShellDensity` no longer bins
> each object into one mean-altitude shell. Instead each object contributes to
> every shell it sweeps through, weighted by the **fraction of its orbital
> period** spent there (Kepler's 2nd law — more time near apogee). The cumulative
> residence below radius r is `M/π` where `cos E = (a−r)/(a·e)`, `M = E − e·sinE`;
> `residenceFraction` differences it across each shell. Near-circular orbits
> (e<1e-6) stay in their one shell, so dense LEO is unchanged (peak still
> 450–500 km, ~264/10⁹ km³, 7,786 residence-equivalents ≈ the old 7,778 count) —
> a good consistency check — while eccentric/decaying orbits now spread
> correctly. `ShellDensity` gained optional `effectiveCount`; the panel reports
> "object-equivalents by residence time" and the note explains the weighting.
> Validated in-page: residence fractions over all shells sum to 1.000, upper
> half (near apogee) 52.6% > lower half 47.4%, boundaries 0/1. Reuses
> `objectGeom` from sieve for (a,e). (Density only — the 10.2 kinetic binning is
> still mean-altitude; folding residence into the rate is part of 11.3.)
>
> **Validation baseline (11.1):** new `src/validation.ts`, opt-in via `?validate`
> (dynamic import, dev overlay + progress). Three self-contained checks:
> (1) **Propagation** — ISS through the OMM/`json2satrec` path vs the independent
> TLE path: **Δ≈4.7 km** (small enough to confirm the frame/GMST is correct — a
> frame bug is ~1000s of km; the residual is the two element sets' epoch
> difference, which motivates 11.6). (2) **TCA search** — the adaptive scan's
> closest approaches vs a dense 0.02 s ground truth: **0.0 m** error (the per-pair
> miss distances are accurate). (3) **Completeness/recall** — exhaustive truth
> over all pairs of a random 500-object subset (~125k pairs, sharded via the new
> exported `screenPairs`), classified by each pair's MOID. Headline finding: of
> ~50 true <5 km approaches in 24 h, the sieve **stores ~90%** (since MOID ≤ the
> true miss, so almost all pass dStore=6 km) but the deployed 5000-pair **cap**
> fine-screens only those with **MOID ≤ ~3 m** → **~0% recall**. The bottleneck
> is the cap, not the geometry — exactly what 11.4 (cheap exhaustive screening)
> lifts. Refactors: `screenPairs` extracted from `runConjunctions`; `objectGeom`
> + `pairMoidKm` extracted/exported from `sieve.ts` (worker keeps its inline copy).
>
> **Current phase: 10 — Collision Risk Analysis (10.1–10.5 complete).** The
> Risk panel is the full Method-1 + Method-2 pipeline. Update as we progress.
>
> **Risk panel controls (10.5):** the Risk panel already stacks density →
> kinetic → sieve → conjunctions in one dock panel; 10.5 adds the three named
> controls as `<select>`s (`.risk-controls`): **Shells** (Top 2/3/4, default 3)
> in the sieve section — read at sieve-run from `ranked.slice(0,N)`; **Window**
> (12/24/48 h) and **Flag under** (5/10/25 km) in the conjunction section.
> `runConjunctions` gained `ConjOptions { windowH, secondaryKm, maxPairs, t0Ms }`
> (primary = secondary/5, displayGate = max(50, secondary·20)); the worker
> already took these per-message. Verified end-to-end with Top 2 / 12 h / 25 km
> (heading "12 h window", "3 under 25 km (1 under 5 km)", 500 km gate, 1.5 s).
>
> **Fine close-approach detection (10.4):** new `conjunction.worker.ts` +
> `conjunction.ts`. Takes the sieve's closest-MOID **crossing** pairs and runs
> an **adaptive "conjunction-box" SGP4 search** over a 24 h window per pair:
> step = `(d − threshold)/V_MAX` (V_MAX=16 km/s) provably never skips a
> sub-threshold approach yet jumps over far-apart stretches (this *is* the time
> filter — no node math), then **golden-section refine** to sub-second TCA.
> Distances are computed in the inertial frame (frame-invariant), GMST only for
> the hotspot. Worker-sharded via a chunk queue + progress bar; bounded to the
> `DEFAULT_MAX_PAIRS=5000` closest pairs for browser speed (~4 s). Reports the
> **closest approaches found** (within a 100 km display gate), flagging <5 km /
> <1 km, in a sortable table (objects, miss, time, altitude) + globe **hotspot**
> markers (red <1 / orange <5 / gold else, via `onConjunctions` → a
> `PointPrimitiveCollection` in main.ts). **Validated**: a reported 1.57 km
> STARLINK-35197/36762 approach at +5.2 h matched a dense 0.05 s ground-truth
> scan (1.569 km) to 3 d.p. — and the adaptive scan correctly found the *global*
> min that naive 5 s coarse sampling skipped.
>
> **Key fix found via 10.4:** the sieve's MOID for near-coplanar pairs was set
> to 0, which flooded the closest-pair list with co-altitude **co-orbiting**
> constellation members that never conjunct. Coplanar concentric orbits are
> closest across their **radial gap**, so `moid = gap` now — after which 95.5%
> of the closest-MOID stored pairs are genuine crossing pairs. The sieve now
> emits MOID per pair, stores candidate-**local** pairs (MOID-sorted, with
> `indexMap`) within `dStore`=6 km for 10.4 to consume; `SieveResultData` gained
> `moids`/`indexMap`/`dStore`. (Honest finding: sub-5 km events are rare — a
> bounded sample is screened; the report frames it as such.)
> Dev-only `globalThis` exposes (`catalog`, `satellite`, `__sieve`, `__convT0`)
> added for manual validation.
>
> **Candidate sieve (10.3):** new `sieve.worker.ts` + `sieve.ts` run two cheap,
> **time-independent geometric** pre-filters over the pair space of the top-3
> risk shells (from 10.2's `ranked`) — **no propagation, pure Keplerian
> geometry** derived once on the main thread and broadcast to N workers:
> (1) **perigee/apogee** radial-band overlap (Hoots filter 1), (2) **orbit-path
> / MOID** = minimum track-to-track distance along the mutual node line
> û = n̂₁×n̂₂, evaluating each orbit's radius where it crosses ±û
> (`r = p/(1+e·(û·p̂))`). Both **O(1)/pair**, sharded via a chunk queue with a
> progress callback. On-demand **"Run candidate sieve"** button in the Risk
> panel → renders a **funnel** (raw → after radial → after MOID) via the reused
> chart helpers. **Result: 11,771 objects → 69.3M raw pairs → 22.3M (32%) after
> radial → 19.5M after MOID, in ~2–3 s.** Key honest finding: in these dense,
> near-circular co-altitude shells **MOID ≈ |Δaltitude|**, so the two filters
> nearly coincide and prune only modestly — most survivors genuinely have
> crossing tracks, so the *decisive* cut must come from a **time filter** in
> 10.4. `runSieve()` caps the stored survivor list at 100k (funnel counts are
> exact); 10.4 will **fuse** geometry+time in-worker so the 19.5M set is never
> materialised. `buildRiskPanel` gains `sieveResult?` for 10.4. Validated
> n̂⊥p̂ and the circular-orbit MOID==radial identity. (`Int32Array` survivor
> pairs are catalog indices.)
>
> **Kinetic collision-rate model (10.2):** the worker now has an on-demand
> `sample` path that emits **ECI velocity** triplets (km/s) — kept off the hot
> per-frame tick (`PropagatorPool.sampleVelocities(time)`, separate
> resolver/buffer from `tick`). `main.ts` samples once after the first position
> tick and calls `risk.setKinetic(vel)`. `computeKineticRisk()` estimates
> per-shell ⟨v_rel⟩ empirically from PAIR_SAMPLES=1500 random pairs of real
> velocity vectors, with σ = π(r₁+r₂)² from `NOMINAL_RADIUS_KM` per type
> (debris ~10 cm … rocket body ~3 m; upgradeable to SATCAT RCS_SIZE), then
> rate ∝ n · N · ⟨σ·v_rel⟩. Renders a "Kinetic collision rate" chart (relative
> index, peak = 100) + callout + a ranked top-3 shortlist for 10.3.
> **Peak risk shell: 450–500 km, ⟨v_rel⟩ ≈ 10.1 km/s** — exactly the (4/3)·v
> isotropic value for v≈7.6 km/s LEO speed, confirming the ECI velocity path.
> Shortlist: 450–500 / 500–550 / 550–600 km. UI copy is explicit that the
> gas-kinetic model overestimates absolute rates (correlated real orbits) and
> is used only to *rank* shells. `buildRiskPanel` now returns
> `{ element, setKinetic }`.
>
> **Risk panel — spatial density (10.1):** new `risk.ts` adds a 4th dock button
> ("Collision Risk", `ICONS.risk` = target/radar). It bins the catalog into
> 50 km altitude shells (0–2000 km, LEO focus) and computes **number density
> n(h)** = objects ÷ shell volume `4π/3 (r_out³ − r_in³)`, displayed in objects
> per 10⁹ km³ via the reused `barRows`/`section` chart helpers (now exported
> from `charts.ts`). Peak number density is **450–500 km (≈264 obj/10⁹ km³,
> 7,778 objects)** — the Starlink operational band — vs. the raw-count
> congested shell at 400–500 km; the volume weighting is the whole point. UI
> copy is explicitly framed as educational/deterministic screening of the
> current element set, **not** operational probability-of-collision. Above
> 2,000 km is omitted (sparse by volume) with a note. Pure static computation;
> `computeShellDensity()` is exported for the 10.2 kinetic model to reuse.
>
> **Active/inactive split + de-blue (post-8.5):** payloads are split into
> **active** (15,266) vs **inactive** (2,777) using CelesTrak SATCAT
> `OPS_STATUS_CODE` (active = +/P/B/S/X), joined into `catalog.json` at fetch
> time (`fetchOpsStatus` in fetch-catalog.js). `ObjectType` is now 5 categories.
> Palette reworked to drop blue entirely (active green / inactive gold / RB
> orange / debris red / unknown grey; regime + UI accents de-blued too) — only
> the Earth's oceans are blue. Refresh requires re-running `fetch-catalog.js`.
>
> **UX pass (post-8.5):** zoom +/- control (`#zoom`, bottom-right) plus
> confirmed scroll-zoom; named-event colors re-keyed to be distinct from the
> type palette (Fengyun magenta / Cosmos 2251 violet / Iridium teal /
> Cosmos 1408 lime vs. payload blue / RB amber / debris red / unknown grey);
> `definitions.ts` + `showDefinitionCard` give every object-type and
> orbit-regime row an "i" definition popup (preventDefault keeps the row's
> checkbox from toggling).
>
> **Charts (8.5):** `charts.ts` builds an on-demand drawer (3rd dock button) —
> by type, by regime, altitude shells (with congested-shell callout), top
> countries/operators, and launch-year bars; computed once from the catalog.
> Full-catalog congested shell is now **400–500 km (8,277 objects)** — the
> mega-constellation (Starlink) band, vs. the 800–900 km debris shell in the
> four-cloud MVP. Top operators: US 16,405 / Russia-CIS 5,658 / China 5,434.
> Dead `histogram.ts` removed.
>
> **UI redesign (8.4):** left icon **dock** (`dock.ts`) toggles floating
> `.panel`s; all panels hidden by default → unobstructed globe. Filters panel
> + new About panel; one open at a time, Esc closes. Cesium timeline hidden
> (clock widget kept). Dead `legend.ts` removed; dock mounts panel elements.
>
> **Filters (8.3):** filter panel — by object type (collection.show), orbit
> regime (per-point `pointVisible`, refreshed via the last-positions buffer),
> and a named-event highlight toggle (recolors/enlarges the ~2,615 event
> fragments). Live "showing X of N" count. Verified: debris off → 21,466;
> GEO off → 30,017. Named-event info cards reused from Phase 7.
>
> **Scale/perf (8.2):** all 31,687 objects animate, colored by type, sharded
> across 7 workers (`PropagatorPool`). Worker emits **ECEF metres** (eciToEcf)
> straight into Cesium's fixed frame — no geodetic/trig on the main thread —
> which cut a tick from ~85 ms to **~29 ms** (25 Hz propagation, 60 fps render).
> applyPositions reuses one scratch Cartesian3 (no per-frame allocation). ISS
> radius checks at 6,798 km (Rₑ+420) — ECEF path verified correct.
> Scope expanded to the full catalog; decisions locked 2026-06-24: full catalog
> (~28k), named events kept as a highlighted layer, default color **by object type**.
>
> **Data source decision (8.1):** full catalog comes from **Space-Track** (`gp`
> class, OMM JSON, 31,687 on-orbit objects) — kept **private/local-only**
> (`public/data/catalog.json` is gitignored per Space-Track ToS; public deploy
> will use the redistributable CelesTrak set). Credentials live in gitignored
> `scripts/spacetrack.local.json`. Refresh with `node scripts/fetch-catalog.js`.
>
> **Catalog (8.1):** 31,687 objects — 18,043 payload / 2,197 rocket body /
> 10,221 debris / 1,226 unknown; regime LEO 27,424 / MEO 722 / GEO 1,670 /
> HEO 1,871; launch years 1958–2026; 104 countries. OMM→`json2satrec` ISS check
> matches the TLE path exactly (Δ 0.0000°). Named events are identified inside
> the catalog by INTLDES prefix (e.g. Fengyun-1C = `1999-025*`).
>
> **Most congested shell (Phase 6):** 800–900 km with 884 objects (peak), driven by the Fengyun-1C ~865 km and Iridium/Cosmos-2251 ~790 km shells — within the expected 700–1000 km band.
>
> **Note (June 2026):** Cosmos 1408 only has 3 objects remaining in the TLE catalog — most fragments re-entered from ~480 km altitude over 4.5 years. The other clouds are much larger (Fengyun-1C ~1914 objects, Cosmos 2251 ~586, Iridium 33 ~111).
>
> **ISS validation (Phase 3):** Confirmed PASS on 2026-06-24 — our SGP4 pipeline vs. wheretheiss.at agreed within Δlat 0.020°, Δlon 0.016°, identical altitude. The live-tracker comparison is opt-in via the `?validate-iss` URL flag (it hits an external API, so it does NOT run on every page load).
>
> **Preview/screenshot note:** Cesium's render loop is driven by `requestAnimationFrame`, which browsers throttle when the tab is hidden/backgrounded. Automated screenshots of a hidden preview tab will be black or time out — this is environmental, not a rendering bug. Foreground the tab to see/capture the globe.

## Conventions
- Commit after each working phase with a clear message; don't batch unrelated changes.
- Keep components small and readable. Comment the orbital-mechanics code especially.
- When something looks wrong on the globe, check the frame conversion and GMST first.
- Always include the accuracy disclaimer in the final UI and README.

## Definition of done
An animated 3D globe with four color-coded debris clouds orbiting Earth, an
altitude-density panel highlighting the most congested band, a short explainer
per debris event, and a one-line accuracy disclaimer — deployed at a public URL.
