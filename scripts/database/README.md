# Инструменты manifest схемы БД

[Schema manifest](../../sql/database/schema-manifest.json) — единый
машиночитаемый реестр физической структуры и политики модульной целостности.
Он хранит владельцев схем и таблиц, зарегистрированные межконтекстные FK,
read-контракты и список производных артефактов. Каноническая физическая модель
остается в
[PostgreSQL bootstrap](../../sql/database/postgresql-bootstrap.sql); manifest
делает ее инвентарь проверяемым и заменяет ручное сравнение с двумя
ChartDB-экспортами.

## Используйте единый baseline PostgreSQL 18

PostgreSQL 18 — единственная поддерживаемая major-версия для нового чистого
развертывания. Источник значения — `postgres-baseline.mjs`; проверьте его
проекции перед запуском:

```bash
node scripts/database/postgres-baseline.mjs major
node scripts/database/postgres-baseline.mjs image
```

Команды должны вывести `18` и `postgres:18`. PostgreSQL 16.15 упоминается в
исторических доказательствах прежнего состояния, но больше не является
поддерживаемым runtime-baseline. Upgrade существующего кластера и перенос данных
между major-версиями не входят в этот процесс.

## Проверяйте manifest без PostgreSQL

```bash
npm run db:manifest:check
npm run test:db-manifest
npm run test:sql-audit
```

- `db:manifest:check` сравнивает manifest с bootstrap и обоими производными DDL;
- `test:db-manifest` проверяет JSON Schema, семантическую политику, парсер,
  генератор матрицы, baseline и нормализацию PostgreSQL catalog;
- `test:sql-audit` проверяет read-only audit wrapper, принятие PostgreSQL 18 и
  fail-closed отклонение других major и некорректных снимков.

Эти команды не подключаются к PostgreSQL. `db:manifest:check` входит в
`ci:check` и не меняет рабочее дерево.

`db:manifest:update` — отдельная изменяющая команда. Запускайте ее только при
намеренном изменении модели: она обновляет manifest и перегенерирует
[матрицу модульной целостности](../../docs/architecture/database/modular-integrity-matrix.md).

## Сверяйте чистую PostgreSQL 18 отдельно

Создайте пустую БД на чистой PostgreSQL 18 и примените bootstrap с остановкой на
первой ошибке:

```bash
psql --set ON_ERROR_STOP=1 \
  --file=sql/database/postgresql-bootstrap.sql
```

Затем задайте стандартные переменные подключения и запустите live-проверки:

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
проверка сначала требует major 18, а затем проверяет две группы объектов:

- manifest v2: схемы, таблицы, порядок и типы колонок, PK, составные FK и их
  действия, views, колонки и зависимости read-контрактов, индексы logical ID;
- PostgreSQL 18 compatibility-факты вне manifest v2: расширения, enum-типы,
  PK/FK/UNIQUE/CHECK/NOT NULL, `convalidated`/`conenforced`, generated columns,
  валидность индексов, views и пользовательские функции управляемых схем.

После catalog-проверки выполните транзакционный verifier:

```bash
psql --set ON_ERROR_STOP=1 \
  --file=sql/database/verify-modular-integrity.sql
```

Запускайте bootstrap, live-проверку и verifier только на одноразовой или явно
выделенной тестовой БД: bootstrap и verifier выполняют операции записи.

## Ошибки всегда закрывают проверку

Live-проверка и remote audit работают fail-closed. Ошибка чтения baseline,
подключения или `pg_catalog`, отсутствующий или некорректный
`server_version_num`, а также major, отличный от 18, завершают проверку ошибкой.
Они не подменяют live-результат unit-фикстурой и не пропускают недоступную БД.

Remote audit остается строго read-only: он проверяет major в снимках до и после,
`default_transaction_read_only=on`, выполняет разрешенные запросы в
`BEGIN TRANSACTION READ ONLY` и завершает их через `ROLLBACK`.

GitHub Actions запускает live-проверку только в `database-smoke` после bootstrap
и перед SQL-verifier. Общий `quality-gates` и `ci:check` от PostgreSQL не зависят.

При изменении модели сначала обновите bootstrap и семантические секции manifest.
Затем выполните `npm run db:manifest:update`, синхронизируйте оба ChartDB-файла и
запустите offline-проверки. Live-проверку выполняйте только на отдельно
подготовленной чистой PostgreSQL 18.
