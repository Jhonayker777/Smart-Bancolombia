#!/usr/bin/env python3
"""Importa una base smartai.db del prototipo Node/SQLite a PostgreSQL.
Requiere: pip install psycopg[binary]. Ejecutar con backend detenido y backup previo.
"""
import os, sqlite3, sys
import psycopg

source = sys.argv[1] if len(sys.argv) > 1 else "smartai.db"
if not os.path.isfile(source):
    raise SystemExit(f"No existe {source}. El ZIP original no incluye smartai.db.")
url = os.environ.get("DATABASE_URL", "postgresql://smartai:smartai_local@localhost:5432/smartai")
sql = sqlite3.connect(source); sql.row_factory = sqlite3.Row
with psycopg.connect(url) as pg:
    with pg.cursor() as cur:
        # Orden respetando claves foráneas. No sobrescribe filas existentes.
        for table, cols in [
            ("usuarios", "id,email,nombre,hash,demo,creado"),
            ("movimientos", "id,usuario_id,tipo,valor,moneda,fecha,descripcion,categoria,medio_pago,ficticio"),
            ("presupuestos", "usuario_id,categoria,monto,umbral"),
            ("metas", "id,usuario_id,nombre,objetivo,fecha,ficticio"),
            ("aportes", "id,meta_id,valor,fecha"),
        ]:
            rows = sql.execute(f"SELECT {cols} FROM {table}").fetchall()
            names = cols.split(",")
            for row in rows:
                values = [row[n] for n in names]
                if table in ("movimientos", "metas", "aportes"):
                    date_col = {"movimientos":"fecha", "metas":"fecha", "aportes":"fecha"}[table]
                    # Las fechas originales son ISO YYYY-MM-DD; los valores NULL se conservan.
                placeholders = ",".join(["%s"] * len(names))
                cur.execute(f"INSERT INTO {table} ({cols}) VALUES ({placeholders}) ON CONFLICT DO NOTHING", values)
        for table in ("usuarios", "movimientos", "metas", "aportes"):
            cur.execute(f"SELECT setval(pg_get_serial_sequence('{table}','id'), COALESCE((SELECT MAX(id) FROM {table}),1), true)")
    pg.commit()
print("Importación completada. Verifica recuentos, sumas de movimientos y relaciones antes de cambiar a producción.")
