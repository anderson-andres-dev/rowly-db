// Cada caso: cuando pasa, que se ve, que hace al elegir y que no debe pasar.
// `|` es el cursor. `state`: si hoy ya es asi, si cambia o si es nuevo.
export interface Case {
  title: string;
  state: "ya" | "cambia" | "nuevo";
  doc: string;
  when: string;
  see: string;
  pick: string;
  never?: string;
  // La fila elegida al abrir, y lo que ya esta marcado.
  row?: number;
  marked?: string[];
  // Sin lista a proposito, o con un aviso en su lugar.
  closed?: boolean;
  status?: "loading" | "failed";
  explicit?: boolean;
  offline?: boolean;
}

export const groups: { title: string; cases: Case[] }[] = [
  { title: "Empezar una consulta", cases: [
    { title: "Primera palabra", state: "cambia", doc: "se|", when: "La sentencia está vacía.", see: "Solo palabras que pueden abrir una sentencia, SELECT primero.", pick: "Escribe la palabra en mayúsculas.", never: "Mostrar tablas o columnas: aún no caben." },
    { title: "Después de las columnas", state: "cambia", doc: "SELECT nombre fr|", when: "Terminaste una columna y dejaste un espacio.", see: "FROM primero.", pick: "Escribe FROM.", never: "Ofrecer otra columna sin que haya una coma." },
  ] },
  { title: "Columnas", cases: [
    { title: "Sin FROM todavía", state: "nuevo", doc: "SELECT corr|", when: "Escribes una columna y aún no hay tabla.", see: "Las columnas de toda la base, cada una con su tabla.", pick: "Escribe la columna y añade el FROM. El cursor queda tras la columna.", never: "Añadir un FROM si ya hay uno." },
    { title: "Con una tabla", state: "cambia", doc: "SELECT n| FROM clientes", when: "El FROM ya tiene una tabla.", see: "Sus columnas primero, con su tipo. Llave dorada: primary key. Enlace: foreign key.", pick: "Escribe la columna, sin nombre de tabla delante.", never: "Mezclar palabras que no empiezan por lo que escribes." },
    { title: "Repetida en varias tablas", state: "cambia", doc: "SELECT clie|\nFROM ventas v\nJOIN clientes c ON c.cliente_id = v.cliente_id", when: "La columna existe en más de una tabla de la consulta.", see: "Una fila por tabla, con su alias, en el orden de la consulta.", pick: "Escribe alias y columna.", never: "Dejar una consulta ambigua. Las que no se repiten van sin alias." },
    { title: "Después de alias y punto", state: "cambia", doc: "SELECT v.| \nFROM ventas v\nJOIN clientes c ON c.cliente_id = v.cliente_id", when: "Escribes el alias y un punto.", see: "Solo las columnas de esa tabla, en su orden, sin escribir nada más.", pick: "Escribe la columna.", never: "Mostrar palabras clave o columnas de otra tabla." },
    { title: "Varias de una vez", state: "nuevo", doc: "SELECT c.| FROM clientes c", row: 3, marked: ["nombre", "correo"], when: "Quieres más de una columna.", see: "El orden de cada columna marcada y, abajo, lo que se escribirá.", pick: "Shift+Enter marca o quita. Enter escribe todas, en ese orden.", never: "Cerrar la lista al marcar, ni perder lo marcado al moverte." },
    { title: "En lugar del asterisco", state: "nuevo", doc: "SELECT *| FROM clientes", explicit: true, when: "El cursor está tras el * y pulsas Ctrl+Espacio.", see: "Una sola opción, con las columnas abajo.", pick: "Cambia el * por la lista de columnas.", never: "Abrirse sola: el * casi siempre se deja así." },
    { title: "En mitad de una palabra", state: "cambia", doc: "SELECT nom|xx FROM clientes", when: "Corriges un nombre con texto después del cursor.", see: "Lo que empieza por lo que está antes del cursor.", pick: "Cambia la palabra entera.", never: "Dejar restos: hoy queda nombrexx." },
    { title: "En el WHERE", state: "cambia", doc: "SELECT * FROM ventas WHERE to|", when: "Escribes una condición.", see: "Columnas de las tablas de la consulta y funciones que empiecen igual.", pick: "Escribe la columna.", never: "Ofrecer tablas." },
    { title: "Valores conocidos", state: "nuevo", doc: "SELECT * FROM ventas WHERE estado = '|'", when: "Comparas una columna ENUM.", see: "Sus valores, tomados de la definición de la tabla.", pick: "Escribe el valor con sus comillas.", never: "Consultar tus datos para adivinar valores." },
    { title: "Dentro de una función", state: "cambia", doc: "SELECT SUM(to|) FROM ventas", when: "Escribes entre los paréntesis.", see: "Lo mismo que en cualquier expresión.", pick: "Escribe la columna y deja los paréntesis como están." },
    { title: "En una subconsulta", state: "cambia", doc: "SELECT * FROM ventas v\nWHERE v.cliente_id IN (SELECT c| FROM clientes)", when: "El cursor está en un SELECT dentro de otro.", see: "Las columnas de su propio FROM y las de la consulta de fuera.", pick: "Escribe la columna.", never: "Confundir las tablas de una consulta con las de otra que no la contiene." },
    { title: "GROUP BY", state: "nuevo", doc: "SELECT pais, ciudad, COUNT(*)\nFROM clientes\nGROUP BY |", when: "El SELECT mezcla columnas y agregaciones.", see: "Primero, todas las columnas que hay que agrupar.", pick: "Las escribe juntas, en el orden del SELECT.", never: "Incluir las que están dentro de COUNT, SUM y similares." },
    { title: "ORDER BY", state: "nuevo", doc: "SELECT pais, COUNT(*) AS cantidad\nFROM clientes\nGROUP BY pais\nORDER BY c|", when: "Ordenas por algo que nombraste con AS.", see: "Ese nombre primero, con lo que calcula.", pick: "Escribe el nombre.", never: "Repetir la expresión." },
  ] },
  { title: "Tablas", cases: [
    { title: "En el FROM", state: "ya", doc: "SELECT * FROM cl|", when: "Escribes después de FROM.", see: "Tablas y vistas, cada una con su icono.", pick: "Escribe solo el nombre.", never: "Añadir un alias que no pediste." },
    { title: "Por iniciales", state: "ya", doc: "SELECT * FROM vd|", when: "Recuerdas las iniciales, no el nombre.", see: "ventas_detalle al escribir vd.", pick: "Escribe el nombre entero.", never: "Ofrecer nombres con esas letras sueltas." },
    { title: "Después de schema y punto", state: "ya", doc: "SELECT * FROM archivo.|", when: "Escribes el schema y un punto.", see: "Solo las tablas de ese schema.", pick: "Escribe la tabla." },
    { title: "Nombre muy largo", state: "cambia", doc: "SELECT * FROM his|", when: "El nombre no cabe en la lista.", see: "El nombre hasta donde cabe, con puntos suspensivos.", pick: "Lo escribe entero.", never: "Ensanchar la lista más que la consola." },
    { title: "De otro schema", state: "ya", doc: "SELECT * FROM arch|", when: "La tabla no está en el schema de la conexión.", see: "El schema y sus tablas, con el schema delante.", pick: "Escribe lo elegido: el schema solo, o schema y tabla.", never: "Poner el schema cuando no hace falta." },
    { title: "Nombre reservado", state: "ya", doc: "SELECT * FROM gr|", when: "La tabla se llama como una palabra de SQL.", see: "El nombre, sin adornos.", pick: "Lo escribe con las comillas del motor: `groups`.", never: "Poner comillas cuando no hacen falta." },
    { title: "Definida con WITH", state: "nuevo", doc: "WITH resumen AS (\n  SELECT pais, COUNT(*) AS cantidad FROM clientes GROUP BY pais\n)\nSELECT * FROM res|", when: "La consulta define su propia tabla.", see: "Su nombre, antes que las de la base.", pick: "Escribe el nombre.", never: "Ofrecerla en otra sentencia." },
    { title: "Columnas de un WITH", state: "nuevo", doc: "WITH resumen AS (\n  SELECT pais, COUNT(*) AS cantidad FROM clientes GROUP BY pais\n)\nSELECT ca| FROM resumen", when: "Consultas esa tabla.", see: "Las columnas que devuelve, con el nombre de su AS.", pick: "Escribe la columna.", never: "Ofrecer las de clientes, que ahí ya no se ven." },
  ] },
  { title: "JOIN", cases: [
    { title: "Escribir JOIN", state: "ya", doc: "SELECT * FROM ventas v jo|", row: 1, when: "Hay una tabla y empiezas a escribir JOIN.", see: "JOIN solo y luego las tablas relacionadas, con la columna que las une. Abajo, el SQL entero de la elegida; aquí, la segunda.", pick: "Escribe tabla, alias y condición.", never: "Ofrecer tablas sin una foreign key de por medio." },
    { title: "Dos foreign keys a la misma tabla", state: "ya", doc: "SELECT * FROM traslados t jo|", row: 1, when: "Origen y destino apuntan a sucursales.", see: "Una fila por cada una. La columna las distingue.", pick: "Escribe el JOIN con esa columna.", never: "Elegir una por ti." },
    { title: "Clave de varias columnas", state: "ya", doc: "SELECT * FROM movimientos m jo|", row: 1, when: "La foreign key tiene más de una columna.", see: "Una sola fila con todas.", pick: "Une todas con AND.", never: "Proponer media clave." },
    { title: "Tabla consigo misma", state: "cambia", doc: "SELECT * FROM vendedores v LEFT JOIN |", when: "Una columna apunta a su propia tabla.", see: "La misma tabla con otro alias, apenas escribes el espacio. La primera fila trae al jefe; la segunda, a quienes tiene a cargo.", pick: "Escribe el JOIN con el alias nuevo.", never: "Repetir el alias, ni mostrar dos filas iguales. Hoy, además, no sale sola." },
    { title: "La tabla del JOIN", state: "ya", doc: "SELECT * FROM ventas v JOIN c|", when: "JOIN ya está y escribes la tabla.", see: "Las relacionadas primero, con su condición. Luego las demás, con el alias que tendrían.", pick: "Escribe la tabla con su alias y, si hay foreign key, la condición.", never: "Repetir un alias que ya escribiste tú." },
    { title: "Falta la condición", state: "cambia", doc: "SELECT * FROM ventas v JOIN clientes c o|", when: "La tabla ya está y empiezas a escribir ON.", see: "La condición ya resuelta y, debajo, ON solo.", pick: "Escribe ON con su condición.", never: "Poner ORDER antes que la condición, como hoy." },
    { title: "Otra parte de la clave", state: "cambia", doc: "SELECT *\nFROM movimientos m\nJOIN existencias e ON e.sucursal_id = m.sucursal_id AND e|", when: "Ya escribiste una parte y pusiste AND.", see: "Solo la parte que falta, primero.", pick: "Escribe esa condición.", never: "Repetir la que ya está." },
    { title: "Después de ON", state: "cambia", doc: "SELECT *\nFROM ventas v\nJOIN clientes c ON |", when: "La tabla ya está y falta la condición.", see: "La condición de la foreign key. Sin ella, al escribir, la que sugieren los nombres.", pick: "Escribe la condición entera.", never: "Inventar una relación. Hoy, además, no sale sola al escribir el espacio." },
    { title: "Dentro de USING", state: "ya", doc: "SELECT *\nFROM ventas v\nJOIN clientes c USING (|)", when: "El cursor está entre los paréntesis.", see: "Solo las columnas que existen en los dos lados.", pick: "Escribe la columna.", never: "Ofrecer una que volvería ambigua la consulta." },
    { title: "Sin foreign keys", state: "nuevo", doc: "SELECT * FROM monedas m jo|", when: "La tabla no está relacionada con ninguna.", see: "JOIN y, al lado, por qué no hay más.", pick: "Escribe JOIN. Después eliges la tabla.", never: "Quedarse callado." },
    { title: "Tabla mal escrita", state: "nuevo", doc: "SELECT * FROM ventass jo|", row: 1, when: "La tabla no existe, pero se parece a una sola que sí.", see: "La corrección primero y luego los JOIN de la tabla correcta. Abajo, lo que cambia.", pick: "Corrige el nombre. Si elegiste un JOIN, también lo escribe.", never: "Corregir sin que lo elijas, o adivinar entre dos parecidas." },
  ] },
  { title: "Funciones y rutinas", cases: [
    { title: "Funciones", state: "cambia", doc: "SELECT co| FROM clientes", when: "Escribes en una expresión.", see: "Columnas primero. Luego las funciones del motor y las tuyas que empiecen igual.", pick: "Escribe la función con sus paréntesis y deja el cursor dentro.", never: "Duplicar los paréntesis si ya están." },
    { title: "CALL", state: "ya", doc: "CALL ce|", when: "Escribes después de CALL.", see: "Solo procedures, con sus parámetros.", pick: "Escribe la llamada. Tab pasa de un parámetro al siguiente.", never: "Ofrecer funciones o tablas." },
  ] },
  { title: "Cambiar datos", cases: [
    { title: "INSERT", state: "nuevo", doc: "INSERT INTO clientes (|)", when: "Abres el paréntesis tras la tabla.", see: "Dos opciones, con las columnas abajo.", pick: "Escribe la lista de columnas.", never: "Suponer que la primary key se genera sola: por eso son dos." },
    { title: "Tabla del INSERT", state: "cambia", doc: "INSERT INTO cl|", when: "Escribes después de INTO.", see: "Las tablas.", pick: "Escribe el nombre, sin alias." },
    { title: "UPDATE", state: "nuevo", doc: "UPDATE clientes SET n|", when: "Escribes después de SET.", see: "Las columnas de esa tabla. Hoy no sale ninguna.", pick: "Escribe la columna.", never: "Ejecutar o confirmar nada: eso sigue igual." },
  ] },
  { title: "Varias sentencias", cases: [
    { title: "Cada una por su lado", state: "cambia", doc: "SELECT * FROM clientes;\n\nSELECT co| FROM monedas;", when: "La consola tiene más de una sentencia.", see: "Solo lo de la sentencia del cursor.", pick: "Escribe ahí, sin tocar las otras.", never: "Ofrecer columnas de la otra." },
  ] },
  { title: "Cuándo no aparece", cases: [
    { title: "Palabra completa", state: "nuevo", doc: "SELECT * FROM clientes|", closed: true, when: "Lo escrito ya es una opción entera.", see: "Nada. La lista se cierra.", pick: "Baja de línea.", never: "Cambiar clientes por clientes_activos al pulsar Enter." },
    { title: "Nada que ofrecer", state: "cambia", doc: "SELECT ven| FROM clientes", closed: true, when: "Nada empieza por lo que escribes.", see: "Nada.", pick: "Baja de línea.", never: "Rellenar con palabras como EVENT, que es lo que hace hoy." },
    { title: "Texto y comentarios", state: "ya", doc: "SELECT * FROM clientes\nWHERE nombre = 'se|'", closed: true, when: "El cursor está dentro de un texto o un comentario.", see: "Nada, salvo los valores de un ENUM.", pick: "Baja de línea." },
    { title: "Un nombre nuevo", state: "cambia", doc: "SELECT COUNT(*) AS to|", closed: true, when: "Escribes un alias después de AS.", see: "Nada: el nombre lo inventas tú.", pick: "Baja de línea.", never: "Cambiar to por una función, como puede pasar hoy." },
  ] },
  { title: "Cuando faltan datos", cases: [
    { title: "Leyendo la base", state: "nuevo", doc: "SELECT * FROM cl|", status: "loading", when: "Acabas de conectar y aún no llegan las tablas.", see: "Una línea que lo dice.", pick: "No hay nada que elegir: Enter baja de línea. Al llegar las tablas, la lista aparece sola.", never: "Bloquear la escritura." },
    { title: "Sin conexión", state: "ya", doc: "SELECT * FROM clientes wh|", offline: true, when: "La consola no tiene una conexión abierta.", see: "Solo palabras de SQL.", pick: "Escribe la palabra.", never: "Mostrar tablas de otra conexión." },
    { title: "No se pudo leer", state: "nuevo", doc: "SELECT * FROM cl|", status: "failed", when: "El servidor no devolvió las tablas.", see: "Una línea con lo que pasó y la tecla para reintentar.", pick: "Ctrl+Espacio vuelve a intentarlo.", never: "Parecer que la base está vacía." },
  ] },
];

export const keys: [string, string][] = [
  ["↑ ↓", "Cambian de opción."],
  ["Tab, Shift+Tab", "También cambian de opción. En los ajustes, Tab puede aceptar."],
  ["Enter", "Escribe la opción elegida. Sin lista, baja de línea."],
  ["Shift+Enter", "Marca una columna y deja la lista abierta."],
  ["Esc", "Cierra la lista hasta la próxima palabra."],
  ["Ctrl+Espacio", "Abre la lista en cualquier momento."],
  ["Ctrl sostenido", "Vuelve transparente la lista para ver lo que tapa."],
  ["Ctrl+Z", "Deshace todo lo que escribió una opción, de una vez."],
];

export const rules = [
  "Solo ofrece lo que es válido donde está el cursor.",
  "No cambia nada que no hayas elegido.",
  "El color dice qué es cada cosa. El fondo suave, lo que escribiste.",
  "Lo que más usas sube. Lo demás no cambia de sitio.",
  "Si no puede ayudar, lo dice o no aparece.",
];

export const icons: [string, string][] = [["table", "Tabla"], ["view", "Vista"], ["schema", "Schema"], ["column-pk", "Primary key"], ["column-fk", "Foreign key"], ["column", "Columna"], ["join", "JOIN"], ["function", "Función"], ["procedure", "Procedure"], ["constant", "Alias"]];
