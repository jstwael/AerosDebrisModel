import type { ObjectType, OrbitRegime } from './catalog';

export interface Definition {
  title: string;
  body: string;
}

export const TYPE_DEFINITIONS: Record<ObjectType, Definition> = {
  'active-payload': {
    title: 'Active payload',
    body:
      'A spacecraft still operational — satellites, crewed vehicles, and ' +
      'probes that are functioning (per the CelesTrak SATCAT status). These ' +
      'are the objects currently doing useful work in orbit.',
  },
  'inactive-payload': {
    title: 'Inactive payload',
    body:
      'A spacecraft that has been retired, failed, or has no reported ' +
      'operational status. Still intact, but no longer functioning — and a ' +
      'lasting collision hazard until it re-enters.',
  },
  'rocket-body': {
    title: 'Rocket body',
    body:
      'A spent upper stage or booster left in orbit after releasing its ' +
      'payload. They are large and long-lived, and a major source of ' +
      'potential debris if they break up.',
  },
  debris: {
    title: 'Debris',
    body:
      'Non-functional fragments from explosions, collisions, and ' +
      'anti-satellite tests, plus mission-related junk. Debris makes up most ' +
      'of the collision hazard in orbit.',
  },
  unknown: {
    title: 'Unknown',
    body: 'Tracked objects that have not yet been classified by type.',
  },
};

export const REGIME_DEFINITIONS: Record<OrbitRegime, Definition> = {
  LEO: {
    title: 'Low Earth Orbit (LEO)',
    body:
      'Below ~2,000 km altitude. Home to the ISS, Earth-observation ' +
      'satellites, the mega-constellations, and the densest debris shells. ' +
      'Objects circle the Earth in roughly 90 minutes.',
  },
  MEO: {
    title: 'Medium Earth Orbit (MEO)',
    body:
      'Roughly 2,000–35,786 km. Used mainly by navigation constellations ' +
      'such as GPS, Galileo, GLONASS, and BeiDou.',
  },
  GEO: {
    title: 'Geostationary Orbit (GEO)',
    body:
      'About 35,786 km, with a ~24-hour period, so a satellite appears fixed ' +
      'over one point on the equator. Used for communications and weather.',
  },
  HEO: {
    title: 'Highly Elliptical Orbit (HEO)',
    body:
      'Very eccentric orbits with a low perigee and high apogee (e.g. ' +
      'Molniya), which dwell over high latitudes for long stretches of each ' +
      'orbit.',
  },
};
