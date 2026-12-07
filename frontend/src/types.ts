export type Categorie =
  | "pavillon"
  | "chapiteau"
  | "esplanade"
  | "salle"
  | "service"
  | "securite"
  | "administration"
  | "loisirs"
  | "scene"
  | "parking"
  | "entree";

export interface Zone {
  id: string;
  nom: string;
  categorie: Categorie;
  surface_m2?: number;
  description?: string;
  forme?: [number, number][];
  point?: [number, number];
}

export interface Stand {
  id: string;
  numero: string;
  zone: string;
  x: number;
  y: number;
  surface_m2?: number;
}

/** Calage plan → tuiles satellite : pixel global (zoom) = (a·x − b·y + c, b·x + a·y + d). */
export interface Geo { zoom: number; a: number; b: number; c: number; d: number; metres_par_px: number }

export type Vue = "3d" | "2d" | "satellite";

export interface Carte {
  plan: { titre: string; image: string; largeur: number; hauteur: number; geo?: Geo };
  zones: Zone[];
  stands: Stand[];
}

export const CATEGORIES: Record<Categorie, { label: string; icone: string; couleur: string; hauteur: number }> = {
  pavillon: { label: "Pavillons", icone: "🏛️", couleur: "#e8833a", hauteur: 7 },
  chapiteau: { label: "Chapiteaux & hangars", icone: "⛺", couleur: "#3a8fd9", hauteur: 4.5 },
  salle: { label: "Salles", icone: "🎭", couleur: "#8a5cd1", hauteur: 9 },
  esplanade: { label: "Esplanades", icone: "🌳", couleur: "#7cbf5a", hauteur: 0.6 },
  administration: { label: "Administration", icone: "🏢", couleur: "#6b7280", hauteur: 5 },
  service: { label: "Services", icone: "ℹ️", couleur: "#14a3a3", hauteur: 3 },
  loisirs: { label: "Espaces de jeux", icone: "🎠", couleur: "#e2b52b", hauteur: 3 },
  scene: { label: "Scène & concerts", icone: "🎤", couleur: "#d6457a", hauteur: 2.5 },
  parking: { label: "Parkings", icone: "🅿️", couleur: "#9ca3af", hauteur: 0.25 },
  securite: { label: "Sécurité & secours", icone: "🚒", couleur: "#dc2626", hauteur: 0 },
  entree: { label: "Entrées", icone: "🚪", couleur: "#16a34a", hauteur: 0 },
};

/** Échelle : 1 pixel du plan = 0,1 unité 3D. */
export const ECHELLE = 0.1;
