// Lo que lee el agente antes de armar un reporte (get_chart_catalog): el indice
// de todos los graficos y la guia del tema mas cercano. No importa echarts.
import { CHART_KINDS, type ChartKind } from "../schema";
import { CATALOG } from "./catalog";

interface Domain {
  id: string;
  // Comienzos de palabra, sin tildes, en es, en, pt, fr y de.
  words: string[];
  asks: string[];
  // En orden de lectura; la primera es la protagonista.
  pieces: [ChartKind, string][];
}

export const DOMAINS: Domain[] = [
  {
    id: "sales",
    words: ["sale", "sell", "revenue", "order", "venta", "vend", "pedido", "factur", "venda", "vente", "commande", "verkauf", "verkaeuf", "umsatz", "bestell"],
    asks: ["How much are we selling and against what plan?", "Which products or regions carry it?", "Where do deals get lost?"],
    pieces: [
      ["combo", "sales per month vs target or previous year"],
      ["treemap", "weight of each product, grouped by category"],
      ["funnel", "quote to order to paid"],
      ["pareto", "the few customers or products that make most"],
      ["choropleth", "by region, only if rows carry GeoJSON; else horizontalBar"],
    ],
  },
  {
    id: "finance",
    words: ["financ", "cash", "profit", "expense", "budget", "account", "cost", "margin", "caja", "gasto", "ingreso", "presupuesto", "contab", "cobr", "pago", "deuda", "cartera", "despesa", "receita", "orcament", "tresorer", "depense", "budgetaire", "finanz", "kosten", "ausgabe", "haushalt", "gewinn", "umsatzsteuer", "liquidit"],
    asks: ["Why did the result change?", "Where does the money come from and go?", "Are we within budget?"],
    pieces: [
      ["waterfall", "from income to result, each concept signed"],
      ["sankey", "income sources to expense areas"],
      ["bullet", "spend of each area vs its budget"],
      ["stackedBars", "expense mix per month"],
      ["candlestick", "only for prices or exchange rates"],
    ],
  },
  {
    id: "attendance",
    words: ["attendance", "staff", "employee", "payroll", "shift", "absence", "hr", "human resource", "asistencia", "personal", "emplead", "nomina", "turno", "ausen", "puntualidad", "tardanza", "talento humano", "frequencia", "funcionario", "colaborador", "presence", "employe", "salarie", "anwesenheit", "mitarbeiter", "personalwesen", "arbeitszeit"],
    asks: ["Which days are people missing?", "When do they arrive late?", "Which teams deviate?"],
    pieces: [
      ["calendar", "attendance or absences day by day"],
      ["heatmap", "weekday by entry hour"],
      ["divergingBar", "minutes late vs early per person or area (value2 = early)"],
      ["boxplot", "spread of hours worked per area, raw rows"],
      ["lollipop", "absences by person"],
    ],
  },
  {
    id: "inventory",
    words: ["inventory", "stock", "warehouse", "inventar", "existencia", "almacen", "bodega", "estoque", "armazem", "entrepot", "stocks", "lager", "bestand"],
    asks: ["What is about to run out?", "Where is money sitting still?", "How does stock move?"],
    pieces: [
      ["bullet", "stock of each critical item vs its minimum (goal)"],
      ["stepLine", "stock level over time"],
      ["pareto", "items that hold most of the value"],
      ["bubble", "rotation (x), days of cover (y), value (size)"],
      ["horizontalBar", "slowest movers"],
    ],
  },
  {
    id: "logistics",
    words: ["logistic", "deliver", "shipping", "shipment", "route", "fleet", "freight", "entrega", "envio", "ruta", "flota", "despacho", "transporte", "rota", "frota", "livraison", "expedition", "tournee", "liefer", "versand", "fracht", "fuhrpark"],
    asks: ["Do we arrive on time?", "Which routes weigh most?", "How long does it take, and how much does it vary?"],
    pieces: [
      ["percentBars", "on time vs late per week"],
      ["routes", "origin to destination, if there are coordinates"],
      ["histogram", "delivery days, raw rows"],
      ["errorRange", "typical, best and worst time per carrier"],
      ["sankey", "origin warehouse to destination city"],
    ],
  },
  {
    id: "customers",
    words: ["customer", "client", "marketing", "campaign", "retention", "churn", "lead", "cliente", "campana", "retencion", "fideliz", "campanha", "clientele", "campagne", "kunde", "kampagne", "werbung"],
    asks: ["Who buys and who stopped?", "Which channel brings them?", "How does each group behave?"],
    pieces: [
      ["funnel", "visit to lead to customer"],
      ["heatmap", "cohort month by months since signup"],
      ["scatter", "recency vs value, one dot per customer"],
      ["bump", "channel ranking over months"],
      ["rose", "customers by segment"],
    ],
  },
  {
    id: "support",
    words: ["support", "ticket", "help desk", "helpdesk", "incident", "complaint", "soporte", "reclamo", "queja", "incidencia", "mesa de ayuda", "suporte", "chamado", "reclamacao", "assistance", "reclamation", "kundendienst", "stoerung", "beschwerde"],
    asks: ["Is the queue growing?", "When do requests arrive?", "Are we meeting response times?"],
    pieces: [
      ["stackedArea", "open tickets by status over time"],
      ["heatmap", "weekday by hour of arrival"],
      ["boxplot", "resolution hours per category"],
      ["percentBars", "within SLA vs late per month"],
      ["pareto", "causes of most tickets"],
    ],
  },
  {
    id: "production",
    words: ["production", "manufactur", "plant", "machine", "oee", "defect", "produccion", "fabrica", "planta", "maquina", "defecto", "producao", "defeito", "usine", "defaut", "fertigung", "produktion", "maschine", "ausschuss"],
    asks: ["Are we on target?", "What stops the line?", "How stable is the output?"],
    pieces: [
      ["gauge", "today's output vs goal"],
      ["gantt", "machine orders and stops in time"],
      ["line", "units per day, one series per line"],
      ["pareto", "defect or stop causes"],
      ["boxplot", "cycle time per machine, raw rows"],
    ],
  },
  {
    id: "projects",
    words: ["project", "task", "sprint", "milestone", "roadmap", "proyecto", "tarea", "hito", "cronograma", "projeto", "tarefa", "projet", "tache", "jalon", "projekt", "aufgabe", "meilenstein"],
    asks: ["What is late?", "How much is left?", "Who is overloaded?"],
    pieces: [
      ["gantt", "tasks with start and end, colored by owner or status"],
      ["progressRings", "completion of the main projects"],
      ["stackedArea", "done vs pending over time"],
      ["slope", "estimate vs actual per task"],
      ["tree", "work breakdown"],
    ],
  },
  {
    id: "quality",
    words: ["audit", "quality", "duplicate", "null", "integrity", "consisten", "auditoria", "calidad de dato", "datos", "duplicad", "integridad", "qualidade", "dados", "audit de", "qualite", "donnee", "pruefung", "datenqualit", "dublette"],
    asks: ["How complete is the data?", "Where are the errors?", "Is it getting better?"],
    pieces: [
      ["progressRings", "completeness of the key fields"],
      ["heatmap", "table by field: share of empty values"],
      ["lollipop", "rows that break each rule"],
      ["stepLine", "errors found per week"],
      ["network", "tables that reference each other"],
    ],
  },
  {
    id: "health",
    words: ["health", "patient", "hospital", "clinic", "appointment", "salud", "paciente", "clinica", "consulta medica", "cita medica", "saude", "sante", "hopital", "gesundheit", "patient", "klinik", "termin"],
    asks: ["How busy is each day?", "How long do people wait?", "What do they come for?"],
    pieces: [
      ["calendar", "appointments per day"],
      ["boxplot", "waiting minutes per service, raw rows"],
      ["donut", "visits by type, up to 6"],
      ["polarBar", "arrivals by hour"],
      ["errorRange", "typical and extreme length of stay"],
    ],
  },
  {
    id: "education",
    words: ["education", "school", "student", "course", "grade", "enrol", "educa", "escuela", "colegio", "estudiante", "alumno", "curso", "nota", "matricula", "escola", "aluno", "ecole", "etudiant", "eleve", "schule", "schueler", "student", "kurs"],
    asks: ["How are the grades distributed?", "Who is improving?", "Which subjects struggle?"],
    pieces: [
      ["histogram", "grades, raw rows"],
      ["radar", "average per subject, one series per course"],
      ["slope", "first vs last term per course"],
      ["parallel", "students across subjects"],
      ["percentBars", "pass and fail per course"],
    ],
  },
  {
    id: "database",
    words: ["database", "performance", "query time", "slow", "index", "table size", "latency", "connection", "base de datos", "rendimiento", "lentitud", "consultas lentas", "tablas", "banco de dados", "desempenho", "base de donnees", "lenteur", "datenbank", "leistung", "langsam"],
    asks: ["What takes the space?", "What is slow?", "How do tables relate?"],
    pieces: [
      ["treemap", "size per table, grouped by schema (parent)"],
      ["histogram", "query duration"],
      ["lollipop", "slowest statements"],
      ["network", "foreign keys between tables"],
      ["stepLine", "connections or size over time"],
    ],
  },
];

const RULES = [
  "4 to 7 pieces. figures first, 4 at most and no repeats; then the chart that answers the question, width full; then what explains it. Never the same data twice.",
  "Texts have three levels and no more: title and subtitle of the report, title of each section, and its caption only if a doubt remains. Write as a person would, short, without definitions, methods or figures already drawn. Never say the same thing twice.",
  "Titles name the measure exactly: an average per contract is not a minimum of readings. Set unit whenever it is known: %, GB, a currency.",
  "An incomplete period keeps its month and says so in brackets, 2026-12 (al 24), and, if it changes how a total reads, in notes. Leave it out of averages and changes. Ordered groups (age, priority, size) keep their own order in SQL.",
  "Never repeat a kind without a reason; mix families: time, comparison, composition, relation, distribution.",
  "The form comes from the question and the shape of the data, not from fashion. Use only kinds the data really supports.",
  "donut never with more than 6 parts or to compare similar values: use horizontalBar.",
  "One unit per chart. Alias columns in SQL so names read well. Group and order in SQL.",
  "barList is the compact ranking and lineChart the clickable month trend; chart covers the rest.",
];

const BY_SHAPE = {
  "over time": "line, stepLine, area, stackedArea, calendar, pulse",
  "compare groups": "bar, horizontalBar, groupedBar, lollipop, slope, divergingBar",
  "parts of a total": "donut, treemap, sunburst, stackedBars, percentBars",
  "bridge or goal": "waterfall, bullet, gauge, progressRings, combo",
  "relation": "scatter, bubble, heatmap, parallel, radar",
  "distribution": "histogram, boxplot, errorRange",
  "flow and links": "sankey, chord, network, tree, funnel, gantt",
  "place": "pointMap, routes, choropleth",
};

const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ");

export function domainFor(subject: string): Domain | null {
  const text = ` ${plain(subject)} `;
  let best: Domain | null = null;
  let score = 0;
  for (const domain of DOMAINS) {
    // Las muy cortas, palabra entera: "hr" no es "hrs" ni "nota" es "notar".
    const found = domain.words.filter((word) => text.includes(word.length < 4 ? ` ${word} ` : ` ${word}`)).length;
    if (found > score) [best, score] = [domain, found];
  }
  return best;
}

function line(kind: ChartKind): string {
  const { answers, needs, takes, columns, avoid } = CATALOG[kind];
  const fields = [...needs, ...takes.map((role) => `${role}?`), ...(columns ? [columns.required ? "columns" : "columns?"] : [])];
  return `${answers} [${fields.join(",")}] Not for ${avoid}.`;
}

export function chartGuide(subject: string) {
  const domain = domainFor(subject);
  return {
    kinds: Object.fromEntries(CHART_KINDS.map((kind) => [kind, line(kind)])),
    fields: "fields maps each role to a column. columns are numeric columns drawn side by side, instead of value and series. A chart takes parameter (the month id) only when x are months.",
    reports: domain
      ? { domain: domain.id, questions: domain.asks, pieces: domain.pieces.map(([kind, use]) => `${kind}: ${use}`), rules: RULES }
      : { byDataShape: BY_SHAPE, rules: RULES, domains: DOMAINS.map((item) => item.id) },
  };
}
