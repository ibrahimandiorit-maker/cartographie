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
  - Les zones sont extrudées en 3D. Le survol les met en surbrillance, le clic fait voler la caméra vers la zone et ouvre sa fiche. On trouve aussi la recherche, les filtres par catégorie et une vue 3D/2D.

## Lancer en local

    cd backend && go run .
    cd frontend && npm install && npm run dev   # http://localhost:5180

## Ajouter ou ajuster une zone

Modifiez `backend/data/zones.json`, puis relancez le backend :
- `forme` : un polygone, donné comme liste de `[x, y]` en pixels sur l'image de 1400×1307 ;
- `point` : un repère ponctuel.

La catégorie fixe la couleur et la hauteur (voir `frontend/src/types.ts`).

## Stands

`backend/data/stands.json` contient 188 stands du Pavillon Orange. Ils couvrent 183 numéros sur 187 : les numéros 180 à 182, 23 et 24 figurent deux fois sur le plan. Les positions et les surfaces sont extraites automatiquement du texte du PDF. Il manque les stands 39, 40, 83 et 159, absents du texte du PDF.
- Quand on sélectionne une zone qui a des stands, son toit devient transparent et ses stands apparaissent en 3D.
- `GET /api/stands?zone=pavillon-orange`
- `GET /api/recherche?q=45` (ou `q=stand 45`)
- Liens directs : `?zone=pavillon-orange`, `?stand=orange-45`

## Déploiement

Chaque push sur `main` lance le workflow `.github/workflows/pages.yml`. Il construit le front et le publie sur GitHub Pages.

La version en ligne n'a pas de backend : le front lit `carte.json`, généré au build (`npm run build`) à partir de `backend/data/`. En local, il passe toujours par l'API Go.
