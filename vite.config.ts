import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  root: "client",
  build: { outDir: "../dist/client", emptyOutDir: true },
  server: {
    host: "0.0.0.0",
    proxy: {
      "/socket.io": `http://localhost:${process.env.PORT || 3001}`,
      "/api": `http://localhost:${process.env.PORT || 3001}`,
    },
  },
});
