# cartographie

Plan interactif 3D de la FIDAK, 34e édition : pavillons et aires d'exposition.

- `backend/` : API Go, seulement la bibliothèque standard plus x/text, sur le port **8090**.
  - `GET /health`
  - `GET /api/carte` : métadonnées du plan et toutes les zones
  - `GET /api/zones/{id}`
  - `GET /api/recherche?q=` : recherche insensible aux accents
  - Données : `backend/data/zones.json`, embarqué dans le binaire. Les coordonnées sont en pixels du plan (image de 1400×1307).
- `frontend/` : Vite + React + React Three Fiber, sur le port **5180**. `/api` est redirigé vers :8090.
  - Le plan sert de texture au sol : `public/plan-fidak-34.png`, rendu depuis le PDF.
  - Les zones sont extrudées en 3D. Le survol les met en surbrillance, le clic ouvre la fiche et montre le trajet depuis l'entrée. On trouve aussi la recherche, les filtres par catégorie et les vues 3D, 2D et satellite.

## Lancer en local

    cd backend && go run .
    cd frontend && npm install && npm run dev   # http://localhost:5180

## Ajouter ou ajuster une zone

Modifiez `backend/data/zones.json`, puis relancez le backend :
- `forme` : un polygone, donné comme liste de `[x, y]` en pixels sur l'image de 1400×1307 ;
- `point` : un repère ponctuel.

La catégorie fixe la couleur et la hauteur (voir `frontend/src/types.ts`).

## Stands

`backend/data/stands.json` contient **614 stands**, tirés des plans détaillés des pavillons du **4 décembre 2026** (un PDF par pavillon).

**Méthode** (script `scripts/stands_pavillons.py`) :
- Chaque PDF est recalé sur le plan général : une similitude (échelle, rotation, translation) est trouvée en appariant ses étiquettes de surface (« 12 M2 ») avec celles du plan général. Les paramètres sont dans `scripts/recalage_pavillons.json` (de 85 % à 100 % des étiquettes retrouvées).
- Les cases de 100 m² ou moins sont des stands. Elles sont numérotées ligne par ligne, avec un préfixe par zone.
- **Pavillon Orange** : le nouveau plan n'a plus de numéros. On garde donc les 188 numéros du plan général (script `scripts/extraire_stands_orange.py`) et on met à jour leurs surfaces (179 stands retrouvés).

| Zone | Préfixe | Stands |
|---|---|---|
| Pavillon Vert | V | 201 |
| Pavillon Orange | numéros du plan | 188 |
| Pavillon Tertiaire (et patio) | T | 84 |
| Chapiteau italien | C | 47 |
| Esplanade Nef | E | 36 |
| Pavillon Sénégal | S | 31 |
| Pavillon Nef | N | 17 |
| Pavillon Brun | B | 10 |

Pour régénérer : `python scripts/stands_pavillons.py <dossier des PDF> backend/data/stands.json`. Il faut PyMuPDF.

Anciens noms : « Aires d'exposition Sud » est le Pavillon Vert, et « Galerie (entre Sénégal et Orange) » est le Pavillon Nef. Les anciens liens `?zone=aires-sud` et `?zone=galerie-est` redirigent vers ces pavillons.

**Sur le site :**
- Quand on sélectionne une zone qui a des stands, son toit devient transparent et ses stands apparaissent en 3D.
- La recherche accepte `45`, `stand 45`, `S12` ou `A-7`.
- Liens directs : `?zone=pavillon-orange`, `?stand=orange-45`

**API :**
- `GET /api/stands?zone=…`
- `GET /api/recherche?q=…`

## Vue satellite

`plan.geo` dans `zones.json` cale le plan sur les tuiles satellite (Web Mercator, imagerie Esri World Imagery chargée par le navigateur, avec attribution affichée). La transformation est une similitude : rotation d'environ −23,6°, 0,416 m par pixel du plan. Pour un pixel du plan (x, y), le pixel global au zoom 18 vaut `(a·x − b·y + c, b·x + a·y + d)`.

Je l'ai ajustée sur 7 points de repère : entrée, grande salle, directions et les quatre grands pavillons. Le contrôle a été fait en superposant le plan à l'image. Si le plan change de cadrage, il faut refaire ce calage.

La vue s'ouvre aussi par l'adresse : `?vue=satellite` ou `?vue=2d`.

## Itinéraire depuis l'entrée

Quand on choisit une zone ou un stand, la carte trace le trajet à pied depuis l'entrée principale. Elle affiche la distance et le temps à 4,5 km/h. En 3D et en satellite, la caméra suit ensuite le trajet jusqu'à la destination. Toucher la carte interrompt cette visite, et le bouton « Revoir » la relance.

Le calcul se trouve dans `frontend/src/itineraire.ts`. C'est un A* sur une grille de 4 px :
- l'enceinte (`ENCEINTE`) délimite où l'on peut marcher ;
- les bâtiments sont des obstacles, sauf celui de la destination ;
- les allées du plan (`ALLEES`) coûtent moins cher, donc les trajets suivent les routes.

Les portes des pavillons ne figurent pas sur le plan. On entre donc par le côté le plus proche.

## Commandes de la carte et icônes

- **Souris** : glisser = se déplacer ; molette = zoom vers le curseur ; clic droit (ou Maj + glisser) = tourner et incliner.
- **Téléphone** : 1 doigt = se déplacer ; pincer = zoom ; tourner 2 doigts = faire pivoter la carte ; glisser 2 doigts vers le haut ou le bas = incliner.
- À l'ouverture (et sur « Recentrer », une zone ou un stand), la carte est orientée avec l'entrée principale en bas de l'écran, comme quand on arrive à pied (`orientation()` dans `Scene.tsx`).
- Choisir un lieu trace aussitôt l'itinéraire (petits tirets bleus) et cadre tout le trajet, sans faire tourner la carte (`cadrerTrajet()` : seules la cible et la distance changent).
- Chaque rotation pivote autour du point du sol au centre de l'écran (`setOrbitPoint`), et l'inclinaison est limitée à 65° : la vue ne peut plus « s'envoler » loin du site.
- Icônes : jeu [Lucide](https://lucide.dev) (licence ISC, sans mention obligatoire), dans `frontend/src/icones.tsx`. Les lieux ponctuels (entrée, secours, services) sont des épingles à l'icône de leur catégorie.

## Affichage limité à la foire

Comme un plan de salon, la carte ne montre que l'enceinte de la foire : tout ce qui est au-delà (reste du plan, quartiers sur l'image satellite) est masqué par un fond uni, et l'enceinte est soulignée d'un contour vert DakarGo. Le contour est `ENCEINTE` (`frontend/src/itineraire.ts`), élargi d'environ 17 m pour ne rien couper en bordure (`Contour` dans `frontend/src/Scene.tsx`).

## Navigation dans la foire

La navigation se fait uniquement à l'intérieur de la foire (pas de guidage routier dans Dakar). L'autorisation de localisation est demandée dès l'ouverture du site ; si elle est refusée, la carte s'ouvre normalement, sans message (`?gps=0` désactive cette demande). « 🧭 Itinéraire » (ou **📍 Me guider**) passe en vue satellite et affiche le trajet à pied vers le pavillon ou le stand choisi :

- **Hors de l'enceinte, ou sans position** : le trajet part de l'**entrée principale**, la seule entrée du site sur le plan d'ensemble. La caméra parcourt le trajet. Un message invite à se rendre à l'entrée, et la position n'est pas affichée.
- **Dans l'enceinte** : le trajet part de la position du téléphone, suivie en temps réel (`navigator.geolocation.watchPosition`, HTTPS obligatoire). En arrivant dans la foire pendant la navigation, le guidage bascule tout seul sur la position.
- **◎ Me suivre** : la caméra se place derrière le point bleu, orientée vers la suite du trajet. Toucher la carte arrête le suivi.
- **Flèche de direction** sur le point bleu. Le cap vient du GPS en mouvement, sinon de la boussole du téléphone (sur iOS, l'autorisation est demandée au clic sur « Itinéraire »), sinon du dernier déplacement de plus de 8 m. Il est comparé à la direction du chemin 15 m plus loin : vert = bonne direction (écart ≤ 45°), orange = à corriger (≤ 110°), rouge = demi-tour.

Conversion GPS → plan : `frontend/src/geoloc.ts` (même calage `geo` que la vue satellite). Aucune position n'est envoyée à un service extérieur. Pour tester sans GPS : `?pos=14.745058,-17.465027` simule une position dans la foire.

## Statistiques de visite (admin DakarGo)

La carte envoie des événements anonymes (`frontend/src/statistiques.ts`) : ouverture, lieu choisi, stand, bouton « Itinéraire », position dans ou hors de la foire (jamais les coordonnées), vue choisie. Le serveur les relaie à partner-service (`POST /api/evenements` → `STATS_URL`, voir `backend/evenements.go`) avec une limite de 60 événements par minute et par adresse. Sans cookie, IP jamais stockée, « Ne pas suivre » respecté ; sans `STATS_URL` (local, GitHub Pages) rien n'est envoyé.

Les chiffres sont dans l'admin DakarGo, onglet **Carte FIDAK · visites** (`/mobility/stats?scope=carte`). `GET /api/carte` est lisible depuis d'autres sites (CORS) pour que l'admin affiche les noms des lieux.

La mention de l'imagerie satellite (exigée par Esri) est repliée en un petit « i » en bas à droite.

## Déploiement sur fidak.dakargo.org (EKS, comme les autres services DakarGo)

- Repo GitLab `cartographie` (groupe `dakar-go-26`). Un push sur `develop` construit l'image Docker `dakargo/cartographie` (ECR), puis met à jour `charts-k8s/preprod/cartographie/`. ArgoCD déploie ensuite la préprod.
- La prod passe par la promotion habituelle (`charts-k8s/scripts/promouvoir.sh cartographie`), puis par une merge request dans charts-k8s.
- L'image contient l'API Go et le site construit, servi par le même binaire (`STATIC_DIR`), sur le port 8080.
- Construire en local : `docker build --platform linux/amd64 -t cartographie .`

## Déploiement

Chaque push sur `main` lance le workflow `.github/workflows/pages.yml`. Il construit le front et le publie sur GitHub Pages.

La version en ligne n'a pas de backend : le front lit `carte.json`, généré au build (`npm run build`) à partir de `backend/data/`. En local, il passe toujours par l'API Go.
