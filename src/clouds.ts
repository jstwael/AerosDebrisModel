export interface DebrisCloud {
  id: string;
  label: string;
  /** Static TLE file under public/data/. */
  file: string;
  /** CSS color used for both the points and the legend swatch. */
  color: string;
  /** Short explainer for the legend / info card. */
  event: string;
}

// Four debris clouds (hard scope). Ordered largest-first so the densest shells
// are drawn first and the legend reads top-down by size.
export const CLOUDS: DebrisCloud[] = [
  {
    id: 'fengyun-1c',
    label: 'Fengyun-1C',
    file: '/data/fengyun-1c-debris.txt',
    color: '#ff3b46',
    event: '2007 Chinese anti-satellite test (~865 km)',
  },
  {
    id: 'cosmos-2251',
    label: 'Cosmos 2251',
    file: '/data/cosmos-2251-debris.txt',
    color: '#c46bff',
    event: '2009 Iridium–Cosmos collision (~790 km)',
  },
  {
    id: 'iridium-33',
    label: 'Iridium 33',
    file: '/data/iridium-33-debris.txt',
    color: '#33d6ff',
    event: '2009 Iridium–Cosmos collision (~790 km)',
  },
  {
    id: 'cosmos-1408',
    label: 'Cosmos 1408',
    file: '/data/cosmos-1408-debris.txt',
    color: '#ff9e2c',
    event: '2021 Russian anti-satellite test (~480 km)',
  },
];

/** ISS catalog number, present in stations.txt. */
export const ISS_CATALOG = '25544';
