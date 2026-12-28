import { describe, expect, it } from "vitest";
import { columnKind } from "./columnKind";

describe("columnKind", () => {
  it("separa numeros, fechas, texto y el resto, sin depender de mayusculas", () => {
    expect(["INT", "DECIMAL(10,2)", "int8"].map(columnKind)).toEqual(["number", "number", "number"]);
    expect(["DATETIME", "timestamp", "YEAR"].map(columnKind)).toEqual(["date", "date", "date"]);
    expect(["VARCHAR(45)", "text", "ENUM"].map(columnKind)).toEqual(["text", "text", "text"]);
    expect(["BLOB", "json", "geometry"].map(columnKind)).toEqual(["other", "other", "other"]);
  });
});
