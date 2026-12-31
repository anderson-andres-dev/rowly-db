import "@fontsource-variable/inter/wght.css";
import "@fontsource-variable/inter/wght-italic.css";

// Tauri doesn't have a Node.js server to do proper SSR
// so we use adapter-static with a fallback to index.html to put the site in SPA mode
// See: https://svelte.dev/docs/kit/single-page-apps
// See: https://v2.tauri.app/start/frontend/sveltekit/ for more info
export const ssr = false;

// La letra viene con la app: se espera antes de pintar, para que los textos no
// salten y la grilla mida sus columnas con la buena. Si no llega, se sigue sin ella.
export async function load(): Promise<void> {
  const faces = ["13px", "italic 13px"].map((style) => document.fonts.load(`${style} "Inter Variable"`));
  await Promise.race([Promise.allSettled(faces), new Promise((resolve) => setTimeout(resolve, 500))]);
}
