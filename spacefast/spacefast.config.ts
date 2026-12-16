import { defineConfig } from "spacefast/config";

// Cadence on Spacefast: the server half of the Spacefast build.
// See docs/spacefast-port.md. The browser app (npm run build:spacefast) is
// copied into public/ before publishing.
export default defineConfig({
  crons: [
    { path: "/api/selftest", schedule: "daily" },
    { path: "/api/store", schedule: "daily" },
  ],
  app: {
    name: "cadence",
    meta: { title: "Cadence", description: "Kanban boards for Parallax Labs teams." },
  },
});
