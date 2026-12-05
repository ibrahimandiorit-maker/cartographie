// Produit public/carte.json (même contenu que GET /api/carte) pour la version statique.
import { readFileSync, writeFileSync } from "node:fs";

const data = new URL("../../backend/data/", import.meta.url);
const carte = JSON.parse(readFileSync(new URL("zones.json", data), "utf8"));
carte.stands = JSON.parse(readFileSync(new URL("stands.json", data), "utf8"));
writeFileSync(new URL("../public/carte.json", import.meta.url), JSON.stringify(carte));
console.log(`carte.json : ${carte.zones.length} zones, ${carte.stands.length} stands`);
