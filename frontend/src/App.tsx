import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import type CameraControlsImpl from "camera-controls";
import Scene from "./Scene";
import { CATEGORIES, type Carte, type Categorie, type Vue } from "./types";
import { calculerItineraire, construireGrille } from "./itineraire";

const normaliser = (s: string) =>
  s.normalize("NFD").replace(/\p{Mn}/gu, "").toLowerCase().trim();
/** Forme comparable d'un numéro de stand : « Stand S-12 » → « s12 ». */
const cleStand = (s: string) => normaliser(s).replace(/^stand/, "").replace(/n[°º]/g, "").replace(/[\s\-.]/g, "");

export default function App() {
  const [carte, setCarte] = useState<Carte | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [recherche, setRecherche] = useState("");
  const [filtre, setFiltre] = useState<Categorie | null>(null);
  const params = new URLSearchParams(window.location.search);
  const [selection, setSelection] = useState<string | null>(params.get("zone"));
  const [standSel, setStandSel] = useState<string | null>(params.get("stand"));
  const [survol, setSurvol] = useState<string | null>(null);
  const vueInitiale = params.get("vue");
  const [vue, setVue] = useState<Vue>(vueInitiale === "2d" || vueInitiale === "satellite" ? vueInitiale : "3d");
  const [trajetToken, setTrajetToken] = useState(0);
  const [resetToken, setResetToken] = useState(0);
  const camRef = useRef<CameraControlsImpl | null>(null);
  const [astuce, setAstuce] = useState(true);

  // Mobile : la liste est une feuille en bas de l'écran, repliée par défaut,
  // qu'on tire vers le haut jusqu'à la moitié de l'écran.
  const FEUILLE_MIN = 118;
  const feuilleMax = () => Math.round(window.innerHeight * 0.5);
  const [feuille, setFeuille] = useState(FEUILLE_MIN);
  const [enGlisse, setEnGlisse] = useState(false);
  const [grilleOuverte, setGrilleOuverte] = useState(false);
  const glisse = useRef<{ y: number; h: number; bouge: boolean } | null>(null);
  const borner = (h: number) => Math.min(feuilleMax(), Math.max(FEUILLE_MIN, h));
  const replier = () => setFeuille(FEUILLE_MIN);
  useEffect(() => {
    const t = window.setTimeout(() => setAstuce(false), 7000);
    return () => window.clearTimeout(t);
  }, []);
  // Cadrer la caméra sur les zones du filtre choisi.
  const cadrage = useMemo(
    () => (carte && filtre ? carte.zones.filter((z) => z.categorie === filtre).map((z) => z.id) : null),
    [carte, filtre],
  );

  useEffect(() => {
    // En local : API Go. En ligne (GitHub Pages, sans backend) : carte.json généré au build.
    const charger = (url: string) =>
      fetch(url).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))));
    charger("/api/carte")
      .catch(() => charger(`${import.meta.env.BASE_URL}carte.json`))
      .then(setCarte)
      .catch((e) => setErreur(`Impossible de charger la carte (${e.message}).`));
  }, []);

  const resultats = useMemo(() => {
    if (!carte) return [];
    const q = normaliser(recherche);
    return carte.zones.filter(
      (z) =>
        (!filtre || z.categorie === filtre) &&
        (!q || normaliser(`${z.nom} ${z.description ?? ""} ${CATEGORIES[z.categorie].label}`).includes(q)),
    );
  }, [carte, recherche, filtre]);

  // « 45 » ou « stand 45 » : recherche par numéro de stand.
  // « 45 », « stand 45 », « S12 », « sud 7 » : recherche par numéro de stand.
  const standsTrouves = useMemo(() => {
    const q = cleStand(recherche);
    if (!carte || !q || !/\d/.test(q)) return [];
    return carte.stands.filter((s) => cleStand(s.numero) === q).slice(0, 20);
  }, [carte, recherche]);

  const visibles = useMemo(() => new Set(resultats.map((z) => z.id)), [resultats]);
  const standActif = carte?.stands.find((s) => s.id === standSel) ?? null;
  const zoneActive = carte?.zones.find((z) => z.id === (standActif?.zone ?? selection)) ?? null;
  const standsZone = useMemo(
    () => (carte && zoneActive ? carte.stands.filter((s) => s.zone === zoneActive.id) : []),
    [carte, zoneActive],
  );
  // Trajet à pied depuis l'entrée principale jusqu'au stand ou à la zone choisie.
  const grille = useMemo(() => (carte ? construireGrille(carte) : null), [carte]);
  const itineraire = useMemo(() => {
    if (!carte || !grille || !zoneActive) return null;
    const entree = carte.zones.find((z) => z.categorie === "entree" && z.point);
    if (!entree?.point || zoneActive.id === entree.id) return null;
    let arrivee: [number, number];
    if (standActif) arrivee = [standActif.x, standActif.y];
    else if (zoneActive.point) arrivee = zoneActive.point;
    else {
      const f = zoneActive.forme!;
      arrivee = [f.reduce((a, p) => a + p[0], 0) / f.length, f.reduce((a, p) => a + p[1], 0) / f.length];
    }
    return calculerItineraire(grille, entree.point, arrivee, zoneActive.id, carte.plan.geo?.metres_par_px ?? 0.416);
  }, [carte, grille, zoneActive, standActif]);
  const infoTrajet = itineraire && (
    <div className="trajet">
      <div>
        <strong>🚶 {Math.round(itineraire.metres / 10) * 10} m · ≈ {Math.max(1, Math.round(itineraire.minutes))} min à pied</strong>
        <span>depuis l'entrée principale</span>
      </div>
      {vue !== "2d" && <button onClick={() => setTrajetToken((t) => t + 1)}>▶ Revoir</button>}
    </div>
  );

  const nomZone = (id: string) => carte?.zones.find((z) => z.id === id)?.nom ?? id;

  useEffect(() => setGrilleOuverte(false), [zoneActive?.id]);

  // Lien partageable : ?zone=… ou ?stand=…
  useEffect(() => {
    const p = new URLSearchParams();
    if (standSel) p.set("stand", standSel);
    else if (selection) p.set("zone", selection);
    if (vue !== "3d") p.set("vue", vue);
    const q = p.toString();
    window.history.replaceState(null, "", q ? `?${q}` : window.location.pathname);
  }, [selection, standSel, vue]);

  const choisirZone = (id: string | null) => { setStandSel(null); setSelection(id); };
  const choisirStand = (id: string | null) => {
    setStandSel(id);
    if (id && carte) setSelection(carte.stands.find((s) => s.id === id)?.zone ?? null);
  };
  const categoriesPresentes = useMemo(
    () => (carte ? (Object.keys(CATEGORIES) as Categorie[]).filter((c) => carte.zones.some((z) => z.categorie === c)) : []),
    [carte],
  );

  if (erreur) return <div className="plein-ecran">{erreur}</div>;
  if (!carte) return <div className="plein-ecran">Chargement du plan…</div>;

  return (
    <div className="app" style={{ "--feuille": `${feuille}px` } as React.CSSProperties}>
      <aside className={enGlisse ? "panneau glisse" : "panneau"}>
        <div
          className="poignee"
          role="slider"
          aria-label="Agrandir ou réduire la liste"
          aria-valuenow={feuille}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            glisse.current = { y: e.clientY, h: feuille, bouge: false };
            setEnGlisse(true);
          }}
          onPointerMove={(e) => {
            const g = glisse.current;
            if (!g) return;
            const dy = g.y - e.clientY;
            if (Math.abs(dy) > 4) g.bouge = true;
            setFeuille(borner(g.h + dy));
          }}
          onPointerUp={() => {
            const g = glisse.current;
            glisse.current = null;
            setEnGlisse(false);
            // Simple tap : bascule replié / moitié d'écran.
            if (g && !g.bouge) setFeuille(feuille > FEUILLE_MIN + 20 ? FEUILLE_MIN : feuilleMax());
          }}
          onPointerCancel={() => { glisse.current = null; setEnGlisse(false); }}
        >
          <span />
        </div>
        <header>
          <img className="logo" src={`${import.meta.env.BASE_URL}logo-dakargo.png`} alt="DakarGo" />
          <p>Plan interactif de la FIDAK · 34<sup>e</sup> édition</p>
        </header>

        <input
          className="recherche"
          onFocus={() => { if (window.innerWidth <= 800) setFeuille(feuilleMax()); }}
          placeholder="Pavillon, service ou n° de stand…"
          value={recherche}
          onChange={(e) => setRecherche(e.target.value)}
        />

        <ul className="liste">
          {standsTrouves.map((s) => (
            <li key={s.id} className={s.id === standSel ? "on" : ""} onClick={() => { choisirStand(s.id); replier(); }}>
              <span className="badge-stand">{s.numero}</span>
              <span className="nom">Stand {s.numero} · {nomZone(s.zone)}</span>
              {s.surface_m2 ? <span className="surface">{s.surface_m2} m²</span> : null}
            </li>
          ))}
          {resultats.map((z) => (
            <li
              key={z.id}
              className={z.id === selection ? "on" : survol === z.id ? "survol" : ""}
              onClick={() => { choisirZone(z.id); replier(); }}
              onMouseEnter={() => setSurvol(z.id)}
              onMouseLeave={() => setSurvol(null)}
            >
              <span className="pastille" style={{ background: CATEGORIES[z.categorie].couleur }} />
              <span className="nom">{z.nom}</span>
              {z.surface_m2 ? <span className="surface">{z.surface_m2.toLocaleString("fr-FR")} m²</span> : null}
            </li>
          ))}
          {resultats.length === 0 && standsTrouves.length === 0 && <li className="vide">Aucun résultat</li>}
        </ul>
      </aside>

      <main className="scene">
        <img className="logo-mobile" src={`${import.meta.env.BASE_URL}logo-dakargo.png`} alt="DakarGo" />
        <Suspense fallback={<div className="plein-ecran">Chargement de la 3D…</div>}>
          <Scene
            carte={carte}
            selection={selection}
            standSel={standSel}
            survol={survol}
            visibles={visibles}
            vue={vue}
            resetToken={resetToken}
            itineraire={itineraire?.points ?? null}
            trajetToken={trajetToken}
            onSelect={choisirZone}
            onSelectStand={choisirStand}
            onSurvol={setSurvol}
            camRef={camRef}
            cadrage={cadrage}
          />
        </Suspense>

        <nav
          className="barre-filtres"
          aria-label="Filtrer la carte"
          onWheel={(e) => { e.currentTarget.scrollLeft += e.deltaY + e.deltaX; }}
        >
          <button className={!filtre ? "filtre on" : "filtre"} onClick={() => setFiltre(null)}>
            Tout <span className="compte">{carte.zones.length}</span>
          </button>
          {categoriesPresentes.map((c) => (
            <button
              key={c}
              className={filtre === c ? "filtre on" : "filtre"}
              style={filtre === c ? { background: CATEGORIES[c].couleur, borderColor: CATEGORIES[c].couleur } : undefined}
              onClick={() => { setStandSel(null); setSelection(null); setFiltre(filtre === c ? null : c); }}
            >
              <span className="icone">{CATEGORIES[c].icone}</span>
              {CATEGORIES[c].label}
              <span className="compte">{carte.zones.filter((z) => z.categorie === c).length}</span>
            </button>
          ))}
        </nav>

        {astuce && (
          <div className="astuce">
            Glisser pour se déplacer · Molette ou pincer pour zoomer · Clic droit (ou Maj) + glisser pour pivoter et incliner
          </div>
        )}

        <div className="outils">
          <button className={vue === "3d" ? "on" : ""} onClick={() => setVue("3d")}>3D</button>
          <button className={vue === "2d" ? "on" : ""} onClick={() => setVue("2d")}>2D</button>
          {carte.plan.geo && (
            <button className={vue === "satellite" ? "on" : ""} onClick={() => setVue("satellite")}>Satellite</button>
          )}
          <button onClick={() => { choisirZone(null); setResetToken((t) => t + 1); }}>Recentrer</button>
        </div>

        {vue === "satellite" && (
          <div className="attribution">Imagerie satellite © Esri, Maxar, Earthstar Geographics</div>
        )}

        {standActif && zoneActive && (
          <div className="fiche">
            <button className="fermer" onClick={() => setStandSel(null)} aria-label="Fermer">×</button>
            <button className="retour" onClick={() => setStandSel(null)}>← {zoneActive.nom}</button>
            <h2>Stand n° {standActif.numero}</h2>
            <div className="fiche-surface">
              {standActif.surface_m2 ? `${standActif.surface_m2} m²` : "Surface non indiquée sur le plan"}
            </div>
            <p>Exposant : non attribué</p>
            {infoTrajet}
          </div>
        )}

        {!standActif && zoneActive && (
          <div className="fiche">
            <button className="fermer" onClick={() => choisirZone(null)} aria-label="Fermer">×</button>
            <div className="fiche-cat" style={{ color: CATEGORIES[zoneActive.categorie].couleur }}>
              {CATEGORIES[zoneActive.categorie].label}
            </div>
            <h2>{zoneActive.nom}</h2>
            {zoneActive.surface_m2 ? (
              <div className="fiche-surface">{zoneActive.surface_m2.toLocaleString("fr-FR")} m²</div>
            ) : null}
            {zoneActive.description && <p>{zoneActive.description}</p>}
            {infoTrajet}
            {standsZone.length > 0 && (
              <>
                <button className="deplier" onClick={() => setGrilleOuverte((o) => !o)} aria-expanded={grilleOuverte}>
                  {standsZone.length} stands
                  <span>{grilleOuverte ? "Masquer ▴" : "Voir la liste ▾"}</span>
                </button>
                {grilleOuverte && (
                  <div className="grille-stands">
                    {[...standsZone]
                      .sort((a, b) => a.numero.localeCompare(b.numero, "fr", { numeric: true }))
                      .map((s) => (
                        <button key={s.id} onClick={() => choisirStand(s.id)}>{s.numero}</button>
                      ))}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
