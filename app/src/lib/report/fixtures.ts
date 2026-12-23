// Un reporte de ejemplo para las pruebas.
import type { Dataset } from "./data";

export const reportContent = () => ({
  title: "Cobros",
  empty: "Sin cobros",
  compare: false,
  parameters: [
    { id: "month", type: "month", label: "Mes", value: "2026-01", from: "2025-06", to: "2026-03" },
    { id: "city", type: "choice", label: "Ciudades", optionsFrom: { dataset: "cities", column: "city" } },
  ],
  datasets: [
    { id: "clients", sql: "SELECT name, total FROM pay WHERE d >= :month_from AND d < :month_to AND (:city IS NULL OR city = :city)" },
    { id: "months", sql: "SELECT month, total FROM monthly" },
    { id: "cities", sql: "SELECT DISTINCT city FROM customers" },
  ],
  nodes: [
    { id: "paid", type: "metric", label: "Cobrado", dataset: "clients", value: "total", unit: "USD" },
    { id: "trend", type: "lineChart", label: "Por mes", dataset: "months", x: "month", value: "total", parameter: "month" },
    { id: "rank", type: "barList", label: "Clientes", dataset: "clients", category: "name", value: "total" },
  ],
});

export const rowsOf = (columns: string[], ...rows: (string | null)[][]): Dataset => ({ columns, rows, truncated: false, total: null });
