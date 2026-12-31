import { mount, unmount } from "svelte";
import DataGrid from "$lib/components/results/DataGrid.svelte";

// La primera cuadricula de la sesion costaba ~110 ms mas que las siguientes
// (codigo y estilos sin estrenar), y los esperaba la primera consulta. Se
// monta una vez, fuera de la vista, mientras se conecta.
let warmed = false;

export function warmGrid(): void {
  if (warmed) return;
  warmed = true;
  const target = document.createElement("div");
  target.inert = true;
  target.ariaHidden = "true";
  target.style.cssText = "position:fixed;left:-2000px;top:0;width:900px;height:300px;visibility:hidden;contain:strict";
  document.body.append(target);
  const columns = ["INT", "VARCHAR", "DATETIME", "DECIMAL"].map((type) => ({ name: type, type }));
  const rows = Array.from({ length: 20 }, (_, row) => columns.map((_column, col) => (row === 1 ? null : `${row + col}`)));
  const grid = mount(DataGrid, { target, props: { columns, rows } });
  setTimeout(() => {
    void unmount(grid);
    target.remove();
  }, 100);
}
