package main

// Statistiques d'usage de la carte, visibles dans l'admin DakarGo (onglet « Carte FIDAK »).
//
// Le navigateur envoie ici de petits événements anonymes (carte ouverte, lieu choisi,
// itinéraire lancé…). Ce serveur les relaie à partner-service (POST /mobility/events), qui les
// compte comme ceux de la page Mobilité : sans cookie, adresse IP jamais stockée (seule une
// empreinte du jour sert à compter les visiteurs distincts), « Ne pas suivre » respecté.
// Sans STATS_URL (développement, GitHub Pages), les événements sont simplement ignorés.

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"
)

// Actions acceptées : les mêmes que partner-service (domain.CarteActions).
var actionsCarte = map[string]bool{
	"carte_ouverture": true, "carte_lieu": true, "carte_stand": true,
	"carte_itineraire": true, "carte_position": true, "carte_vue": true,
}

var sujetValide = regexp.MustCompile(`^[A-Za-z0-9_.:+-]{0,64}$`)

type relais struct {
	url    string
	client *http.Client
	// Au plus 32 envois simultanés vers partner-service : au-delà, l'événement est abandonné
	// (les statistiques ne doivent jamais ralentir la carte).
	places chan struct{}

	mu      sync.Mutex
	parIP   map[string]*quota
	nettoye time.Time
}

type quota struct {
	debut time.Time
	n     int
}

// Au plus 60 événements par minute et par adresse : au-delà, ignorés.
const evenementsParMinute = 60

func nouveauRelais(url string) *relais {
	return &relais{
		url:    url,
		client: &http.Client{Timeout: 3 * time.Second},
		places: make(chan struct{}, 32),
		parIP:  map[string]*quota{},
	}
}

// autorise : limite par adresse IP (fenêtre d'une minute).
func (r *relais) autorise(ip string, now time.Time) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	if now.Sub(r.nettoye) > time.Minute {
		for k, q := range r.parIP {
			if now.Sub(q.debut) > time.Minute {
				delete(r.parIP, k)
			}
		}
		r.nettoye = now
	}
	q := r.parIP[ip]
	if q == nil || now.Sub(q.debut) > time.Minute {
		r.parIP[ip] = &quota{debut: now, n: 1}
		return true
	}
	if q.n >= evenementsParMinute {
		return false
	}
	q.n++
	return true
}

// ipClient : adresse du visiteur. Derrière l'ingress, X-Forwarded-For se lit de droite à gauche
// en sautant les adresses privées du cluster et du VPC ; une valeur ajoutée par le visiteur
// lui-même (à gauche) n'est donc jamais retenue à la place de sa vraie adresse.
func ipClient(r *http.Request) string {
	parts := strings.Split(r.Header.Get("X-Forwarded-For"), ",")
	for i := len(parts) - 1; i >= 0; i-- {
		ip := net.ParseIP(strings.TrimSpace(parts[i]))
		if ip != nil && !ip.IsPrivate() && !ip.IsLoopback() {
			return ip.String()
		}
	}
	if ip := net.ParseIP(strings.TrimSpace(r.Header.Get("X-Real-IP"))); ip != nil {
		return ip.String()
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

type evenement struct {
	A string `json:"a"`
	S string `json:"s"`
}

// ServeHTTP : POST /api/evenements. Répond toujours 204 : rien à attendre côté navigateur.
func (r *relais) ServeHTTP(w http.ResponseWriter, req *http.Request) {
	defer w.WriteHeader(http.StatusNoContent)
	if r == nil || r.url == "" || req.Header.Get("DNT") == "1" || req.Header.Get("Sec-GPC") == "1" {
		return
	}
	var e evenement
	if err := json.NewDecoder(io.LimitReader(req.Body, 512)).Decode(&e); err != nil {
		return
	}
	if !actionsCarte[e.A] || !sujetValide.MatchString(e.S) {
		return
	}
	ip := ipClient(req)
	if !r.autorise(ip, time.Now()) {
		return
	}
	select {
	case r.places <- struct{}{}:
	default:
		return
	}
	corps, _ := json.Marshal(e)
	ua := req.Header.Get("User-Agent")
	go func() {
		defer func() { <-r.places }()
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		out, err := http.NewRequestWithContext(ctx, http.MethodPost, r.url, bytes.NewReader(corps))
		if err != nil {
			return
		}
		out.Header.Set("Content-Type", "application/json")
		out.Header.Set("User-Agent", ua)
		// partner-service calcule l'empreinte du visiteur à partir de cette adresse (jamais stockée).
		out.Header.Set("X-Forwarded-For", ip)
		res, err := r.client.Do(out)
		if err != nil {
			slog.Warn("statistiques : événement non relayé", "action", e.A, "err", err)
			return
		}
		_, _ = io.Copy(io.Discard, res.Body)
		res.Body.Close()
	}()
}
