export interface DebrisCloud {
  id: string;
  label: string;
  /** Static TLE file under public/data/. */
  file: string;
  /** CSS color used for both the points and the legend swatch. */
  color: string;
  /** Short blurb for the legend tooltip. */
  event: string;
  /** International-designator prefix that identifies this event's fragments
   *  inside the full catalog (e.g. '1999-025' → Fengyun-1C and its debris). */
  intlDesPrefix: string;
  /** Event date, for the info card. */
  date: string;
  /** Nominal shell altitude (km), for the info card. */
  altitudeKm: number;
  /** One-to-three sentence explainer for the info card. */
  summary: string;
}

// Four debris clouds (hard scope). Ordered largest-first so the densest shells
// are drawn first and the legend reads top-down by size.
export const CLOUDS: DebrisCloud[] = [
  {
    id: 'fengyun-1c',
    label: 'Fengyun-1C',
    file: '/data/fengyun-1c-debris.txt',
    color: '#ff3df2',
    event: '2007 Chinese anti-satellite test (~865 km)',
    intlDesPrefix: '1999-025',
    date: '11 Jan 2007',
    altitudeKm: 865,
    summary:
      'China destroyed its defunct Fengyun-1C weather satellite with a ' +
      'direct-ascent anti-satellite missile at ~865 km. It produced the ' +
      'largest tracked debris cloud — over 3,000 fragments — and because of ' +
      'the high altitude, most will stay in orbit for decades to centuries.',
  },
  {
    id: 'cosmos-2251',
    label: 'Cosmos 2251',
    file: '/data/cosmos-2251-debris.txt',
    color: '#b06bff',
    event: '2009 Iridium–Cosmos collision (~790 km)',
    intlDesPrefix: '1993-036',
    date: '10 Feb 2009',
    altitudeKm: 790,
    summary:
      'The defunct Russian military comsat Cosmos 2251 collided with the ' +
      'active US Iridium 33 over Siberia at ~790 km — the first major ' +
      'accidental collision of two intact satellites. The Cosmos side ' +
      'produced the larger of the two fragment clouds.',
  },
  {
    id: 'iridium-33',
    label: 'Iridium 33',
    file: '/data/iridium-33-debris.txt',
    color: '#37e6cf',
    event: '2009 Iridium–Cosmos collision (~790 km)',
    intlDesPrefix: '1997-051',
    date: '10 Feb 2009',
    altitudeKm: 790,
    summary:
      'Iridium 33 was an operational US communications satellite destroyed ' +
      'in the 2009 collision with Cosmos 2251. Its fragments share the same ' +
      '~790 km shell as the Cosmos 2251 debris.',
  },
  {
    id: 'cosmos-1408',
    label: 'Cosmos 1408',
    file: '/data/cosmos-1408-debris.txt',
    color: '#c2ff45',
    event: '2021 Russian anti-satellite test (~480 km)',
    intlDesPrefix: '1982-092',
    date: '15 Nov 2021',
    altitudeKm: 480,
    summary:
      'Russia destroyed its defunct Cosmos 1408 satellite in a ' +
      'direct-ascent ASAT test at ~480 km, briefly forcing the ISS crew to ' +
      'shelter. Because the debris is relatively low, much of it has already ' +
      're-entered the atmosphere.',
  },
];

/** ISS catalog number, present in stations.txt. */
export const ISS_CATALOG = '25544';
