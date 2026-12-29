use khipu_driver_core::{ConnectionConfig, DbConnector, QueryCancel, QueryExecutionOptions, QueryExecutionResult, TlsMode};
use std::time::Instant;
#[tokio::main]
async fn main() {
    let a: Vec<String> = std::env::args().collect();
    let pg = a[1] == "pg";
    let config = ConnectionConfig { host: "127.0.0.1".into(), port: a[2].parse().unwrap(), database: if pg { "postgres" } else { "perf" }.into(),
        username: if pg { "postgres" } else { "root" }.into(), password: "rowly".into(), tls_mode: TlsMode::Disabled, ca_certificate_path: None };
    let t = Instant::now();
    let c: Box<dyn DbConnector> = if pg { Box::new(khipu_driver_postgres::PostgresConnector::connect(&config).await.unwrap()) } else { Box::new(khipu_driver_mysql::MySqlConnector::connect(&config).await.unwrap()) };
    println!("conectar {} ms", t.elapsed().as_millis());
    let setup: &[&str] = if pg { &["DROP TABLE IF EXISTS t", "DROP TYPE IF EXISTS mood", "CREATE TYPE mood AS ENUM ('a','b')", "CREATE TABLE t (id int primary key, m mood, d numeric)", "INSERT INTO t VALUES (1,'a',1.5),(2,'b',2)"] } else { &["DROP TABLE IF EXISTS t", "CREATE TABLE t (id int primary key, m enum('a','b'), d decimal(10,2))", "INSERT INTO t VALUES (1,'a',1.5),(2,'b',2)"] };
    for s in setup { let r = c.execute_query(s, opts(false)).await; if let QueryExecutionResult::Error{message,..} = r { println!("{s}: {message:?}"); } }
    for (name, sql, limited) in [("filas", "SELECT * FROM t ORDER BY id LIMIT 501", true), ("sin filas", "SELECT * FROM t WHERE id > 9 LIMIT 501", true), ("sin paginar", "SELECT * FROM t WHERE id > 0", false), ("update", "UPDATE t SET d = 3 WHERE id = 1", false), ("error", "SELECT nada FROM t LIMIT 501", true)] {
        let mut times = vec![]; let mut last = String::new();
        for _ in 0..6 { let t = Instant::now(); let cancel = QueryCancel::default(); let r = c.execute_query_cancellable(sql, opts(limited), &cancel).await; times.push(t.elapsed().as_millis()); last = format!("{r:?}"); }
        println!("{name:12} primera {:4} ms  siguientes {:?}  {}", times[0], &times[1..], &last[..last.len().min(330)]);
    }
}
fn opts(limited: bool) -> QueryExecutionOptions { let o = QueryExecutionOptions::rows(500).in_session(7); #[cfg(nuevo)] let o = o.limited_read(limited); let _ = limited; o }
