import { backendText, invoke } from "$lib/backend";
import { applySessionContext } from "$lib/stores/connection";
import { notifyError } from "$lib/stores/notifications";
import type { ColumnFilterRequest, ServerColumnValues } from "$lib/results/columnFilters";
import type { DestructiveStatement, ExecuteQueryResponse, SortKey } from "$lib/types";

export interface PageRequest {
  offset: number;
  pageSize: number;
  // Orden de los encabezados (se aplica en la base, antes de paginar).
  sort?: SortKey[];
  // Filtros del embudo de las columnas (se aplican en la base antes de
  // ordenar; la respuesta dice en page.filtered si se pudo).
  filters?: ColumnFilterRequest[];
  // Releer un resultado que no salio de la sesion de la consola.
  isolated?: boolean;
  // Relectura de "vigilar": el backend solo la corre si es de solo lectura.
  watch?: boolean;
}

// Unico punto de invocacion del comando "execute_query": si el transporte de
// Tauri falla (no un error SQL, que ya llega dentro de ExecuteQueryResponse),
// lo normaliza a un resultado de tipo "error" para que el llamador no tenga
// que distinguir dos formas distintas de fallo.
//
// `connection`, aqui y en lo demas: la conexion para la que se pide
// (ConnectionEngineContext.connection). Si la ventana ya esta en otra, el
// backend no ejecuta nada.
//
// Con `executionId`, la consulta se puede interrumpir con cancelQuery()
// mientras corre.
export async function executeQuery(
  connection: number | null,
  // La consola que la ejecuta: corre en su sesion SQL.
  console: string,
  sql: string,
  confirmedStatement: DestructiveStatement | null,
  page: PageRequest | null = null,
  executionId: string | null = null,
): Promise<ExecuteQueryResponse> {
  try {
    const response = await invoke<ExecuteQueryResponse>("execute_query", {
      connection,
      console,
      sql,
      confirmedStatement,
      page,
      executionId,
    });
    if (response.type === "completed") {
      // La sentencia cambio el modo de la sesion: el editor, el analisis y
      // el guard pasan al contexto nuevo.
      if (response.context) applySessionContext(console, response.context);
      if (response.sessionReset) notifyError(backendText({ key: "query.sessionReset" }));
    }
    // El error de la base llega como texto; el de la app (sin conexion,
    // nada que ejecutar...), como mensaje a traducir.
    if (response.type === "completed" && response.result.type === "error") {
      return { ...response, result: { ...response.result, message: backendText(response.result.message) } };
    }
    return response;
  } catch (e) {
    return {
      type: "completed",
      result: { type: "error", message: String(e) },
    };
  }
}

// Pide al servidor que interrumpa la consulta; termina con su propio error
// (o, si ya habia terminado, no pasa nada).
export async function cancelQuery(executionId: string): Promise<void> {
  try {
    await invoke("cancel_query", { executionId });
  } catch {
    // Si no se pudo cancelar, la consulta sigue y termina sola.
  }
}

// Antes de un script: por cada sentencia, si pide confirmacion (las mismas
// reglas que execute_query) o si no se puede analizar.
export interface StatementCheck {
  confirmation?: DestructiveStatement;
  error?: string;
}

export async function classifyStatements(
  connection: number | null,
  console: string,
  statements: string[],
): Promise<StatementCheck[]> {
  try {
    return await invoke<StatementCheck[]>("classify_statements", { connection, console, statements });
  } catch (e) {
    return statements.map(() => ({ error: String(e) }));
  }
}

// Total de filas de la consulta (SELECT COUNT(*) FROM (...)), con los
// filtros si los hay. Con `executionId`, cancelQuery() lo interrumpe. Lanza un
// Error con el mensaje del servidor si falla.
export async function countQueryRows(
  connection: number | null,
  console: string,
  sql: string,
  filters: ColumnFilterRequest[] = [],
  isolated = false,
  executionId: string | null = null,
): Promise<number> {
  return await invoke<number>("count_query_rows", { connection, console, sql, filters, isolated, executionId });
}

// Los valores distintos de una columna en todo el resultado, con cuantas
// filas dejan los filtros de las otras (el embudo). Lanza un Error si falla.
export async function columnValues(
  connection: number | null,
  console: string,
  sql: string,
  filters: ColumnFilterRequest[],
  column: ColumnFilterRequest,
  isolated = false,
): Promise<ServerColumnValues> {
  return await invoke<ServerColumnValues>("column_values", { connection, console, sql, filters, column, isolated });
}

// La sentencia con el filtro y el orden de la cuadricula escritos en ella;
// null si no se puede decir lo mismo (JOIN, LIMIT, agregados). `written`: el
// nombre de la columna como lo escribe el motor.
export async function rewriteSelect(
  connection: number | null,
  console: string,
  sql: string,
  filters: ColumnFilterRequest[],
  sort: SortKey[],
  columns: { name: string; written: string }[],
): Promise<string | null> {
  return await invoke<string | null>("rewrite_select", { connection, console, sql, filters, sort, columns });
}

// La consola tiene una transaccion abierta en alguna de sus sesiones. Si no se
// puede saber, la sesion ya no sirve y no hay nada que conservar.
export async function consoleInTransaction(console: string): Promise<boolean> {
  try {
    return await invoke<boolean>("console_in_transaction", { console });
  } catch {
    return false;
  }
}

// Suelta las sesiones de la consola: al cerrarla o al cambiar su conexion.
export async function closeConsoleSession(console: string): Promise<void> {
  try {
    await invoke("close_console_session", { console });
  } catch {
    // Sin backend no hay sesion que soltar.
  }
}
