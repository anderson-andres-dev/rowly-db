import { expect, it, vi } from "vitest";
import { chartData, datumKey } from "./datumKeys";

const press = (key: string, init: Partial<KeyboardEvent> = {}) =>
  ({ key, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...init }) as unknown as KeyboardEvent;

it("las flechas recorren los datos, dan la vuelta, y Enter elige", () => {
  const move = vi.fn();
  const pick = vi.fn();
  datumKey(press("ArrowRight"), 2, 3, move, pick);
  datumKey(press("ArrowLeft"), 0, 3, move, pick);
  datumKey(press("End"), 0, 3, move, pick);
  expect(move.mock.calls).toEqual([[0], [2], [2]]);
  datumKey(press("Enter"), 1, 3, move, pick);
  datumKey(press("Enter", { repeat: true }), 1, 3, move, pick);
  expect(pick).toHaveBeenCalledTimes(1);
  const other = press("a");
  datumKey(other, 0, 3, move, pick);
  expect(other.preventDefault).not.toHaveBeenCalled();
});

it("saca los datos de un grafico de barras con sus nombres", () => {
  const option = { xAxis: { type: "category", data: ["Norte", "Sur"] }, yAxis: { type: "value" }, series: [{ type: "bar", data: [3, 5] }] };
  expect(chartData({ option } as never, false)).toMatchObject([{ name: "Norte", value: 3 }, { name: "Sur", value: 5 }]);
});
