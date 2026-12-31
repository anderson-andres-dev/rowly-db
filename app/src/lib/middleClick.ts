// WebKitGTK (visto en 2.54.1) cierra la app con SIGSEGV cuando el boton
// central pega sobre el editor, o sobre un campo sin nada seleccionado en el
// sistema. Cancelar el mouseup evita ese pegado; los punteros (cerrar una
// pestaña con el boton central) siguen igual.
export function installMiddleClickGuard(): () => void {
  const onMouseUp = (event: MouseEvent) => {
    if (event.button === 1) event.preventDefault();
  };
  window.addEventListener("mouseup", onMouseUp, true);
  return () => window.removeEventListener("mouseup", onMouseUp, true);
}
