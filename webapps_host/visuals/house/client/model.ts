/** How the 3D model (assets/house.glb) relates to the data service. The model marks its room floors with
 * `roomId` extras; the names below are those ids. Model axes: +z points to the street (geographic north),
 * +x to the west, so the Wintergarten at -z is in the south and the camera looks from -x/-z (south-east). */
export type ModelLayer = 'eg' | 'dg';

export interface ModelRoom {
  /** Room id in the data service, null for spaces without devices. */
  room: string | null;
  floor: ModelLayer;
  /** Label for spaces without devices. */
  label?: string;
}

export const MODEL_ROOMS: Record<string, ModelRoom> = {
  gaste: { room: 'buero', floor: 'eg' },
  kuche: { room: 'esszimmer', floor: 'eg' },
  dusche: { room: 'gaestewc', floor: 'eg' },
  wintergarten: { room: 'wintergarten', floor: 'eg' },
  wohnen: { room: 'wohnzimmer', floor: 'eg' },
  wirtschaft: { room: null, floor: 'eg', label: 'Wirtschr.' },
  diele: { room: null, floor: 'eg', label: 'Diele' },
  windfang: { room: null, floor: 'eg', label: 'Windfang' },
  gast: { room: 'werkstatt', floor: 'dg' },
  abstell: { room: 'abstellraum', floor: 'dg' },
  bad: { room: 'bad', floor: 'dg' },
  eltern: { room: 'empore', floor: 'dg' },
  kind_i: { room: 'andy', floor: 'dg' },
  kind_ii: { room: 'ela', floor: 'dg' },
  flur: { room: null, floor: 'dg', label: 'Flur' },
};

/** Floor plates sit at these heights; walls above `cut` are removed in a floor view. */
export const FLOOR_Y: Record<ModelLayer, { base: number; cut: number }> = { eg: { base: 0.3, cut: 1.25 }, dg: { base: 3.13, cut: 4.1 } };

/** Tints for room floors by state; states without an entry keep the model's own floor colour. */
export const STATE_TINT: Record<string, string> = { cold: '#c9e0f3', hot: '#f6d0b0', dry: '#efdfae', damp: '#bfe2da' };
