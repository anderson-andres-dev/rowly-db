import actions from "./actions";
import agent from "./agent";
import backend from "./backend";
import charts from "./charts";
import common from "./common";
import connections from "./connections";
import data from "./data";
import editor from "./editor";
import explorer from "./explorer";
import grid from "./grid";
import history from "./history";
import mosaic from "./mosaic";
import report from "./report";
import results from "./results";
import settings from "./settings";
import shell from "./shell";
import shortcuts from "./shortcuts";
import source from "./source";
import tableDesign from "./tableDesign";
import updates from "./updates";
import workspace from "./workspace";

// Un archivo por área de la interfaz; la clave completa es "área.clave".
export const messages = {
  actions,
  agent,
  backend,
  charts,
  common,
  connections,
  data,
  editor,
  explorer,
  grid,
  history,
  mosaic,
  report,
  results,
  settings,
  shell,
  shortcuts,
  source,
  tableDesign,
  updates,
  workspace,
};

type Namespaces = typeof messages;
export type MessageKey = {
  [N in keyof Namespaces]: `${N}.${keyof Namespaces[N]["es"] & string}`;
}[keyof Namespaces];
