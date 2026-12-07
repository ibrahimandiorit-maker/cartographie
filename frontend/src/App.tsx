import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import type CameraControlsImpl from "camera-controls";
import Scene from "./Scene";
import { CATEGORIES, type Carte, type Categorie, type Vue } from "./types";
import { calculerItineraire, construireGrille, dansEnceinte } from "./itineraire";
import { calculerRoute, capEntre, capVersPlan, latLngVersPlan, metresEntre, planVersLatLng, resteDeRoute, type LatLng, type Mode, type Route } from "./geoloc";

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
  // Anciens identifiants (liens déjà partagés) : renommés d'après les plans du 4 décembre 2026.
  const ALIAS: Record<string, string> = { "aires-sud": "pavillon-vert", "galerie-est": "pavillon-nef" };
  const zoneUrl = params.get("zone");
  const [selection, setSelection] = useState<string | null>(zoneUrl ? ALIAS[zoneUrl] ?? zoneUrl : null);
  const [standSel, setStandSel] = useState<string | null>(params.get("stand"));
  const [survol, setSurvol] = useState<string | null>(null);
  const vueInitiale = params.get("vue");
  const [vue, setVue] = useState<Vue>(vueInitiale === "2d" || vueInitiale === "satellite" ? vueInitiale : "3d");
  const [trajetToken, setTrajetToken] = useState(0);
  const [resetToken, setResetToken] = useState(0);
  const camRef = useRef<CameraControlsImpl | null>(null);
  const [astuce, setAstuce] = useState(true);

  // Guidage GPS : position en temps réel, route depuis n'importe où dans Dakar jusqu'à l'entrée.
  // ?pos=lat,lng simule une position (tests, démonstration).
  const posSimulee = params.get("pos");
  // L'autorisation de localisation est demandée dès l'ouverture (désactivable avec ?gps=0).
  // Si elle est refusée au démarrage, le guidage s'éteint sans message ; le bouton 📍 le relance.
  const [guidage, setGuidage] = useState(params.get("gps") !== "0");
  const auto = useRef(true);
  const [relance, setRelance] = useState(0);
  /** Mode navigation : plein écran, carte + filtres + barre de guidage. */
  const [navigation, setNavigation] = useState(false);
  // Cap de la personne : GPS (en mouvement), déplacement mesuré, ou boussole du téléphone.
  const capGps = useRef<{ deg: number; t: number; vitesse: number } | null>(null);
  const capBoussole = useRef<{ deg: number; t: number } | null>(null);
  const ancre = useRef<LatLng | null>(null);
  const [direction, setDirection] = useState<"bon" | "moyen" | "mauvais" | null>(null);
  /** (Re)demande la position, avec messages visibles (action de l'utilisateur). */
  const demanderPosition = () => { auto.current = false; setErreurGps(null); setGuidage(true); setRelance((n) => n + 1); };
  const [position, setPosition] = useState<{ ll: LatLng; precision: number } | null>(null);
  const [erreurGps, setErreurGps] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("voiture");
  const [route, setRoute] = useState<Route | null>(null);
  const [erreurRoute, setErreurRoute] = useState(false);
  const [suivre, setSuivre] = useState(false);
  const [apercuToken, setApercuToken] = useState(0);
  const [moiToken, setMoiToken] = useState(0);
  const requete = useRef<{ ll: LatLng; t: number; mode: Mode; enCours: boolean } | null>(null);

  // Mobile : la liste est une feuille en bas de l'écran, repliée par défaut,
  // qu'on tire vers le haut jusqu'à la moitié de l'écran.
  const FEUILLE_MIN = 140;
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
  const geo = carte?.plan.geo;
  const entree = carte?.zones.find((z) => z.categorie === "entree" && z.point)?.point ?? null;
  const posPlan = useMemo(() => (geo && position ? latLngVersPlan(geo, position.ll) : null), [geo, position]);
  const surSite = !!posPlan && dansEnceinte(posPlan);

  useEffect(() => {
    if (!guidage) {
      setPosition(null); setRoute(null); setErreurGps(null); setErreurRoute(false); setSuivre(false);
      requete.current = null;
      return;
    }
    if (posSimulee) {
      const [lat, lng] = posSimulee.split(",").map(Number);
      setPosition({ ll: [lat, lng], precision: 12 });
      return;
    }
    if (!("geolocation" in navigator)) {
      if (auto.current) setGuidage(false);
      else setErreurGps("La géolocalisation n'est pas disponible sur cet appareil.");
      return;
    }
    let fini = false;
    let precise = false; // une position GPS précise est arrivée : on ignore les positions approximatives
    const recue = (p: GeolocationPosition, gps: boolean) => {
      if (fini || (!gps && precise)) return;
      if (gps) {
        precise = true;
        const c = p.coords, ll: LatLng = [c.latitude, c.longitude];
        if (c.heading != null && !Number.isNaN(c.heading) && (c.speed ?? 0) > 0.8) {
          capGps.current = { deg: c.heading, t: Date.now(), vitesse: c.speed ?? 1 };
        } else if (!ancre.current) {
          ancre.current = ll;
        } else if (metresEntre(ancre.current, ll) > 8) {
          capGps.current = { deg: capEntre(ancre.current, ll), t: Date.now(), vitesse: 1 };
          ancre.current = ll;
        }
      }
      setErreurGps(null);
      setPosition({ ll: [p.coords.latitude, p.coords.longitude], precision: p.coords.accuracy });
    };
    const erreur = (e: GeolocationPositionError) => {
      if (fini) return;
      if (e.code === 1 && auto.current) { setGuidage(false); return; }
      setErreurGps(e.code === 1
        ? "Accès à la position refusé : autorisez-le dans les réglages du navigateur (icône à gauche de l'adresse)."
        : "Position introuvable. Vérifiez que la localisation est activée sur l'appareil (sur Mac : Réglages Système › Confidentialité › Service de localisation).");
    };
    // Position approximative tout de suite (Wi-Fi, réseau), puis le GPS précis en continu.
    navigator.geolocation.getCurrentPosition((p) => recue(p, false), () => {}, { enableHighAccuracy: false, maximumAge: 60000, timeout: 15000 });
    const id = navigator.geolocation.watchPosition((p) => recue(p, true), erreur, { enableHighAccuracy: true, maximumAge: 3000, timeout: 30000 });
    return () => { fini = true; navigator.geolocation.clearWatch(id); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guidage, relance]);

  // Boussole du téléphone (iOS : webkitCompassHeading ; Android : orientation absolue).
  useEffect(() => {
    if (!guidage) return;
    const lire = (e: Event) => {
      const o = e as DeviceOrientationEvent & { webkitCompassHeading?: number };
      let deg: number | null = null;
      if (typeof o.webkitCompassHeading === "number") deg = o.webkitCompassHeading;
      else if (o.absolute && o.alpha != null) deg = 360 - o.alpha;
      if (deg == null) return;
      capBoussole.current = { deg: (deg + (screen.orientation?.angle ?? 0) + 360) % 360, t: Date.now() };
    };
    const evt = "ondeviceorientationabsolute" in window ? "deviceorientationabsolute" : "deviceorientation";
    window.addEventListener(evt, lire);
    return () => window.removeEventListener(evt, lire);
  }, [guidage]);

  // Autorisation accordée plus tard (réglages du navigateur) : on récupère la position aussitôt.
  useEffect(() => {
    if (posSimulee || !navigator.permissions) return;
    let statut: PermissionStatus | null = null;
    const changement = () => { if (statut?.state === "granted") { setGuidage(true); setRelance((n) => n + 1); } };
    navigator.permissions.query({ name: "geolocation" }).then((p) => {
      statut = p;
      p.addEventListener("change", changement);
    }).catch(() => {});
    return () => statut?.removeEventListener("change", changement);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);


  // Route jusqu'à l'entrée : calculée au premier point, puis recalculée si l'on s'écarte du tracé
  // (plus de 50 m) ou si l'on change de mode. Au plus une requête toutes les 8 s.
  const navRef = useRef(navigation);
  navRef.current = navigation;
  const routeRef = useRef(route);
  routeRef.current = route;
  useEffect(() => {
    if (!guidage || !position || !geo || !entree || surSite) return;
    const r = requete.current;
    if (r?.enCours) return;
    const memeMode = r?.mode === mode;
    const ecart = routeRef.current && memeMode ? resteDeRoute(routeRef.current.points, position.ll).ecart : Infinity;
    if (memeMode && ecart < 50) return;
    if (memeMode && Date.now() - r!.t < 8000) return;
    const premiere = !routeRef.current;
    requete.current = { ll: position.ll, t: Date.now(), mode, enCours: true };
    calculerRoute(position.ll, planVersLatLng(geo, entree), mode)
      .then((nouvelle) => {
        setRoute(nouvelle); setErreurRoute(false);
        if (premiere && navRef.current) setApercuToken((t) => t + 1);
      })
      .catch(() => setErreurRoute(true))
      .finally(() => { if (requete.current) requete.current.enCours = false; });
  }, [guidage, position, geo, entree, surSite, mode]);

  // Arrivé sur le site : on oublie la route, le trajet à pied part de la position.
  const dejaSurSite = useRef(false);
  useEffect(() => {
    if (surSite && !dejaSurSite.current) { setRoute(null); if (navRef.current) setApercuToken((t) => t + 1); }
    dejaSurSite.current = surSite;
  }, [surSite]);

  // Après la vue d'ensemble (4 s), la caméra rejoint la position et la suit,
  // sauf si l'utilisateur a touché la carte entre-temps.
  const touche = useRef(false);
  useEffect(() => {
    if (apercuToken === 0) return;
    touche.current = false;
    const t = window.setTimeout(() => {
      if (!touche.current) { setSuivre(true); setMoiToken((n) => n + 1); }
    }, 4000);
    return () => window.clearTimeout(t);
  }, [apercuToken]);

  const suivi = useMemo(
    () => (route && position && !surSite ? resteDeRoute(route.points, position.ll) : null),
    [route, position, surSite],
  );
  const routePlan = useMemo(
    () => (suivi && geo && posPlan && entree ? [posPlan, ...suivi.reste.map((ll) => latLngVersPlan(geo, ll)), entree] : null),
    [suivi, geo, posPlan, entree],
  );

  /** Cap actuel (degrés) : GPS si l'on roule, sinon boussole, sinon dernier déplacement. */
  const capActuel = () => {
    const g = capGps.current, b = capBoussole.current, t = Date.now();
    if (g && t - g.t < 6000 && g.vitesse > 1.5) return g.deg;
    if (b && t - b.t < 3000) return b.deg;
    if (g && t - g.t < 20000) return g.deg;
    return null;
  };
  /** Cap de la personne en direction du plan (pour la flèche). */
  const lireCap = (): [number, number] | null => {
    const d = capActuel();
    return d == null || !geo || !position ? null : capVersPlan(geo, position.ll, d);
  };

  const itineraire = useMemo(() => {
    if (!carte || !grille || !zoneActive) return null;
    const depart = surSite && posPlan ? posPlan : entree;
    if (!depart || (!surSite && zoneActive.categorie === "entree")) return null;
    let arrivee: [number, number];
    if (standActif) arrivee = [standActif.x, standActif.y];
    else if (zoneActive.point) arrivee = zoneActive.point;
    else {
      const f = zoneActive.forme!;
      arrivee = [f.reduce((a, p) => a + p[0], 0) / f.length, f.reduce((a, p) => a + p[1], 0) / f.length];
    }
    return calculerItineraire(grille, depart, arrivee, zoneActive.id, carte.plan.geo?.metres_par_px ?? 0.416);
  }, [carte, grille, zoneActive, standActif, surSite, posPlan, entree]);
  // Hors de la foire avec la position : trajet complet depuis la personne (route + marche dans la foire).
  const horsSite = guidage && !!position && !surSite;
  const kmOuM = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1).replace(".", ",")} km` : `${Math.round(m / 10) * 10} m`);
  const revoir = vue !== "2d" && <button onClick={() => setTrajetToken((t) => t + 1)}>▶ Revoir</button>;

  const demarrerNavigation = () => {
    // iOS : la boussole demande une autorisation, à obtenir pendant le clic.
    const DOE = window.DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> } | undefined;
    DOE?.requestPermission?.().catch(() => {});
    if (!position) demanderPosition();
    if (geo) setVue("satellite");
    setNavigation(true);
    setFeuille(FEUILLE_MIN);
    if (position) setApercuToken((t) => t + 1); // sinon : dès que la route arrive
  };
  const arreterNavigation = () => {
    setNavigation(false);
    setSuivre(false);
    // Retour aux options : recherche et liste, sans destination.
    setStandSel(null); setSelection(null); setFiltre(null);
    setResetToken((t) => t + 1);
  };
  const infoTrajet = itineraire && (
    <div className="trajet">
      {horsSite && route && suivi ? (
        <div>
          <strong>
            {mode === "voiture" ? "🚗" : "🚶"} {kmOuM(suivi.metres + itineraire.metres)} · ≈{" "}
            {Math.max(1, Math.round((route.secondes * suivi.metres) / Math.max(1, route.metres) / 60 + itineraire.minutes))} min
          </strong>
          <span>depuis votre position (dont {kmOuM(itineraire.metres)} à pied dans la foire)</span>
        </div>
      ) : horsSite ? (
        <div><strong>Calcul depuis votre position…</strong></div>
      ) : (
        <div>
          <strong>🚶 {kmOuM(itineraire.metres)} · ≈ {Math.max(1, Math.round(itineraire.minutes))} min à pied</strong>
          <span>{surSite ? "depuis votre position" : "depuis l'entrée principale"}</span>
        </div>
      )}
      {revoir}
    </div>
  );
  const boutonItineraire = (
    <button className="itineraire" onClick={demarrerNavigation}>🧭 Itinéraire</button>
  );

  // Barre de navigation : ce qui reste à parcourir, mode, recentrer, arrêter.
  const destinationNom = standActif ? `Stand ${standActif.numero}` : zoneActive?.nom ?? "Entrée principale de la FIDAK";
  const resteNav = (() => {
    if (!position) return null;
    const marche = itineraire ?? null;
    if (surSite) return marche ? { metres: marche.metres, minutes: marche.minutes, icone: "🚶" } : null;
    if (!route || !suivi) return null;
    const minutesRoute = (route.secondes * suivi.metres) / Math.max(1, route.metres) / 60;
    return {
      metres: suivi.metres + (marche?.metres ?? 0),
      minutes: minutesRoute + (marche?.minutes ?? 0),
      icone: mode === "voiture" ? "🚗" : "🚶",
    };
  })();
  // Direction à suivre : ~15 m plus loin sur le chemin, depuis le point le plus proche.
  const directionAttendue = (): [number, number] | null => {
    if (!posPlan) return null;
    const chemin = [...(routePlan ?? []), ...(itineraire?.points ?? [])];
    if (chemin.length < 2) return null;
    let k = 0, bd = Infinity;
    chemin.forEach((p, i) => { const d = (p[0] - posPlan[0]) ** 2 + (p[1] - posPlan[1]) ** 2; if (d < bd) { bd = d; k = i; } });
    let reste = 15 / (geo?.metres_par_px ?? 0.416), cible = chemin[chemin.length - 1];
    for (let i = k; i < chemin.length - 1; i++) {
      const [a, b] = [chemin[i], chemin[i + 1]], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (l >= reste) { cible = [a[0] + ((b[0] - a[0]) * reste) / l, a[1] + ((b[1] - a[1]) * reste) / l]; break; }
      reste -= l;
    }
    const dx = cible[0] - posPlan[0], dy = cible[1] - posPlan[1];
    return Math.hypot(dx, dy) < 1 ? null : [dx, dy];
  };
  const mesureRef = useRef({ lireCap, directionAttendue });
  mesureRef.current = { lireCap, directionAttendue };
  useEffect(() => {
    if (!navigation) { setDirection(null); return; }
    const t = window.setInterval(() => {
      const v = mesureRef.current.lireCap(), att = mesureRef.current.directionAttendue();
      if (!v || !att) { setDirection(null); return; }
      const ecart = Math.abs(((((Math.atan2(v[1], v[0]) - Math.atan2(att[1], att[0])) * 180) / Math.PI + 540) % 360) - 180);
      setDirection(ecart <= 45 ? "bon" : ecart <= 110 ? "moyen" : "mauvais");
    }, 500);
    return () => window.clearInterval(t);
  }, [navigation]);

  const barreNavigation = navigation && (
    <div className="nav-barre">
      <div className="nav-info">
        {resteNav ? (
          <strong>{resteNav.icone} {kmOuM(resteNav.metres)} · ≈ {Math.max(1, Math.round(resteNav.minutes))} min</strong>
        ) : (
          <strong className="nav-attente">
            {erreurGps && !position ? erreurGps : !position ? "Recherche de votre position…" : erreurRoute ? "Itinéraire indisponible, nouvel essai…" : "Calcul de l'itinéraire…"}
          </strong>
        )}
        <span>Vers {destinationNom}</span>
        {direction && (
          <span className={`nav-direction ${direction}`}>
            {direction === "bon" ? "✔ Bonne direction" : direction === "moyen" ? "↪ Corrigez votre direction" : "⛔ Mauvaise direction : faites demi-tour"}
          </span>
        )}
      </div>
      <div className="nav-actions">
        {position && !surSite && (
          <div className="modes">
            <button className={mode === "voiture" ? "on" : ""} onClick={() => setMode("voiture")} aria-label="En voiture">🚗</button>
            <button className={mode === "pied" ? "on" : ""} onClick={() => setMode("pied")} aria-label="À pied">🚶</button>
          </div>
        )}
        {position && !suivre && (
          <button className="nav-suivre" onClick={() => { setSuivre(true); setMoiToken((t) => t + 1); }}>◎ Me suivre</button>
        )}
        <button className="nav-arreter" onClick={arreterNavigation}>Arrêter la navigation</button>
      </div>
      {route && !surSite && <small>Itinéraire © contributeurs OpenStreetMap</small>}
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

  const choisirZone = (id: string | null) => {
    if (navigation && !id) return; // en navigation, toucher le vide ne fait pas perdre la destination
    setStandSel(null); setSelection(id);
    if (id && !navigation) setSuivre(false);
  };
  const choisirStand = (id: string | null) => {
    setStandSel(id);
    if (id && !navigation) setSuivre(false);
    if (id && carte) setSelection(carte.stands.find((s) => s.id === id)?.zone ?? null);
  };
  const categoriesPresentes = useMemo(
    () => (carte ? (Object.keys(CATEGORIES) as Categorie[]).filter((c) => carte.zones.some((z) => z.categorie === c)) : []),
    [carte],
  );

  if (erreur) return <div className="plein-ecran">{erreur}</div>;
  if (!carte) return <div className="plein-ecran">Chargement du plan…</div>;

  return (
    <div className={`app${navigation ? " nav" : zoneActive ? " choisi" : ""}`} style={{ "--feuille": `${feuille}px` } as React.CSSProperties}>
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
          <span className="barre" />
          <span className={`indice${feuille > FEUILLE_MIN + 20 ? " ouvert" : ""}`}>
            <span className="fleche">{feuille > FEUILLE_MIN + 20 ? "⌄" : "⌃"}</span>
            {feuille > FEUILLE_MIN + 20 ? "Glisser vers le bas pour réduire" : "Glisser vers le haut pour voir la liste"}
          </span>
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
            departIci={surSite}
            position={posPlan && position ? { pt: posPlan, precisionPx: position.precision / (geo?.metres_par_px ?? 0.416) } : null}
            route={navigation ? routePlan : null}
            suivre={suivre}
            apercuToken={apercuToken}
            moiToken={moiToken}
            lireCap={lireCap}
            direction={navigation ? direction : null}
            onLacher={() => { touche.current = true; setSuivre(false); }}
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
              onClick={() => {
                if (navigation) setSuivre(false); // on regarde les lieux du filtre ; « Me suivre » pour revenir
                else { setStandSel(null); setSelection(null); }
                setFiltre(filtre === c ? null : c);
              }}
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
          <button onClick={() => { choisirZone(null); setResetToken((t) => t + 1); }} aria-label="Recentrer">
            <span className="ico">⌖</span><span className="txt">Recentrer</span>
          </button>
          {geo && (
            <button
              className={navigation ? "on gps" : "gps"}
              onClick={() => (navigation ? arreterNavigation() : demarrerNavigation())}
              aria-label={navigation ? "Arrêter la navigation" : "Me guider depuis ma position"}
            >
              📍<span className="txt"> {navigation ? "Arrêter" : "Me guider"}</span>
            </button>
          )}
        </div>

        {barreNavigation}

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
            {boutonItineraire}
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
            {boutonItineraire}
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
