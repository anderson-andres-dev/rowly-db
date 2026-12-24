// Lo del armazon (+layout.svelte) que se puede pedir desde fuera. Son los
// mismos controles que usa el usuario; false: ahora no estan.
export interface ShellControls {
  // El boton de recargar tablas.
  refreshExplorer(): boolean;
  // Abre el selector de esquemas visibles o de base; elige el usuario.
  openPicker(kind: "schemas" | "databases"): boolean;
}

let current: ShellControls | null = null;

export function registerShellControls(controls: ShellControls): () => void {
  current = controls;
  return () => {
    if (current === controls) current = null;
  };
}

export const shellControls = (): ShellControls | null => current;
