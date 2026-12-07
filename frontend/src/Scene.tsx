import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { CameraControls, Edges, Html, Line, useTexture } from "@react-three/drei";
import * as THREE from "three";
import CameraControlsImpl from "camera-controls";
import { actionClavier, naviguer } from "./navigation";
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
  /** Route jusqu'à l'entrée (pixels du plan), depuis la position. */
  route: Pt[] | null;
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
function DalleSatellite({ carte, geo, zoom, marge, y, ordre, autour }: {
  carte: Carte; geo: Geo; zoom: number; marge: number; y: number; ordre: number;
  /** Centre de la dalle (pixels du plan) ; par défaut, le plan entier. */
  autour?: Pt;
}) {
  const { texture, geometrie } = useMemo(() => {
    const f = 2 ** (geo.zoom - zoom); // pixels au zoom du calage par pixel de ce zoom
    const versGlobal = ([x, yy]: Pt): Pt => [geo.a * x - geo.b * yy + geo.c, geo.b * x + geo.a * yy + geo.d];
    const versPlan = ([gx, gy]: Pt): Pt => {
      const u = gx - geo.c, v = gy - geo.d, det = geo.a * geo.a + geo.b * geo.b;
      return [(geo.a * u + geo.b * v) / det, (-geo.b * u + geo.a * v) / det];
    };
    const W = carte.plan.largeur, H = carte.plan.hauteur;
    const coins = (autour ? [autour] : ([[0, 0], [W, 0], [W, H], [0, H]] as Pt[])).map(versGlobal);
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
  }, [carte, geo, zoom, marge, y, autour?.[0], autour?.[1]]);
  useEffect(() => () => { texture.dispose(); geometrie.dispose(); }, [texture, geometrie]);
  return (
    <mesh geometry={geometrie} renderOrder={ordre}>
      <meshBasicMaterial map={texture} side={THREE.DoubleSide} toneMapped={false} depthWrite={false} />
    </mesh>
  );
}

function SolSatellite({ carte, geo, portee, ici }: { carte: Carte; geo: Geo; portee: number; ici: Pt | null }) {
  // En ville, image détaillée (zoom 17) autour de la personne ; recentrée tous les ~250 m.
  const pas = 600;
  const autour: Pt | null = ici && (Math.abs(ici[0] - carte.plan.largeur / 2) > carte.plan.largeur || Math.abs(ici[1] - carte.plan.hauteur / 2) > carte.plan.hauteur)
    ? [Math.round(ici[0] / pas) * pas, Math.round(ici[1] / pas) * pas]
    : null;
  // Guidage depuis la ville : une dalle plus large (zoom 12, ~40 m par pixel) couvre toute la route.
  const margeVille = portee > PORTEE_SITE
    ? Math.min(160000, Math.ceil(((portee / ECHELLE) * Math.hypot(geo.a, geo.b)) / 20000) * 20000 + 10000)
    : 0;
  return (
    <group>
      {margeVille > 0 && <DalleSatellite carte={carte} geo={geo} zoom={12} marge={margeVille} y={-0.12} ordre={-12} />}
      {/* Les quartiers autour (zoom 15, ~4 km), puis le site en détail (zoom 18). */}
      <DalleSatellite carte={carte} geo={geo} zoom={15} marge={9000} y={-0.08} ordre={-11} />
      <DalleSatellite carte={carte} geo={geo} zoom={18} marge={250} y={-0.02} ordre={-10} />
      {autour && <DalleSatellite carte={carte} geo={geo} zoom={17} marge={1400} y={-0.04} ordre={-9} autour={autour} />}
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
        <meshStandardMaterial color="#e9edf2" />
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

function Repere({
  carte, zone, actif, survole, attenue, onSelect, onSurvol,
}: {
  carte: Carte; zone: Zone; actif: boolean; survole: boolean; attenue: boolean;
  onSelect: (id: string) => void; onSurvol: (id: string | null) => void;
}) {
  const [x, z] = centre(carte, zone);
  const couleur = CATEGORIES[zone.categorie].couleur;
  const echelle = actif || survole ? 1.4 : 1;
  if (attenue) return null;
  return (
    <group
      position={[x, 0, z]}
      scale={echelle}
      onClick={(e) => { e.stopPropagation(); if (e.delta > 6) return; onSelect(zone.id); }}
      onPointerOver={(e) => { e.stopPropagation(); onSurvol(zone.id); document.body.style.cursor = "pointer"; }}
      onPointerOut={() => { onSurvol(null); document.body.style.cursor = ""; }}
    >
      <mesh position-y={2} castShadow>
        <coneGeometry args={[0.9, 4, 16]} />
        <meshStandardMaterial color={couleur} />
      </mesh>
      <mesh position-y={4.6} rotation-x={Math.PI} castShadow>
        <sphereGeometry args={[1.3, 24, 24]} />
        <meshStandardMaterial color={couleur} />
      </mesh>
      {(actif || survole) && (
        <Html position={[0, 7.5, 0]} center distanceFactor={90} pointerEvents="none">
          <div className="etiquette active">{zone.nom}</div>
        </Html>
      )}
    </group>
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
          <div className="etiquette depart">🚶 Entrée principale</div>
        </Html>
      )}
    </group>
  );
}

/** Route par les rues de Dakar jusqu'à l'entrée : trait bleu plein, liseré blanc. */
function RouteVille({ carte, points }: { carte: Carte; points: Pt[] }) {
  const [fond, trait] = useMemo(() => {
    const a = (y: number) => points.map((p) => { const [x, z] = versMonde(carte, p); return new THREE.Vector3(x, y, z); });
    return [a(0.5), a(0.6)];
  }, [carte, points]);
  return (
    <group>
      <Line points={fond} color="#ffffff" lineWidth={11} depthWrite={false} renderOrder={7} />
      <Line points={trait} color="#1d4ed8" lineWidth={7} depthWrite={false} renderOrder={8} />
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

/** Demi-côté (unités monde) de la zone où la caméra peut aller : le site, ou toute la route. */
const PORTEE_SITE = 85;
function portee(carte: Carte, pts: Pt[]): number {
  let m = PORTEE_SITE;
  for (const p of pts) {
    const [x, z] = versMonde(carte, p);
    m = Math.max(m, Math.abs(x) + 40, Math.abs(z) + 40);
  }
  // Paliers : on ne recharge pas l'imagerie à chaque mètre parcouru.
  return m > PORTEE_SITE ? Math.ceil(m / 200) * 200 : m;
}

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
  position, route, suivre, apercuToken, moiToken, onLacher, etendue,
}: Pick<Props, "carte" | "selection" | "standSel" | "vue" | "resetToken" | "camRef" | "cadrage" | "itineraire" | "trajetToken"
  | "position" | "route" | "suivre" | "apercuToken" | "moiToken" | "onLacher"> & { etendue: number }) {
  const ref = useRef<CameraControlsImpl>(null);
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
    if (vue === "2d") c.setLookAt(cx, d * 1.2, cz + 0.01, cx, 0, cz, true);
    else c.setLookAt(cx, d * 0.8, cz + d * 0.9, cx, 0, cz, true);
  }, [carte, cadrage, vue]);

  // Réglages « carte » : glisser = se déplacer sur le sol, clic droit (ou Maj + glisser) = tourner,
  // molette / pincement = zoom vers le curseur. Au doigt : 1 doigt = déplacer, 2 doigts = zoom + rotation.
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    camRef.current = c;
    const A = CameraControlsImpl.ACTION;
    c.mouseButtons.left = A.TRUCK;
    c.mouseButtons.right = A.ROTATE;
    c.mouseButtons.middle = A.DOLLY;
    c.mouseButtons.wheel = A.DOLLY;
    c.touches.one = A.TOUCH_TRUCK;
    c.touches.two = A.TOUCH_DOLLY_ROTATE;
    c.touches.three = A.TOUCH_TRUCK; // TRUCK (v3) : on glisse sur le sol, la vue avance quand on tire vers le haut
    c.dollyToCursor = true;
    c.dollySpeed = 0.8;
    c.truckSpeed = 2; // 2 = le sol suit exactement le curseur
    c.azimuthRotateSpeed = 0.6;
    c.polarRotateSpeed = 0.6;
    c.draggingSmoothTime = 0.08;

    // Trackpad sans clic droit : Maj, Ctrl ou Alt + glisser = pivoter / incliner.
    const maj = (e: KeyboardEvent | PointerEvent) => {
      c.mouseButtons.left = e.shiftKey || e.ctrlKey || e.altKey ? A.ROTATE : A.TRUCK;
    };
    const sansMenu = (e: MouseEvent) => e.preventDefault();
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
      c.setLookAt(0, 160, 0.01, 0, 0, 0, true);
    } else {
      c.setLookAt(0, 95, 115, 0, 0, 5, true);
    }
  }, [vue, resetToken]);

  // Cadrage final sur la destination (stand ou zone).
  const cadrerDestination = () => {
    const c = ref.current;
    if (!c) return;
    const stand = standSel ? carte.stands.find((s) => s.id === standSel) : null;
    if (stand) {
      const [x, z] = versMonde(carte, [stand.x, stand.y]);
      if (vue === "2d") c.setLookAt(x, 14, z + 0.01, x, 0, z, true);
      else c.setLookAt(x + 3, 9, z + 9, x, 0, z, true);
      return;
    }
    if (!selection) return;
    const zone = carte.zones.find((z) => z.id === selection);
    if (!zone) return;
    const [x, z] = centre(carte, zone);
    const avecStands = carte.stands.some((s) => s.zone === zone.id);
    if (vue === "2d") c.setLookAt(x, avecStands ? 30 : 70, z + 0.01, x, 0, z, true);
    else if (avecStands) c.setLookAt(x + 4, 20, z + 19, x, 0, z, true);
    else c.setLookAt(x + 18, 38, z + 34, x, 0, z, true);
  };
  const cadrerRef = useRef(cadrerDestination);
  cadrerRef.current = cadrerDestination;

  const lancerVisite = () => {
    const c = ref.current;
    // Hors de la foire, avec la position : vue d'ensemble de tout le chemin depuis la personne.
    if (c && position && route && route.length > 1) return apercu();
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

  // Guidage GPS : chemin restant depuis la position (route en ville, puis trajet à pied).
  const chemin = useMemo(() => {
    const pts = [...(route ?? []), ...(itineraire ?? [])];
    return pts.map((p) => { const [x, z] = versMonde(carte, p); return new THREE.Vector3(x, 0, z); });
  }, [carte, route, itineraire]);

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
    if (vue === "2d") c.setLookAt(cx, d * 1.2, cz + 0.01, cx, 0, cz, true);
    else c.setLookAt(cx, d * 0.9, cz + d * 0.55, cx, 0, cz, true);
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
      c.setLookAt(x, dist * 1.2, z + 0.01, x, 0, z, true);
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
      maxPolarAngle={vue === "2d" ? 0 : Math.PI / 2.15}
      smoothTime={0.35}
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
  const etendue = useMemo(
    () => portee(carte, [...(props.route ?? []), ...(props.position ? [props.position.pt] : [])]),
    [carte, props.route, props.position],
  );

  return (
    <Canvas
      shadows
      camera={{ position: [0, 95, 115], fov: 42, near: 0.5, far: 20000 }}
      onPointerMissed={() => onSelect(null)}
      onCreated={() => setPret(true)}
    >
      <color attach="background" args={["#dfe7f0"]} />
      <fog attach="fog" args={["#dfe7f0", etendue * 2.6, etendue * 6.1]} />
      <hemisphereLight args={["#ffffff", "#b9c3cf", 0.9]} />
      <directionalLight
        position={[-60, 120, 60]}
        intensity={1.6}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-90}
        shadow-camera-right={90}
        shadow-camera-top={90}
        shadow-camera-bottom={-90}
      />
      {props.vue === "satellite" && carte.plan.geo ? <SolSatellite carte={carte} geo={carte.plan.geo} portee={etendue} ici={props.position?.pt ?? null} /> : <Sol carte={carte} />}
      {props.itineraire && props.itineraire.length > 1 && <Trajet carte={carte} points={props.itineraire} etiquette={!props.position} />}
      {props.route && props.route.length > 1 && <RouteVille carte={carte} points={props.route} />}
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
        position={props.position} route={props.route} suivre={props.suivre} apercuToken={props.apercuToken}
        moiToken={props.moiToken} onLacher={props.onLacher} etendue={etendue} />
    </Canvas>
  );
}
