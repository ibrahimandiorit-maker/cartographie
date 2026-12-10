/**
 * Statistiques d'usage, visibles dans l'admin DakarGo (onglet « Carte FIDAK »).
 * Événements anonymes envoyés au serveur de la carte, qui les relaie : ni cookie, ni identifiant,
 * ni position GPS (seulement « dans la foire » ou « ailleurs »). « Ne pas suivre » est respecté.
 */
export type ActionCarte =
  | "carte_ouverture" | "carte_lieu" | "carte_stand" | "carte_itineraire" | "carte_position" | "carte_vue";

const refus = () => {
  const n = navigator as Navigator & { globalPrivacyControl?: boolean };
  return n.doNotTrack === "1" || n.globalPrivacyControl === true;
};

export function statistique(action: ActionCarte, sujet = "") {
  try {
    if (refus() || import.meta.env.DEV) return;
    const s = sujet.replace(/[^A-Za-z0-9_.:+-]/g, "").slice(0, 64);
    const corps = new Blob([JSON.stringify({ a: action, s })], { type: "application/json" });
    // sendBeacon : part même si la page se ferme, sans jamais bloquer la carte.
    if (!navigator.sendBeacon?.("/api/evenements", corps)) {
      void fetch("/api/evenements", { method: "POST", body: corps, keepalive: true }).catch(() => {});
    }
  } catch {
    /* les statistiques ne doivent jamais gêner la carte */
  }
}
