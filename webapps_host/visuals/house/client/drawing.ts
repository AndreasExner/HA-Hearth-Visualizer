import { K, COS, boundsOf, faceE, faceS, floorQuad, hull, iso, pts, viewBoxOf } from './iso';
import type { Pt } from './iso';
import { DEPTH, WIDTH, centerOf, spacesOf } from './plan';
import type { Floor, Space } from './plan';

const Z_EG = 2.7;
const Z_DG = 3.7;
const RISE = DEPTH / 2;
const OVERHANG = 0.5;
const WINTERGARTEN = { e0: 6.4, e1: 11.4, s0: DEPTH, s1: 12.4 };

export const esc = (text: string): string => text.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char);
const poly = (points: Pt[], cls: string): string => `<polygon class="${cls}" points="${pts(points)}"/>`;
const line = (points: Pt[], cls: string): string => `<polyline class="${cls}" points="${pts(points)}"/>`;

/** South and east faces plus the top: the three sides visible from the south-east. */
function box(e0: number, s0: number, e1: number, s1: number, z0: number, z1: number, prefix: string): string {
  return poly(faceS(s1, e0, e1, z0, z1), `${prefix}-s`) + poly(faceE(e1, s0, s1, z0, z1), `${prefix}-e`) + poly(floorQuad(e0, s0, e1, s1, z1), `${prefix}-top`);
}

export interface HouseDrawing {
  markup: string;
  viewBox: string;
  /** Click areas: the ground floor and the upper floor with its roof. */
  zones: Record<Floor, string>;
  /** Where the floor names sit on the picture. */
  tags: Record<Floor, Pt>;
}

/** Position on the house picture for a hint; the upper floor sits inside the roof volume. */
export const houseAnchor = (space: Space): Pt => { const { e, s } = centerOf(space.rect); return iso(e, s, space.floor === 'eg' ? 1.4 : 4.1); };

export function houseDrawing(): HouseDrawing {
  const out: string[] = [];
  const ground = floorQuad(-3, -5.6, 17.4, 14.6);
  out.push(poly(ground, 'ground'));
  out.push(poly(floorQuad(-3, -5.6, 17.4, -3.2), 'street'));
  const streetLabel = iso(3.6, -4.4);
  out.push(`<text class="street-label" transform="translate(${streetLabel.x} ${streetLabel.y}) rotate(30)">Kirchstraße</text>`);
  out.push(poly(floorQuad(5.9, -3.2, 7.7, 0), 'path'));

  // Ground floor, then the glazed Wintergarten in front of it.
  out.push(box(0, 0, WIDTH, DEPTH, 0, Z_EG, 'wall'));
  for (const [e0, e1] of [[0.8, 2.2], [2.8, 4.2], [12.0, 13.4]] as const) out.push(poly(faceS(DEPTH, e0, e1, 0.9, 2.2), 'window'));
  for (const [s0, s1] of [[1.2, 2.6], [5.2, 6.6], [7.4, 8.6]] as const) out.push(poly(faceE(WIDTH, s0, s1, 0.9, 2.2), 'window'));
  const w = WINTERGARTEN;
  out.push(poly(faceS(w.s1, w.e0, w.e1, 0, 2.3), 'glass'));
  out.push(poly(faceE(w.e1, w.s0, w.s1, 0, 2.3), 'glass'));
  out.push(poly([iso(w.e0, w.s0, Z_EG), iso(w.e1, w.s0, Z_EG), iso(w.e1, w.s1, 2.3), iso(w.e0, w.s1, 2.3)], 'glass-roof'));
  for (let e = w.e0 + 1.25; e < w.e1; e += 1.25) out.push(line([iso(e, w.s1, 0), iso(e, w.s1, 2.3)], 'mullion'));
  for (let s = w.s0 + 1.07; s < w.s1; s += 1.07) out.push(line([iso(w.e1, s, 0), iso(w.e1, s, 2.3)], 'mullion'));

  // Upper floor: low knee wall, east gable, then the roof with the ridge running east-west.
  out.push(box(0, 0, WIDTH, DEPTH, Z_EG, Z_DG, 'wall'));
  out.push(poly([iso(WIDTH, 0, Z_DG), iso(WIDTH, DEPTH, Z_DG), iso(WIDTH, RISE, Z_DG + RISE)], 'gable'));
  for (const [s0, s1] of [[2.6, 3.8], [5.4, 6.6]] as const) out.push(poly(faceE(WIDTH, s0, s1, 4.5, 5.9), 'window'));
  const eaveZ = Z_DG - OVERHANG;
  out.push(poly([iso(-OVERHANG, DEPTH + OVERHANG, eaveZ), iso(WIDTH + OVERHANG, DEPTH + OVERHANG, eaveZ), iso(WIDTH + OVERHANG, RISE, Z_DG + RISE), iso(-OVERHANG, RISE, Z_DG + RISE)], 'roof'));
  for (let step = 1; step <= 6; step++) {
    const s = RISE + (RISE + OVERHANG) * step / 7;
    out.push(line([iso(-OVERHANG, s, Z_DG + RISE - (s - RISE)), iso(WIDTH + OVERHANG, s, Z_DG + RISE - (s - RISE))], 'roof-line'));
  }
  out.push(poly([iso(-OVERHANG, DEPTH + OVERHANG, eaveZ), iso(WIDTH + OVERHANG, DEPTH + OVERHANG, eaveZ), iso(WIDTH + OVERHANG, DEPTH + OVERHANG, eaveZ - 0.2), iso(-OVERHANG, DEPTH + OVERHANG, eaveZ - 0.2)], 'roof-edge'));
  out.push(line([iso(-OVERHANG, RISE, Z_DG + RISE), iso(WIDTH + OVERHANG, RISE, Z_DG + RISE)], 'ridge'));

  // Frame the building, not the whole lawn; the ground is simply cut off at the edges.
  const bounds = boundsOf([iso(-1, -1.5), iso(WIDTH + 1, -1.5), iso(WIDTH + 1.5, DEPTH + 1), iso(WINTERGARTEN.e0 - 0.5, WINTERGARTEN.s1 + 1), iso(-1.5, DEPTH + 1), iso(0, RISE, Z_DG + RISE + 0.6), iso(-OVERHANG, DEPTH + OVERHANG, eaveZ)], 26);

  // North arrow in the lower left corner: north is the upper right in this view.
  const origin = { x: bounds.x + 44, y: bounds.y + bounds.height - 40 }, tip = { x: origin.x + 0.866 * 30, y: origin.y - 0.5 * 30 };
  out.push(`<g class="compass"><line x1="${origin.x}" y1="${origin.y}" x2="${tip.x}" y2="${tip.y}"/><text x="${tip.x + 4}" y="${tip.y - 3}">N</text></g>`);

  const eg = hull([...box4(0, 0, WIDTH, DEPTH, 0, Z_EG), ...box4(w.e0, w.s0, w.e1, w.s1, 0, 2.3)]);
  const dg = hull([...box4(0, 0, WIDTH, DEPTH, Z_EG, Z_DG), iso(-OVERHANG, DEPTH + OVERHANG, eaveZ), iso(WIDTH + OVERHANG, DEPTH + OVERHANG, eaveZ), iso(WIDTH + OVERHANG, RISE, Z_DG + RISE), iso(-OVERHANG, RISE, Z_DG + RISE), iso(WIDTH, RISE, Z_DG + RISE)]);
  return { markup: out.join(''), viewBox: viewBoxOf(bounds), zones: { eg: pts(eg), dg: pts(dg) }, tags: { eg: iso(12.7, DEPTH, 0.5), dg: iso(5, 7.2, Z_DG + RISE - (7.2 - RISE)) } };
}

function box4(e0: number, s0: number, e1: number, s1: number, z0: number, z1: number): Pt[] {
  return [iso(e0, s0, z0), iso(e1, s0, z0), iso(e1, s1, z0), iso(e0, s1, z0), iso(e0, s0, z1), iso(e1, s0, z1), iso(e1, s1, z1), iso(e0, s1, z1)];
}

export type HintKind = 'window' | 'temperature' | 'humidity';
const ICONS: Record<HintKind, string> = {
  window: '<rect x="-5" y="-5.5" width="10" height="11" rx="1"/><path d="M0-5.5v11M-5 0h10"/>',
  temperature: '<path d="M-1.6 2.6V-4.6a1.6 1.6 0 0 1 3.2 0V2.6a3.3 3.3 0 1 1-3.2 0Z"/>',
  humidity: '<path d="M0-6c2.4 3.3 4.4 5.2 4.4 7.6a4.4 4.4 0 0 1-8.8 0C-4.4-.8-2.4-2.7 0-6Z"/>',
};
/** A small note anchored on the house; the point (x, y) is where its pointer touches the picture. */
export function hintMarkup(x: number, y: number, kind: HintKind, text: string, floor: Floor): string {
  const width = Math.round(text.length * 7.6 + 36);
  return `<g class="hint" data-kind="${kind}" data-floor="${floor}" role="button" tabindex="0" aria-label="${esc(text)}" transform="translate(${Math.round(x)} ${Math.round(y)})">`
    + `<path class="hint-tail" d="M-6 -2L0 8L6 -2Z"/><rect x="${-width / 2}" y="-32" width="${width}" height="30" rx="15"/>`
    + `<g class="hint-icon" transform="translate(${-width / 2 + 17} -17) scale(1.2)">${ICONS[kind]}</g>`
    + `<text x="${-width / 2 + 32}" y="-12">${esc(text)}</text></g>`;
}

export interface LabelLine { text: string; tone: 'name' | 'value' | 'muted' | 'info' | 'alert' }
export interface SpaceView { state: string; lines: LabelLine[] }
export interface FloorDrawing { markup: string; viewBox: string }

const WALL_HEIGHT = 0.55;
const WALL_THICKNESS = 0.16;

export function floorDrawing(floor: Floor, view: (space: Space) => SpaceView | null): FloorDrawing {
  const spaces = spacesOf(floor);
  const out: string[] = [];
  const all: Pt[] = [];
  for (const space of [...spaces].sort((a, b) => a.rect[0] + a.rect[1] - (b.rect[0] + b.rect[1]))) {
    const [e0, s0, e1, s1] = space.rect;
    const corners = floorQuad(e0, s0, e1, s1);
    all.push(...corners, ...floorQuad(e0, s0, e1, s1, WALL_HEIGHT));
    out.push(`<polygon class="floor" data-state="${esc(view(space)?.state ?? 'neutral')}" points="${pts(corners)}"/>`);
  }
  // One wall box per unique edge, far to near.
  const edges = new Map<string, [number, number, number, number]>();
  for (const { rect: [e0, s0, e1, s1] } of spaces) {
    for (const edge of [[e0, s0, e1, s0], [e0, s1, e1, s1], [e0, s0, e0, s1], [e1, s0, e1, s1]] as [number, number, number, number][]) edges.set(edge.join(','), edge);
  }
  const t = WALL_THICKNESS / 2;
  for (const [a, b, c, d] of [...edges.values()].sort((p, q) => p[0] + p[1] + p[2] + p[3] - (q[0] + q[1] + q[2] + q[3]))) {
    out.push(box(a - t, b - t, c + t, d + t, 0, WALL_HEIGHT, 'low'));
  }
  for (const space of spaces) {
    const { e, s } = centerOf(space.rect), at = iso(e, s, 0);
    const width = (space.rect[2] - space.rect[0] + space.rect[3] - space.rect[1]) * COS * K * 0.82;
    const current = view(space);
    if (!current) {
      if (!space.silent) out.push(`<text class="lbl lbl-neutral" x="${at.x}" y="${at.y + 4}">${esc(space.name)}</text>`);
      continue;
    }
    const widest = Math.max(...current.lines.map((item) => item.text.length * (item.tone === 'name' ? 8.6 : 7.6)));
    const scale = Math.max(0.62, Math.min(1, width / widest));
    const step = 19 * scale;
    const first = at.y - ((current.lines.length - 1) * step) / 2 + 5;
    const label = current.lines.map((item, index) => `<text class="lbl lbl-${item.tone}" x="${at.x}" y="${Math.round((first + index * step) * 10) / 10}" style="font-size:${Math.round({ name: 15, value: 14.5, muted: 13, info: 13, alert: 13 }[item.tone] * scale * 10) / 10}px">${esc(item.text)}</text>`).join('');
    out.push(`<g class="space" data-room="${esc(space.room ?? '')}" role="button" tabindex="0" aria-label="${esc(current.lines.map((item) => item.text).join(', '))}"><polygon class="hit" points="${pts(floorQuad(...space.rect))}"/>${label}</g>`);
  }
  return { markup: out.join(''), viewBox: viewBoxOf(boundsOf(all, 14)) };
}
