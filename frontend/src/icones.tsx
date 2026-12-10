// Icônes de la carte : jeu Lucide (licence ISC, libre d'utilisation, sans mention obligatoire),
// au trait, cohérent sur toutes les catégories et les boutons.
import {
  Building, CarFront, DoorOpen, Drama, FerrisWheel, Info, Landmark, MicVocal, Siren, Tent, Trees,
  type LucideIcon,
} from "lucide-react";
import type { Categorie } from "./types";

export const ICONES: Record<Categorie, LucideIcon> = {
  pavillon: Landmark,
  chapiteau: Tent,
  salle: Drama,
  esplanade: Trees,
  administration: Building,
  service: Info,
  loisirs: FerrisWheel,
  scene: MicVocal,
  parking: CarFront,
  securite: Siren,
  entree: DoorOpen,
};

/** Icône d'une catégorie, à la taille du texte qui l'entoure. */
export function IconeCategorie({ categorie, taille = 16 }: { categorie: Categorie; taille?: number }) {
  const I = ICONES[categorie];
  return <I size={taille} strokeWidth={2} aria-hidden="true" />;
}
