-- La misma tienda, reducida, para probar MariaDB.
SET NAMES utf8mb4;
CREATE TABLE clientes (
  id int AUTO_INCREMENT PRIMARY KEY,
  nombre varchar(120) NOT NULL,
  email varchar(120) UNIQUE,
  ciudad varchar(60) NOT NULL,
  creado_en datetime NOT NULL
);
CREATE TABLE pedidos (
  id int AUTO_INCREMENT PRIMARY KEY,
  cliente_id int NOT NULL,
  estado enum('pagado','pendiente','cancelado') NOT NULL,
  total decimal(12,2) NOT NULL,
  creado_en datetime NOT NULL,
  FOREIGN KEY (cliente_id) REFERENCES clientes(id)
);
INSERT INTO clientes (nombre, email, ciudad, creado_en)
SELECT CONCAT('Cliente ', seq), IF(seq % 23 = 0, NULL, CONCAT('cliente', seq, '@example.com')),
       ELT(1 + seq % 4, 'Quito','Guayaquil','Cuenca','Lima'), NOW() - INTERVAL (500 - seq) DAY
FROM seq_1_to_80;
INSERT INTO pedidos (cliente_id, estado, total, creado_en)
SELECT 1 + (seq * 13) % 80, ELT(1 + (seq % 9 = 0) + (seq % 17 = 0), 'pagado','pendiente','cancelado'),
       20 + (seq * 37) % 900, NOW() - INTERVAL (seq % 365) DAY - INTERVAL (seq % 600) MINUTE
FROM seq_1_to_900;
CREATE VIEW ventas_por_mes AS
  SELECT DATE_FORMAT(creado_en, '%Y-%m-01') AS mes, COUNT(*) AS pedidos, SUM(total) AS total
  FROM pedidos WHERE estado = 'pagado' GROUP BY 1;
