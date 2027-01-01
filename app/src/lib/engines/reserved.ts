// Lo que cada motor reserva, segun el propio servidor, ademas de lo que ya esta
// en common.ts y en su perfil: un nombre igual a una de estas solo se escribe
// entre comillas. MySQL 8.4: information_schema.KEYWORDS (reserved = 1).
// MariaDB 11.8 no lo declara: las de su lista que no acepta como columna; aqui,
// las que no reserva MySQL. PostgreSQL 18: pg_get_keywords(), clases R y T. Lo
// de otras versiones va en support/<motor>.json.

const words = (list: string) => list.split(" ");

export const MYSQL_SERVER_RESERVED = words(
    "accessible add alter analyze asensitive before bigint binary blob both call cascade char character collate " +
    "continue convert cube cume_dist current_date current_time current_timestamp current_user cursor databases " +
    "day_hour day_microsecond day_minute day_second dec decimal declare delayed dense_rank describe deterministic " +
    "distinctrow double dual each elseif empty enclosed escaped except exit explain false fetch first_value float " +
    "float4 float8 force fulltext function generated get grouping high_priority hour_microsecond hour_minute " +
    "hour_second if ignore infile inout insensitive int int1 int2 int3 int4 int8 integer io_after_gtids " +
    "io_before_gtids iterate json_table kill lag last_value lateral lead leading leave linear lines load " +
    "localtime localtimestamp long longblob longtext loop low_priority match maxvalue mediumblob mediumint " +
    "mediumtext middleint minute_microsecond minute_second modifies natural no_write_to_binlog nth_value ntile " +
    "numeric of optimize optimizer_costs option optionally out outfile over partition percent_rank precision " +
    "procedure purge qualify read_write reads real recursive regexp release rename repeat replace require " +
    "resignal restrict return revoke rlike row row_number rows schema schemas second_microsecond sensitive " +
    "separator show signal smallint spatial specific sql sql_big_result sql_calc_found_rows sql_small_result " +
    "sqlexception sqlstate sqlwarning ssl starting stored straight_join system tablesample terminated tinyblob " +
    "tinyint tinytext trailing trigger true undo unlock unsigned use utc_date utc_time utc_timestamp varbinary " +
    "varchar varcharacter varying virtual while window year_month zerofill",
);

export const MARIADB_SERVER_RESERVED = words(
    "current_role delete_domain_id do_domain_ids ignore_domain_ids master_demote_to_replica " +
    "master_demote_to_slave offset page_checksum parse_vcol_expr portion ref_system_id returning sql_after_gtids " +
    "sql_before_gtids",
);

export const POSTGRES_SERVER_RESERVED = words(
    "asymmetric authorization binary collation concurrently current_catalog current_role current_schema " +
    "current_timestamp deferrable false freeze ilike initially isnull lateral localtime localtimestamp natural " +
    "notnull overlaps session_user similar system_user tablesample true verbose",
);
