import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  root: "client",
  build: { outDir: "../dist/client", emptyOutDir: true },
  server: {
    host: "0.0.0.0",
    proxy: {
      // ws: o cliente conecta primeiro por WebSocket, que sem isto não passa pelo proxy.
      "/socket.io": { target: `http://localhost:${process.env.PORT || 3001}`, ws: true },
      "/api": `http://localhost:${process.env.PORT || 3001}`,
    },
  },
});
