# CLAUDE.md — Space Debris Visualizer

## What we're building
An animated 3D globe showing major space-debris clouds orbiting Earth, plus a
2D altitude-density panel that highlights the most congested orbital shell.
This is an **educational / portfolio project**, not an operational tracking
tool. Favor "finishable and impressive" over "maximally accurate."

## Hard scope (do not expand without being asked)
**In scope:**
- Four debris clouds only: Cosmos 1408, Fengyun-1C, Iridium 33, Cosmos 2251.
- The ISS (catalog 25544) as a single recognizable reference object.
- One animated 3D globe (the hero view).
- One 2D panel: a histogram of object count vs. altitude band.
- A short info card per debris event.

**Explicitly OUT of scope (do not build these):**
- The full ~25,000-object catalog. Just the four clouds + ISS.
- Pairwise conjunction / close-approach screening (O(n²), too fiddly for the timeline).
- A backend, database, or scheduled data refresh. Data is fetched once into a static file.
- 2D ground-track maps. The altitude histogram is the only 2D view.
- User accounts, settings persistence, or any auth.

## Tech stack (keep it boring on purpose)
- **Vite** + **plain TypeScript** (no React — fewer moving parts).
- **CesiumJS** for the 3D globe (it provides Earth, lighting, and a built-in time clock).
- **satellite.js** for SGP4 orbit propagation.
- Propagation runs in a **Web Worker** to keep the UI smooth.
- Deployed as a **static site** (Netlify / Vercel / GitHub Pages).

## Data source
CelesTrak GP query API. Fetch **once** with a small script, save the result as a
static file in the repo (e.g. `public/data/<group>.txt`). Do NOT fetch from the
browser on page load, and do NOT poll repeatedly — respect CelesTrak's bandwidth.

Endpoint pattern:
```
https://celestrak.org/NORAD/elements/gp.php?GROUP=<group>&FORMAT=TLE
```

Groups to fetch:
- `cosmos-1408-debris`
- `fengyun-1c-debris`
- `iridium-33-debris`
- `cosmos-2251-debris`
- `stations`  (for the ISS, catalog 25544)

If a query returns `No GP data found`, the group slug is wrong — check the
current names at https://celestrak.org/NORAD/elements/ before changing code.

**Format note:** We use TLE format because every current debris object has a
5-digit catalog number, and TLE is satellite.js's most reliable input path via
`twoline2satrec(line1, line2)`. Known limitation to record in the README:
CelesTrak is retiring 5-digit catalog numbers around 2026-07-20; after that,
new objects (100000+) cannot be represented in TLE and would need OMM/JSON.
This is out of scope for this project — note it, don't solve it.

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
- Run all propagation in the **Web Worker**; post positions back to the main thread.
- Target: smooth animation of ~a few thousand points. Profile with the full set early.

## Build order (9-day plan — current phase tracked here)
1. Scaffold Vite + Cesium; render a static Earth. Git init.
2. Fetch + save Cosmos 1408 TLE data as a static file; parse it.
3. SGP4 in a Web Worker; render Cosmos 1408 as static points; **validate ISS**.
4. Add the other three clouds + ISS, color-coded with a legend.  ← snapshot MVP
5. Wire up Cesium's clock so orbits animate.  ← key milestone
6. Altitude-histogram panel + "most congested shell" callout (expect ~700–1000 km).
7. UI polish: info card per debris event, layer toggles, styling.
8. Buffer: debugging + performance pass.
9. Deploy + write README (data source, SGP4 caveat, "illustrative not operational" disclaimer).

> **Current phase: 8 (Phase 7 complete).** Update this line as we progress.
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
