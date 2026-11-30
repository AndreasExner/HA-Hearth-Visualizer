/** 24 h curves shared by data-driven visuals: markup, drawing and a small cached client for the host's history endpoint. */
export type Point = [number, number];

export interface ChartOptions {
  /** Text for a value including its unit, used for the min/max line. */
  format: (value: number) => string;
  unit: string;
}

// Smallest vertical range per unit, so a flat sensor shows as a calm line instead of amplified noise.
const MIN_SPAN: Record<string, number> = { W: 200, kWh: 1, '%': 5, '°C': 1, 'km/h': 5, mm: 1, 'mm/h': 0.5, hPa: 2, 'W/m²': 50, lx: 2000, UV: 1 };

export const chartHtml = (attributes = ''): string => `<div class="chart" ${attributes} role="img" hidden><div class="chart-plot"><svg viewBox="0 0 200 60" preserveAspectRatio="none" aria-hidden="true"><path class="zero" d=""/><path class="area" d=""/><path class="line" d=""/><path class="dots" d=""/></svg><i class="chart-cursor" hidden></i><i class="chart-dot" hidden></i><span class="chart-tip" hidden></span></div><div class="chart-axis"><span>vor 24 h</span><span class="chart-range"></span><span>jetzt</span></div></div>`;

/** Index of the point closest in time to a position given as a 0-1 fraction of the series' time span. */
export function nearestIndex(points: Point[], fraction: number): number {
  const first = points[0]![0], last = points[points.length - 1]![0];
  const time = first + Math.min(1, Math.max(0, fraction)) * (last - first);
  let best = 0;
  for (let index = 1; index < points.length; index++) if (Math.abs(points[index]![0] - time) < Math.abs(points[best]![0] - time)) best = index;
  return best;
}

interface Drawn { points: Point[]; y: (value: number) => number; options: ChartOptions }
const drawn = new WeakMap<HTMLElement, Drawn>();
const clock = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' });
const dayClock = new Intl.DateTimeFormat('de-DE', { weekday: 'short', hour: '2-digit', minute: '2-digit' });

function attachCursor(target: HTMLElement): void {
  const plot = target.querySelector<HTMLElement>('.chart-plot')!;
  const cursor = target.querySelector<HTMLElement>('.chart-cursor')!;
  const dot = target.querySelector<HTMLElement>('.chart-dot')!;
  const tip = target.querySelector<HTMLElement>('.chart-tip')!;
  const hide = (): void => { cursor.hidden = dot.hidden = tip.hidden = true; };
  const show = (event: PointerEvent): void => {
    const state = drawn.get(target);
    const box = plot.getBoundingClientRect();
    if (!state || target.hidden || !box.width) return hide();
    const { points, y, options } = state;
    const fraction = (event.clientX - box.left) / box.width;
    const [time, value] = points[nearestIndex(points, fraction)]!;
    const first = points[0]![0], last = points[points.length - 1]![0];
    const left = (time - first) / (last - first || 1) * 100;
    const top = y(value) / 60 * 100;
    const date = new Date(time);
    const sameDay = date.toDateString() === new Date().toDateString();
    cursor.style.left = dot.style.left = `${left}%`;
    dot.style.top = `${top}%`;
    tip.textContent = `${options.format(value)} · ${(sameDay ? clock : dayClock).format(date)}`;
    tip.style.left = `${left}%`;
    tip.style.transform = `translateX(${left < 25 ? '0' : left > 75 ? '-100%' : '-50%'})`;
    tip.style.top = top < 50 ? 'auto' : '2px';
    tip.style.bottom = top < 50 ? '2px' : 'auto';
    cursor.hidden = dot.hidden = tip.hidden = false;
  };
  plot.addEventListener('pointermove', show);
  plot.addEventListener('pointerdown', show);
  plot.addEventListener('pointerleave', hide);
  plot.addEventListener('pointercancel', hide);
}

/** Fills the markup from chartHtml; hides it when there is no usable series. Bearings are drawn as dots on a fixed 0-360 scale. */
export function drawChart(target: HTMLElement, points: Point[] | null | undefined, options: ChartOptions): void {
  const { format, unit } = options;
  if (!points || points.length < 2) { target.hidden = true; return; }
  const bearings = unit === '°';
  const values = points.map((point) => point[1]);
  const low = Math.min(...values), high = Math.max(...values);
  const span = Math.max(high - low, MIN_SPAN[unit] ?? 1), middle = (low + high) / 2;
  const min = bearings ? 0 : middle - span * 0.55, max = bearings ? 360 : middle + span * 0.55;
  const first = points[0]![0], last = points[points.length - 1]![0];
  const x = (time: number): string => ((time - first) / (last - first || 1) * 200).toFixed(1);
  const y = (value: number): string => (56 - (value - min) / (max - min) * 52).toFixed(1);
  const set = (selector: string, d: string): void => target.querySelector(selector)!.setAttribute('d', d);
  const line = points.map((point, index) => `${index ? 'L' : 'M'}${x(point[0])} ${y(point[1])}`).join(' ');
  set('.line', bearings ? '' : line);
  set('.area', bearings ? '' : `${line} L200 60 L0 60 Z`);
  set('.dots', bearings ? points.map((point) => `M${x(point[0])} ${y(point[1])}h0`).join('') : '');
  set('.zero', min < 0 && max > 0 ? `M0 ${y(0)}H200` : '');
  const range = `${format(low)} bis ${format(high)}`;
  target.querySelector('.chart-range')!.textContent = range;
  target.setAttribute('aria-label', `Verlauf der letzten 24 Stunden: ${range}`);
  if (!drawn.has(target)) attachCursor(target);
  drawn.set(target, { points, y: (value) => Number(y(value)), options });
  target.hidden = false;
}

/** Curves are cached for a few minutes (the host caches too); a failure is remembered briefly, never drawn. */
export function createHistoryClient(api: (path: string) => URL, visualId: string, ttlMs = 300_000) {
  const cache = new Map<string, { at: number; points: Point[] | null }>();
  const pending = new Map<string, Promise<Point[] | null>>();

  async function load(metric: string): Promise<Point[] | null> {
    try {
      const response = await fetch(api(`apps/${visualId}/history?metric=${encodeURIComponent(metric)}`), { credentials: 'same-origin', cache: 'no-store' });
      if (!response.ok) return null;
      const data = await response.json() as { points?: unknown };
      return Array.isArray(data.points)
        ? data.points.filter((point): point is Point => Array.isArray(point) && point.length === 2 && Number.isFinite(point[0]) && Number.isFinite(point[1]))
        : null;
    } catch { return null; }
  }

  return {
    peek: (metric: string): Point[] | null | undefined => cache.get(metric)?.points,
    async get(metric: string, force = false): Promise<Point[] | null> {
      const hit = cache.get(metric);
      if (!force && hit && Date.now() - hit.at < (hit.points ? ttlMs : 30_000)) return hit.points;
      let request = pending.get(metric);
      if (!request) {
        request = load(metric).then((points) => { cache.set(metric, { at: Date.now(), points }); return points; }).finally(() => pending.delete(metric));
        pending.set(metric, request);
      }
      return request;
    },
    clear: (): void => { cache.clear(); },
  };
}
