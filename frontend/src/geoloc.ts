// Position GPS et itinéraire routier jusqu'à la foire.
// Le calage `geo` relie les pixels du plan aux pixels « monde » Web Mercator (zoom geo.zoom).
import type { Geo } from "./types";

type Pt = [number, number];
export type LatLng = [number, number];
export type Mode = "voiture" | "pied";

const taille = (geo: Geo) => 256 * 2 ** geo.zoom;

export function latLngVersPlan(geo: Geo, [lat, lng]: LatLng): Pt {
  const n = taille(geo);
  const s = Math.sin((lat * Math.PI) / 180);
  const gx = ((lng + 180) / 360) * n;
  const gy = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n;
  const u = gx - geo.c, v = gy - geo.d, det = geo.a * geo.a + geo.b * geo.b;
  return [(geo.a * u + geo.b * v) / det, (-geo.b * u + geo.a * v) / det];
}

export function planVersLatLng(geo: Geo, [x, y]: Pt): LatLng {
  const n = taille(geo);
  const gx = geo.a * x - geo.b * y + geo.c, gy = geo.b * x + geo.a * y + geo.d;
  const lng = (gx / n) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * gy) / n))) * 180) / Math.PI;
  return [lat, lng];
}

/** Distance en mètres entre deux points GPS. */
export function metresEntre([la1, lo1]: LatLng, [la2, lo2]: LatLng) {
  const r = Math.PI / 180;
  const x = (lo2 - lo1) * r * Math.cos(((la1 + la2) / 2) * r), y = (la2 - la1) * r;
  return Math.hypot(x, y) * 6371000;
}

export interface Route {
  points: LatLng[];
  metres: number;
  secondes: number;
}

// Calcul d'itinéraire OpenStreetMap (OSRM, serveurs FOSSGIS) : gratuit, sans clé, CORS ouvert.
const SERVEUR = { voiture: "routed-car", pied: "routed-foot" } as const;

export async function calculerRoute(depart: LatLng, arrivee: LatLng, mode: Mode, signal?: AbortSignal): Promise<Route> {
  const c = (p: LatLng) => `${p[1].toFixed(6)},${p[0].toFixed(6)}`;
  const url = `https://routing.openstreetmap.de/${SERVEUR[mode]}/route/v1/driving/${c(depart)};${c(arrivee)}?overview=full&geometries=geojson`;
  const r = await fetch(url, { signal });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = await r.json();
  const route = j.routes?.[0];
  if (!route) throw new Error("aucun itinéraire");
  return {
    points: route.geometry.coordinates.map(([lng, lat]: number[]) => [lat, lng] as LatLng),
    metres: route.distance,
    secondes: route.duration,
  };
}

/**
 * Ce qui reste de la route à partir de la position : on retire la partie déjà parcourue
 * (projection sur le segment le plus proche). Renvoie aussi l'écart à la route, en mètres.
 */
export function resteDeRoute(route: LatLng[], pos: LatLng): { reste: LatLng[]; metres: number; ecart: number } {
  let best = 0, bt = 0, bd = Infinity;
  const k = Math.cos((pos[0] * Math.PI) / 180);
  for (let i = 1; i < route.length; i++) {
    const [ay, ax] = route[i - 1], [by, bx] = route[i];
    const dx = (bx - ax) * k, dy = by - ay;
    const l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, (((pos[1] - ax) * k) * dx + (pos[0] - ay) * dy) / l2)) : 0;
    const d = metresEntre(pos, [ay + t * (by - ay), ax + t * (bx - ax)]);
    if (d < bd) { bd = d; best = i; bt = t; }
  }
  if (route.length < 2) return { reste: route, metres: 0, ecart: Infinity };
  const [ay, ax] = route[best - 1], [by, bx] = route[best];
  const reste: LatLng[] = [[ay + bt * (by - ay), ax + bt * (bx - ax)], ...route.slice(best)];
  let metres = 0;
  for (let i = 1; i < reste.length; i++) metres += metresEntre(reste[i - 1], reste[i]);
  return { reste, metres, ecart: bd };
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
