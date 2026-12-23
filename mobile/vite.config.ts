import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Solo la demo. Nessuna route del server, credenziale o configurazione web.
export default defineConfig({
  publicDir: false,
  resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } },
  plugins: [
    react(),
    tailwindcss(),
    {
      name: "nerdubbio-icon",
      generateBundle() {
        this.emitFile({
          type: "asset",
          fileName: "icon.png",
          source: readFileSync(new URL("../public/icon-512.png", import.meta.url)),
        });
      },
    },
  ],
});
