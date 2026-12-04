/** Isometric view from the south-east: east runs to the lower right, south to the lower left, up is up.
 * Units are viewBox units (K per metre); the maths is pure so it can be tested without a browser. */
export const K = 40;
export const COS = Math.cos(Math.PI / 6);
export interface Pt { x: number; y: number }

export const iso = (e: number, s: number, z = 0): Pt => ({ x: (e - s) * COS * K, y: ((e + s) * 0.5 - z) * K });
const round = (value: number): number => Math.round(value * 10) / 10;
export const pts = (list: Pt[]): string => list.map((point) => `${round(point.x)},${round(point.y)}`).join(' ');

/** Convex hull (monotone chain), used for the clickable areas of the house. */
export function hull(points: Pt[]): Pt[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (sorted.length < 3) return sorted;
  const cross = (o: Pt, a: Pt, b: Pt): number => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const build = (input: Pt[]): Pt[] => {
    const chain: Pt[] = [];
    for (const point of input) {
      while (chain.length >= 2 && cross(chain[chain.length - 2]!, chain[chain.length - 1]!, point) <= 0) chain.pop();
      chain.push(point);
    }
    chain.pop();
    return chain;
  };
  return [...build(sorted), ...build([...sorted].reverse())];
}

export interface Bounds { x: number; y: number; width: number; height: number }
export function boundsOf(points: Pt[], pad = 0): Bounds {
  const xs = points.map((point) => point.x), ys = points.map((point) => point.y);
  const x = Math.min(...xs) - pad, y = Math.min(...ys) - pad;
  return { x, y, width: Math.max(...xs) + pad - x, height: Math.max(...ys) + pad - y };
}
export const viewBoxOf = (bounds: Bounds): string => `${round(bounds.x)} ${round(bounds.y)} ${round(bounds.width)} ${round(bounds.height)}`;

/** Corners of a vertical or horizontal face; `fixed` is the constant coordinate of the plane. */
export const faceS = (s: number, e0: number, e1: number, z0: number, z1: number): Pt[] => [iso(e0, s, z0), iso(e1, s, z0), iso(e1, s, z1), iso(e0, s, z1)];
export const faceE = (e: number, s0: number, s1: number, z0: number, z1: number): Pt[] => [iso(e, s0, z0), iso(e, s1, z0), iso(e, s1, z1), iso(e, s0, z1)];
export const floorQuad = (e0: number, s0: number, e1: number, s1: number, z = 0): Pt[] => [iso(e0, s0, z), iso(e1, s0, z), iso(e1, s1, z), iso(e0, s1, z)];
