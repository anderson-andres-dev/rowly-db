// Las pestañas de codigo de la app: sobre el backend, las consolas y la
// conexion de cada una.
import { get } from "svelte/store";
import { backendText, invoke } from "$lib/backend";
import { connectionIdOf, refreshCatalog } from "$lib/stores/connection";
import { notifyError } from "$lib/stores/notifications";
import { currentQueryConsole, queryConsoles, setSourceTab, targetOf } from "$lib/stores/queryConsoles";
import { createSourceTabs, type ObjectSource, type Outcome, type Review } from "./sourceTabs";

export const sources = createSourceTabs(
  {
    load: (connection, object) => invoke<ObjectSource>("load_object_source", { connection, object }),
    review: (connection, original, draft) => invoke<Review>("review_object_source", { connection, original, draft }),
    // Se llega aqui desde el dialogo, con el SQL a la vista.
    apply: (connection, reviewed, draft) => invoke<Outcome>("apply_object_source", { connection, reviewed, draft, confirmed: true }),
  },
  {
    tab(id) {
      const item = currentQueryConsole(id);
      return item?.object ? { object: item.object, text: item.sql, saved: item.savedSql } : null;
    },
    write: (id, { object, text, saved }) =>
      setSourceTab(id, { ...(object && { object }), ...(text !== undefined && { sql: text }), ...(saved !== undefined && { savedSql: saved }) }),
    connection(id) {
      const item = get(queryConsoles).consoles.find((other) => other.id === id);
      return item ? connectionIdOf(targetOf(item)) : null;
    },
    offline: () => backendText({ key: "noActiveConnection" }),
    changed(id) {
      const item = get(queryConsoles).consoles.find((other) => other.id === id);
      if (item) void refreshCatalog(targetOf(item)).catch(notifyError);
    },
  },
);

// Cerrada la pestaña, por donde sea, no queda nada suyo.
queryConsoles.subscribe(({ consoles }) => {
  const open = new Set(consoles.map((item) => item.id));
  for (const id of Object.keys(get(sources))) if (!open.has(id)) sources.forget(id);
});
