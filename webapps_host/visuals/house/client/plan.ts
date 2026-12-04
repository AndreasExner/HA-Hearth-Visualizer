/** Plan of the house in metres, taken from the building permit drawings and simplified. Real room names differ from the
 * drawing names; `name` is the real one and `plan` the name on the drawing. e = metres east of the west wall, s = metres south of the north wall. */
export type Floor = 'eg' | 'dg';
export type Rect = [number, number, number, number]; // e0, s0, e1, s1

export interface Space {
  id: string;
  /** Room id with devices (matches the data service), null for spaces without devices. */
  room: string | null;
  name: string;
  /** Name on the drawing, for rooms with devices; it often differs from the real name. */
  plan?: string;
  floor: Floor;
  rect: Rect;
  /** Spaces without a label (second part of an L-shaped corridor). */
  silent?: boolean;
}

export const WIDTH = 14.06;
export const DEPTH = 9.2;

export const SPACES: Space[] = [
  // Ground floor: street and entrance (Windfang) on the north side, Wintergarten to the south.
  { id: 'buero', room: 'buero', name: 'Büro Ela', plan: 'Gäste', floor: 'eg', rect: [0, 0, 4.0, 4.2] },
  { id: 'gaestewc', room: 'gaestewc', name: 'Gäste WC', plan: 'Dusche', floor: 'eg', rect: [4.0, 0, 5.8, 2.6] },
  { id: 'windfang', room: null, name: 'Windfang', floor: 'eg', rect: [5.8, 0, 7.8, 2.6] },
  { id: 'treppe-eg', room: null, name: 'Treppe', floor: 'eg', rect: [7.8, 0, 10.0, 2.6] },
  { id: 'wirtschr', room: null, name: 'Wirtschr.', floor: 'eg', rect: [10.0, 0, WIDTH, 4.2] },
  { id: 'diele', room: null, name: 'Diele', floor: 'eg', rect: [4.0, 2.6, 10.0, 4.2] },
  { id: 'wohnzimmer', room: 'wohnzimmer', name: 'Wohnzimmer', plan: 'Wohnen', floor: 'eg', rect: [0, 4.2, 5.4, DEPTH] },
  { id: 'esszimmer', room: 'esszimmer', name: 'Esszimmer', plan: 'Küche', floor: 'eg', rect: [5.4, 4.2, WIDTH, DEPTH] },
  { id: 'wintergarten', room: 'wintergarten', name: 'Wintergarten', plan: 'Wintergarten', floor: 'eg', rect: [6.4, DEPTH, 11.4, 12.4] },
  // Upper floor
  { id: 'ela', room: 'ela', name: 'Schlafzimmer Ela', plan: 'Kind II', floor: 'dg', rect: [0, 0, 4.4, 4.4] },
  { id: 'andy', room: 'andy', name: 'Schlafzimmer Andy', plan: 'Kind I', floor: 'dg', rect: [0, 4.4, 4.4, DEPTH] },
  { id: 'abstellraum', room: 'abstellraum', name: 'Abstellraum', plan: 'Abst.', floor: 'dg', rect: [4.4, 0, 7.8, 3.4] },
  { id: 'treppe-dg', room: null, name: 'Treppe', floor: 'dg', rect: [7.8, 0, 9.8, 3.4] },
  { id: 'bad', room: 'bad', name: 'Bad', plan: 'Bad', floor: 'dg', rect: [9.8, 0, WIDTH, 3.8] },
  { id: 'flur', room: null, name: 'Flur', floor: 'dg', rect: [4.4, 3.4, 9.8, 5.8] },
  { id: 'werkstatt', room: 'werkstatt', name: 'Werkstatt', plan: 'Gast', floor: 'dg', rect: [4.4, 5.8, 7.8, DEPTH] },
  { id: 'flur-sued', room: null, name: 'Flur', floor: 'dg', rect: [7.8, 5.8, 9.8, DEPTH], silent: true },
  { id: 'empore', room: 'empore', name: 'Empore', plan: 'Eltern', floor: 'dg', rect: [9.8, 3.8, WIDTH, DEPTH] },
];

export const FLOOR_NAMES: Record<Floor, string> = { eg: 'Erdgeschoss', dg: 'Dachgeschoss' };
export const spacesOf = (floor: Floor): Space[] => SPACES.filter((space) => space.floor === floor);
export const ROOM_SPACES: Space[] = SPACES.filter((space) => space.room !== null);
export const ROOM_IDS: string[] = ROOM_SPACES.map((space) => space.room as string);
export const spaceOfRoom = (room: string): Space | undefined => ROOM_SPACES.find((space) => space.room === room);
export const centerOf = (rect: Rect): { e: number; s: number } => ({ e: (rect[0] + rect[2]) / 2, s: (rect[1] + rect[3]) / 2 });
