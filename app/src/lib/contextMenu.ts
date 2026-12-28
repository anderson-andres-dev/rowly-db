import type { Component } from "svelte";

export interface ContextMenuItem {
  label: string;
  action: () => void | Promise<void>;
  disabled?: boolean;
  separatorBefore?: boolean;
  shortcut?: string;
  icon?: Component<any>;
  // Una opcion que se elige entre varias o se enciende: lleva su marca.
  checked?: boolean;
}

// De que es el menu: la columna y el valor de una celda, el nombre de una tabla.
export interface ContextMenuHead {
  title: string;
  detail?: string;
  // El detalle es un dato: se lee en la letra de los datos.
  code?: boolean;
  icon?: Component<any>;
}
