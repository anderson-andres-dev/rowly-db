//! Las decisiones de cada motor, en un solo lugar (SQL_ENGINE.md §12,
//! contrato de motores). Cada motor es un `EngineDefinition`: valores (citas,
//! verbos, sintaxis que el parser no lee...) y la eleccion de los pocos
//! mecanismos que de verdad cambian de un motor a otro (`RoutineBodies`,
//! `DoBlocks`). El nucleo pregunta al contrato; no compara motores.
//!
//! El unico `match` sobre el motor es `Dialect::definition` (lib.rs): un motor
//! nuevo no compila hasta tener su definicion, y ningun componente lo trata
//! en silencio como a otro. Las lineas de version aportan valores a este
//! contrato, nunca codigo.

pub mod mariadb;
pub mod mysql;
pub mod postgres;

use crate::object_source::SourceRules;
use crate::table_design::TableRules;

/// Lo que define a un motor para el analisis, el guard y el SQL generado.
pub struct EngineDefinition {
    /// El mismo identificador que `ConnectionDriver` del frontend y
    /// `DatabaseKind` del backend (tests/engines/contract.json).
    pub id: &'static str,
    /// El parser de sqlparser para el motor.
    pub parser: fn() -> Box<dyn sqlparser::dialect::Dialect>,
    /// Los verbos con que empieza una sentencia: lo que el guard reconoce
    /// aunque sqlparser no la lea y lo que el analizador usa para sugerir.
    pub statement_starters: &'static [&'static str],
    /// SQL valido que su parser rechaza o lee mal, como secuencias de
    /// palabras (`...` es un hueco de cualquier largo), en grupos. Una
    /// sentencia que las contiene no recibe diagnosticos.
    pub unparsed_syntax: &'static [&'static [&'static [&'static str]]],
    /// Escrituras validas que sqlparser no lee y el guard reconoce por sus
    /// primeras palabras.
    pub unparsed_writes: &'static [&'static [&'static str]],
    /// Funciones que, llamadas desde un SELECT, hacen algo que una transaccion
    /// de solo lectura no frena: tocan archivos u otros servidores, terminan
    /// sesiones o cambian el servidor. En minusculas; `*` al final es un
    /// prefijo.
    pub side_effect_functions: &'static [&'static str],
    /// El codigo con que el servidor rechaza modificar en una transaccion de
    /// solo lectura.
    pub read_only_error: &'static str,
    /// Los codigos con que el servidor dice que al usuario le falta permiso.
    pub denied_errors: &'static [&'static str],
    /// Los errores que hablan de la sentencia (sintaxis, una columna que no
    /// existe) y como se le explican a quien la propuso sin repetir el texto
    /// del servidor, que puede llevar valores: una rutina elige codigo y texto.
    pub statement_errors: &'static [(&'static str, &'static str)],
    /// Tablas del sistema que se nombran sin schema y no estan en el
    /// catalogo: por nombre exacto o por prefijo.
    pub system_tables: &'static [&'static str],
    pub system_table_prefixes: &'static [&'static str],
    /// Un nombre sin comillas se guarda en minusculas (Postgres).
    pub folds_unquoted_to_lowercase: bool,
    /// Dentro de '...', la barra invertida escapa.
    pub backslash_escapes: bool,
    /// La comilla de los identificadores; la de adentro se duplica.
    pub identifier_quote: char,
    /// Como se escribe una fila nueva con todos sus valores por defecto.
    pub insert_defaults: InsertDefaults,
    /// Comentarios cuyo contenido el servidor ejecuta (`/*!`, `/*M!`).
    pub executable_comments: &'static [&'static str],
    /// Lo que puede crear un CREATE de rutina.
    pub routine_kinds: &'static [&'static str],
    pub routine_bodies: RoutineBodies,
    pub do_blocks: DoBlocks,
    /// `SELECT ... INTO a, b`: varias variables de una vez (sqlparser no lo lee).
    pub select_into_variable_lists: bool,
    /// La consulta que dice si la sesion usa NO_BACKSLASH_ESCAPES.
    pub sql_mode_query: Option<&'static str>,
    /// Como se compara una columna por el texto que muestra el grid, byte a
    /// byte (el embudo de cada columna, pagination::filter_sql).
    pub exact_text: ExactText,
    /// Lo que admite al crear una tabla (table_design.rs).
    pub tables: TableRules,
    /// Como se cambia el codigo de una rutina o un trigger (object_source.rs).
    pub sources: SourceRules,
    /// Sus lineas de version, como datos: `support/<motor>.json` (lines.rs).
    pub lines: &'static str,
    /// El cliente de linea de comandos que abre la terminal conectada.
    pub cli_client: CliClient,
}

/// Como abre la terminal una sesion del cliente del motor, ya conectada a la
/// base (#107). `{host}`, `{port}`, `{user}` y `{database}` se reemplazan;
/// un grupo de argumentos con `{database}` se omite si no hay base.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CliClient {
    /// Los programas que sirven, en orden: el primero que este en el PATH.
    pub programs: &'static [&'static str],
    pub args: &'static [&'static [&'static str]],
    /// La variable de entorno de la contraseña, solo para ese proceso.
    pub password_env: &'static str,
    /// Lo que hay que decirle para que la pida cuando no la hay. Vacio: la
    /// pide solo si el servidor la exige.
    pub ask_password: &'static [&'static str],
}

impl CliClient {
    /// Los argumentos para una conexion, en el orden de `args`.
    pub fn arguments(&self, host: &str, port: u16, user: &str, database: &str) -> Vec<String> {
        let port = port.to_string();
        self.args
            .iter()
            .filter(|group| {
                !database.is_empty() || !group.iter().any(|arg| arg.contains("{database}"))
            })
            .flat_map(|group| group.iter())
            .map(|arg| {
                arg.replace("{host}", host)
                    .replace("{port}", &port)
                    .replace("{user}", user)
                    .replace("{database}", database)
            })
            .collect()
    }
}

/// La expresion con el texto de una columna tal como lo lee el driver,
/// comparable byte a byte: `{}` es la columna. Los tipos de `as_is` se
/// comparan tal cual (su texto convertido no es el que muestra el grid).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ExactText {
    pub template: &'static str,
    pub as_is: &'static [&'static str],
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InsertDefaults {
    /// `INSERT INTO t () VALUES ();`
    EmptyValues,
    /// `INSERT INTO t DEFAULT VALUES;`
    DefaultValues,
}

/// Como se escribe el cuerpo de una rutina, un trigger o un evento.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RoutineBodies {
    /// Un bloque SQL del propio motor (BEGIN ... END) que se valida por dentro
    /// (MySQL, MariaDB).
    Block,
    /// Un texto entre comillas en otro lenguaje (plpgsql, sql, python...):
    /// opaco para el analizador (Postgres).
    Quoted,
}

/// Que es `DO` en el motor.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DoBlocks {
    /// Evalua expresiones (MySQL, MariaDB).
    Expression,
    /// Un bloque anonimo de codigo, cuyo efecto no se puede clasificar
    /// estaticamente (Postgres).
    Anonymous,
}

#[cfg(test)]
mod tests {
    use crate::Dialect;

    /// La terminal conectada (#107): cada motor abre su cliente con la
    /// conexion; sin base, el argumento de la base no va.
    #[test]
    fn the_cli_client_gets_the_connection_and_skips_a_missing_database() {
        let postgres = Dialect::Postgres.definition().cli_client;
        assert_eq!(
            postgres.arguments("db.local", 5433, "ana", "pagila"),
            ["-h", "db.local", "-p", "5433", "-U", "ana", "-d", "pagila"]
        );
        assert_eq!(
            postgres.arguments("db.local", 5433, "ana", ""),
            ["-h", "db.local", "-p", "5433", "-U", "ana"]
        );
        let mysql = Dialect::MySql.definition().cli_client;
        assert_eq!(
            mysql.arguments("127.0.0.1", 3306, "root", "sakila"),
            [
                "--protocol=TCP",
                "-h",
                "127.0.0.1",
                "-P",
                "3306",
                "-u",
                "root",
                "sakila"
            ]
        );
        assert_eq!(
            mysql
                .arguments("127.0.0.1", 3306, "root", "")
                .last()
                .map(String::as_str),
            Some("root")
        );
        for dialect in Dialect::ALL {
            let client = dialect.definition().cli_client;
            assert!(
                !client.programs.is_empty() && !client.password_env.is_empty(),
                "{dialect:?}"
            );
        }
        assert_eq!(
            Dialect::MariaDb.definition().cli_client.programs,
            ["mariadb", "mysql"]
        );
    }
}
