import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// base "./" + HashRouter = works on any GitHub Pages path without server config.
// __COMMIT__: the git commit the site was built from (GitHub Actions sets GITHUB_SHA), used in the citation.
export default defineConfig({
  plugins: [react()],
  base: "./",
  define: { __COMMIT__: JSON.stringify((process.env.GITHUB_SHA ?? "local").slice(0, 7)) },
});
