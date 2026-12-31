import type { Translate } from "$lib/i18n";
import type { StartItem } from "$lib/stores/spaces";

export function connectionCount(count: number, t: Translate): string {
  if (count === 0) return t("connections.spaces.countNone");
  return count === 1 ? t("connections.spaces.countOne") : t("connections.spaces.countOther", { count });
}

// Lo que se lee bajo su nombre: el servidor de una conexion, o cuantas reune.
export function itemDetail(item: StartItem, t: Translate): string {
  return item.profile && item.members.length === 1 ? item.profile.host : connectionCount(item.members.length, t);
}
