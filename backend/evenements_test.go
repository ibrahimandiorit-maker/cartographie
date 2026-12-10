package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestRelaisTransmetLesEvenementsValides(t *testing.T) {
	var mu sync.Mutex
	var recus []evenement
	var ips []string
	partner := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var e evenement
		_ = json.NewDecoder(r.Body).Decode(&e)
		mu.Lock()
		recus, ips = append(recus, e), append(ips, r.Header.Get("X-Forwarded-For"))
		mu.Unlock()
		w.WriteHeader(http.StatusNoContent)
	}))
	defer partner.Close()
	rl := nouveauRelais(partner.URL)

	envoyer := func(corps string, entetes map[string]string) int {
		req := httptest.NewRequest(http.MethodPost, "/api/evenements", strings.NewReader(corps))
		req.Header.Set("X-Forwarded-For", "198.51.100.4, 203.0.113.25, 10.0.3.7")
		for k, v := range entetes {
			req.Header.Set(k, v)
		}
		rec := httptest.NewRecorder()
		rl.ServeHTTP(rec, req)
		return rec.Code
	}
	if c := envoyer(`{"a":"carte_lieu","s":"pavillon-brun"}`, nil); c != http.StatusNoContent {
		t.Fatalf("code %d", c)
	}
	envoyer(`{"a":"tab_view","s":"map"}`, nil)                           // action hors carte : ignorée
	envoyer(`{"a":"carte_lieu","s":"<script>"}`, nil)                    // sujet invalide : ignoré
	envoyer(`{"a":"carte_lieu","s":"x"}`, map[string]string{"DNT": "1"}) // « Ne pas suivre »
	time.Sleep(200 * time.Millisecond)
	mu.Lock()
	defer mu.Unlock()
	if len(recus) != 1 || recus[0].S != "pavillon-brun" {
		t.Fatalf("relayés : %+v", recus)
	}
	// Adresse publique la plus à droite (celle vue par l'ingress), pas la valeur ajoutée par le visiteur.
	if ips[0] != "203.0.113.25" {
		t.Fatalf("IP transmise %q", ips[0])
	}
}

func TestRelaisLimiteParAdresse(t *testing.T) {
	rl := nouveauRelais("http://exemple.invalid")
	now := time.Now()
	for i := 0; i < evenementsParMinute; i++ {
		if !rl.autorise("203.0.113.25", now) {
			t.Fatalf("refusé trop tôt (%d)", i)
		}
	}
	if rl.autorise("203.0.113.25", now) {
		t.Fatal("limite par minute dépassée")
	}
	if !rl.autorise("203.0.113.26", now) || !rl.autorise("203.0.113.25", now.Add(61*time.Second)) {
		t.Fatal("la limite doit être par adresse et par minute")
	}
}

func TestRelaisSansURLNeFaitRien(t *testing.T) {
	rec := httptest.NewRecorder()
	nouveauRelais("").ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/evenements", strings.NewReader(`{"a":"carte_lieu"}`)))
	if rec.Code != http.StatusNoContent {
		t.Fatalf("code %d", rec.Code)
	}
}
