import { Code, Globe, Laptop } from "@lucide/svelte";
import type { Component } from "svelte";
import type { ConnectionEnvironment } from "$lib/stores/connectionProfiles";

// Globo = un servidor en vivo (produccion); </> = desarrollo; portatil = local.
export const ENVIRONMENT_ICONS: Record<ConnectionEnvironment, Component<any>> = { local: Laptop, development: Code, production: Globe };
