// La conexion de una consola y su sesion SQL: cambiarla y soltarla. Cambiar de
// destino nunca confirma ni revierte nada: con algo corriendo o una
// transaccion abierta no se cambia.

import { get } from "svelte/store";
import { closeConsoleSession, consoleInTransaction } from "$lib/queryExecution";
import { forgetSessionContext } from "$lib/stores/connection";
import { consoleOfKey } from "$lib/stores/pinnedResults";
import { queryConsoles, setQueryConsoleTarget } from "$lib/stores/queryConsoles";

export type TargetBlock = "running" | "transaction";

function isRunning(consoleId: string): boolean {
  return Object.entries(get(queryConsoles).executionByConsole).some(
    ([key, execution]) => consoleOfKey(key) === consoleId && execution.isExecuting,
  );
}

export async function releaseSession(consoleId: string): Promise<void> {
  forgetSessionContext(consoleId);
  await closeConsoleSession(consoleId);
}

// Devuelve por que no se pudo, o null si ya esta en `target`.
export async function changeTarget(consoleId: string, target: string): Promise<TargetBlock | null> {
  if (isRunning(consoleId)) return "running";
  if (await consoleInTransaction(consoleId)) return "transaction";
  setQueryConsoleTarget(consoleId, target);
  await releaseSession(consoleId);
  return null;
}
