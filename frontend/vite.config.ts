import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  // Sous-dossier de publication (GitHub Pages : /cartographie/).
  base: process.env.VITE_BASE ?? "/",
  plugins: [react()],
  server: {
    port: 5180,
    proxy: { "/api": "http://localhost:8090" },
  },
});
