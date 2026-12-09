// Itinéraire à pied depuis l'entrée principale : A* sur une grille du plan.
// On marche dans l'enceinte de la foire, en contournant les bâtiments ;
// seul le bâtiment de destination est « ouvert » (on y entre pour rejoindre le stand).
import type { Carte } from "./types";

type Pt = [number, number];

/** Taille d'une case de la grille, en pixels du plan (≈ 1,7 m). */
const CASE = 4;

/**
 * Enceinte praticable (pixels du plan) : le périphérique intérieur de la foire,
 * plus la partie ouest (hangars, parking 3). Relevé sur le plan et vérifié sur l'image satellite.
 */
export const ENCEINTE: Pt[] = [
  [505, 30], [600, 52], [900, 58], [1060, 85], [1200, 150], [1300, 250], [1360, 400],
  [1372, 560], [1368, 720], [1330, 900], [1250, 1060], [1130, 1190], [1000, 1268],
  [800, 1290], [640, 1250], [540, 1150], [470, 1000], [440, 935], [30, 935], [30, 560],
  [120, 495], [300, 270], [420, 190], [495, 110],
];

/**
 * Allées principales du plan (pixels) : on y marche « moins cher », les trajets suivent donc les routes
 * au lieu de couper à travers les espaces non relevés.
 */
const ALLEES: Pt[][] = [
  // Allée centrale, de l'entrée principale vers le sud, puis le long du Pavillon Sénégal.
  [[540, 40], [535, 120], [530, 450], [528, 800], [560, 835], [620, 845], [900, 845]],
  // Périphérique intérieur.
  [[545, 62], [700, 64], [900, 66], [1050, 85], [1180, 140], [1290, 240], [1350, 390], [1365, 560],
    [1360, 720], [1320, 900], [1240, 1060], [1120, 1190], [1000, 1262], [800, 1282], [650, 1245],
    [560, 1160], [490, 1020], [450, 930]],
  // Entre le Pavillon Orange et le Pavillon Brun.
  [[900, 845], [945, 790], [975, 718], [1150, 712], [1355, 705]],
  // Galerie Sénégal → Orange (le long du Pavillon Nef), et l'allée de l'esplanade Orange.
  [[830, 548], [1000, 548], [1330, 548]],
  [[982, 548], [982, 715]],
  // Allée de la gendarmerie, prolongée vers la galerie qui mène au Pavillon Orange.
  [[545, 598], [650, 601], [700, 591], [812, 572], [860, 552]],
  // Côté ouest : vers les hangars et le parking 3.
  [[528, 800], [450, 930], [30, 930]],
];
const COUT_ALLEE = 0.45;

/** Catégories qu'on traverse à pied (pas des bâtiments). */
const PRATICABLE = new Set(["esplanade", "parking", "entree", "securite"]);

function dansPolygone([x, y]: Pt, poly: Pt[]) {
  let dedans = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) dedans = !dedans;
  }
  return dedans;
}

export interface Grille {
  l: number;
  h: number;
  /** -1 : hors enceinte, 0 : libre, k > 0 : bâtiment n° k (index de zone + 1). */
  cases: Int16Array;
  /** Surcoût près des murs : on marche au milieu des allées. */
  cout: Float32Array;
  zones: string[];
}

export function construireGrille(carte: Carte): Grille {
  const l = Math.ceil(carte.plan.largeur / CASE);
  const h = Math.ceil(carte.plan.hauteur / CASE);
  const cases = new Int16Array(l * h);
  const zones = carte.zones.map((z) => z.id);
  const batiments = carte.zones
    .map((z, i) => ({ k: i + 1, forme: z.forme as Pt[] | undefined, cat: z.categorie }))
    .filter((b) => b.forme && !PRATICABLE.has(b.cat));
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < l; i++) {
      const p: Pt = [(i + 0.5) * CASE, (j + 0.5) * CASE];
      let v = dansPolygone(p, ENCEINTE) ? 0 : -1;
      if (v === 0) for (const b of batiments) if (dansPolygone(p, b.forme!)) { v = b.k; break; }
      cases[j * l + i] = v;
    }
  }
  // Surcoût dégressif jusqu'à 3 cases d'un obstacle.
  const cout = new Float32Array(l * h).fill(1);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < l; i++) {
      if (cases[j * l + i] !== 0) continue;
      let dmin = 4;
      for (let dj = -3; dj <= 3; dj++) {
        for (let di = -3; di <= 3; di++) {
          const x = i + di, y = j + dj;
          if (x < 0 || y < 0 || x >= l || y >= h || cases[y * l + x] !== 0) dmin = Math.min(dmin, Math.max(Math.abs(di), Math.abs(dj)));
        }
      }
      cout[j * l + i] = 1 + (4 - dmin) * 0.6;
    }
  }
  // Bonus des allées : cases à moins de 10 px d'un segment d'allée.
  for (const allee of ALLEES) {
    for (let k = 1; k < allee.length; k++) {
      const [ax, ay] = allee[k - 1], [bx, by] = allee[k];
      const n = Math.ceil(Math.hypot(bx - ax, by - ay) / (CASE / 2));
      for (let m = 0; m <= n; m++) {
        const x = ax + ((bx - ax) * m) / n, y = ay + ((by - ay) * m) / n;
        const i0 = Math.floor(x / CASE), j0 = Math.floor(y / CASE);
        for (let dj = -2; dj <= 2; dj++) {
          for (let di = -2; di <= 2; di++) {
            const i = i0 + di, j = j0 + dj;
            if (i < 0 || j < 0 || i >= l || j >= h || cases[j * l + i] !== 0) continue;
            if (di * di + dj * dj > 5) continue;
            cout[j * l + i] = Math.min(cout[j * l + i], COUT_ALLEE);
          }
        }
      }
    }
  }
  return { l, h, cases, cout, zones };
}

/** Tas binaire minimal pour l'A*. */
class Tas {
  private n: number[] = [];
  private p: number[] = [];
  get taille() { return this.n.length; }
  pousser(noeud: number, prio: number) {
    const n = this.n, p = this.p;
    n.push(noeud); p.push(prio);
    let i = n.length - 1;
    while (i > 0) {
      const m = (i - 1) >> 1;
      if (p[m] <= p[i]) break;
      [n[m], n[i]] = [n[i], n[m]]; [p[m], p[i]] = [p[i], p[m]];
      i = m;
    }
  }
  extraire() {
    const n = this.n, p = this.p;
    const top = n[0];
    const dn = n.pop()!, dp = p.pop()!;
    if (n.length) {
      n[0] = dn; p[0] = dp;
      let i = 0;
      for (;;) {
        const a = 2 * i + 1, b = a + 1;
        let m = i;
        if (a < n.length && p[a] < p[m]) m = a;
        if (b < n.length && p[b] < p[m]) m = b;
        if (m === i) break;
        [n[m], n[i]] = [n[i], n[m]]; [p[m], p[i]] = [p[i], p[m]];
        i = m;
      }
    }
    return top;
  }
}

export interface Itineraire {
  /** Points du trajet, en pixels du plan, de l'entrée à la destination. */
  points: Pt[];
  metres: number;
  minutes: number;
}

/**
 * Trajet de `depart` à `arrivee` (pixels du plan). `zoneOuverte` : bâtiment où l'on a le droit
 * d'entrer (celui de la destination).
 */
export function calculerItineraire(
  g: Grille, depart: Pt, arrivee: Pt, zoneOuverte: string | null, metresParPx: number,
): Itineraire | null {
  const ouverte = zoneOuverte ? g.zones.indexOf(zoneOuverte) + 1 : -99;
  const libre = (c: number) => g.cases[c] === 0 || g.cases[c] === ouverte;
  const versCase = ([x, y]: Pt) =>
    Math.min(g.h - 1, Math.max(0, Math.floor(y / CASE))) * g.l + Math.min(g.l - 1, Math.max(0, Math.floor(x / CASE)));

  // Départ / arrivée hors des cases libres (dans un mur, hors enceinte) : on prend la case libre la plus proche.
  const plusProcheLibre = (c0: number) => {
    if (libre(c0)) return c0;
    const i0 = c0 % g.l, j0 = Math.floor(c0 / g.l);
    for (let r = 1; r < 60; r++) {
      let best = -1, bd = Infinity;
      for (let dj = -r; dj <= r; dj++) {
        for (let di = -r; di <= r; di++) {
          if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
          const i = i0 + di, j = j0 + dj;
          if (i < 0 || j < 0 || i >= g.l || j >= g.h) continue;
          const c = j * g.l + i;
          const d = di * di + dj * dj;
          if (libre(c) && d < bd) { bd = d; best = c; }
        }
      }
      if (best >= 0) return best;
    }
    return -1;
  };
  const s = plusProcheLibre(versCase(depart));
  const t = plusProcheLibre(versCase(arrivee));
  if (s < 0 || t < 0) return null;

  const ti = t % g.l, tj = Math.floor(t / g.l);
  const hEst = (c: number) => {
    const dx = Math.abs((c % g.l) - ti), dy = Math.abs(Math.floor(c / g.l) - tj);
    return (Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy)) * COUT_ALLEE;
  };
  const dist = new Float32Array(g.l * g.h).fill(Infinity);
  const prec = new Int32Array(g.l * g.h).fill(-1);
  const ferme = new Uint8Array(g.l * g.h);
  const tas = new Tas();
  dist[s] = 0;
  tas.pousser(s, hEst(s));
  const voisins = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
  while (tas.taille) {
    const c = tas.extraire();
    if (c === t) break;
    if (ferme[c]) continue;
    ferme[c] = 1;
    const ci = c % g.l, cj = Math.floor(c / g.l);
    for (const [di, dj, k] of voisins) {
      const i = ci + di, j = cj + dj;
      if (i < 0 || j < 0 || i >= g.l || j >= g.h) continue;
      const n = j * g.l + i;
      if (ferme[n] || !libre(n)) continue;
      // Pas de diagonale qui rase un coin de mur.
      if (di && dj && (!libre(cj * g.l + i) || !libre(j * g.l + ci))) continue;
      const nd = dist[c] + k * g.cout[n];
      if (nd < dist[n]) {
        dist[n] = nd;
        prec[n] = c;
        tas.pousser(n, nd + hEst(n));
      }
    }
  }
  if (prec[t] < 0 && t !== s) return null;

  const cases: number[] = [];
  for (let c = t; c >= 0; c = prec[c]) cases.push(c);
  cases.reverse();

  // Lissage : un raccourci en ligne droite n'est gardé que s'il ne coûte pas plus cher que le trajet
  // (on reste donc sur les allées au lieu de couper les virages par les bas-côtés).
  const cumul = [0];
  for (let i = 1; i < cases.length; i++) {
    const a = cases[i - 1], b = cases[i];
    const diag = a % g.l !== b % g.l && Math.floor(a / g.l) !== Math.floor(b / g.l);
    cumul.push(cumul[i - 1] + (diag ? Math.SQRT2 : 1) * g.cout[b]);
  }
  const coutDroit = (a: number, b: number) => {
    let x0 = a % g.l, y0 = Math.floor(a / g.l);
    const x1 = b % g.l, y1 = Math.floor(b / g.l);
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy, somme = 0, n = 0;
    for (;;) {
      const c = y0 * g.l + x0;
      if (!libre(c)) return Infinity;
      somme += g.cout[c]; n++;
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
    return (somme / n) * Math.hypot(dx, dy);
  };
  const gardes = [0];
  let ancre = 0;
  for (let i = 2; i < cases.length; i++) {
    if (coutDroit(cases[ancre], cases[i]) > (cumul[i] - cumul[ancre]) * 1.03 + 0.5) {
      ancre = i - 1;
      gardes.push(ancre);
    }
  }
  if (cases.length > 1) gardes.push(cases.length - 1);

  const centreCase = (c: number): Pt => [((c % g.l) + 0.5) * CASE, (Math.floor(c / g.l) + 0.5) * CASE];
  const points: Pt[] = [depart, ...gardes.map((i) => centreCase(cases[i])), arrivee];
  let px = 0;
  for (let i = 1; i < points.length; i++) px += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  const metres = px * metresParPx;
  return { points, metres, minutes: metres / 75 }; // 4,5 km/h
}

/** Le point (pixels du plan) est-il dans l'enceinte de la foire ? */
export const dansEnceinte = (p: Pt) => dansPolygone(p, ENCEINTE);
