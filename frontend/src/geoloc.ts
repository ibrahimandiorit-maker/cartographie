// Position GPS de la personne, convertie en pixels du plan (guidage dans la foire).
// Le calage `geo` relie les pixels du plan aux pixels « monde » Web Mercator (zoom geo.zoom).
import type { Geo } from "./types";

type Pt = [number, number];
export type LatLng = [number, number];

const taille = (geo: Geo) => 256 * 2 ** geo.zoom;

export function latLngVersPlan(geo: Geo, [lat, lng]: LatLng): Pt {
  const n = taille(geo);
  const s = Math.sin((lat * Math.PI) / 180);
  const gx = ((lng + 180) / 360) * n;
  const gy = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n;
  const u = gx - geo.c, v = gy - geo.d, det = geo.a * geo.a + geo.b * geo.b;
  return [(geo.a * u + geo.b * v) / det, (-geo.b * u + geo.a * v) / det];
}

/** Distance en mètres entre deux points GPS. */
export function metresEntre([la1, lo1]: LatLng, [la2, lo2]: LatLng) {
  const r = Math.PI / 180;
  const x = (lo2 - lo1) * r * Math.cos(((la1 + la2) / 2) * r), y = (la2 - la1) * r;
  return Math.hypot(x, y) * 6371000;
}

/** Cap (degrés, 0 = nord, sens horaire) pour aller de `a` à `b`. */
export function capEntre([la1, lo1]: LatLng, [la2, lo2]: LatLng) {
  const x = (lo2 - lo1) * Math.cos(((la1 + la2) / 2) * (Math.PI / 180)), y = la2 - la1;
  return ((Math.atan2(x, y) * 180) / Math.PI + 360) % 360;
}

/** Un cap géographique, exprimé comme direction unitaire dans le repère du plan. */
export function capVersPlan(geo: Geo, ll: LatLng, deg: number): Pt {
  const r = (deg * Math.PI) / 180, e = 1e-4;
  const a = latLngVersPlan(geo, ll);
  const b = latLngVersPlan(geo, [ll[0] + Math.cos(r) * e, ll[1] + (Math.sin(r) * e) / Math.cos((ll[0] * Math.PI) / 180)]);
  const dx = b[0] - a[0], dy = b[1] - a[1], n = Math.hypot(dx, dy) || 1;
  return [dx / n, dy / n];
}
