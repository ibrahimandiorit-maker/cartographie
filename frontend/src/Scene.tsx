import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { CameraControls, Edges, Html, Line, useTexture } from "@react-three/drei";
import * as THREE from "three";
import CameraControlsImpl from "camera-controls";
import { actionClavier, naviguer } from "./navigation";
import { ENCEINTE } from "./itineraire";
import { ICONES } from "./icones";
import { DoorOpen } from "lucide-react";
import { CATEGORIES, ECHELLE, type Carte, type Geo, type Stand, type Vue, type Zone } from "./types";

type Pt = [number, number];

interface Props {
  carte: Carte;
  selection: string | null;
  standSel: string | null;
  survol: string | null;
  visibles: Set<string>;
  vue: Vue;
  resetToken: number;
  /** Trajet à pied depuis l'entrée principale (pixels du plan), ou null. */
  itineraire: Pt[] | null;
  /** Incrémenté pour rejouer la visite guidée du trajet. */
  trajetToken: number;
  /** Le trajet à pied part de la position GPS (on est déjà dans la foire). */
  departIci: boolean;
  /** Position GPS (pixels du plan) et rayon de précision. */
  position: { pt: Pt; precisionPx: number } | null;
  /** Cap de la personne (direction unitaire dans le plan), lu à chaque image. */
  lireCap: () => Pt | null;
  /** La personne va-t-elle dans le bon sens ? (couleur de la flèche) */
  direction: "bon" | "moyen" | "mauvais" | null;
  /** La caméra suit la position. */
  suivre: boolean;
  /** Incrémenté : vue d'ensemble position → destination. */
  apercuToken: number;
  /** Incrémenté : caméra derrière la position, prête à suivre. */
  moiToken: number;
  /** L'utilisateur a touché la carte : on arrête de suivre. */
  onLacher: () => void;
  onSelect: (id: string | null) => void;
  onSelectStand: (id: string | null) => void;
  onSurvol: (id: string | null) => void;
  camRef: React.MutableRefObject<CameraControlsImpl | null>;
  /** Zones à cadrer (filtre actif) : la caméra se place pour toutes les voir. */
  cadrage: string[] | null;
}

/** Pixels du plan → coordonnées monde (X, Z), centrées sur le plan. */
function versMonde(carte: Carte, [x, y]: Pt): Pt {
  return [(x - carte.plan.largeur / 2) * ECHELLE, (y - carte.plan.hauteur / 2) * ECHELLE];
}

function centre(carte: Carte, z: Zone): Pt {
  if (z.point) return versMonde(carte, z.point);
  const pts = z.forme!.map((p) => versMonde(carte, p));
  const sx = pts.reduce((a, p) => a + p[0], 0);
  const sz = pts.reduce((a, p) => a + p[1], 0);
  return [sx / pts.length, sz / pts.length];
}

const TUILES = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile";

/**
 * Une dalle d'imagerie satellite : les tuiles Web Mercator d'un rectangle (zoom donné) sont
 * dessinées dans un canvas, puis posées au sol grâce au calage plan ↔ satellite.
 */
function DalleSatellite({ carte, geo, zoom, marge, y, ordre }: {
  carte: Carte; geo: Geo; zoom: number; marge: number; y: number; ordre: number;
}) {
  const { texture, geometrie } = useMemo(() => {
    const f = 2 ** (geo.zoom - zoom); // pixels au zoom du calage par pixel de ce zoom
    const versGlobal = ([x, yy]: Pt): Pt => [geo.a * x - geo.b * yy + geo.c, geo.b * x + geo.a * yy + geo.d];
    const versPlan = ([gx, gy]: Pt): Pt => {
      const u = gx - geo.c, v = gy - geo.d, det = geo.a * geo.a + geo.b * geo.b;
      return [(geo.a * u + geo.b * v) / det, (-geo.b * u + geo.a * v) / det];
    };
    const W = carte.plan.largeur, H = carte.plan.hauteur;
    const coins = ([[0, 0], [W, 0], [W, H], [0, H]] as Pt[]).map(versGlobal);
    const gxs = coins.map((p) => p[0]), gys = coins.map((p) => p[1]);
    const tx0 = Math.floor((Math.min(...gxs) - marge) / f / 256), tx1 = Math.floor((Math.max(...gxs) + marge) / f / 256);
    const ty0 = Math.floor((Math.min(...gys) - marge) / f / 256), ty1 = Math.floor((Math.max(...gys) + marge) / f / 256);
    const nx = tx1 - tx0 + 1, ny = ty1 - ty0 + 1;

    const canvas = document.createElement("canvas");
    canvas.width = nx * 256;
    canvas.height = ny * 256;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#c9c2b4";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8;
    for (let tx = tx0; tx <= tx1; tx++) {
      for (let ty = ty0; ty <= ty1; ty++) {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.onload = () => { ctx.drawImage(img, (tx - tx0) * 256, (ty - ty0) * 256); texture.needsUpdate = true; };
        img.src = `${TUILES}/${zoom}/${ty}/${tx}`;
      }
    }

    // Les 4 coins de la dalle, ramenés en coordonnées monde.
    const g = (tx: number, ty: number) => {
      const [x, z] = versMonde(carte, versPlan([tx * 256 * f, ty * 256 * f]));
      return [x, y, z];
    };
    const geometrie = new THREE.BufferGeometry();
    geometrie.setAttribute("position", new THREE.Float32BufferAttribute(
      [...g(tx0, ty0), ...g(tx1 + 1, ty0), ...g(tx1 + 1, ty1 + 1), ...g(tx0, ty1 + 1)], 3));
    geometrie.setAttribute("uv", new THREE.Float32BufferAttribute([0, 1, 1, 1, 1, 0, 0, 0], 2));
    geometrie.setIndex([0, 2, 1, 0, 3, 2]);
    geometrie.computeVertexNormals();
    return { texture, geometrie };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [carte, geo, zoom, marge, y]);
  useEffect(() => () => { texture.dispose(); geometrie.dispose(); }, [texture, geometrie]);
  return (
    <mesh geometry={geometrie} renderOrder={ordre}>
      <meshBasicMaterial map={texture} side={THREE.DoubleSide} toneMapped={false} depthWrite={false} />
    </mesh>
  );
}

function SolSatellite({ carte, geo }: { carte: Carte; geo: Geo }) {
  return (
    <group>
      {/* Le site seul, en détail (zoom 18) : les alentours sont masqués (voir Contour). */}
      <DalleSatellite carte={carte} geo={geo} zoom={18} marge={120} y={-0.02} ordre={-10} />
    </group>
  );
}

/** Fond autour de la foire : seule l'enceinte est visible, comme un plan de salon. */
const FOND = "#eef2f6";
/** Marge autour de l'enceinte (pixels du plan, ~17 m) pour ne rien couper en bordure. */
const MARGE_CONTOUR = 40;

/** Contour de l'enceinte agrandi de `d` pixels (décalage des côtés, sommets en onglet). */
function elargir(poly: Pt[], d: number): Pt[] {
  // Sens du polygone (aire signée) : les normales doivent pointer vers l'extérieur.
  let aire = 0;
  poly.forEach((p, i) => { const q = poly[(i + 1) % poly.length]; aire += p[0] * q[1] - q[0] * p[1]; });
  const sens = aire > 0 ? -1 : 1;
  const normale = (a: Pt, b: Pt): Pt => {
    const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
    return [(sens * dy) / l, (-sens * dx) / l];
  };
  return poly.map((p, i) => {
    const prec = poly[(i - 1 + poly.length) % poly.length], suiv = poly[(i + 1) % poly.length];
    const n1 = normale(prec, p), n2 = normale(p, suiv);
    const k = d / Math.max(0.35, 1 + n1[0] * n2[0] + n1[1] * n2[1]);
    return [p[0] + (n1[0] + n2[0]) * k, p[1] + (n1[1] + n2[1]) * k];
  });
}

/** Masque tout ce qui est hors de la foire (plan ou satellite) et trace le contour de l'enceinte. */
function Contour({ carte }: { carte: Carte }) {
  const { masque, bord } = useMemo(() => {
    const pts = elargir(ENCEINTE, MARGE_CONTOUR).map((p) => versMonde(carte, p));
    const L = 20000;
    // Dessiné dans le plan XY puis couché (comme les bâtiments) : y de la forme = -Z du monde.
    const forme = new THREE.Shape([[-L, -L], [L, -L], [L, L], [-L, L]].map(([x, y]) => new THREE.Vector2(x, y)));
    forme.holes.push(new THREE.Path(pts.map(([x, z]) => new THREE.Vector2(x, -z))));
    const bord = [...pts, pts[0]].map(([x, z]) => new THREE.Vector3(x, 0.12, z));
    return { masque: new THREE.ShapeGeometry(forme), bord };
  }, [carte]);
  return (
    <group>
      <mesh geometry={masque} rotation-x={-Math.PI / 2} position-y={0.06} renderOrder={1}>
        <meshBasicMaterial color={FOND} depthWrite={false} polygonOffset polygonOffsetFactor={-2} toneMapped={false} />
      </mesh>
      <Line points={bord} color="#0AAD47" lineWidth={3} depthWrite={false} renderOrder={2} />
    </group>
  );
}

function Sol({ carte }: { carte: Carte }) {
  // Chemin relatif à la base du site (le site peut être servi sous /cartographie/).
  const tex = useTexture(carte.plan.image.replace(/^\//, import.meta.env.BASE_URL));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const w = carte.plan.largeur * ECHELLE;
  const h = carte.plan.hauteur * ECHELLE;
  return (
    <group>
      <mesh rotation-x={-Math.PI / 2} position-y={-0.05} receiveShadow>
        <planeGeometry args={[w * 3, h * 3]} />
        <meshStandardMaterial color={FOND} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} receiveShadow>
        <planeGeometry args={[w, h]} />
        <meshStandardMaterial map={tex} />
      </mesh>
    </group>
  );
}

function Batiment({
  carte, zone, actif, survole, attenue, ouvert, afficherLabel, onSelect, onSurvol,
}: {
  carte: Carte; zone: Zone; actif: boolean; survole: boolean; attenue: boolean; ouvert: boolean; afficherLabel: boolean;
  onSelect: (id: string) => void; onSurvol: (id: string | null) => void;
}) {
  const cat = CATEGORIES[zone.categorie];
  const hauteur = cat.hauteur;
  const geometrie = useMemo(() => {
    const pts = zone.forme!.map((p) => versMonde(carte, p));
    // La forme est dessinée dans le plan XY puis couchée : y de la forme = -Z du monde.
    const shape = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
    return new THREE.ExtrudeGeometry(shape, { depth: hauteur, bevelEnabled: false });
  }, [carte, zone, hauteur]);
  const [cx, cz] = centre(carte, zone);
  const couleur = useMemo(() => {
    const c = new THREE.Color(cat.couleur);
    return actif || survole ? c.clone().lerp(new THREE.Color("#ffffff"), 0.25) : c;
  }, [cat.couleur, actif, survole]);

  const stop = (e: ThreeEvent<PointerEvent | MouseEvent>) => e.stopPropagation();

  return (
    <group>
      <mesh
        geometry={geometrie}
        // Zone ouverte : on laisse passer les clics vers les stands à l'intérieur.
        raycast={ouvert ? () => {} : THREE.Mesh.prototype.raycast}
        rotation-x={-Math.PI / 2}
        position-y={actif && !ouvert ? 0.6 : 0}
        castShadow
        receiveShadow
        onClick={(e) => { stop(e); if (e.delta > 6) return; onSelect(zone.id); }}
        onPointerOver={(e) => { stop(e); onSurvol(zone.id); document.body.style.cursor = "pointer"; }}
        onPointerOut={() => { onSurvol(null); document.body.style.cursor = ""; }}
      >
        <meshStandardMaterial
          color={couleur}
          transparent
          opacity={ouvert ? 0.1 : attenue ? 0.18 : 0.92}
          depthWrite={!ouvert}
          emissive={actif && !ouvert ? cat.couleur : "#000000"}
          emissiveIntensity={actif && !ouvert ? 0.35 : 0}
          roughness={0.55}
        />
        <Edges color={ouvert ? cat.couleur : actif ? "#111827" : "#ffffff"} threshold={20} />
      </mesh>
      {afficherLabel && !attenue && !ouvert && (
        <Html position={[cx, hauteur + 2.5, cz]} center distanceFactor={90} zIndexRange={[10, 0]} pointerEvents="none">
          <div className={`etiquette ${actif ? "active" : ""}`}>
            {zone.nom}
          </div>
        </Html>
      )}
    </group>
  );
}

/** Repère d'un lieu ponctuel (entrée, secours, services…) : épingle à l'icône de sa catégorie, taille fixe à l'écran. */
function Repere({
  carte, zone, actif, survole, attenue, onSelect, onSurvol,
}: {
  carte: Carte; zone: Zone; actif: boolean; survole: boolean; attenue: boolean;
  onSelect: (id: string) => void; onSurvol: (id: string | null) => void;
}) {
  const [x, z] = centre(carte, zone);
  if (attenue) return null;
  const cat = CATEGORIES[zone.categorie];
  const Icone = ICONES[zone.categorie];
  return (
    <Html position={[x, 0, z]} zIndexRange={[25, 15]} style={{ pointerEvents: "none" }}>
      <button
        type="button"
        className={`marqueur${actif ? " actif" : ""}${survole ? " survol" : ""}`}
        style={{ "--couleur": cat.couleur } as React.CSSProperties}
        onClick={() => onSelect(zone.id)}
        onPointerEnter={() => onSurvol(zone.id)}
        onPointerLeave={() => onSurvol(null)}
        aria-label={zone.nom}
      >
        <span className="pastille"><Icone size={16} strokeWidth={2.2} aria-hidden="true" /></span>
        {(actif || survole) && <span className="nom">{zone.nom}</span>}
      </button>
    </Html>
  );
}

const HAUTEUR_STAND = 1.1;

/** Côté du stand (unités 3D) : un stand de 12 m² fait ~7,5 px sur le plan, on garde la proportion des surfaces. */
function coteStand(s: Stand) {
  const px = Math.min(16, Math.max(6.5, Math.sqrt(s.surface_m2 ?? 12) * 2.2));
  return px * ECHELLE;
}

function Stands({
  carte, stands, standSel, onSelectStand,
}: {
  carte: Carte; stands: Stand[]; standSel: string | null; onSelectStand: (id: string | null) => void;
}) {
  const [survol, setSurvol] = useState<string | null>(null);
  return (
    <group>
      {stands.map((s) => {
        const [x, z] = versMonde(carte, [s.x, s.y]);
        const c = coteStand(s);
        const actif = s.id === standSel;
        const survole = s.id === survol;
        return (
          <group key={s.id} position={[x, 0, z]}>
            <mesh
              position-y={(actif ? HAUTEUR_STAND * 1.8 : HAUTEUR_STAND) / 2}
              scale-y={actif ? 1.8 : 1}
              castShadow
              onClick={(e) => { e.stopPropagation(); if (e.delta > 6) return; onSelectStand(s.id); }}
              onPointerOver={(e) => { e.stopPropagation(); setSurvol(s.id); document.body.style.cursor = "pointer"; }}
              onPointerOut={() => { setSurvol(null); document.body.style.cursor = ""; }}
            >
              <boxGeometry args={[c, HAUTEUR_STAND, c]} />
              <meshStandardMaterial
                color={actif ? "#e8833a" : survole ? "#fff7ed" : "#fde3cc"}
                emissive={actif ? "#e8833a" : "#000000"}
                emissiveIntensity={actif ? 0.4 : 0}
              />
              <Edges color={actif ? "#7c2d12" : "#c2602a"} />
            </mesh>
            <Html position={[0, (actif ? HAUTEUR_STAND * 1.8 : HAUTEUR_STAND) + 0.3, 0]} center distanceFactor={22} zIndexRange={[20, 10]} pointerEvents="none">
              <div
                className={`num-stand ${actif ? "active" : ""}`}
              >
                {s.numero}
              </div>
            </Html>
          </group>
        );
      })}
    </group>
  );
}

/** Le trajet au sol : un ruban bleu en pointillés qui avance vers la destination. */
function Trajet({ carte, points, etiquette }: { carte: Carte; points: Pt[]; etiquette: boolean }) {
  const [fond, monde] = useMemo(() => {
    const a = (y: number) => points.map((p) => { const [x, z] = versMonde(carte, p); return new THREE.Vector3(x, y, z); });
    return [a(0.3), a(0.45)];
  }, [carte, points]);
  const ref = useRef<any>(null);
  useFrame((_, dt) => {
    const m = ref.current?.material;
    if (m) m.dashOffset -= dt * 3;
  });
  const debut = monde[0];
  return (
    <group>
      <Line points={fond} color="#ffffff" lineWidth={10} transparent opacity={0.9} depthWrite={false} renderOrder={5} />
      <Line ref={ref} points={monde} color="#2563eb" lineWidth={6} dashed dashSize={1.6} gapSize={0.9} depthWrite={false} renderOrder={6} />
      {etiquette && (
        <Html position={[debut.x, 3.5, debut.z]} center zIndexRange={[30, 20]} pointerEvents="none">
          <div className="etiquette depart"><DoorOpen size={13} aria-hidden="true" /> Entrée principale</div>
        </Html>
      )}
    </group>
  );
}

/** Point bleu de la position GPS, avec le cercle de précision. */
function MaPosition({ carte, pt, precisionPx, lireCap, direction }: {
  carte: Carte; pt: Pt; precisionPx: number; lireCap: () => Pt | null; direction: Props["direction"];
}) {
  const [x, z] = versMonde(carte, pt);
  const fleche = useRef<HTMLDivElement>(null);
  const lire = useRef(lireCap);
  lire.current = lireCap;
  const a = useMemo(() => new THREE.Vector3(), []), b = useMemo(() => new THREE.Vector3(), []);
  // La flèche tourne avec le cap de la personne ET avec la caméra (angle mesuré à l'écran).
  useFrame(({ camera, size }) => {
    const el = fleche.current;
    if (!el) return;
    const v = lire.current();
    if (!v) { el.style.display = "none"; return; }
    el.style.display = "";
    a.set(x, 0, z).project(camera);
    b.set(x + v[0], 0, z + v[1]).project(camera);
    const sx = (b.x - a.x) * size.width, sy = -(b.y - a.y) * size.height;
    el.style.transform = `rotate(${(Math.atan2(sx, -sy) * 180) / Math.PI}deg)`;
  });
  return (
    <group position={[x, 0, z]}>
      <mesh rotation-x={-Math.PI / 2} position-y={0.7} renderOrder={9}>
        <circleGeometry args={[Math.max(precisionPx * ECHELLE, 0.6), 48]} />
        <meshBasicMaterial color="#2563eb" transparent opacity={0.16} depthWrite={false} />
      </mesh>
      <Html center zIndexRange={[40, 30]} pointerEvents="none">
        <div className="moi-conteneur">
          <div ref={fleche} className={`moi-cap ${direction ?? ""}`} style={{ display: "none" }}><span /></div>
          <div className="moi" />
        </div>
      </Html>
    </group>
  );
}

/**
 * Orientation de la carte : l'entrée principale en bas de l'écran, comme quand on arrive à pied.
 * Renvoie la rotation à appliquer à un décalage caméra (a, b) exprimé pour une vue « regard vers
 * le nord » (caméra au sud de sa cible, b > 0) : le décalage pointe alors vers l'entrée.
 */
function orientation(carte: Carte): (a: number, b: number) => Pt {
  const p = carte.zones.find((z) => z.categorie === "entree" && z.point)?.point;
  if (!p) return (a, b) => [a, b];
  const [ex, ez] = versMonde(carte, p);
  const l = Math.hypot(ex, ez) || 1;
  const [sx, sz] = [ex / l, ez / l]; // direction centre → entrée
  return (a, b) => [sz * a + sx * b, -sx * a + sz * b];
}

/** Demi-côté (unités monde) de la zone où la caméra peut aller : le site. */
const PORTEE_SITE = 85;

/** Caméra de la visite : derrière le marcheur, en hauteur, le regard un peu en avant. */
const RECUL = 26, AVANCE = 10, HAUTEUR_VISITE = 22;

/** Point du trajet à l'abscisse curviligne `s` (unités monde). */
function pointA(pts: THREE.Vector3[], cumul: number[], s: number): THREE.Vector3 {
  if (s <= 0) {
    const d = pts[1].clone().sub(pts[0]).normalize();
    return pts[0].clone().addScaledVector(d, s);
  }
  for (let i = 1; i < pts.length; i++) {
    if (s <= cumul[i]) {
      const t = (s - cumul[i - 1]) / (cumul[i] - cumul[i - 1] || 1);
      return pts[i - 1].clone().lerp(pts[i], t);
    }
  }
  return pts[pts.length - 1].clone();
}

function Controles({
  carte, selection, standSel, vue, resetToken, camRef, cadrage, itineraire, trajetToken,
  position, suivre, apercuToken, moiToken, onLacher, etendue,
}: Pick<Props, "carte" | "selection" | "standSel" | "vue" | "resetToken" | "camRef" | "cadrage" | "itineraire" | "trajetToken"
  | "position" | "suivre" | "apercuToken" | "moiToken" | "onLacher"> & { etendue: number }) {
  const ref = useRef<CameraControlsImpl>(null);
  const tourner = useMemo(() => orientation(carte), [carte]);
  /** Caméra au-dessus de (x, z), décalée de (a, b) dans l'orientation de la carte (entrée en bas). */
  const regarder = (c: CameraControlsImpl, x: number, y: number, z: number, a: number, b: number) => {
    const [da, db] = tourner(a, b);
    c.setLookAt(x + da, y, z + db, x, 0, z, true);
  };
  // Visite guidée : la caméra part de l'entrée et suit le trajet jusqu'à la destination.
  const visite = useRef<{ pts: THREE.Vector3[]; cumul: number[]; s: number; vitesse: number; attente: number; fin: () => void } | null>(null);
  const el = useThree((s) => s.gl.domElement);

  useEffect(() => {
    const c = ref.current;
    if (!c || !cadrage || cadrage.length === 0) return;
    const pts = carte.zones
      .filter((z) => cadrage.includes(z.id))
      .flatMap((z) => (z.forme ?? (z.point ? [z.point] : [])).map((p) => versMonde(carte, p)));
    const xs = pts.map((p) => p[0]);
    const zs = pts.map((p) => p[1]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const cz = (Math.min(...zs) + Math.max(...zs)) / 2;
    const d = Math.max(25, Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)) * 1.15;
    if (vue === "2d") regarder(c, cx, d * 1.2, cz, 0, 0.01);
    else regarder(c, cx, d * 0.8, cz, 0, d * 0.9);
  }, [carte, cadrage, vue]);

  const etendueRef = useRef(etendue);
  etendueRef.current = etendue;

  // Réglages « carte » : glisser = se déplacer sur le sol, clic droit (ou Maj + glisser) = tourner,
  // molette / pincement = zoom vers le curseur. Au doigt : 1 doigt = déplacer, 2 doigts = zoom + rotation.
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    camRef.current = c;
    if (import.meta.env.DEV) (window as unknown as { __cam: CameraControlsImpl }).__cam = c; // tests (dev uniquement)
    const A = CameraControlsImpl.ACTION;
    c.mouseButtons.left = A.TRUCK;
    c.mouseButtons.right = A.ROTATE;
    c.mouseButtons.middle = A.DOLLY;
    c.mouseButtons.wheel = A.DOLLY;
    c.touches.one = A.TOUCH_TRUCK;
    // 2 doigts : la bibliothèque ne gère que le pincement (zoom) ; la rotation (tourner les doigts)
    // et l'inclinaison (glisser les 2 doigts vers le haut / le bas) sont gérées plus bas, comme
    // sur les applications de cartes. Son « 2 doigts = orbite » décalait la vue sans la tourner.
    c.touches.two = A.TOUCH_DOLLY;
    c.touches.three = A.TOUCH_TRUCK; // TRUCK (v3) : on glisse sur le sol, la vue avance quand on tire vers le haut
    c.dollyToCursor = true;
    // Réglages vifs : zoom et rotation répondent tout de suite, avec juste un léger amorti.
    c.dollySpeed = 0.7;
    c.truckSpeed = 2; // 2 = le sol suit exactement le curseur
    c.azimuthRotateSpeed = 1.1;
    c.polarRotateSpeed = 0.9;
    c.draggingSmoothTime = 0.035;

    // Trackpad sans clic droit : Maj, Ctrl ou Alt + glisser = pivoter / incliner.
    const maj = (e: KeyboardEvent | PointerEvent) => {
      c.mouseButtons.left = e.shiftKey || e.ctrlKey || e.altKey ? A.ROTATE : A.TRUCK;
    };
    const sansMenu = (e: MouseEvent) => e.preventDefault();

    // Rotation : le pivot est remis sur le sol, au centre de l'écran, au début de chaque rotation.
    // Sans cela, le pivot (la cible) dérive avec le zoom vers le curseur et peut se retrouver loin
    // de ce qu'on regarde : en tournant, la vue « s'envole » et on perd sa position.
    const sol = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const rayon = new THREE.Raycaster();
    const point = new THREE.Vector3();
    const doigts = new Map<number, { x: number; y: number }>();
    let geste: { angle: number; my: number } | null = null;
    const mesure = () => {
      const [a, b] = [...doigts.values()];
      return { angle: Math.atan2(b.y - a.y, b.x - a.x), my: (a.y + b.y) / 2 };
    };
    const pivoterAuCentre = () => {
      const cam = c.camera;
      rayon.setFromCamera(new THREE.Vector2(0, 0), cam);
      if (!rayon.ray.intersectPlane(sol, point)) return;
      // Regard presque à l'horizontale : point trop lointain, on garde la cible actuelle.
      if (point.distanceTo(cam.position) > c.distance * 3) return;
      const lim = etendueRef.current;
      point.x = Math.max(-lim, Math.min(lim, point.x));
      point.z = Math.max(-lim, Math.min(lim, point.z));
      c.stop();
      c.setOrbitPoint(point.x, 0, point.z);
    };
    const debut = (e: PointerEvent) => {
      if (e.pointerType === "touch") {
        doigts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (doigts.size === 2) { pivoterAuCentre(); geste = mesure(); } // 2 doigts : zoom, rotation, inclinaison
        else geste = null;
        return;
      }
      const tourne = e.button === 2 || (e.button === 0 && (e.shiftKey || e.ctrlKey || e.altKey));
      if (tourne && vue !== "2d") pivoterAuCentre();
    };
    const bouge = (e: PointerEvent) => {
      if (e.pointerType !== "touch" || !doigts.has(e.pointerId)) return;
      doigts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (doigts.size !== 2 || !geste) return;
      const m = mesure();
      let da = m.angle - geste.angle;
      if (da > Math.PI) da -= 2 * Math.PI;
      if (da < -Math.PI) da += 2 * Math.PI;
      const dy = m.my - geste.my;
      geste = m;
      // Tourner les doigts fait tourner la carte dans le même sens ; glisser vers le haut incline.
      c.rotate(da, vue === "2d" ? 0 : -dy * 0.006, false);
    };
    const fin = (e: PointerEvent) => {
      doigts.delete(e.pointerId);
      geste = doigts.size === 2 ? mesure() : null;
    };
    // Fenêtre quittée avec Maj enfoncée : sans keyup, le glisser resterait bloqué en rotation.
    const perteFocus = () => { c.mouseButtons.left = A.TRUCK; doigts.clear(); geste = null; };
    el.addEventListener("pointerdown", debut, { capture: true });
    window.addEventListener("pointermove", bouge);
    window.addEventListener("pointerup", fin);
    window.addEventListener("pointercancel", fin);
    window.addEventListener("blur", perteFocus);
    el.addEventListener("pointerdown", maj, { capture: true });
    el.addEventListener("contextmenu", sansMenu);
    const estSaisie = (e: KeyboardEvent) =>
      e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
    const touche = (e: KeyboardEvent) => {
      maj(e);
      if (estSaisie(e) || e.metaKey || e.ctrlKey) return;
      const a = actionClavier(e);
      if (!a) return;
      e.preventDefault();
      naviguer(c, a, true);
    };
    window.addEventListener("keydown", touche);
    window.addEventListener("keyup", maj);
    return () => {
      window.removeEventListener("keydown", touche);
      window.removeEventListener("keyup", maj);
      el.removeEventListener("pointerdown", maj, { capture: true });
      el.removeEventListener("contextmenu", sansMenu);
      el.removeEventListener("pointerdown", debut, { capture: true });
      window.removeEventListener("pointermove", bouge);
      window.removeEventListener("pointerup", fin);
      window.removeEventListener("pointercancel", fin);
      window.removeEventListener("blur", perteFocus);
    };
  }, [vue, camRef, el]);

  // La cible reste au-dessus du site (ou de la route, en guidage) : impossible de « perdre » la carte.
  useEffect(() => {
    ref.current?.setBoundary(new THREE.Box3(new THREE.Vector3(-etendue, 0, -etendue), new THREE.Vector3(etendue, 10, etendue)));
  }, [etendue]);

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    if (vue === "2d") {
      regarder(c, 0, 160, 0, 0, 0.01);
    } else {
      const [tx, tz] = tourner(0, 5);
      regarder(c, tx, 95, tz, 0, 110);
    }
  }, [vue, resetToken]);

  // Cadrage final sur la destination (stand ou zone).
  const cadrerDestination = () => {
    const c = ref.current;
    if (!c) return;
    const stand = standSel ? carte.stands.find((s) => s.id === standSel) : null;
    if (stand) {
      const [x, z] = versMonde(carte, [stand.x, stand.y]);
      if (vue === "2d") regarder(c, x, 14, z, 0, 0.01);
      else regarder(c, x, 9, z, 3, 9);
      return;
    }
    if (!selection) return;
    const zone = carte.zones.find((z) => z.id === selection);
    if (!zone) return;
    const [x, z] = centre(carte, zone);
    const avecStands = carte.stands.some((s) => s.zone === zone.id);
    if (vue === "2d") regarder(c, x, avecStands ? 30 : 70, z, 0, 0.01);
    else if (avecStands) regarder(c, x, 20, z, 4, 19);
    else regarder(c, x, 38, z, 18, 34);
  };
  const cadrerRef = useRef(cadrerDestination);
  cadrerRef.current = cadrerDestination;

  const lancerVisite = () => {
    const c = ref.current;
    if (!c || !itineraire || itineraire.length < 2) return false;
    const pts = itineraire.map((p) => { const [x, z] = versMonde(carte, p); return new THREE.Vector3(x, 0, z); });
    const cumul = [0];
    for (let i = 1; i < pts.length; i++) cumul.push(cumul[i - 1] + pts[i].distanceTo(pts[i - 1]));
    const total = cumul[cumul.length - 1];
    // Entre 3 et 7 secondes de trajet, quelle que soit la distance.
    const duree = Math.min(7, Math.max(3, total / 22));
    visite.current = { pts, cumul, s: 0, vitesse: total / duree, attente: 1.1, fin: () => cadrerRef.current() };
    const p0 = pointA(pts, cumul, -RECUL), cible = pointA(pts, cumul, AVANCE);
    c.setLookAt(p0.x, HAUTEUR_VISITE, p0.z, cible.x, 0, cible.z, true);
    return true;
  };

  // Nouvelle destination (autre zone) : visite depuis l'entrée. Autre stand de la même zone : simple vol.
  const zoneDest = standSel ? carte.stands.find((s) => s.id === standSel)?.zone ?? null : selection;
  const derniereZone = useRef<string | null>(null);
  useEffect(() => {
    const nouvelle = zoneDest !== derniereZone.current;
    derniereZone.current = zoneDest;
    if (nouvelle || vue === "2d") {
      visite.current = null;
      if (nouvelle && vue !== "2d" && lancerVisite()) return;
    } else if (visite.current) {
      return; // visite en cours : elle se terminera sur la nouvelle destination
    }
    cadrerDestination();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [carte, selection, standSel, vue]);

  // « Revoir le trajet ».
  useEffect(() => {
    if (trajetToken === 0) return;
    if (vue === "2d" || !lancerVisite()) cadrerDestination();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trajetToken]);

  // Guidage GPS dans la foire : chemin à pied restant depuis la position.
  const chemin = useMemo(
    () => (itineraire ?? []).map((p) => { const [x, z] = versMonde(carte, p); return new THREE.Vector3(x, 0, z); }),
    [carte, itineraire],
  );

  // Vue d'ensemble : la position et tout le chemin jusqu'à la destination.
  const apercu = () => {
    const c = ref.current;
    if (!c || !position) return false;
    const [px, pz] = versMonde(carte, position.pt);
    const pts = [new THREE.Vector3(px, 0, pz), ...chemin];
    const xs = pts.map((p) => p.x), zs = pts.map((p) => p.z);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cz = (Math.min(...zs) + Math.max(...zs)) / 2;
    // Écran en portrait (téléphone) : c'est la largeur qui limite, et le panneau de guidage couvre le haut.
    const aspect = el.clientWidth / Math.max(1, el.clientHeight);
    const d = Math.max(30, (Math.max(...xs) - Math.min(...xs)) / Math.min(1, aspect), Math.max(...zs) - Math.min(...zs))
      * (aspect < 1 ? 1.35 : 1.15);
    visite.current = null;
    if (vue === "2d") regarder(c, cx, d * 1.2, cz, 0, 0.01);
    else regarder(c, cx, d * 0.9, cz, 0, d * 0.55);
    return true;
  };
  useEffect(() => {
    if (apercuToken > 0) apercu();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apercuToken]);

  // Suivi : la caméra se place derrière la position, tournée vers la suite du chemin.
  const suivreMoi = (proche: boolean) => {
    const c = ref.current;
    if (!c || !position) return;
    const [x, z] = versMonde(carte, position.pt);
    const ici = new THREE.Vector3(x, 0, z);
    // Direction : le point du chemin ~15 unités plus loin que le point le plus proche.
    let dir = new THREE.Vector3(0, 0, -1);
    if (chemin.length > 1) {
      let k = 0, bd = Infinity;
      chemin.forEach((p, i) => { const d = p.distanceToSquared(ici); if (d < bd) { bd = d; k = i; } });
      let reste = 15, cible = chemin[chemin.length - 1];
      for (let i = k; i < chemin.length - 1; i++) {
        const l = chemin[i].distanceTo(chemin[i + 1]);
        if (l >= reste) { cible = chemin[i].clone().lerp(chemin[i + 1], reste / l); break; }
        reste -= l;
      }
      const v = cible.clone().sub(ici).setY(0);
      if (v.lengthSq() > 0.01) dir = v.normalize();
    }
    const dist = proche ? 80 : Math.max(20, Math.min(c.distance, 400));
    if (vue === "2d") {
      // 2D : le haut de l'écran pointe dans le sens de la marche.
      c.setLookAt(x - dir.x * 0.01, dist * 1.2, z - dir.z * 0.01, x, 0, z, true);
    } else {
      const recul = dist * 0.55, haut = dist * 0.8;
      c.setLookAt(x - dir.x * recul, haut, z - dir.z * recul, x + dir.x * 4, 0, z + dir.z * 4, true);
    }
  };
  useEffect(() => {
    if (moiToken === 0) return;
    visite.current = null;
    suivreMoi(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moiToken]);
  useEffect(() => {
    if (suivre && !visite.current) suivreMoi(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [position?.pt[0], position?.pt[1]]);

  // Toucher la carte (doigt, souris, molette, clavier) pendant la visite l'interrompt : on rend la main.
  const lacherRef = useRef(onLacher);
  lacherRef.current = onLacher;
  useEffect(() => {
    const stop = () => { visite.current = null; lacherRef.current(); };
    el.addEventListener("pointerdown", stop);
    el.addEventListener("wheel", stop, { passive: true });
    window.addEventListener("keydown", stop);
    return () => {
      el.removeEventListener("pointerdown", stop);
      el.removeEventListener("wheel", stop);
      window.removeEventListener("keydown", stop);
    };
  }, [el]);

  useFrame((_, dt) => {
    const v = visite.current;
    const c = ref.current;
    if (!v || !c) return;
    if (v.attente > 0) { v.attente -= dt; return; }
    v.s += v.vitesse * Math.min(dt, 0.1);
    const total = v.cumul[v.cumul.length - 1];
    const p = pointA(v.pts, v.cumul, Math.min(v.s, total) - RECUL);
    const cible = pointA(v.pts, v.cumul, Math.min(v.s + AVANCE, total));
    c.setLookAt(p.x, HAUTEUR_VISITE, p.z, cible.x, 0, cible.z, true);
    if (v.s >= total) {
      visite.current = null;
      v.fin();
    }
  });

  return (
    <CameraControls
      ref={ref}
      minDistance={3}
      maxDistance={Math.max(260, etendue * 3)}
      minPolarAngle={0}
      // Au plus ~65° d'inclinaison : à l'horizontale, on ne verrait que le fond autour de la foire.
      maxPolarAngle={vue === "2d" ? 0 : (Math.PI / 180) * 65}
      smoothTime={0.22}
    />
  );
}

export default function Scene(props: Props) {
  const { carte, selection, standSel, survol, visibles, onSelect, onSelectStand, onSurvol } = props;
  const [pret, setPret] = useState(false);
  // Une zone qui contient des stands « s'ouvre » quand on la sélectionne : toit transparent, stands visibles.
  const ouverte = useMemo(() => {
    const id = standSel ? carte.stands.find((s) => s.id === standSel)?.zone : selection;
    return id && carte.stands.some((s) => s.zone === id) ? id : null;
  }, [carte, selection, standSel]);
  const standsOuverts = useMemo(() => carte.stands.filter((s) => s.zone === ouverte), [carte, ouverte]);
  const etendue = PORTEE_SITE;
  // Première image : déjà dans l'orientation « entrée en bas » (pas de rotation visible au chargement).
  const depart = useMemo(() => orientation(carte)(0, 115), [carte]);

  return (
    <Canvas
      shadows
      // Écrans très denses (téléphones 3x) : 1,75 suffit à l'œil et allège beaucoup le rendu.
      dpr={[1, 1.75]}
      camera={{ position: [depart[0], 95, depart[1]], fov: 42, near: 0.5, far: 20000 }}
      onPointerMissed={() => onSelect(null)}
      onCreated={() => setPret(true)}
    >
      <color attach="background" args={[FOND]} />
      <fog attach="fog" args={[FOND, etendue * 2.6, etendue * 6.1]} />
      <hemisphereLight args={["#ffffff", "#b9c3cf", 0.9]} />
      <directionalLight
        position={[-60, 120, 60]}
        intensity={1.6}
        castShadow
        shadow-mapSize={[1024, 1024]}
        shadow-camera-left={-90}
        shadow-camera-right={90}
        shadow-camera-top={90}
        shadow-camera-bottom={-90}
      />
      {props.vue === "satellite" && carte.plan.geo ? <SolSatellite carte={carte} geo={carte.plan.geo} /> : <Sol carte={carte} />}
      <Contour carte={carte} />
      {props.itineraire && props.itineraire.length > 1 && <Trajet carte={carte} points={props.itineraire} etiquette={!props.position} />}
      {props.position && <MaPosition carte={carte} pt={props.position.pt} precisionPx={props.position.precisionPx} lireCap={props.lireCap} direction={props.direction} />}
      {pret &&
        carte.zones.map((z) => {
          const commun = {
            carte, zone: z,
            actif: selection === z.id,
            survole: survol === z.id,
            attenue: !visibles.has(z.id) && z.id !== ouverte,
            onSelect, onSurvol,
          };
          return z.forme ? (
            <Batiment
              key={z.id}
              {...commun}
              ouvert={z.id === ouverte}
              afficherLabel={z.categorie === "pavillon" || z.categorie === "salle" || selection === z.id || survol === z.id}
            />
          ) : (
            <Repere key={z.id} {...commun} />
          );
        })}
      {pret && standsOuverts.length > 0 && (
        <Stands carte={carte} stands={standsOuverts} standSel={standSel} onSelectStand={onSelectStand} />
      )}
      <Controles carte={carte} selection={selection} standSel={standSel} vue={props.vue} resetToken={props.resetToken} camRef={props.camRef} cadrage={props.cadrage} itineraire={props.itineraire} trajetToken={props.trajetToken}
        position={props.position} suivre={props.suivre} apercuToken={props.apercuToken}
        moiToken={props.moiToken} onLacher={props.onLacher} etendue={etendue} />
    </Canvas>
  );
}
