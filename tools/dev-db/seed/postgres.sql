-- Tienda ficticia. Nombres y correos inventados (@example.com). Las fechas son
-- relativas al día de la carga, para que "los últimos seis meses" tenga datos.
CREATE TABLE clientes (
  id serial PRIMARY KEY,
  nombre text NOT NULL,
  email text UNIQUE,
  ciudad text NOT NULL,
  segmento text NOT NULL CHECK (segmento IN ('minorista','mayorista','empresa')),
  creado_en timestamp NOT NULL
);
CREATE TABLE categorias (id serial PRIMARY KEY, nombre text NOT NULL UNIQUE);
CREATE TABLE productos (
  id serial PRIMARY KEY,
  categoria_id int NOT NULL REFERENCES categorias(id),
  sku text NOT NULL UNIQUE,
  nombre text NOT NULL,
  precio numeric(10,2) NOT NULL CHECK (precio > 0),
  stock int NOT NULL DEFAULT 0,
  activo boolean NOT NULL DEFAULT true,
  atributos jsonb
);
CREATE TABLE pedidos (
  id serial PRIMARY KEY,
  cliente_id int NOT NULL REFERENCES clientes(id),
  estado text NOT NULL CHECK (estado IN ('pagado','pendiente','cancelado')),
  canal text NOT NULL,
  total numeric(12,2) NOT NULL DEFAULT 0,
  notas text,
  creado_en timestamp NOT NULL
);
CREATE TABLE pedido_items (
  pedido_id int NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
  producto_id int NOT NULL REFERENCES productos(id),
  cantidad int NOT NULL CHECK (cantidad > 0),
  precio_unitario numeric(10,2) NOT NULL,
  PRIMARY KEY (pedido_id, producto_id)
);
CREATE TABLE devoluciones (
  id serial PRIMARY KEY,
  pedido_id int NOT NULL REFERENCES pedidos(id),
  monto numeric(12,2) NOT NULL,
  motivo text,
  creado_en timestamp NOT NULL
);
CREATE TABLE eventos_web (
  id bigserial PRIMARY KEY,
  cliente_id int REFERENCES clientes(id),
  tipo text NOT NULL,
  detalle jsonb,
  creado_en timestamptz NOT NULL
);
CREATE INDEX ON pedidos (cliente_id);
CREATE INDEX ON pedidos (creado_en);

INSERT INTO clientes (nombre, email, ciudad, segmento, creado_en)
SELECT (ARRAY['Martín','Javier','Tomás','Diego','Natalia','Sofía','Bruno','Carla','Lucía','Valeria','Andrés','Elena','Camila','Mateo','Renata','Emilia','Óscar','Paula'])[1 + (g*7)%18]
       || ' ' || (ARRAY['Vega','Rojas','Cruz','Herrera','Castro','Ortiz','Silva','Molina','Méndez','Flores','Ramos','Navarro','Torres','Paredes'])[1 + (g*5)%14],
       CASE WHEN g % 23 = 0 THEN NULL ELSE 'cliente' || g || '@example.com' END,
       (ARRAY['Quito','Guayaquil','Cuenca','Lima','Bogotá','Santiago'])[1 + (g*11)%6],
       (ARRAY['minorista','minorista','minorista','mayorista','empresa'])[1 + (g*3)%5],
       now() - interval '600 days' + (g*3) * interval '1 day'
FROM generate_series(1,160) g;
INSERT INTO categorias (nombre) VALUES ('Periféricos'),('Pantallas'),('Audio'),('Accesorios');
INSERT INTO productos (categoria_id, sku, nombre, precio, stock, activo, atributos) VALUES
 (1,'TEC-75','Teclado mecánico 75%',89,34,true,'{"switch":"lineal","rgb":true}'),
 (1,'MOU-02','Mouse inalámbrico',29.50,120,true,'{"dpi":4000}'),
 (2,'MON-27','Monitor 27 pulgadas',249,12,true,'{"panel":"IPS","hz":144}'),
 (2,'MON-34','Monitor ultrawide 34',469,0,true,NULL),
 (3,'AUD-NC','Audífonos con cancelación de ruido',179,17,true,'{"bluetooth":"5.3"}'),
 (3,'MIC-01','Micrófono de condensador',99,25,true,NULL),
 (4,'HUB-01','Hub USB-C',39.90,58,true,NULL),
 (4,'PAD-10','Alfombrilla de escritorio',19,200,true,NULL),
 (4,'SOP-30','Soporte para laptop',45,41,true,NULL),
 (4,'CAM-4K','Cámara web 4K',119,9,false,'{"fps":30}');

-- 18 meses de pedidos, con crecimiento hacia el presente.
INSERT INTO pedidos (cliente_id, estado, canal, notas, creado_en)
SELECT 1 + CASE WHEN g % 4 = 0 THEN g % 8 ELSE (g*13 + g/7) % 150 END,
       CASE WHEN g % 17 = 0 THEN 'cancelado' WHEN g % 9 = 0 THEN 'pendiente' ELSE 'pagado' END,
       (ARRAY['web','web','tienda','teléfono'])[1 + (g*7)%4],
       CASE WHEN g % 31 = 0 THEN 'Entregar en recepción. El cliente pidió que se llame antes de salir y que la factura vaya a nombre de la empresa.' END,
       now() - (540 * (1 - sqrt(g / 2400.0))) * interval '1 day' - ((g*53)%600) * interval '1 minute'
FROM generate_series(1,2400) g;
INSERT INTO pedido_items
SELECT o.id, p.id, 1 + (o.id*7 + p.id*3) % 4, p.precio
FROM pedidos o JOIN productos p ON (o.id*5 + p.id*3) % 9 < 2;
UPDATE pedidos o SET total = s.t
FROM (SELECT pedido_id, sum(cantidad*precio_unitario) t FROM pedido_items GROUP BY 1) s WHERE s.pedido_id = o.id;
INSERT INTO devoluciones (pedido_id, monto, motivo, creado_en)
SELECT id, round(total * 0.5, 2), CASE WHEN id % 2 = 0 THEN 'Producto dañado' END, creado_en + interval '5 days'
FROM pedidos WHERE estado = 'pagado' AND id % 29 = 0;
INSERT INTO eventos_web (cliente_id, tipo, detalle, creado_en)
SELECT CASE WHEN g % 5 = 0 THEN NULL ELSE 1 + g % 160 END,
       (ARRAY['visita','busqueda','carrito','compra'])[1 + g % 4],
       jsonb_build_object('pagina', '/producto/' || (1 + g % 10), 'ms', 80 + g % 900),
       now() - g * interval '1 minute'
FROM generate_series(1,200000) g;

CREATE VIEW ventas_por_mes AS
  SELECT date_trunc('month', creado_en)::date AS mes, count(*) AS pedidos, sum(total) AS total
  FROM pedidos WHERE estado = 'pagado' GROUP BY 1;
CREATE FUNCTION reponer(p_sku text, p_cantidad int) RETURNS int LANGUAGE sql AS
  $$ UPDATE productos SET stock = stock + p_cantidad WHERE sku = p_sku RETURNING stock $$;
ANALYZE;
