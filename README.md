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

`backend/data/stands.json` contient **608 stands**. Ils viennent du texte du PDF de deux façons.

**Pavillon Orange : 188 stands, avec les numéros du plan** (script `scripts/extraire_stands_orange.py`).
- Les numéros 23, 24, 180, 181 et 182 apparaissent deux fois sur le plan.
- Les numéros 39, 40, 83 et 159 sont absents du PDF.

**Autres zones : numérotation générée** (script `scripts/generer_stands.py`). Leurs cases ne portent qu'une surface, par exemple « 12 M2 », sans numéro. On les numérote ligne par ligne, avec un préfixe par zone :

| Zone | Préfixe | Stands |
|---|---|---|
| Aires d'exposition Sud | A | 206 |
| Pavillon Tertiaire | T | 78 |
| Pavillon Sénégal | S | 61 |
| Chapiteau italien | C | 47 |
| Galerie (entre Sénégal et Orange) | G | 19 |
| Pavillon Brun | B | 9 |

Seules les cases de 100 m² ou moins comptent comme des stands. Les plus grandes sont des espaces ou des chapiteaux.

Pour régénérer les stands, lancez `generer_stands.py <zones.json> <stands.json>` depuis un dossier qui contient `plan/plan.pdf`. Le script a besoin de PyMuPDF. Si les contours des zones changent, la numérotation générée change aussi.

**Sur le site :**
- Quand on sélectionne une zone qui a des stands, son toit devient transparent et ses stands apparaissent en 3D.
- La recherche accepte `45`, `stand 45`, `S12` ou `A-7`.
- Liens directs : `?zone=pavillon-orange`, `?stand=orange-45`

**API :**
- `GET /api/stands?zone=…`
- `GET /api/recherche?q=…`

## Déploiement

Chaque push sur `main` lance le workflow `.github/workflows/pages.yml`. Il construit le front et le publie sur GitHub Pages.

La version en ligne n'a pas de backend : le front lit `carte.json`, généré au build (`npm run build`) à partir de `backend/data/`. En local, il passe toujours par l'API Go.
