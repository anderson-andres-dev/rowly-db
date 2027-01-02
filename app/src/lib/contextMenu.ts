import type { ConnectionDriver } from "$lib/connections";
import type { Component } from "svelte";
import type { ConnectionEnvironment } from "$lib/stores/connectionProfiles";

export interface ContextMenuItem {
  // El logo de un motor, en vez del icono.
  engine?: { driver: ConnectionDriver; color?: string };
  label: string;
  // El entorno de una conexion, junto a su nombre.
  environment?: ConnectionEnvironment;
  action: () => void | Promise<void>;
  disabled?: boolean;
  separatorBefore?: boolean;
  // Encabeza lo que sigue, para quien mezcla dos listas.
  section?: string;
  // Lo que distingue a dos parecidas, tenue a la derecha.
  detail?: string;
  // Lo que borra datos u objetos.
  danger?: boolean;
  shortcut?: string;
  icon?: Component<any>;
  // Una opcion que se elige entre varias o se enciende: lleva su marca.
  checked?: boolean;
  // La marca enciende y apaga, no elige entre varias.
  toggle?: boolean;
}

// De que es el menu: la columna y el valor de una celda, el nombre de una tabla.
export interface ContextMenuHead {
  title: string;
  detail?: string;
  // El detalle es un dato: se lee en la letra de los datos.
  code?: boolean;
  icon?: Component<any>;
}
