const svg = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[n]}</svg>`;
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

// En la app cada motor declara esto; el formulario no los conoce.
const COMMON_RESERVED = "all alter and any array as asc between both by case cast check collate column constraint create cross current_date current_time current_timestamp current_user default delete desc distinct drop else end except exists false fetch for foreign from full grant group having in index inner insert intersect interval into is join key leading left like limit lock natural not null offset on only or order outer primary references returning right select session_user set some table then to trailing true union unique update user using values when where window with".split(" ");
const MYSQL = {
  types: ["int", "bigint", "smallint", "varchar(100)", "char(10)", "text", "decimal(12,2)", "tinyint(1)", "date", "datetime", "timestamp", "json", "enum('a','b')"],
  alias: {}, auto: "AUTO_INCREMENT", oneAuto: true, autoNeedsKey: true, unsigned: true, reorder: true, quote: "`",
  reserved: COMMON_RESERVED.concat("add change condition database databases describe div dual explain force fulltext if ignore infile key keys kill load long match mod modify optimize option out outfile purge range rank read regexp release rename repeat replace require restrict return revoke rlike row rows schema schemas show signal spatial sql ssl starting straight_join terminated trigger undo unlock unsigned usage use write xor zerofill".split(" ")),
  actions: ["RESTRICT", "CASCADE", "SET NULL", "NO ACTION"],
  collations: ["utf8mb4_0900_ai_ci", "utf8mb4_bin", "latin1_swedish_ci"],
  exprInParens: true, collatable: /char|text|enum/,
  noKey: /text|json/, noIndex: /text|json/, noLiteralDefault: /text|json/,
  strictFk: true, fkPerSchema: true, tableOptions: true, onUpdate: /timestamp|datetime/,
};
const ENGINES = {
  my: MYSQL,
  maria: { ...MYSQL, types: [...MYSQL.types, "uuid"], collations: ["utf8mb4_uca1400_ai_ci", "utf8mb4_bin", "latin1_swedish_ci"], exprInParens: false, noKey: /text|json/, noIndex: null, noLiteralDefault: null },
  pg: {
    types: ["integer", "bigint", "smallint", "varchar(100)", "char(10)", "text", "numeric(12,2)", "boolean", "date", "timestamp", "timestamptz", "jsonb", "uuid"],
    alias: { int: "integer", datetime: "timestamp", "tinyint(1)": "boolean", "decimal(12,2)": "numeric(12,2)" },
    auto: "IDENTITY", oneAuto: false, autoNeedsKey: false, unsigned: false, reorder: false, quote: '"',
    reserved: COMMON_RESERVED.concat("analyse analyze asymmetric authorization binary collation concurrently current_catalog current_role current_schema deferrable do freeze ilike initially isnull lateral localtime localtimestamp notnull overlaps placing similar symmetric tablesample variadic verbose".split(" ")),
    actions: ["NO ACTION", "RESTRICT", "CASCADE", "SET NULL", "SET DEFAULT"],
    collations: ["default", "C", "es-x-icu"],
    exprInParens: false, collatable: /char|text/,
    noKey: /^json$/, noIndex: /^json$/, noLiteralDefault: null,
    strictFk: false, fkPerSchema: false, tableOptions: false, onUpdate: null,
  },
};
// Lo que una foreign key puede referenciar: solo PRIMARY KEY o UNIQUE, con todas sus columnas.
const TARGETS = {
  tec_empleados: { empl_codi: "int" },
  tec_zonas: { zona_codi: "int" },
  cat_estados: { esta_codi: "varchar(20)" },
  agenda_turnos: { turn_codi: "int", zona_codi: "int" },
};

let engine = "my", mode = "edit", fail = false;
let state, original, tab = "cols", current = null, fk = 0, ix = 0, view = "form", nextId = 1, past = [], future = [], sqlHeight = 8;
const E = () => ENGINES[engine];
const typeName = (t) => E().alias[t] || t;
const column = (o = {}) => ({ id: nextId++, name: "", type: "int", nn: false, pk: false, auto: false, unsigned: false, def: { kind: "none", v: "" }, comment: "", collation: "", onUpdate: false, gone: false, orig: false, ...o });

function load() {
  nextId = 1; tab = "cols"; view = "form"; past = []; future = []; fk = 0; ix = 0;
  if (mode === "new") {
    state = { name: "", comment: "", cols: [column({ name: "id", type: "bigint", nn: true, pk: true, auto: true }), column({ type: "varchar(100)" })], fks: [], idx: [] };
  } else {
    const o = { orig: true };
    const cols = [
      column({ ...o, name: "guar_codi", nn: true, pk: true, auto: true }),
      column({ ...o, name: "empl_codi", nn: true }),
      column({ ...o, name: "guar_fech", type: "date", nn: true }),
      column({ ...o, name: "guar_esta", type: "varchar(20)", nn: true, def: { kind: "value", v: "pendiente" } }),
      column({ ...o, name: "guar_obse", type: "text" }),
      column({ ...o, name: "guar_crea", type: "timestamp", nn: true, def: { kind: "expr", v: "CURRENT_TIMESTAMP" }, comment: "Fecha de registro" }),
    ];
    state = {
      name: "agenda_guardias", comment: "Guardias del equipo técnico", cols,
      fks: [{ orig: true, gone: false, name: "fk_agenda_guardias_empl_codi", table: "tec_empleados", pairs: [{ col: cols[1].id, ref: "empl_codi" }], del: "RESTRICT", upd: "CASCADE" }],
      idx: [{ orig: true, gone: false, name: "ix_guardias_fecha", cols: [cols[2].id], unique: false }],
    };
  }
  current = state.cols[0].id;
  original = structuredClone(state);
  render();
}

const col = (id) => state.cols.find((c) => c.id === id);
const before = (c) => original.cols.find((o) => o.id === c.id);
const changed = (c, key) => c.orig && !c.gone && JSON.stringify(c[key]) !== JSON.stringify(before(c)[key]);
const live = () => state.cols.filter((c) => !c.gone && c.name);
const base = (c) => typeName(c.type).toLowerCase().replace(/\(.*/, "").trim();
const isInt = (c) => /^(tinyint|smallint|mediumint|int|integer|bigint)$/.test(base(c)) && typeName(c.type) !== "boolean";
const canAuto = (c) => isInt(c);
const canUnsigned = (c) => E().unsigned && isInt(c);
const canCollate = (c) => E().collatable.test(base(c));
const canOnUpdate = (c) => !!E().onUpdate && E().onUpdate.test(base(c));
const keyable = (c) => !E().noKey.test(base(c));
const indexable = (c) => !E().noIndex?.test(base(c));
// Las familias que un motor permite relacionar.
const family = (type) => { const t = typeName(type).replace(/\(.*/, ""); return /int/.test(t) && t !== "boolean" ? "int" : /char|text/.test(t) ? "text" : t; };
function fkCompatible(local, type) {
  if (!keyable(local)) return false;
  if (!E().strictFk) return family(local.type) === family(type);
  // MySQL y MariaDB: mismo tipo y signo; en texto el largo puede variar, no la collation.
  if (local.unsigned) return false;
  if (/char/.test(type)) return /char/.test(base(local)) && !local.collation;
  return typeName(local.type) === typeName(type);
}
// Las tablas a las que esta columna puede apuntar. Una columna nueva adopta el tipo.
const referencable = (c) => Object.keys(TARGETS).filter((t) => keyable(c) && (!c.orig || Object.values(TARGETS[t]).some((type) => fkCompatible(c, type))));
// Cambiar de tipo suelta lo que el nuevo no admite.
function fit(c) {
  if (!canAuto(c)) c.auto = false;
  if (!canUnsigned(c)) c.unsigned = false;
  if (!canCollate(c)) c.collation = "";
  if (!canOnUpdate(c)) c.onUpdate = false;
}
// Las que cambian de lugar: las que quedan fuera de la secuencia comun mas larga.
function moved() {
  if (mode !== "edit" || !E().reorder) return new Set();
  const now = state.cols.filter((c) => c.orig && !c.gone).map((c) => c.id), was = original.cols.map((c) => c.id).filter((i) => now.includes(i));
  const n = now.length, d = [...Array(n + 1)].map(() => Array(n + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) d[i][j] = now[i] === was[j] ? d[i + 1][j + 1] + 1 : Math.max(d[i + 1][j], d[i][j + 1]);
  const still = new Set();
  for (let i = 0, j = 0; i < n && j < n;) { if (now[i] === was[j]) { still.add(now[i]); i++; j++; } else if (d[i + 1][j] >= d[i][j + 1]) i++; else j++; }
  return new Set(now.filter((i) => !still.has(i)));
}

/* ---------- SQL (en la app lo genera el backend) ---------- */
const q = (n) => (/^[a-z_][a-z0-9_]*$/.test(n) && !E().reserved.includes(n) ? n : E().quote + n.replaceAll(E().quote, E().quote + E().quote) + E().quote);
// En MySQL y MariaDB la barra invertida escapa.
const lit = (s) => "'" + (engine === "pg" ? s : s.replaceAll("\\", "\\\\")).replaceAll("'", "''") + "'";
const numeric = (c) => isInt(c) || /^(decimal|numeric|float|double|real)$/.test(base(c));
function defaultSql(c) {
  const d = c.def;
  if (d.kind === "null") return "NULL";
  if (d.kind === "value") {
    const text = numeric(c) && /^-?\d+(\.\d+)?$/.test(d.v) ? d.v : lit(d.v);
    // MySQL solo acepta DEFAULT en text y json como expression.
    return E().noLiteralDefault?.test(base(c)) ? `(${text})` : text;
  }
  const bare = /^current_timestamp(\(\d?\))?$/i.test(d.v) && /timestamp|datetime/.test(base(c));
  return E().exprInParens && !bare && !/^\(.*\)$/.test(d.v) ? `(${d.v})` : d.v;
}
const hasDefault = (c) => !c.auto && c.def.kind !== "none" && !(c.def.kind !== "null" && !c.def.v);
function definition(c) {
  const my = engine !== "pg";
  return [
    q(c.name), typeName(c.type), my && c.unsigned ? "UNSIGNED" : "", c.collation ? `COLLATE ${my ? c.collation : `"${c.collation}"`}` : "",
    !my && c.auto ? "GENERATED BY DEFAULT AS IDENTITY" : "", c.nn ? "NOT NULL" : "",
    my && c.auto ? "AUTO_INCREMENT" : "", hasDefault(c) ? "DEFAULT " + defaultSql(c) : "",
    my && c.onUpdate ? "ON UPDATE CURRENT_TIMESTAMP" : "",
    my && c.comment ? "COMMENT " + lit(c.comment) : "",
  ].filter(Boolean).join(" ");
}
const names = (ids) => ids.map((id) => col(id)).filter((c) => c && c.name && !c.gone).map((c) => q(c.name)).join(", ");
const fkName = (f) => f.name || `fk_${state.name || "tabla"}_${f.pairs.map((p) => col(p.col)?.name || p.ref).join("_")}`;
const fkReady = (f) => f.table && f.pairs.every((p) => names([p.col]) && p.ref);
const fkDef = (f) => `CONSTRAINT ${q(fkName(f))} FOREIGN KEY (${names(f.pairs.map((p) => p.col))})\n      REFERENCES ${q(f.table)} (${f.pairs.map((p) => q(p.ref)).join(", ")}) ON DELETE ${f.del} ON UPDATE ${f.upd}`;
const ixReady = (i) => i.name && names(i.cols);
// ENGINE y COLLATE de la tabla, solo si se eligen.
const tableClauses = () => (E().tableOptions ? [state.engineName && state.engineName !== (original.engineName || "InnoDB") ? `ENGINE = ${state.engineName}` : "", state.collation && state.collation !== original.collation ? `COLLATE = ${state.collation}` : ""].filter(Boolean) : []);
const ixWas = (i) => original.idx[state.idx.indexOf(i)];
const ixTouched = (i) => i.orig && JSON.stringify(i) !== JSON.stringify(ixWas(i));
const fkTouched = (f) => !f.orig || JSON.stringify(f) !== JSON.stringify(original.fks.find((o) => o.name === f.name));

// Cada paso: la sentencia y los cambios que hace, para revisar y para informar.
function plan() {
  const my = engine !== "pg", t = q(state.name || "nombre_tabla"), steps = [];
  const step = (sql, items) => steps.push({ sql, items });
  const item = (tone, text, why = "") => ({ tone, text, why });
  const pk = state.cols.filter((c) => c.pk && !c.gone && c.name);
  if (mode === "new") {
    if (!state.name || !live().length) return [];
    const lines = live().map(definition);
    if (pk.length) lines.push(`PRIMARY KEY (${pk.map((c) => q(c.name)).join(", ")})`);
    state.fks.filter(fkReady).forEach((f) => lines.push(fkDef(f)));
    if (my) state.idx.filter(ixReady).forEach((i) => lines.push(`${i.unique ? "UNIQUE " : ""}KEY ${q(i.name)} (${names(i.cols)})`));
    const options = [...tableClauses(), my && state.comment ? "COMMENT = " + lit(state.comment) : ""].filter(Boolean).join(" ");
    step(`CREATE TABLE ${t} (\n  ${lines.join(",\n  ")}\n)${options ? " " + options : ""};`, [item("add", `CREATE TABLE ${state.name}`)]);
    if (!my) {
      if (state.comment) step(`COMMENT ON TABLE ${t} IS ${lit(state.comment)};`, [item("add", "COMMENT ON TABLE")]);
      live().filter((c) => c.comment).forEach((c) => step(`COMMENT ON COLUMN ${t}.${q(c.name)} IS ${lit(c.comment)};`, [item("add", `COMMENT ON COLUMN ${c.name}`)]));
      state.idx.filter(ixReady).forEach((i) => step(`CREATE ${i.unique ? "UNIQUE " : ""}INDEX ${q(i.name)} ON ${t} (${names(i.cols)});`, [item("add", `CREATE INDEX ${i.name}`)]));
    }
    return steps;
  }
  const clauses = [], items = [], after = [];
  const add = (clause, ...entry) => { clauses.push(clause); items.push(item(...entry)); };
  if (state.name && state.name !== original.name) step(`ALTER TABLE ${q(original.name)} RENAME TO ${t};`, [item("edit", `RENAME TO ${state.name}`)]);
  // Las foreign keys que se van, antes: el nombre no se puede repetir en la misma sentencia y bloquean cambios de tipo.
  const dropped = state.fks.filter((f) => f.orig && (f.gone || fkTouched(f)));
  if (dropped.length) step(`ALTER TABLE ${t}\n  ${dropped.map((f) => `${my ? "DROP FOREIGN KEY" : "DROP CONSTRAINT"} ${q(f.name)}`).join(",\n  ")};`, dropped.map((f) => item(f.gone ? "del" : "edit", `DROP FOREIGN KEY ${f.name}`)));
  state.idx.filter((i) => i.orig && (i.gone || ixTouched(i))).forEach((i) => {
    const name = ixWas(i).name, entry = [i.gone ? "del" : "edit", `DROP INDEX ${name}`];
    // PostgreSQL: antes de tocar columnas, porque quitar una ya se lleva sus indexes.
    if (my) add(`DROP INDEX ${q(name)}`, ...entry);
    else step(`DROP INDEX ${q(name)};`, [item(...entry)]);
  });
  state.cols.filter((c) => c.gone).forEach((c) => add(`DROP COLUMN ${q(before(c).name)}`, "del", `DROP COLUMN ${before(c).name}`, "Se pierden sus datos"));
  const mv = moved();
  live().forEach((c) => {
    const i = live().indexOf(c), place = my ? (i === 0 ? " FIRST" : " AFTER " + q(live()[i - 1].name)) : "";
    if (!c.orig) return add(`ADD COLUMN ${definition(c)}${place}`, "add", `ADD COLUMN ${c.name}`, c.nn && !hasDefault(c) && !c.auto ? "NOT NULL sin DEFAULT" : "");
    const o = before(c), renamed = c.name !== o.name, keys = ["type", "nn", "auto", "unsigned", "def", "comment", "collation", "onUpdate"].filter((k) => changed(c, k));
    const why = c.type !== o.type ? `${typeName(o.type)} a ${typeName(c.type)}` : c.nn && !o.nn ? "Falla si hay filas con NULL" : "";
    if (my) {
      if (renamed && !keys.length && !mv.has(c.id)) add(`RENAME COLUMN ${q(o.name)} TO ${q(c.name)}`, "edit", `RENAME COLUMN ${o.name} a ${c.name}`);
      else if (renamed || keys.length || mv.has(c.id)) add(`${renamed ? "CHANGE COLUMN " + q(o.name) : "MODIFY COLUMN"} ${definition(c)}${mv.has(c.id) ? place : ""}`, "edit", `MODIFY COLUMN ${c.name}`, why);
      return;
    }
    if (renamed) step(`ALTER TABLE ${t} RENAME COLUMN ${q(o.name)} TO ${q(c.name)};`, [item("edit", `RENAME COLUMN ${o.name} a ${c.name}`)]);
    const n = q(c.name), type = typeName(c.type), retype = changed(c, "type");
    if (retype || changed(c, "collation")) {
      // Entre familias distintas PostgreSQL no convierte solo.
      const using = retype && family(o.type) !== family(c.type) && family(c.type) !== "text" ? ` USING ${n}::${type}` : "";
      add(`ALTER COLUMN ${n} TYPE ${type}${c.collation ? ` COLLATE "${c.collation}"` : ""}${using}`, "edit", `ALTER TYPE ${c.name}`, why);
    }
    if (changed(c, "def") && !c.auto) add(`ALTER COLUMN ${n} ${hasDefault(c) ? "SET DEFAULT " + defaultSql(c) : "DROP DEFAULT"}`, "edit", `DEFAULT ${c.name}`);
    if (changed(c, "nn")) add(`ALTER COLUMN ${n} ${c.nn ? "SET" : "DROP"} NOT NULL`, "edit", `${c.nn ? "SET" : "DROP"} NOT NULL ${c.name}`, why);
    if (changed(c, "auto")) {
      // IDENTITY no convive con un DEFAULT.
      if (c.auto && hasDefault(o)) add(`ALTER COLUMN ${n} DROP DEFAULT`, "edit", `DROP DEFAULT ${c.name}`);
      add(`ALTER COLUMN ${n} ${c.auto ? "ADD GENERATED BY DEFAULT AS IDENTITY" : "DROP IDENTITY"}`, "edit", `IDENTITY ${c.name}`);
    }
    if (changed(c, "comment")) after.push([`COMMENT ON COLUMN ${t}.${n} IS ${lit(c.comment)};`, item("edit", `COMMENT ON COLUMN ${c.name}`)]);
  });
  const was = original.cols.filter((c) => c.pk).map((c) => c.id), now = pk.map((c) => c.id);
  if (String(was) !== String(now)) {
    if (was.length) add(my ? "DROP PRIMARY KEY" : `DROP CONSTRAINT ${q(original.name + "_pkey")}`, "del", "DROP PRIMARY KEY");
    if (now.length) add(`ADD PRIMARY KEY (${names(now)})`, "add", "ADD PRIMARY KEY");
  }
  state.fks.filter((f) => !f.gone && fkTouched(f) && fkReady(f)).forEach((f) => add("ADD " + fkDef(f), f.orig ? "edit" : "add", `ADD FOREIGN KEY a ${f.table}`));
  state.idx.filter((i) => !i.gone && (!i.orig || ixTouched(i)) && ixReady(i)).forEach((i) => {
    const what = `${i.unique ? "UNIQUE " : ""}INDEX ${q(i.name)}`;
    const tone = i.orig ? "edit" : "add";
    if (my) add(`ADD ${what} (${names(i.cols)})`, tone, `ADD INDEX ${i.name}`);
    else after.push([`CREATE ${what} ON ${t} (${names(i.cols)});`, item(tone, `ADD INDEX ${i.name}`)]);
  });
  tableClauses().forEach((clause) => add(clause, "edit", clause.startsWith("ENGINE") ? "ENGINE de la tabla" : "COLLATE de la tabla", clause.startsWith("COLLATE") ? "Solo columnas nuevas" : ""));
  if (state.comment !== original.comment) my ? add("COMMENT = " + lit(state.comment), "edit", "COMMENT de la tabla") : after.push([`COMMENT ON TABLE ${t} IS ${lit(state.comment)};`, item("edit", "COMMENT de la tabla")]);
  if (clauses.length) step(`ALTER TABLE ${t}\n  ${clauses.join(",\n  ")};`, items);
  after.forEach(([sql, entry]) => step(sql, [entry]));
  return steps;
}

// Lo que el motor rechazaria, dicho antes de enviar. Cada uno bloquea la accion.
function validate() {
  const out = [], cols = live(), say = (text, at = {}) => out.push({ text, ...at });
  const keys = [state.cols.filter((c) => c.pk && !c.gone).map((c) => c.id), ...state.idx.filter((i) => !i.gone).map((i) => i.cols)].filter((k) => k.length);
  const seen = new Set();
  state.cols.filter((c) => !c.gone).forEach((c) => {
    const at = { col: c.id };
    if (!c.name) return say("Columna sin nombre", at);
    const name = engine === "pg" ? c.name : c.name.toLowerCase();
    if (seen.has(name)) say(`Columna ${c.name} repetida`, at);
    seen.add(name);
    if (!c.type.trim()) say(`${c.name} sin tipo`, at);
    if (engine !== "pg" && /^(var)?binary$|^varchar$/i.test(c.type.trim())) say(`${c.name}: ${c.type} requiere largo`, at);
    if (c.auto && E().autoNeedsKey && !keys.some((k) => k[0] === c.id)) say(`${c.name}: ${E().auto} requiere PRIMARY KEY o index`, at);
    if (c.pk && !keyable(c)) say(`${c.name}: ${base(c)} no admite PRIMARY KEY`, at);
    if (hasDefault(c) && c.def.kind === "value" && numeric(c) && !/^-?\d+(\.\d+)?$/.test(c.def.v)) say(`${c.name}: DEFAULT no es numérico`, at);
    if (c.def.kind === "null" && c.nn && !c.auto && engine !== "pg") say(`${c.name}: DEFAULT NULL con NOT NULL`, at);
  });
  const autos = cols.filter((c) => c.auto);
  if (E().oneAuto && autos.length > 1) say(`Solo una columna ${E().auto}`, { col: autos[1].id });
  state.fks.forEach((f, n) => {
    if (f.gone) return;
    const at = { fk: n, col: f.pairs[0]?.col };
    if (!fkReady(f)) return say("Foreign key incompleta", at);
    if (E().tableOptions && state.engineName === "MyISAM") say("MyISAM descarta las foreign keys", at);
    f.pairs.forEach((p) => {
      const local = col(p.col), type = TARGETS[f.table]?.[p.ref];
      if (!type) say(`${f.table}.${p.ref} no es PRIMARY KEY ni UNIQUE`, at);
      if (type && !fkCompatible(local, type)) say(`Tipos incompatibles: ${local.name} ${typeName(local.type)} y ${p.ref} ${typeName(type)}`, at);
      if (local.nn && (f.del === "SET NULL" || f.upd === "SET NULL")) say(`${local.name} es NOT NULL: no admite SET NULL`, at);
    });
    if (E().fkPerSchema && state.fks.some((o, m) => m < n && !o.gone && fkName(o) === fkName(f))) say(`Foreign key ${fkName(f)} repetida`, at);
  });
  state.idx.forEach((i, n) => {
    if (i.gone) {
      // MySQL y MariaDB no dejan quitar el unico index que sostiene una foreign key.
      const first = i.cols[0];
      if (E().strictFk && i.orig && state.fks.some((f) => f.orig && !f.gone && f.pairs[0].col === first) && !keys.some((k) => k[0] === first)) say(`${i.name}: lo usa una foreign key`, { ix: n });
      return;
    }
    const at = { ix: n };
    if (!i.cols.length) return say("Index sin columnas", at);
    if (!i.name) say("Index sin nombre", at);
    i.cols.map(col).filter((c) => c && !indexable(c)).forEach((c) => say(`${c.name}: ${base(c)} no admite index`, at));
  });
  return out;
}
const paint = (s) => esc(s).replace(/(&quot;|"|`)|('(?:[^']|'')*')|\b(\d+)\b|\b(CREATE|TABLE|ALTER|ADD|DROP|MODIFY|CHANGE|RENAME|COLUMN|TO|TYPE|SET|NOT|NULL|DEFAULT|PRIMARY|FOREIGN|KEY|REFERENCES|CONSTRAINT|ON|DELETE|UPDATE|CASCADE|RESTRICT|ACTION|NO|INDEX|UNIQUE|COMMENT|IS|AFTER|FIRST|GENERATED|BY|AS|IDENTITY|AUTO_INCREMENT|UNSIGNED|COLLATE)\b/g, (m, quote, str, num, kw) => (quote ? m : str ? `<span class="s-str">${str}</span>` : num ? `<span class="s-num">${num}</span>` : `<span class="s-kw">${kw}</span>`));

/* ---------- Vista ---------- */
const option = (list, value) => list.map((o) => `<option ${o === value ? "selected" : ""}>${esc(o)}</option>`).join("");
const seg = (key, list, value) => `<span class="ui-segmented">${list.map(([v, label]) => `<button type="button" data-seg="${key}" data-v="${v}" aria-pressed="${v === value}">${label}</button>`).join("")}</span>`;
// Una propiedad: la etiqueta a la izquierda y su control, siempre en la misma columna.
const prop = (label, control, sql = true) => `<div class="prop"><span class="${sql ? "key" : ""}">${label}</span><div>${control}</div></div>`;
const toggle = (key, label, on) => prop(label, `<button type="button" class="ui-switch" role="switch" aria-checked="${on}" aria-label="${label}" data-toggle="${key}"><span></span></button>`);
const group = (title, body) => (body ? `<section><h4>${title}</h4>${body}</section>` : "");
const icon = (name, label, attrs = "") => `<button type="button" class="ui-icon-button" aria-label="${label}" title="${label}" ${attrs}>${svg(name)}</button>`;
const defText = (c) => (c.auto ? (engine === "my" ? "auto" : "identity") : c.def.kind === "null" ? "NULL" : c.def.kind === "value" ? `'${c.def.v}'` : c.def.v);
const relationOf = (c) => state.fks.findIndex((f) => !f.gone && f.pairs.some((p) => p.col === c.id));

function columnsGrid() {
  const mv = moved();
  const rows = state.cols.map((c, i) => {
    const tone = c.gone ? "deleted" : mode === "edit" && !c.orig ? "inserted" : "";
    const mod = (key) => (mode === "edit" && changed(c, key) ? "modified" : "");
    const rel = relationOf(c), f = state.fks[rel];
    const off = c.gone ? "disabled" : "";
    return `<tr class="${tone} ${c.id === current ? "current" : ""}" data-row="${c.id}">
      <td class="num ${mv.has(c.id) ? "modified" : ""}">${i + 1}</td>
      <td class="${mod("name")}"><div class="namecell"><button type="button" class="pk ${c.pk ? "on" : ""}" data-pk="${c.id}" aria-pressed="${c.pk}" aria-label="Clave primaria" title="Clave primaria" ${off}>${svg("key")}</button><input class="cell" data-c="${c.id}" data-k="name" value="${esc(c.name)}" placeholder="columna" aria-label="Nombre" ${off}></div></td>
      <td class="${mod("type")} ${mod("unsigned")}"><input class="cell" data-c="${c.id}" data-k="type" value="${esc(typeName(c.type))}" role="combobox" aria-label="Tipo" autocomplete="off" spellcheck="false" ${off}></td>
      <td class="nn ${mod("nn")}"><button type="button" class="ui-checkbox" role="checkbox" aria-checked="${c.nn || c.pk}" aria-label="NOT NULL" data-nn="${c.id}" ${c.pk || c.gone ? "disabled" : ""}><span class="ui-checkbox-box">${c.nn || c.pk ? svg("check") : ""}</span></button></td>
      <td class="${mod("def")} ${mod("auto")}"><button type="button" class="show dim" data-goto="def" data-id="${c.id}" aria-label="DEFAULT"><span>${esc(defText(c))}</span></button></td>
      <td><button type="button" class="show" data-rel="${c.id}" aria-label="REFERENCES" ${off}>${f ? `${svg("link")}<span>${f.table ? esc(f.table + "." + f.pairs.find((p) => p.col === c.id).ref) : "sin tabla"}</span>` : ""}</button></td>
    </tr>`;
  }).join("");
  return `<table><colgroup><col style="width:2.75rem"><col style="width:26%"><col style="width:20%"><col style="width:5.25rem"><col style="width:18%"><col></colgroup>
    <thead><tr><th class="num"></th><th>Nombre</th><th>Tipo</th><th class="nn key">NOT NULL</th><th class="key">DEFAULT</th><th class="key">REFERENCES</th></tr></thead><tbody>${rows}</tbody></table>
    <button type="button" class="addrow" data-add="col">${svg("plus")} Columna</button>`;
}

const warn = (problems, key) => problems.map((p) => `<p class="problem" role="alert" data-key="problem:${key}">${svg("alert")}<span>${esc(p.text)}</span></p>`).join("");
// Un grupo del panel. Con data-key: lo que aparece se abre, no salta.
const block = (key, title, body, extra = "") => `<section data-key="${key}">${title ? `<h4>${title}<span class="grow"></span>${extra}</h4>` : ""}${body}</section>`;
// Pocas opciones: todas a la vista.
const choices = (list, value, attr, columns) => `<div class="choices" style="--n:${columns}" role="radiogroup">${list.map(([v, label]) => `<button type="button" role="radio" aria-checked="${v === value}" ${attr}="${v}">${label}</button>`).join("")}</div>`;
const flag = (key, label, on) => `<button type="button" class="flag" aria-pressed="${on}" data-flag="${key}">${svg(on ? "check" : "plus")}${label}</button>`;
// Muchas opciones: una lista con buscador.
const picker = (id, text, label, cls = "") => `<button type="button" class="pick ${cls} ${text ? "" : "unset"}" data-pickbtn="${id}" aria-haspopup="listbox" aria-label="${label}"><span>${esc(text || label)}</span>${svg("chevron")}</button>`;

function columnSide() {
  const c = col(current);
  if (!c) return "";
  const title = `<header class="sidehead"><strong class="mono">${esc(c.name || "columna")}</strong><span class="mono">${esc(typeName(c.type))}${c.unsigned ? " unsigned" : ""}</span></header>`;
  if (c.gone) return `${title}${block("gone", "", `<button type="button" class="action-button secondary" data-del="${c.id}">${svg("undo")}Recuperar columna</button>`)}`;
  const rel = relationOf(c);
  const flags = (canAuto(c) || c.auto ? flag("auto", E().auto, c.auto) : "") + (canUnsigned(c) ? flag("unsigned", "UNSIGNED", c.unsigned) : "") + (canOnUpdate(c) ? flag("onUpdate", "ON UPDATE CURRENT_TIMESTAMP", c.onUpdate) : "");
  const kinds = [["none", "Ninguno"], ...(c.nn || c.pk ? [] : [["null", "NULL"]]), ["value", "Literal"], ["expr", "Expression"]];
  const written = c.def.kind === "value" || c.def.kind === "expr";
  const offered = /timestamp|datetime/.test(base(c)) ? ["CURRENT_TIMESTAMP"] : base(c) === "date" ? ["CURRENT_DATE"] : base(c) === "uuid" ? [engine === "pg" ? "gen_random_uuid()" : "uuid()"] : [];
  const suggestions = c.def.kind === "expr" && offered.length ? `<div class="hints">${offered.map((e) => `<button type="button" data-expr="${e}">${e}</button>`).join("")}</div>` : "";
  const value = c.auto ? "" : block(`${c.id}:def`, "DEFAULT", choices(kinds, c.def.kind, "data-kind", kinds.length)
    + (written ? `<div class="reveal" data-key="${c.id}:defv"><input class="input" data-f="defv" value="${esc(c.def.v)}" placeholder="${c.def.kind === "expr" ? "expresión" : "literal"}" aria-label="Valor de DEFAULT">${suggestions}</div>` : ""));
  // Sin una PRIMARY KEY o UNIQUE compatible no hay a donde apuntar.
  const reference = rel < 0
    ? !referencable(c).length ? "" : block(`${c.id}:nofk`, "", `<button type="button" class="adder" data-pickbtn="newfk:${c.id}" ${c.name ? "" : "disabled"}>${svg("plus")}Foreign key</button>`)
    : block(`${c.id}:fk`, "Foreign key", relation(rel), icon("trash", "Quitar foreign key", `data-unlink="${rel}"`));
  const other = block(`${c.id}:other`, "COMMENT", `<input class="input" data-f="comment" value="${esc(c.comment)}" aria-label="COMMENT">`)
    + (canCollate(c) ? block(`${c.id}:collate`, "COLLATE", picker("collation", c.collation || "De la tabla", "COLLATE")) : "");
  const problems = validate().filter((p) => p.col === c.id && p.fk === undefined);
  return title + warn(problems, `${c.id}`) + (flags ? block(`${c.id}:flags`, "", `<div class="flags">${flags}</div>`) : "") + value + reference + other;
}

// La relacion dibujada: de que columna sale y a cual llega.
function relation(index) {
  const f = state.fks[index];
  const single = tab === "cols" && f.pairs.length === 1;
  const rows = f.pairs.map((p, i) => {
    const local = col(p.col), type = TARGETS[f.table]?.[p.ref], bad = type && local && !fkCompatible(local, type);
    // Las columnas referenciadas son las de la clave: no se eligen.
    return `<div class="end ${bad ? "bad" : ""}" data-key="pair:${index}:${i}">
      ${single ? `<span class="mono">${esc(local?.name)}</span>` : picker(`local:${index}:${i}`, local?.name, "columna")}
      ${svg("arrow")}<span class="mono">${esc(p.ref)}</span></div>`;
  }).join("");
  const rule = (key, label) => {
    const locked = f.pairs.some((p) => col(p.col)?.nn);
    return `<div class="rulefield"><label>${label}</label>${choices(E().actions.filter((a) => a !== "SET NULL" || !locked || f[key] === a).map((a) => [a, a]), f[key], `data-rule="${index}:${key}" data-value`, 2)}</div>`;
  };
  return `<div class="relation">${picker(`table:${index}`, f.table, "Elegir tabla", "table")}
      ${f.table ? rows : ""}</div>
    ${warn(validate().filter((p) => p.fk === index), `fk${index}`)}
    ${f.table ? rule("del", "ON DELETE") + rule("upd", "ON UPDATE") : ""}`;
}

function listGrid(kind) {
  const list = kind === "fks" ? state.fks : state.idx, selected = kind === "fks" ? fk : ix;
  const head = kind === "fks" ? ["Nombre", "Columnas", "REFERENCES", "ON DELETE"] : ["Nombre", "Columnas", "UNIQUE"];
  const rows = list.map((x, i) => {
    const tone = x.gone ? "deleted" : mode === "edit" && !x.orig ? "inserted" : "";
    const cells = kind === "fks"
      ? [fkName(x), x.pairs.map((p) => col(p.col)?.name).join(", "), x.table ? `${x.table} (${x.pairs.map((p) => p.ref).join(", ")})` : "", x.del]
      : [x.name || "nombre", x.cols.map((id) => col(id)?.name).join(", "), x.unique ? "UNIQUE" : ""];
    return `<tr class="${tone} ${i === selected ? "current" : ""}"><td class="num">${i + 1}</td>${cells.map((v) => `<td><button type="button" class="show" data-pick="${kind}:${i}"><span>${esc(v)}</span></button></td>`).join("")}</tr>`;
  }).join("");
  const label = kind === "fks" ? "Foreign key" : "Index";
  if (!list.length) return `<div class="empty">${kind === "fks" ? "Sin foreign keys" : "Sin indexes"}<button type="button" class="action-button secondary" data-add="${kind}">${svg("plus")}${label}</button></div>`;
  return `<table><thead><tr><th class="num"></th>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table><button type="button" class="addrow" data-add="${kind}">${svg("plus")} ${label}</button>`;
}

function indexSide() {
  const x = state.idx[ix];
  if (!x) return "";
  const title = `<header class="sidehead"><strong class="mono">${esc(x.name || "index nuevo")}</strong>${x.unique ? '<span class="mono">UNIQUE</span>' : ""}</header>`;
  if (x.gone) return `${title}${warn(validate().filter((p) => p.ix === ix), `ix${ix}`)}${block("ixgone", "", `<button type="button" class="action-button secondary" data-ixdel="${ix}">${svg("undo")}Recuperar index</button>`)}`;
  // Marcar columnas: el numero es el orden dentro del index.
  const columns = state.cols.filter((c) => !c.gone && c.name).map((c) => {
    const at = x.cols.indexOf(c.id);
    return `<button type="button" class="member" role="checkbox" aria-checked="${at >= 0}" data-ixtoggle="${c.id}" ${at < 0 && !indexable(c) ? `disabled title="${esc(base(c))} no admite index"` : ""}><i>${at >= 0 ? at + 1 : ""}</i><span class="mono">${esc(c.name)}</span><em class="mono">${esc(typeName(c.type))}</em></button>`;
  }).join("");
  return title + warn(validate().filter((p) => p.ix === ix), `ix${ix}`)
    + block("ixflags", "", `<div class="flags">${flag("unique", "UNIQUE", x.unique)}</div>`)
    + block("ixcols", "Columnas", `<div class="members">${columns}</div>`)
    + block("ixname", "Nombre", `<input class="input" data-f="ixname" value="${esc(x.name)}" aria-label="Nombre del index">`);
}

function fkSide() {
  const f = state.fks[fk];
  if (!f) return "";
  const title = `<header class="sidehead"><strong class="mono">${esc(fkName(f))}</strong></header>`;
  if (f.gone) return `${title}${block("fkgone", "", `<button type="button" class="action-button secondary" data-unlink="${fk}">${svg("undo")}Recuperar foreign key</button>`)}`;
  return title + block(`fk:${fk}`, "REFERENCES", relation(fk));
}

// Una linea: que tabla es y donde esta. Lo demas de la tabla va en Opciones.
function heading(title, main, extra = "") {
  return `<header class="top" aria-label="${title}"><span class="db" title="CORE TEST">${svg("database")}<span class="mono">core</span></span>${svg("chevron")}${svg("table")}${main}<span class="grow"></span>${extra}</header>`;
}

let applied = null;
function tableOptions() {
  const my = E().tableOptions;
  return `<div class="work options">${prop("COMMENT", `<input class="input wide" data-f="tcomment" value="${esc(state.comment)}" aria-label="COMMENT de la tabla">`)}
    ${my ? prop("ENGINE", choices([["InnoDB", "InnoDB"], ["MyISAM", "MyISAM"]], state.engineName || "InnoDB", "data-engine", 2)) + prop("COLLATE", picker("tcollate", state.collation || E().collations[0], "COLLATE", "short")) : ""}</div>`;
}

function tools() {
  if (tab === "opts") return "";
  const at = state.cols.findIndex((c) => c.id === current), locked = mode === "edit" && !E().reorder;
  const selected = tab === "cols" ? col(current) : tab === "fks" ? state.fks[fk] : state.idx[ix];
  const remove = tab === "cols" ? `data-del="${current}"` : tab === "fks" ? `data-unlink="${fk}"` : `data-ixdel="${ix}"`;
  const arrows = tab !== "cols" || locked ? "" : icon("up", "Subir (Alt+↑)", `data-move="-1" ${at <= 0 ? "disabled" : ""}`) + icon("down", "Bajar (Alt+↓)", `data-move="1" ${at === state.cols.length - 1 ? "disabled" : ""}`);
  return arrows + icon("trash", "Quitar (Alt+Delete)", `${remove} ${selected && !selected.gone ? "" : "disabled"}`);
}

function render() {
  const modal = document.getElementById("modal");
  const focus = document.activeElement?.closest("#modal") ? selectorOf(document.activeElement) : null;
  const scroll = modal.querySelector(".grid")?.scrollTop || 0;
  const sideScroll = modal.querySelector(".side")?.scrollTop || 0;
  closePick();
  const seen = new Set([...modal.querySelectorAll(".side [data-key]")].map((e) => e.dataset.key));
  const subject = modal.querySelector(".side")?.dataset.subject;
  const caret = focus && document.activeElement.tagName === "INPUT" ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null;
  const steps = plan(), sql = steps.map((s) => s.sql).join("\n\n");
  const items = steps.flatMap((s) => s.items);
  const destructive = items.some((i) => i.tone === "del");
  const problems = validate(), incomplete = problems.length > 0;

  if (view !== "form") {
    const done = view === "result";
    const rows = steps.flatMap((s, n) => s.items.map((i) => {
      const status = !done ? i.tone : !applied.fail || n < applied.at ? "ok" : n === applied.at ? "fail" : "wait";
      const mark = { add: "plus", edit: "pen", del: "trash", ok: "check", fail: "x", wait: "circle" }[status];
      const why = status === "wait" ? "No ejecutada" : status === "fail" ? "" : i.why;
      return `<div class="change"><span class="tone-${status === "ok" ? "add" : status}">${svg(mark)}</span><span>${esc(i.text)}</span><span class="why">${esc(why)}</span></div>`;
    }));
    const failed = done && applied.fail;
    const error = engine !== "pg" ? "ERROR 1452 (23000): Cannot add or update a child row: a foreign key constraint fails" : 'ERROR 23503: insert or update on table violates foreign key constraint';
    const title = !done ? "Revisar cambios" : !failed ? "Cambios aplicados" : applied.at ? `${applied.at} de ${steps.length} sentencias aplicadas` : "Ningún cambio aplicado";
    modal.innerHTML = `${heading(mode === "new" ? "Nueva tabla" : "Modificar tabla", `<h2 class="done mono">${esc(state.name)}</h2><span class="outcome">${title}</span>`)}
      ${failed ? `<p class="problem server mono" role="alert">${svg("alert")}<span>${error}</span></p>` : ""}
      <div class="changes">${rows.join("")}</div>
      <pre class="review-sql fill" tabindex="0">${paint(sql)}</pre>
      <footer><span class="grow"></span><button type="button" class="action-button secondary" data-act="back">${done ? (failed ? "Volver al diseño" : "Cerrar") : "Volver"}</button>
      ${done ? "" : `<button type="button" class="action-button ${destructive ? "danger" : "primary"}" data-act="apply">${mode === "new" ? "Crear tabla" : "Aplicar"}</button>`}</footer>`;
    return;
  }

  const count = ["add", "edit", "del"].map((tone) => {
    const n = items.filter((i) => i.tone === tone).length;
    return mode === "edit" && n ? `<span class="tone-${tone}">${svg({ add: "plus", edit: "pen", del: "trash" }[tone])} ${n}</span>` : "";
  }).join("");
  const main = `<input class="name mono" data-f="tname" value="${esc(state.name)}" placeholder="nombre_de_la_tabla" aria-label="Nombre de la tabla" spellcheck="false" style="width:calc(${(state.name || "nombre_de_la_tabla").length}ch + 1.25rem)">`;
  const tabs = [["cols", "Columnas", state.cols.filter((c) => !c.gone).length], ["fks", "Foreign keys", state.fks.filter((f) => !f.gone).length], ["idx", "Indexes", state.idx.filter((i) => !i.gone).length], ["opts", "Opciones", 0]];
  modal.innerHTML = `${heading(mode === "new" ? "Nueva tabla" : "Modificar tabla", main, `<span class="count">${count}</span>`)}
    <div class="card editor">
      <div class="cardhead">
        <div class="tabs" role="tablist">${tabs.map(([v, label, n]) => `<button type="button" role="tab" aria-selected="${v === tab}" data-seg="tab" data-v="${v}">${label}<em>${n || ""}</em></button>`).join("")}</div>
        <span class="grow"></span>
        <span class="tools">${tools()}</span>
        <span class="rule"></span>
        ${icon("undo", "Deshacer (Ctrl+Z)", `data-act="undo" ${past.length ? "" : "disabled"}`)}${icon("redo", "Rehacer (Ctrl+Shift+Z)", `data-act="redo" ${future.length ? "" : "disabled"}`)}
      </div>
      ${tab === "opts" ? tableOptions() : `<div class="work"><div class="grid">${tab === "cols" ? columnsGrid() : listGrid(tab)}</div>
        <aside class="side" data-subject="${tab}:${tab === "cols" ? current : tab === "fks" ? fk : ix}">${tab === "cols" ? columnSide() : tab === "fks" ? fkSide() : indexSide()}</aside></div>`}
    </div>
    <div class="split" role="separator" aria-orientation="horizontal" aria-label="Alto del SQL" tabindex="0"></div>
    <div class="card">
      <div class="cardhead"><span class="cardtitle">SQL</span><span class="grow"></span>${icon("copy", "Copiar SQL", 'data-act="copy"')}</div>
      <pre class="review-sql designer-sql" tabindex="0" style="--sql-height:${sqlHeight}rem">${sql ? paint(sql) : `<span class="quiet">${mode === "new" ? "-- Falta el nombre de la tabla" : "-- Sin cambios"}</span>`}</pre>
    </div>
    <footer><button type="button" class="action-button secondary">Abrir en consola</button><span class="grow"></span>${problems.length && (mode === "edit" ? steps.length : state.name) ? `<span class="blocked" role="status">${svg("alert")}<span>${esc(problems[0].text)}</span></span>` : ""}<button type="button" class="action-button secondary">Cancelar</button>
      <button type="button" class="action-button primary" data-act="review" ${steps.length && !incomplete ? "" : "disabled"}>${mode === "new" ? "Crear tabla" : "Revisar cambios"}</button></footer>`;
  const grid = modal.querySelector(".grid");
  if (grid) grid.scrollTop = scroll;
  const side = modal.querySelector(".side");
  if (side) side.scrollTop = sideScroll;
  if (side && side.dataset.subject === subject && !matchMedia("(prefers-reduced-motion: reduce)").matches) open_(side, seen);
  if (focus) {
    const el = modal.querySelector(focus);
    if (el) { el.focus(); if (caret && el.tagName === "INPUT") el.setSelectionRange(...caret); }
  }
}
function open_(side, seen) {
  const fresh = [...side.querySelectorAll("[data-key]")].filter((e) => !seen.has(e.dataset.key));
  // Solo lo de fuera: lo que va dentro se abre con su contenedor.
  fresh.filter((e) => !fresh.some((o) => o !== e && o.contains(e))).forEach((e) => {
    const height = e.offsetHeight;
    e.animate([{ height: 0, opacity: 0, overflow: "hidden", paddingBlock: 0 }, { height: height + "px", opacity: 1, overflow: "hidden" }], { duration: 220, easing: "cubic-bezier(0.22,1,0.36,1)" })
      .finished.then(() => e.scrollIntoView({ block: "nearest", behavior: "smooth" }));
  });
}
function selectorOf(el) {
  const data = Object.entries(el.dataset).map(([k, v]) => `[data-${k.replace(/[A-Z]/g, (m) => "-" + m.toLowerCase())}="${v}"]`).join("");
  return data ? el.tagName.toLowerCase() + data : null;
}

/* ---------- Cambios ---------- */
const snapshot = () => structuredClone(state);
function commit(fn) { past.push(snapshot()); future = []; fn(); render(); }
function travel(from, to) { if (!from.length) return; to.push(snapshot()); state = from.pop(); if (!col(current)) current = state.cols[0]?.id; render(); }
function addColumn() {
  commit(() => { const c = column({ type: "varchar(100)" }); state.cols.push(c); current = c.id; tab = "cols"; });
  document.querySelector(`input[data-c="${current}"][data-k="name"]`)?.focus();
}
function removeColumn(id) {
  commit(() => {
    const c = col(id);
    if (c.gone) { c.gone = false; return; }
    if (mode === "edit" && c.orig) Object.assign(c, structuredClone(before(c)), { gone: true });
    else { state.cols = state.cols.filter((x) => x !== c); current = state.cols[0]?.id; }
    // Lo que dependia de la columna se va con ella, a la vista.
    state.fks.forEach((f) => { if (f.pairs.some((p) => p.col === id)) f.gone = true; });
    state.idx.forEach((i) => { if (i.cols.includes(id)) i.gone = true; });
  });
}
function relate(id) {
  current = id; tab = "cols"; render();
  modal.querySelector(".side [data-pickbtn^='newfk'], .side [data-pickbtn^='table']")?.focus();
}
function pairsFor(table, colId) {
  const c = col(colId), keys = Object.entries(TARGETS[table]);
  // Primero la columna de la clave con la que coincide.
  const mine = keys.find(([, type]) => fkCompatible(c, type)) || keys[0];
  return keys.map(([ref, type]) => {
    if (ref === mine[0]) { if (!c.orig) { c.type = type; fit(c); } return { col: colId, ref }; }
    const other = live().find((o) => o.name === ref && o.id !== colId);
    return { col: other?.id, ref };
  });
}
function addForeignKey(colId, table) {
  state.fks.push({ orig: false, gone: false, name: "", table, pairs: pairsFor(table, colId), del: E().actions[0], upd: E().actions[0] });
  fk = state.fks.length - 1;
}
function move(delta) {
  const i = state.cols.findIndex((c) => c.id === current), to = i + delta;
  if (to < 0 || to >= state.cols.length || (mode === "edit" && !E().reorder)) return;
  commit(() => state.cols.splice(to, 0, ...state.cols.splice(i, 1)));
}

const modal = document.getElementById("modal");
// Cambiar de fila no redibuja la grilla: el foco se queda donde esta.
function select(id) {
  if (id === current) return;
  current = id;
  modal.querySelectorAll("tr[data-row]").forEach((tr) => tr.classList.toggle("current", +tr.dataset.row === id));
  const side = modal.querySelector(".side");
  if (side && tab === "cols") side.innerHTML = columnSide();
  const bar = modal.querySelector(".tools");
  if (bar) bar.innerHTML = tools();
}
modal.addEventListener("click", (event) => {
  const b = event.target.closest("button");
  if (!b) {
    const row = event.target.closest("tr[data-row]");
    if (row) select(+row.dataset.row);
    return;
  }
  const d = b.dataset;
  if (d.pickbtn) openPick(b);
  else if (d.kind) commit(() => (col(current).def = { kind: d.kind, v: col(current).def.v }));
  else if (d.expr) commit(() => (col(current).def = { kind: "expr", v: d.expr }));
  else if (d.rule) commit(() => { const [i, key] = d.rule.split(":"); state.fks[+i][key] = d.value; });
  else if (d.engine) commit(() => (state.engineName = d.engine));
  else if (d.flag === "unique") commit(() => (state.idx[ix].unique = !state.idx[ix].unique));
  else if (d.flag) commit(() => {
    const c = col(current);
    c[d.flag] = !c[d.flag];
    // Autoincremental: NOT NULL y sin DEFAULT.
    if (d.flag === "auto" && c.auto) { c.nn = true; c.def = { kind: "none", v: "" }; }
  });
  else if (d.ixtoggle) commit(() => {
    const x = state.idx[ix], id = +d.ixtoggle;
    x.cols = x.cols.includes(id) ? x.cols.filter((c) => c !== id) : [...x.cols, id];
    if (!x.name && x.cols.length) x.name = `ix_${state.name || "tabla"}_${col(x.cols[0]).name}`;
  });
  else if (d.seg === "tab") { closePick(); tab = d.v; render(); }
  else if (d.toggle === "unique") commit(() => (state.idx[ix].unique = !state.idx[ix].unique));
  else if (d.toggle) commit(() => (col(current)[d.toggle] = !col(current)[d.toggle]));
  else if (d.pk) commit(() => { const c = col(+d.pk); c.pk = !c.pk; if (c.pk) c.nn = true; current = c.id; });
  else if (d.nn) commit(() => { const c = col(+d.nn); c.nn = !c.nn; if (c.nn && c.def.kind === "null") c.def = { kind: "none", v: "" }; current = c.id; });
  else if (d.rel) relate(+d.rel);
  else if (d.goto) { current = +d.id; render(); modal.querySelector(".side [data-kind][aria-checked='true'], .side [data-flag]")?.focus(); }
  else if (d.add === "col") addColumn();
  else if (d.add === "fks") commit(() => { const from = [col(current), ...live()].find((c) => c && relationOf(c) < 0 && referencable(c).length) || col(current); state.fks.push({ orig: false, gone: false, name: "", table: "", pairs: [{ col: from.id, ref: "" }], del: E().actions[0], upd: E().actions[0] }); fk = state.fks.length - 1; });
  else if (d.add === "idx") commit(() => { state.idx.push({ orig: false, gone: false, name: "", cols: [], unique: false }); ix = state.idx.length - 1; });
  else if (d.pick) { const [kind, i] = d.pick.split(":"); if (kind === "fks") fk = +i; else ix = +i; render(); }
  else if (d.del) removeColumn(+d.del);
  else if (d.move) move(+d.move);
  else if (d.unlink) commit(() => { const f = state.fks[+d.unlink]; if (f.orig) f.gone = !f.gone; else { state.fks.splice(+d.unlink, 1); fk = 0; } });
  else if (d.ixdel) commit(() => { const i = state.idx[+d.ixdel]; if (i.orig) i.gone = !i.gone; else { state.idx.splice(+d.ixdel, 1); ix = 0; } });
  else if (d.ixcol) commit(() => state.idx[ix].cols.splice(+d.ixcol, 1));
  else if (d.act === "undo") travel(past, future);
  else if (d.act === "redo") travel(future, past);
  else if (d.act === "copy") navigator.clipboard?.writeText(plan().map((s) => s.sql).join("\n\n"));
  else if (d.act === "review") { view = "review"; render(); modal.querySelector("[data-act='back']").focus(); }
  else if (d.act === "back") { view = "form"; render(); }
  else if (d.act === "apply") {
    const n = plan().length;
    applied = { fail, at: Math.floor(n / 2) };
    view = "result"; render();
  }
});

modal.addEventListener("input", (event) => {
  const el = event.target, d = el.dataset;
  if (el.tagName === "SELECT" || el.closest(".popover")) return;
  if (d.c) {
    const c = col(+d.c);
    c[d.k] = el.value;
    if (d.k === "type") {
      fit(c);
      render();
      return showTypes(modal.querySelector(`input[data-c="${c.id}"][data-k="type"]`), true);
    }
  } else if (d.f === "tname") state.name = el.value;
  else if (d.f === "tcomment") state.comment = el.value;
  else if (d.f === "comment") col(current).comment = el.value;
  else if (d.f === "defv") col(current).def.v = el.value;
  else if (d.f === "ixname") state.idx[ix].name = el.value;
  render();
});
/* ---------- Lista con buscador ---------- */
var pop = null;
function closePick(focus) {
  if (!pop) return;
  pop.node.remove();
  if (focus) modal.querySelector(`[data-pickbtn="${pop.id}"]`)?.focus();
  pop = null;
}
function openPick(button) {
  const id = button.dataset.pickbtn, again = pop?.id === id;
  closePick();
  if (again) return;
  const { items, pick } = pickSource(id);
  const node = document.createElement("div");
  node.className = "ui-menu popover";
  node.innerHTML = `<input class="ui-menu-input" placeholder="Buscar" aria-label="Buscar" spellcheck="false"><div role="listbox"></div>`;
  const input = node.firstElementChild, list_ = node.lastElementChild;
  let shown = [], at = 0;
  const draw = () => {
    shown = items.filter((i) => i.label.toLowerCase().includes(input.value.toLowerCase()));
    at = Math.min(at, Math.max(0, shown.length - 1));
    list_.innerHTML = shown.map((i, n) => `<button type="button" role="option" class="ui-menu-item ${n === at ? "active" : ""} ${i.off ? "off" : ""}" data-n="${n}"><span class="mono">${esc(i.label)}</span><span class="ui-menu-hint mono">${esc(i.hint || "")}</span></button>`).join("") || `<span class="ui-menu-caption">Sin coincidencias</span>`;
  };
  const choose_ = (n) => { const item = shown[n]; if (!item) return; closePick(); commit(() => pick(item.value)); modal.querySelector(`[data-pickbtn="${id}"]`)?.focus(); };
  input.oninput = () => { at = 0; draw(); };
  list_.onclick = (e) => { const b = e.target.closest("[data-n]"); if (b) choose_(+b.dataset.n); };
  node.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); at = (at + (e.key === "ArrowDown" ? 1 : -1) + shown.length) % (shown.length || 1); draw(); list_.children[at]?.scrollIntoView({ block: "nearest" }); }
    else if (e.key === "Enter") { e.preventDefault(); choose_(at); }
    else if (e.key === "Escape") { e.preventDefault(); closePick(true); }
    else if (e.key === "Tab") closePick();
  };
  modal.append(node);
  pop = { node, id };
  draw();
  const r = button.getBoundingClientRect();
  node.style.minWidth = Math.max(r.width, 240) + "px";
  node.style.left = Math.min(r.left, innerWidth - node.offsetWidth - 8) + "px";
  node.style.top = (r.bottom + node.offsetHeight + 8 > innerHeight ? Math.max(8, r.top - node.offsetHeight - 4) : r.bottom + 4) + "px";
  input.focus();
}
function pickSource(id) {
  const [kind, a] = id.split(":");
  const list = (c) => referencable(c).map((name) => ({ value: name, label: name, hint: Object.entries(TARGETS[name]).map(([k, type]) => `${k} ${typeName(type)}`).join(", ") }));
  const plain = (list) => list.map((v) => ({ value: v, label: v }));
  if (kind === "newfk") return { items: list(col(+a)), pick: (v) => addForeignKey(+a, v) };
  if (kind === "table") return { items: list(col(state.fks[+a].pairs[0].col) || live()[0]), pick: (v) => { const f = state.fks[+a]; f.table = v; f.pairs = pairsFor(v, f.pairs[0].col || live()[0].id); } };
  if (kind === "local") return { items: state.cols.filter((c) => !c.gone && c.name).map((c) => ({ value: c.id, label: c.name, hint: typeName(c.type) })), pick: (v) => (state.fks[+a].pairs[+b].col = v) };
  if (kind === "collation") return { items: [{ value: "", label: "De la tabla" }, ...plain(E().collations)], pick: (v) => (col(current).collation = v) };
  return { items: plain(E().collations), pick: (v) => (state.collation = v) };
}
addEventListener("pointerdown", (e) => { if (pop && !e.target.closest(".popover, [data-pickbtn]")) closePick(); });

/* ---------- Selector de tipos ---------- */
let list = null, active = 0, anchor = null;
function closeTypes() { list?.remove(); list = null; }
function showTypes(input, filtering) {
  closeTypes();
  anchor = input;
  const text = filtering ? input.value.toLowerCase() : "";
  const found = E().types.filter((t) => t.toLowerCase().includes(text));
  if (!found.length) return;
  active = Math.max(0, filtering ? 0 : found.indexOf(input.value));
  list = document.createElement("div");
  list.className = "ui-menu types";
  list.setAttribute("role", "listbox");
  list.innerHTML = found.map((t, i) => `<button type="button" class="ui-menu-item ${i === active ? "active" : ""}" role="option" tabindex="-1">${esc(t)}</button>`).join("");
  const r = input.getBoundingClientRect();
  list.style.left = r.left + "px";
  list.style.top = r.bottom + 2 + "px";
  modal.append(list);
  if (r.bottom + list.offsetHeight + 8 > innerHeight) list.style.top = r.top - list.offsetHeight - 2 + "px";
  list.onpointerdown = (e) => { const item = e.target.closest("button"); if (item) { e.preventDefault(); choose(item.textContent); } };
  list.children[active].scrollIntoView({ block: "nearest" });
}
function choose(type) {
  const id = +anchor.dataset.c;
  closeTypes();
  past.push(snapshot()); future = [];
  const c = col(id);
  c.type = type; fit(c);
  current = id; render();
  const input = modal.querySelector(`input[data-c="${id}"][data-k="type"]`);
  input.focus();
  closeTypes();
  // El cursor queda en el tamaño para cambiarlo de una vez.
  const open = type.indexOf("(");
  if (open > 0) input.setSelectionRange(open + 1, type.length - 1); else input.select();
}
modal.addEventListener("focusin", (event) => {
  const d = event.target.dataset;
  if (list && event.target !== anchor) closeTypes();
  if (d.c) select(+d.c);
});
modal.addEventListener("click", (event) => {
  if (event.target.dataset.k === "type") showTypes(event.target, false);
  else if (!event.target.closest(".types")) closeTypes();
});
modal.addEventListener("focusout", (event) => { if (event.target === anchor) closeTypes(); });

addEventListener("keydown", (event) => {
  const el = document.activeElement, d = el?.dataset || {}, mod = event.ctrlKey || event.metaKey;
  if (list) {
    const items = [...list.children];
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      active = (active + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      items.forEach((b, i) => b.classList.toggle("active", i === active));
      return items[active].scrollIntoView({ block: "nearest" });
    }
    if (event.key === "Enter") { event.preventDefault(); return choose(items[active].textContent); }
    if (event.key === "Escape") { event.preventDefault(); return closeTypes(); }
    if (event.key === "Tab") closeTypes();
  }
  if (view !== "form") { if (event.key === "Escape") { view = "form"; render(); } return; }
  if (event.key === "Insert" && event.altKey) { event.preventDefault(); addColumn(); }
  else if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) { event.preventDefault(); move(event.key === "ArrowUp" ? -1 : 1); }
  else if (mod && event.key.toLowerCase() === "z") { event.preventDefault(); event.shiftKey ? travel(future, past) : travel(past, future); }
  else if (mod && event.key.toLowerCase() === "s") { event.preventDefault(); modal.querySelector("[data-act='review']")?.click(); }
  else if (event.key === "Delete" && event.altKey && current) { event.preventDefault(); removeColumn(current); }
  else if (d.c && d.k === "type" && event.key === "ArrowDown" && !event.altKey) { event.preventDefault(); showTypes(el, false); }
  else if (d.c && event.key === "Enter") {
    event.preventDefault();
    const i = state.cols.findIndex((c) => c.id === +d.c);
    if (i === state.cols.length - 1) addColumn();
    else modal.querySelector(`input[data-c="${state.cols[i + 1].id}"][data-k="${d.k}"]`).focus();
  } else if (d.c && (event.key === "ArrowUp" || event.key === "ArrowDown") && !event.altKey) {
    event.preventDefault();
    const i = state.cols.findIndex((c) => c.id === +d.c) + (event.key === "ArrowUp" ? -1 : 1);
    if (state.cols[i]) modal.querySelector(`input[data-c="${state.cols[i].id}"][data-k="${d.k}"]`).focus();
  } else if (el?.classList.contains("split") && /Arrow(Up|Down)/.test(event.key)) {
    event.preventDefault();
    sqlHeight = Math.min(22, Math.max(4, sqlHeight + (event.key === "ArrowUp" ? 1 : -1)));
    modal.querySelector(".designer-sql").style.setProperty("--sql-height", sqlHeight + "rem");
  }
});
modal.addEventListener("pointerdown", (event) => {
  const split = event.target.closest(".split");
  if (!split) return;
  const start = event.clientY, from = sqlHeight;
  const drag = (e) => { sqlHeight = Math.min(22, Math.max(4, from + (start - e.clientY) / 16)); modal.querySelector(".designer-sql").style.setProperty("--sql-height", sqlHeight + "rem"); };
  addEventListener("pointermove", drag);
  addEventListener("pointerup", () => removeEventListener("pointermove", drag), { once: true });
});

document.getElementById("proto").addEventListener("click", (event) => {
  const b = event.target.closest("button");
  if (!b) return;
  const group = b.parentElement;
  group.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", x === b));
  const v = b.dataset.v;
  if (group.dataset.p === "scheme") document.documentElement.dataset.scheme = v;
  else if (group.dataset.p === "fail") fail = v === "yes";
  else { if (group.dataset.p === "engine") engine = v; else mode = v; load(); }
});
load();
