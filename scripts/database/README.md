# Инструменты manifest схемы БД

[Schema manifest](../../sql/database/schema-manifest.json) — единый
машиночитаемый реестр физической структуры и политики модульной целостности.
Он хранит владельцев схем и таблиц, зарегистрированные межконтекстные FK,
read-контракты и список производных артефактов. Каноническая физическая модель
остается в
[PostgreSQL bootstrap](../../sql/database/postgresql-bootstrap.sql); manifest
делает ее инвентарь проверяемым и заменяет ручное сравнение с двумя
ChartDB-экспортами.

## Проверяйте manifest без PostgreSQL

```bash
npm run db:manifest:check
npm run db:manifest:update
npm run test:db-manifest
```

- `db:manifest:check` сравнивает manifest с bootstrap и обоими производными DDL;
- `db:manifest:update` обновляет таблицы, FK и views из bootstrap, затем
  перегенерирует [матрицу модульной целостности](../../docs/architecture/database/modular-integrity-matrix.md);
- `test:db-manifest` проверяет JSON Schema, семантическую политику, парсер,
  генератор матрицы и нормализацию PostgreSQL catalog.

Эти команды не подключаются к PostgreSQL. `db:manifest:check` входит в
`ci:check` и не меняет рабочее дерево.

## Сверяйте подготовленную PostgreSQL 16 отдельно

Сначала примените bootstrap к существующей PostgreSQL 16. Затем задайте
стандартные переменные подключения и запустите:

```bash
PGHOST=localhost \
PGPORT=5432 \
PGDATABASE=parking \
PGUSER=parking \
PGPASSWORD=parking \
npm run db:manifest:check:postgres
```

Команда только читает `pg_catalog`. Она не создает, не очищает и не удаляет БД,
не запускает PostgreSQL и не пропускает проверку при ошибке подключения. Live
проверка сравнивает схемы, таблицы, PK, FK и их действия, views, типы и порядок
колонок read-контрактов, а также индексы logical ID.

GitHub Actions запускает live-проверку только в `database-smoke` после bootstrap
и перед SQL-verifier. Общий `quality-gates` и `ci:check` от PostgreSQL не зависят.

При изменении модели сначала обновите bootstrap и семантические секции manifest.
Затем выполните `npm run db:manifest:update`, синхронизируйте оба ChartDB-файла и
запустите offline-проверки. Live-проверку выполняйте только на отдельно
подготовленной PostgreSQL 16.
