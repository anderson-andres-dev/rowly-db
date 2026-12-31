// Cada kind con su constructor. No registra nada de echarts: eso es de
// render.ts.
import type { ChartKind } from "../schema";
import * as cartesian from "./cartesian";
import * as flow from "./flow";
import * as geo from "./geo";
import * as round from "./round";
import * as time from "./time";
import type { Builder } from "./view";

export const BUILDERS: Record<ChartKind, Builder> = { ...cartesian, ...round, ...flow, ...time, ...geo } as unknown as Record<ChartKind, Builder>;
