import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useThree, type ThreeEvent } from "@react-three/fiber";
import { CameraControls, Edges, Html, useTexture } from "@react-three/drei";
import * as THREE from "three";
import CameraControlsImpl from "camera-controls";
import { actionClavier, naviguer } from "./navigation";
import { CATEGORIES, ECHELLE, type Carte, type Stand, type Zone } from "./types";

type Pt = [number, number];

interface Props {
  carte: Carte;
  selection: string | null;
  standSel: string | null;
  survol: string | null;
  visibles: Set<string>;
  vue: "3d" | "2d";
  resetToken: number;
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

function Controles({
  carte, selection, standSel, vue, resetToken, camRef, cadrage,
}: Pick<Props, "carte" | "selection" | "standSel" | "vue" | "resetToken" | "camRef" | "cadrage">) {
  const ref = useRef<CameraControlsImpl>(null);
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
    c.touches.three = A.TOUCH_TRUCK;
    c.verticalDragToForward = true;
    c.dollyToCursor = true;
    c.dollySpeed = 0.8;
    c.truckSpeed = 2; // 2 = le sol suit exactement le curseur
    c.azimuthRotateSpeed = 0.6;
    c.polarRotateSpeed = 0.6;
    c.draggingSmoothTime = 0.08;
    // La cible reste au-dessus du site : impossible de « perdre » la carte.
    c.setBoundary(new THREE.Box3(new THREE.Vector3(-85, 0, -80), new THREE.Vector3(85, 10, 80)));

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

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    if (vue === "2d") {
      c.setLookAt(0, 160, 0.01, 0, 0, 0, true);
    } else {
      c.setLookAt(0, 95, 115, 0, 0, 5, true);
    }
  }, [vue, resetToken]);

  useEffect(() => {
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
  }, [carte, selection, standSel, vue]);

  return (
    <CameraControls
      ref={ref}
      minDistance={3}
      maxDistance={260}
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

  return (
    <Canvas
      shadows
      camera={{ position: [0, 95, 115], fov: 42, near: 0.5, far: 2000 }}
      onPointerMissed={() => onSelect(null)}
      onCreated={() => setPret(true)}
    >
      <color attach="background" args={["#dfe7f0"]} />
      <fog attach="fog" args={["#dfe7f0", 220, 520]} />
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
      <Sol carte={carte} />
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
      <Controles carte={carte} selection={selection} standSel={standSel} vue={props.vue} resetToken={props.resetToken} camRef={props.camRef} cadrage={props.cadrage} />
    </Canvas>
  );
}
