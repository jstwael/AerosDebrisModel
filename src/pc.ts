// Phase 11.5 — probability of collision (Pc). Moves the conjunction report from
// a deterministic miss distance to an operational-style collision probability.
//
// We don't have real covariances (those come from orbit determination / owner
// operators), so each object is given a SYNTHETIC position covariance in its
// radial / in-track / cross-track (RIC) frame, dominated by along-track
// uncertainty that grows with the element set's age (drag/B* is the main TLE
// error source). The two covariances are combined at the time of closest
// approach, projected into the encounter plane (⊥ relative velocity), and Pc is
// the standard 2-D Foster small-area approximation:
//
//   Pc ≈ HBR² / (2·√|C₂|) · exp(−½ · μᵀ C₂⁻¹ μ)
//
// valid because the hard-body radius HBR (metres) ≪ the covariance scale (km).
// This is illustrative, not an operational Pc.

export interface RicSigma {
  r: number; // radial 1σ, km
  i: number; // in-track 1σ, km
  c: number; // cross-track 1σ, km
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Synthetic RIC 1σ uncertainty growing with element-set age (illustrative). */
export function ricSigmaForAge(ageDays: number): RicSigma {
  const age = Math.min(Math.max(ageDays, 0), 10); // cap the growth at 10 days
  return { r: 0.2, i: 1.0 + 1.0 * age, c: 0.5 }; // km
}

/** 3×3 (row-major) ECI covariance from RIC 1σ at state (r, v). */
function ricCovEci(r: Vec3, v: Vec3, s: RicSigma): number[] {
  const rm = Math.hypot(r.x, r.y, r.z) || 1;
  const Rx = r.x / rm, Ry = r.y / rm, Rz = r.z / rm;
  let Wx = r.y * v.z - r.z * v.y;
  let Wy = r.z * v.x - r.x * v.z;
  let Wz = r.x * v.y - r.y * v.x;
  const wm = Math.hypot(Wx, Wy, Wz) || 1;
  Wx /= wm; Wy /= wm; Wz /= wm;
  const Sx = Wy * Rz - Wz * Ry, Sy = Wz * Rx - Wx * Rz, Sz = Wx * Ry - Wy * Rx;

  const c = new Array(9).fill(0);
  const add = (ax: number, ay: number, az: number, w: number): void => {
    c[0] += w * ax * ax; c[1] += w * ax * ay; c[2] += w * ax * az;
    c[4] += w * ay * ay; c[5] += w * ay * az; c[8] += w * az * az;
  };
  add(Rx, Ry, Rz, s.r * s.r);
  add(Sx, Sy, Sz, s.i * s.i);
  add(Wx, Wy, Wz, s.c * s.c);
  c[3] = c[1]; c[6] = c[2]; c[7] = c[5];
  return c;
}

/**
 * Probability of collision for one conjunction, given both objects' ECI state
 * at TCA, their RIC 1σ covariances, and the combined hard-body radius (km).
 */
export function collisionProbability(
  rA: Vec3, vA: Vec3, sA: RicSigma,
  rB: Vec3, vB: Vec3, sB: RicSigma,
  hbrKm: number,
): number {
  const dr = { x: rB.x - rA.x, y: rB.y - rA.y, z: rB.z - rA.z };
  const dv = { x: vB.x - vA.x, y: vB.y - vA.y, z: vB.z - vA.z };
  const dvm = Math.hypot(dv.x, dv.y, dv.z);
  if (dvm < 1e-9) return 0;
  const nx = dv.x / dvm, ny = dv.y / dvm, nz = dv.z / dvm;

  // Encounter-plane axes ⊥ relative velocity. ê_x ∝ the (in-plane) miss vector.
  const drn = dr.x * nx + dr.y * ny + dr.z * nz;
  let exx = dr.x - drn * nx, exy = dr.y - drn * ny, exz = dr.z - drn * nz;
  let exm = Math.hypot(exx, exy, exz);
  if (exm < 1e-9) {
    exx = ny; exy = -nx; exz = 0;
    exm = Math.hypot(exx, exy, exz) || 1;
  }
  exx /= exm; exy /= exm; exz /= exm;
  const eyx = ny * exz - nz * exy, eyy = nz * exx - nx * exz, eyz = nx * exy - ny * exx;

  // Miss vector in the plane.
  const muX = dr.x * exx + dr.y * exy + dr.z * exz;
  const muY = dr.x * eyx + dr.y * eyy + dr.z * eyz;

  // Combined covariance, projected onto the plane → 2×2.
  const C = ricCovEci(rA, vA, sA);
  const CB = ricCovEci(rB, vB, sB);
  for (let k = 0; k < 9; k++) C[k] += CB[k];
  const cex = {
    x: C[0] * exx + C[1] * exy + C[2] * exz,
    y: C[3] * exx + C[4] * exy + C[5] * exz,
    z: C[6] * exx + C[7] * exy + C[8] * exz,
  };
  const cey = {
    x: C[0] * eyx + C[1] * eyy + C[2] * eyz,
    y: C[3] * eyx + C[4] * eyy + C[5] * eyz,
    z: C[6] * eyx + C[7] * eyy + C[8] * eyz,
  };
  const c00 = exx * cex.x + exy * cex.y + exz * cex.z;
  const c01 = exx * cey.x + exy * cey.y + exz * cey.z;
  const c11 = eyx * cey.x + eyy * cey.y + eyz * cey.z;
  const det = c00 * c11 - c01 * c01;
  if (det <= 0) return 0;

  const i00 = c11 / det, i01 = -c01 / det, i11 = c00 / det;
  const mahal = muX * muX * i00 + 2 * muX * muY * i01 + muY * muY * i11;
  const pc = ((hbrKm * hbrKm) / (2 * Math.sqrt(det))) * Math.exp(-0.5 * mahal);
  return Math.min(pc, 1);
}
