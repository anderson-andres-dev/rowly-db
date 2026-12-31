// "Vigilar" un resultado: releer la pagina que se ve cada tantos segundos.
// Aqui viven los relojes; leer y repintar es de quien lo crea (el puerto).
import { writable, type Readable } from "svelte/store";

export const WATCH_SECONDS = [1, 2, 5, 10, 30, 60] as const;
// En produccion no se le pide al servidor mas seguido que esto.
export const PRODUCTION_MIN_SECONDS = 5;
// En pausa, cada cuanto se mira si ya se puede seguir.
const PAUSE_CHECK_MS = 1000;

export type WatchPause = "hidden" | "editing";

export interface Watching {
  seconds: number;
  // La consulta vigilada: con otra, se deja de vigilar.
  sql: string;
  reading: boolean;
  paused: WatchPause | null;
  // Cuenta las esperas: cada una es una vuelta del dibujo.
  beat: number;
}

export interface WatchPort {
  sql(key: string): string | null;
  paused(key: string): WatchPause | null;
  read(key: string): { done: Promise<{ type: "unchanged" | "changed" | "skipped" } | { type: "failed"; message: string }>; cancel(): void };
  failed(key: string, message: string): void;
}

export interface ResultWatch {
  watching: Readable<Record<string, Watching>>;
  start(key: string, seconds: number): void;
  stop(key: string): void;
  // La pestaña cambio de clave (fijar, desfijar): su reloj va con ella.
  moved(from: string, to: string): void;
  destroy(): void;
}

interface Clock {
  key: string;
  state: Watching;
  timer: ReturnType<typeof setTimeout> | null;
  cancel: (() => void) | null;
}

export function createResultWatch(port: WatchPort): ResultWatch {
  const watching = writable<Record<string, Watching>>({});
  const clocks = new Map<string, Clock>();
  const publish = () => watching.set(Object.fromEntries([...clocks].map(([key, clock]) => [key, { ...clock.state }])));
  const alive = (clock: Clock) => clocks.get(clock.key) === clock;

  function halt(clock: Clock) {
    if (clock.timer !== null) clearTimeout(clock.timer);
    clock.timer = null;
    clock.cancel?.();
    clock.cancel = null;
  }

  function stop(key: string) {
    const clock = clocks.get(key);
    if (!clock) return;
    clocks.delete(key);
    halt(clock);
    publish();
  }

  function wait(clock: Clock, ms: number) {
    clock.timer = setTimeout(() => void tick(clock), ms);
  }

  async function tick(clock: Clock) {
    clock.timer = null;
    if (!alive(clock)) return;
    if (port.sql(clock.key) !== clock.state.sql) return stop(clock.key);
    const paused = port.paused(clock.key);
    if (paused) {
      if (clock.state.paused !== paused) {
        clock.state.paused = paused;
        publish();
      }
      return wait(clock, PAUSE_CHECK_MS);
    }
    clock.state.paused = null;
    clock.state.reading = true;
    publish();
    const read = port.read(clock.key);
    clock.cancel = read.cancel;
    const outcome = await read.done.catch((error) => ({ type: "failed" as const, message: String(error) }));
    if (!alive(clock)) return;
    clock.cancel = null;
    if (outcome.type === "failed") {
      const key = clock.key;
      stop(key);
      return port.failed(key, outcome.message);
    }
    clock.state.reading = false;
    clock.state.beat += 1;
    publish();
    // Se cuenta desde que termino: una consulta lenta nunca se encima.
    wait(clock, clock.state.seconds * 1000);
  }

  return {
    watching: { subscribe: watching.subscribe },
    start(key, seconds) {
      const sql = port.sql(key);
      if (!sql) return;
      stop(key);
      const clock: Clock = { key, state: { seconds, sql, reading: false, paused: null, beat: 0 }, timer: null, cancel: null };
      clocks.set(key, clock);
      publish();
      wait(clock, seconds * 1000);
    },
    stop,
    moved(from, to) {
      const clock = clocks.get(from);
      if (!clock) return;
      clocks.delete(from);
      clock.key = to;
      clocks.set(to, clock);
      publish();
    },
    destroy() {
      for (const key of [...clocks.keys()]) stop(key);
    },
  };
}
