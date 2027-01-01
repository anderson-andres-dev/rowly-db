// Arma index.html (sin versionar) en un solo archivo, con el editor, los iconos,
// los estilos y la fuente de sugerencias reales de la app.
//   node docs/specs/editor/mockup/autocompletado/build.mjs
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = import.meta.dirname;
const app = resolve(root, "../../../../../app");
const require = createRequire(resolve(app, "package.json"));
const load = (name) => import(pathToFileURL(require.resolve(name)).href);
const { build } = await import(pathToFileURL(resolve(app, "node_modules/vite/dist/node/index.js")).href);
const { svelte } = await load("@sveltejs/vite-plugin-svelte");
const env = {
  name: "app-environment",
  resolveId: (id) => (id === "$app/environment" ? "\0env" : undefined),
  load: (id) => (id === "\0env" ? 'export const browser=true,dev=false,building=false,version="";' : undefined),
};
// Esta carpeta no tiene node_modules: sus paquetes son los de la app.
const packages = {
  name: "app-packages",
  enforce: "pre",
  resolveId(id, importer) {
    return importer?.startsWith(root) && /^[@a-z]/.test(id) && !id.startsWith("$") ? this.resolve(id, resolve(app, "src/app.html"), { skipSelf: true }) : undefined;
  },
};
const { output } = await build({
  configFile: false, root, logLevel: "error", plugins: [env, packages, svelte({ configFile: false })],
  resolve: { alias: [
    { find: "$lib", replacement: resolve(app, "src/lib") },
  ] },
  build: { write: false, minify: true, assetsInlineLimit: 1e8, cssCodeSplit: false, rollupOptions: { input: resolve(root, "main.ts"), output: { inlineDynamicImports: true } } },
});
const js = output.find((file) => file.type === "chunk").code.replaceAll("</script", "<\\/script");
const css = output.filter((file) => file.fileName.endsWith(".css")).map((file) => file.source).join("\n");
writeFileSync(resolve(root, "index.html"), `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Autocompletado: definición</title><style>${css}</style><body><main id="app"></main><script type="module">${js}</script></body></html>\n`);
