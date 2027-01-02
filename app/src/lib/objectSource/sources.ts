// Las pestañas de codigo de la app: sobre el backend, las consolas y la
// conexion de cada una.
import { get } from "svelte/store";
import { backendText, invoke } from "$lib/backend";
import { standardSql } from "$lib/engines";
import { connectionIdOf, engineOf, openConnection, profileOfConnection, refreshCatalog, spaceConnections } from "$lib/stores/connection";
import { connectionProfiles } from "$lib/stores/connectionProfiles";
import { editorSettings } from "$lib/stores/editorSettings";
import { notifyError } from "$lib/stores/notifications";
import { currentQueryConsole, queryConsoles, setSourceTab, targetOf } from "$lib/stores/queryConsoles";
import { createSourceTabs, type ObjectSource, type Outcome, type Review } from "./sourceTabs";
import { readableView } from "./viewText";

// Una vista, como se va a leer.
async function readable<T extends ObjectSource | null>(connection: number, server: T): Promise<T> {
  if (!server?.source || (server.object.kind !== "view" && server.object.kind !== "materializedView")) return server;
  const profileId = profileOfConnection(get(spaceConnections), connection);
  const engine = engineOf((profileId ? openConnection(profileId)?.explorer : null) ?? null) ?? standardSql;
  return { ...server, text: await readableView(server.source, engine, get(editorSettings)) };
}

async function withReadable<T extends Review | Outcome>(connection: number, answer: T): Promise<T> {
  return "source" in answer ? { ...answer, source: await readable(connection, answer.source) } : answer;
}

export const sources = createSourceTabs(
  {
    load: async (connection, object) => readable(connection, await invoke<ObjectSource>("load_object_source", { connection, object })),
    review: async (connection, original, draft, recreate) => withReadable(connection, await invoke<Review>("review_object_source", { connection, original, draft, recreate })),
    apply: async (connection, reviewed, draft, confirmed) => withReadable(connection, await invoke<Outcome>("apply_object_source", { connection, reviewed, draft, confirmed })),
  },
  {
    tab(id) {
      const item = currentQueryConsole(id);
      return item?.object ? { object: item.object, text: item.sql, saved: item.savedSql } : null;
    },
    write: (id, { object, text, saved }) =>
      setSourceTab(id, { ...(object && { object }), ...(text !== undefined && { sql: text }), ...(saved !== undefined && { savedSql: saved }) }),
    production(id) {
      const item = get(queryConsoles).consoles.find((other) => other.id === id);
      return !!item && get(connectionProfiles).find((profile) => profile.id === targetOf(item))?.environment === "production";
    },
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
