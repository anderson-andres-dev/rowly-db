import type { Form } from "$lib/report/swap";
import { flushSync, mount, unmount } from "svelte";
import {
  ArrowDownWideNarrow, Building2, Calendar, ChartColumn, CircleCheck, Clock, Coins, Combine, CreditCard, Database,
  AlignLeft, CalendarDays, ChartArea, ChartBar, ChartBarStacked, ChartColumnStacked, ChartLine, ChartNoAxesColumn, ChartNoAxesColumnDecreasing,
  ChartNoAxesCombined, ChartPie, Funnel, GitCommitHorizontal, KeyRound, LayoutGrid, Layers, Mail, MapPin, NotebookPen, Package, Search, ShoppingBag, Sigma, Table, Truck, User, Users,
} from "@lucide/svelte";
import type { IdeaIcon } from "$lib/report/schema";

// Los dibujos de los pasos: un catalogo cerrado, el agente solo los nombra.
export const ICONS: Record<IdeaIcon, typeof User> = {
  bag: ShoppingBag, note: NotebookPen, coins: Coins, check: CircleCheck, user: User, users: Users, package: Package,
  truck: Truck, calendar: Calendar, clock: Clock, database: Database, table: Table, filter: Funnel, sum: Sigma,
  join: Combine, sort: ArrowDownWideNarrow, search: Search, mail: Mail, card: CreditCard, building: Building2,
  pin: MapPin, chart: ChartColumn, layers: Layers, key: KeyRound,
};

// Las formas en que se puede volver a dibujar una pieza (report/swap.ts).
export const FORM_ICONS: Partial<Record<Form, typeof User>> = {
  barList: AlignLeft, horizontalBar: ChartBar, bar: ChartColumn, lollipop: GitCommitHorizontal, donut: ChartPie,
  stackedBar: ChartBarStacked, treemap: LayoutGrid, pareto: ChartNoAxesColumnDecreasing, line: ChartLine, area: ChartArea, stackedArea: ChartArea,
  stepLine: ChartLine, groupedBar: ChartNoAxesColumn, stackedBars: ChartColumnStacked, percentBars: ChartColumnStacked,
  combo: ChartNoAxesCombined, calendar: CalendarDays,
};

// El mismo dibujo como texto, para exportarlo.
export function iconMarkup(name: IdeaIcon): string {
  const target = document.createElement("div");
  const icon = mount(ICONS[name], { target, props: { size: 40, strokeWidth: 2, absoluteStrokeWidth: true } });
  flushSync();
  const markup = target.querySelector("svg")?.outerHTML ?? "";
  void unmount(icon);
  return markup;
}
