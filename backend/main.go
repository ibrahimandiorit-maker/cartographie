// Service cartographie : expose le plan de la FIDAK (34e édition) et ses zones.
package main

import (
	"context"
	_ "embed"
	"encoding/json"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unicode"

	"golang.org/x/text/runes"
	"golang.org/x/text/transform"
	"golang.org/x/text/unicode/norm"
)

//go:embed data/zones.json
var zonesJSON []byte

//go:embed data/stands.json
var standsJSON []byte

type Plan struct {
	Titre   string `json:"titre"`
	Image   string `json:"image"`
	Largeur int    `json:"largeur"`
	Hauteur int    `json:"hauteur"`
	// Calage du plan sur l'imagerie satellite (tuiles Web Mercator) :
	// pixel global au zoom Zoom = (A·x − B·y + C, B·x + A·y + D) pour un pixel (x, y) du plan.
	Geo *Geo `json:"geo,omitempty"`
}

type Geo struct {
	Zoom        int     `json:"zoom"`
	A           float64 `json:"a"`
	B           float64 `json:"b"`
	C           float64 `json:"c"`
	D           float64 `json:"d"`
	MetresParPx float64 `json:"metres_par_px"`
}

type Zone struct {
	ID          string       `json:"id"`
	Nom         string       `json:"nom"`
	Categorie   string       `json:"categorie"`
	SurfaceM2   int          `json:"surface_m2,omitempty"`
	Description string       `json:"description,omitempty"`
	Forme       [][2]float64 `json:"forme,omitempty"` // polygone, coordonnées en pixels du plan
	Point       *[2]float64  `json:"point,omitempty"` // repère ponctuel (entrée, sécurité…)
}

// Stand : emplacement numéroté à l'intérieur d'une zone (position = centre, en pixels du plan).
type Stand struct {
	ID        string  `json:"id"`
	Numero    string  `json:"numero"`
	Zone      string  `json:"zone"`
	X         float64 `json:"x"`
	Y         float64 `json:"y"`
	SurfaceM2 int     `json:"surface_m2,omitempty"`
}

type Carte struct {
	Plan   Plan    `json:"plan"`
	Zones  []Zone  `json:"zones"`
	Stands []Stand `json:"stands"`
}

type Resultats struct {
	Zones  []Zone  `json:"zones"`
	Stands []Stand `json:"stands"`
}

func main() {
	var carte Carte
	if err := json.Unmarshal(zonesJSON, &carte); err != nil {
		slog.Error("zones.json invalide", "err", err)
		os.Exit(1)
	}
	if err := json.Unmarshal(standsJSON, &carte.Stands); err != nil {
		slog.Error("stands.json invalide", "err", err)
		os.Exit(1)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})
	mux.HandleFunc("GET /api/carte", func(w http.ResponseWriter, _ *http.Request) {
		// Données publiques, lisibles depuis l'admin DakarGo (noms des lieux dans les statistiques).
		// Lecture seule et sans cookie : aucune autre route n'est ouverte aux autres sites.
		w.Header().Set("Access-Control-Allow-Origin", "*")
		writeJSON(w, http.StatusOK, carte)
	})
	mux.HandleFunc("GET /api/zones/{id}", func(w http.ResponseWriter, r *http.Request) {
		for _, z := range carte.Zones {
			if z.ID == r.PathValue("id") {
				writeJSON(w, http.StatusOK, z)
				return
			}
		}
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "zone introuvable"})
	})
	mux.HandleFunc("GET /api/stands", func(w http.ResponseWriter, r *http.Request) {
		zone := r.URL.Query().Get("zone")
		res := []Stand{}
		for _, s := range carte.Stands {
			if zone == "" || s.Zone == zone {
				res = append(res, s)
			}
		}
		writeJSON(w, http.StatusOK, res)
	})
	// Recherche : texte libre sur les zones ; « 45 » ou « stand 45 » trouve le stand n° 45.
	mux.HandleFunc("GET /api/recherche", func(w http.ResponseWriter, r *http.Request) {
		q := normaliser(r.URL.Query().Get("q"))
		res := Resultats{Zones: []Zone{}, Stands: []Stand{}}
		for _, z := range carte.Zones {
			if q == "" || strings.Contains(normaliser(z.Nom+" "+z.Categorie+" "+z.Description), q) {
				res.Zones = append(res.Zones, z)
			}
		}
		if num := cleStand(q); num != "" && strings.ContainsAny(num, "0123456789") {
			for _, s := range carte.Stands {
				if cleStand(s.Numero) == num {
					res.Stands = append(res.Stands, s)
				}
			}
		}
		writeJSON(w, http.StatusOK, res)
	})

	// Statistiques d'usage, relayées à partner-service (voir evenements.go).
	mux.Handle("POST /api/evenements", nouveauRelais(os.Getenv("STATS_URL")))

	// Site (frontend construit) : servi par le même service quand STATIC_DIR est défini (image Docker).
	if dir := os.Getenv("STATIC_DIR"); dir != "" {
		mux.Handle("GET /", site(dir))
	}

	port := os.Getenv("PORT")
	if port == "" {
		port = "8090"
	}
	srv := &http.Server{Addr: ":" + port, Handler: mux, ReadHeaderTimeout: 5 * time.Second}

	go func() {
		slog.Info("cartographie démarré", "port", port, "zones", len(carte.Zones), "stands", len(carte.Stands))
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			slog.Error("serveur", "err", err)
			os.Exit(1)
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)
	<-stop
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = srv.Shutdown(ctx)
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// cleStand rend un numéro comparable : « Stand S-12 » == « s12 ».
func cleStand(s string) string {
	s = strings.TrimPrefix(normaliser(s), "stand")
	return strings.NewReplacer(" ", "", "-", "", "n°", "", ".", "").Replace(s)
}

// normaliser met en minuscules et retire les accents (« Sénégal » == « senegal »).
func normaliser(s string) string {
	t := transform.Chain(norm.NFD, runes.Remove(runes.In(unicode.Mn)), norm.NFC)
	out, _, _ := transform.String(t, strings.ToLower(strings.TrimSpace(s)))
	return out
}

// site sert les fichiers du frontend. Les fichiers de assets/ (nom avec empreinte) sont mis en cache
// un an ; index.html jamais, pour que chaque déploiement soit vu aussitôt. Chemin inconnu : index.html.
func site(dir string) http.Handler {
	fichiers := http.FileServer(http.Dir(dir))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		chemin := filepath.Join(dir, filepath.Clean("/"+r.URL.Path))
		if info, err := os.Stat(chemin); err != nil || info.IsDir() {
			w.Header().Set("Cache-Control", "no-cache")
			http.ServeFile(w, r, filepath.Join(dir, "index.html"))
			return
		}
		if strings.HasPrefix(r.URL.Path, "/assets/") {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		} else {
			w.Header().Set("Cache-Control", "public, max-age=300")
		}
		fichiers.ServeHTTP(w, r)
	})
}
