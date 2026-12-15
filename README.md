# Bancolombia Smart AI — v2.0 (migración Java / PostgreSQL)

Prototipo académico independiente de finanzas personales. **No es un producto oficial de Bancolombia, no se conecta a cuentas bancarias reales y no ejecuta pagos.**

## Stack

- Java 21 + Spring Boot 3.5.7
- Spring Security + JWT + BCrypt
- PostgreSQL 17 + pgvector
- Spring JDBC (SQL explícito) + Flyway
- Gemini para chat y embeddings (opcional; sin clave siguen funcionando las reglas y alertas)
- Frontend HTML/CSS/JavaScript original, servido por Spring Boot
- Docker Compose

## Arquitectura

Se adopta un **monolito modular** con límites funcionales y separación de responsabilidades. Los módulos de autenticación, movimientos, finanzas, metas e IA se mantienen en una sola aplicación desplegable. La persistencia se encapsula en servicios de aplicación y adaptadores JDBC; los controladores REST actúan como adaptadores de entrada. PostgreSQL almacena los datos transaccionales y pgvector los embeddings. Esta decisión evita introducir la complejidad operativa de microservicios prematuramente.

> Nota de implementación: esta entrega establece la base modular y los límites de API en `SmartAiApi` y `shared`. En una siguiente iteración conviene extraer cada conjunto de endpoints/consultas a sus propios casos de uso, puertos y adaptadores por módulo. No se presenta el controlador actual como una separación hexagonal completamente terminada.

## Ejecutar con Docker (recomendado)

1. Instala Docker Desktop o Docker Engine con Docker Compose.
2. Copia `.env.example` como `.env`.
3. Genera un secreto JWT fuerte (mínimo 32 caracteres) y una contraseña segura para PostgreSQL. Actualiza ambos valores en `.env`.
4. Opcional: configura `GEMINI_API_KEY` para habilitar chat y embeddings.
5. Desde la raíz ejecuta:

```bash
docker compose up --build -d
```

6. Abre `http://localhost:8080`. Flyway crea el esquema y habilita `vector` automáticamente.
7. Verifica `http://localhost:8080/api/salud` y `http://localhost:8080/actuator/health`.

Para detener: `docker compose down`. Para borrar también los datos persistidos: `docker compose down -v` (acción destructiva).

## Ejecutar backend sin Docker

Necesitas Java 21, Maven 3.9+ y PostgreSQL 17 con la extensión pgvector instalada. Crea la base de datos `smartai`, configura variables de entorno y ejecuta:

```bash
cd backend
mvn spring-boot:run
```

Variables: `DATABASE_URL`, `DATABASE_USERNAME`, `DATABASE_PASSWORD`, `JWT_SECRET`, `CORS_ORIGINS`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `EMBEDDING_MODEL`, `EMBEDDING_DIMENSIONS`.

## Endpoints conservados

| Método | Ruta | Descripción |
|---|---|---|
| GET | `/api/salud` | Estado del servicio e IA |
| POST | `/api/auth/registro` | Registro |
| POST | `/api/auth/login` | Inicio de sesión |
| POST | `/api/auth/demo` | Usuario y datos ficticios |
| GET | `/api/categorias` | Categorías |
| GET/POST | `/api/movimientos` | Consultar/crear movimientos |
| PUT/DELETE | `/api/movimientos/{id}` | Editar/eliminar movimiento |
| PATCH | `/api/movimientos/{id}/categoria` | Corregir categoría |
| GET | `/api/movimientos/similares?q=` | Búsqueda semántica vectorial |
| GET | `/api/resumen?mes=AAAA-MM` | Resumen y alertas |
| GET | `/api/exportar?mes=AAAA-MM` | CSV |
| GET | `/api/presupuestos?mes=AAAA-MM` | Consultar presupuestos |
| PUT/DELETE | `/api/presupuestos/{categoria}` | Guardar/eliminar presupuesto |
| GET/POST | `/api/metas` | Consultar/crear metas |
| POST | `/api/metas/{id}/aportes` | Registrar aporte |
| DELETE | `/api/metas/{id}` | Eliminar meta |
| POST | `/api/ia/consulta` | Consultar asistente Gemini |
| POST | `/api/ia/clasificar` | Reclasificar gastos “Otros” |
| DELETE | `/api/datos` | Eliminar datos del usuario |
| DELETE | `/api/cuenta` | Eliminar cuenta |

Las rutas protegidas requieren `Authorization: Bearer <token>`. El frontend original usa rutas relativas `/api`, por lo que no necesita reconfiguración al servirse desde el mismo backend.

## Vector search

La migración `V1__initial_schema.sql` crea `transaction_embeddings` con `vector(768)` y un índice HNSW de distancia coseno. Si Gemini está configurado, el backend genera embeddings con el modelo indicado y realiza búsqueda semántica filtrada por `usuario_id`. Sin clave, la búsqueda recurre a coincidencias textuales y las categorías siguen disponibles mediante reglas.

La dimensión `768` debe coincidir con `EMBEDDING_DIMENSIONS` y el modelo de embeddings configurado. Si se cambia la dimensión, se debe crear una migración nueva y regenerar los embeddings; no basta con cambiar la variable de entorno.

## Migración de datos desde SQLite

El ZIP original contiene el código de SQLite, pero **no contiene un archivo `smartai.db`**. Por eso no es posible migrar registros históricos reales en esta entrega. La base PostgreSQL se crea vacía y la opción demo genera datos ficticios. Si se dispone del archivo SQLite real, debe realizarse una migración controlada de usuarios, movimientos, presupuestos, metas y aportes, preservando IDs y verificando totales antes del cambio definitivo. Los embeddings se regeneran después de importar los movimientos.

## Seguridad y operación

- No publiques `.env`, contraseñas, JWT_SECRET ni la API key de Gemini.
- Restringe `CORS_ORIGINS` a los dominios reales del frontend.
- No expongas el puerto PostgreSQL a Internet en producción.
- Configura TLS, backups cifrados, rotación de secretos, monitoreo y políticas de retención antes de usar datos reales.
- La clasificación semántica y Gemini son servicios opcionales; nunca deben sustituir validaciones financieras del servidor.
- Revisa el consentimiento y tratamiento de descripciones financieras antes de enviarlas a un proveedor de IA.

## Estructura

```text
backend/
  src/main/java/com/smartai/
    auth/ transaction/ finance/ goal/ ai/ shared/
    SmartAiApplication.java
    SmartAiApi.java
  src/main/resources/
    application.yml
    db/migration/V1__initial_schema.sql
    static/ (frontend original)
  Dockerfile
  pom.xml
database/ (espacio para scripts operativos)
legacy-reference/ (referencia del backend Node.js original)
public/ (copia del frontend original)
docker-compose.yml
```

## Estado de validación de esta entrega

El proyecto fuente se generó y estructuró, pero el entorno de creación no dispone de Maven ni Docker. Por ello no se afirma que el JAR haya compilado ni que los contenedores hayan arrancado. Ejecuta `docker compose up --build` en un equipo con Docker para completar la validación de integración; corrige cualquier incompatibilidad que revele el compilador antes de desplegar.

### Importar una base SQLite existente

Si conservas el archivo `smartai.db` original, primero crea un backup, inicia PostgreSQL y ejecuta con el backend detenido:

```bash
python -m venv .venv
. .venv/bin/activate  # Windows: .venv\\Scripts\\activate
pip install -r database/requirements.txt
export DATABASE_URL='postgresql://smartai:TU_PASSWORD@localhost:5432/smartai'
python database/migrate_sqlite_to_postgres.py /ruta/a/smartai.db
```

En PowerShell usa `$env:DATABASE_URL='postgresql://...'`. El script importa IDs y relaciones y evita duplicados por claves únicas/primarias. Haz la primera prueba sobre una base vacía; revisa especialmente el campo `creado` y los recuentos antes de usar la base migrada. Los vectores no se copian desde SQLite: se generan al registrar/actualizar movimientos después de configurar Gemini.

## Biblioteca vectorial global (nuevo módulo)

La migración `V2__global_knowledge_embeddings.sql` crea `knowledge_embeddings`, una biblioteca de conceptos compartida por todos los usuarios autenticados. Se conserva `transaction_embeddings` para los movimientos financieros individuales.

### Configuración

```env
GEMINI_API_KEY=tu_clave_de_google_ai_studio
GEMINI_MODEL=gemini-3.5-flash-lite
EMBEDDING_MODEL=gemini-embedding-001
EMBEDDING_DIMENSIONS=768
```

### Funcionalidades

- `POST /api/conocimientos`: genera un embedding `RETRIEVAL_DOCUMENT` y guarda/actualiza el concepto global.
- `GET /api/conocimientos`: lista conceptos globales.
- `POST /api/conocimientos/buscar`: genera un embedding `RETRIEVAL_QUERY` y recupera conceptos por similitud coseno en pgvector.
- `GET /api/conocimientos/estadisticas`: métricas de la biblioteca.
- `GET /api/conocimientos/{id}/vector`: muestra el vector almacenado.
- `DELETE /api/conocimientos/{id}`: elimina un concepto global.

Todos los endpoints requieren autenticación. La biblioteca es global: los conceptos agregados y eliminados son visibles para todos los usuarios. En este prototipo, cualquier usuario autenticado puede agregar o eliminar contenido; antes de un despliegue multiusuario real, debe incorporarse un rol administrador para controlar esas operaciones.

La consulta `/api/ia/consulta` recupera hasta cinco conceptos de la biblioteca global y los incluye en el contexto enviado a Gemini. Si la búsqueda vectorial no está disponible temporalmente, el asistente continúa con los datos financieros de la cuenta y reporta internamente que no recuperó conocimiento global.

### Aplicar cambios

Desde la carpeta que contiene `docker-compose.yml`:

```powershell
docker compose build backend
docker compose up -d --force-recreate backend
docker compose logs --tail=100 backend
```

Flyway ejecutará automáticamente la migración V2 al iniciar el backend. No borres el volumen de PostgreSQL.
