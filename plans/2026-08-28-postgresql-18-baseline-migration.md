# План: миграция baseline проекта на PostgreSQL 18

**Дата**: 2026-08-28  
**Задача**: признать PostgreSQL 18 единственной поддерживаемой major-версией проекта, доказать совместимость исполняемого DDL и проверок, после чего безопасно пересмотреть STOP SQL-практики.  
**Статус**: план подготовлен, реализация не начата

## Контекст и результаты исследования

На момент создания плана рабочее дерево было чистым. Целевой файл отсутствовал,
поэтому чужие незакоммиченные изменения не затронуты. Перед реализацией этот
снимок нужно получить заново: состояние рабочей копии может измениться.

Graphify показал связь канонического
[`postgresql-bootstrap.sql`](../sql/database/postgresql-bootstrap.sql) с
нормализованными DDL, архитектурой БД и read-контрактами. Wiki Graphify в
репозитории отсутствует. Для проверки точных токенов в `docs/` дополнительно
использован `rg`.

Текущие зависимости baseline:

| Область            | Текущее состояние                                                                 | Требуемое изменение                                                                         |
| ------------------ | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| CI                 | `database-smoke` использует `postgres:16`                                         | Перейти на `postgres:18` и проверять фактический major до bootstrap                         |
| Live catalog       | `assertPostgres16` вызывается при инспекции и нормализации                        | Заменить универсальной проверкой ожидаемого major из единого источника                      |
| Unit-тесты catalog | Фикстуры и ошибки привязаны к 16; отдельный mismatch проверяет 17                 | Перевести фикстуры на 18 и покрыть 16, 17, 19 и невалидные значения                         |
| Remote audit       | `audit-remote.sh` принимает только major 16                                       | Получать ожидаемый major из baseline и fail-closed принимать только 18                      |
| Audit regression   | `audit-read-only.test.mjs` не входит в обычный `ci:check`                         | Добавить отдельную npm-команду и включить ее в локальный/CI-набор                           |
| Manifest           | Live-сверка покрывает схемы, таблицы, колонки, PK, FK, views и logical-ID индексы | Сохранить сверку и отдельно доказать PostgreSQL 18-инварианты объектов вне manifest v2      |
| Архитектура        | Актуальные тексты и `scripts/database/README.md` ссылаются на PostgreSQL 16/16.15 | Объявить PostgreSQL 18 единственным поддерживаемым baseline и добавить новые доказательства |
| SQL-практика       | Фаза 1 завершена как `COMPLETE + STOP`, Фазы 2–8 заблокированы                    | Повторить read-only аудит; снимать STOP только при новом `COMPLETE + GO`                    |

Инвентаризация канонического bootstrap на дату плана: 50 таблиц в manifest,
33 пользовательских enum-типа, 27 явно именованных ограничений, 84 явно
созданных индекса и 11 представлений. Bootstrap не создает расширения,
generated columns и пользовательские функции. Отсутствие этих объектов тоже
является проверяемым результатом, а не поводом пропустить категорию.

## Влияние release notes PostgreSQL 17 и 18

Перед реализацией нужно превратить официальные release notes в проверяемый
compatibility checklist:

- [PostgreSQL 17: Migration to Version 17](https://www.postgresql.org/docs/17/release-17.html#RELEASE-17-MIGRATION): учесть безопасный `search_path` для функций, expression indexes и materialized views; удаленные параметры и системные поля не должны использоваться catalog-запросами проекта.
- [PostgreSQL 18: Migration to Version 18](https://www.postgresql.org/docs/18/release-18.html#RELEASE-18-MIGRATION): учесть checksums по умолчанию в `initdb`, изменения `COPY FROM`, unlogged partitioned tables, роль выполнения отложенных `AFTER` triggers и удаленные поля системных представлений.
- [PostgreSQL 18: Constraints](https://www.postgresql.org/docs/18/release-18.html#RELEASE-18-CONSTRAINTS): учесть `pg_constraint.conenforced`, хранение `NOT NULL` в `pg_constraint` и требования к collations для связей PK/FK.
- [PostgreSQL 18: Utility Commands](https://www.postgresql.org/docs/18/release-18.html#RELEASE-18-UTILITY): generated columns без явного вида стали virtual по умолчанию; любое будущее использование должно явно фиксировать `STORED` или `VIRTUAL`.
- [PostgreSQL 18: Source Code](https://www.postgresql.org/docs/18/release-18.html#RELEASE-18-SOURCE-CODE): удален `pg_attribute.attcacheoff`, изменены другие catalog API; текущие и новые запросы нужно выполнить на реальном PostgreSQL 18, а не считать совместимыми только по unit-фикстурам.

Этот план относится к baseline и чистому развертыванию. Миграция существующего
кластера с данными через `pg_upgrade`, dump/restore или logical replication не
входит в scope и потребует отдельного плана.

## Цель

После реализации репозиторий должен иметь один machine-readable major baseline
`18`; все поддерживаемые проверки, CI и read-only аудит должны отклонять другие
major-версии. Канонический bootstrap, manifest/live catalog и транзакционный
verifier должны проходить на чистой PostgreSQL 18, а мастер-план SQL-практики
может быть разблокирован только новым доказательством `COMPLETE + GO`.

## Scope

Входит:

- единый источник значения PostgreSQL major `18` и проверяемые проекции этого
  значения в JavaScript, Bash, GitHub Actions и документацию;
- обновление `scripts/database/postgres-catalog.mjs`, всех его unit-тестов и
  live-запуска;
- обновление `scripts/sql-practice/audit-remote.sh` и регрессионных тестов
  read-only аудита;
- чистая PostgreSQL 18 в `database-smoke`, выполнение bootstrap, live manifest
  и `verify-modular-integrity.sql`;
- проверки расширений, типов, ограничений, generated columns, индексов,
  представлений, функций и транзакционного поведения;
- актуальная архитектурная документация, `scripts/database/README.md`, журнал
  трассировки и планы SQL-практики;
- повторный read-only аудит внешнего контейнера без операций записи;
- финальные проверки, AST-обновление Graphify и обязательное ретро.

Не входит:

- изменение внешнего сервера, контейнера, PostgreSQL, БД, ролей, схем или данных;
- upgrade существующего кластера и перенос данных между major-версиями;
- изменения в `docs/specs/` без отдельного явного разрешения пользователя;
- переписывание исторических ретро, старых итогов и доказательства успешной
  проверки PostgreSQL 16.15;
- semantic update Graphify без отдельного явного разрешения;
- коммит, push или PR без отдельной просьбы пользователя.

## Принятое техническое решение

1. Добавить небольшой модуль baseline в `scripts/database/` с экспортами
   `POSTGRES_BASELINE_MAJOR = 18`, вычисляемого `POSTGRES_BASELINE_IMAGE` и
   универсальной функции `assertPostgresMajor(versionNum, expectedMajor)`.
   Модуль должен иметь безопасный CLI-режим чтения major для Bash без второго
   независимого литерала `18`.
2. `postgres-catalog.mjs` импортирует baseline и больше не экспортирует
   `assertPostgres16`. Production-вызовы используют ожидаемый major по
   умолчанию; тесты могут передавать явный major только для проверки функции.
3. `audit-remote.sh` получает ожидаемый major через baseline CLI и проверяет
   оба снимка `before`/`after`. Ошибка чтения baseline, нечисловой
   `server_version_num` или major, отличный от 18, дают fail-closed `STOP`.
4. В `.github/workflows/ci.yml` остается требуемый пользователем явный
   `postgres:18`, но regression-тест проверяет, что он совпадает с вычисляемым
   `POSTGRES_BASELINE_IMAGE`. Так YAML не становится вторым независимым
   источником решения.
5. Manifest v2 остается контрактом уже моделируемых сущностей. Для категорий
   вне manifest добавить PostgreSQL 18 compatibility-инварианты в
   catalog-инспектор и исполняемые проверки. Переход на manifest v3 не входит в
   эту миграцию и не должен блокировать получение рабочей учебной БД.

## Определение «готово»

- [x] PostgreSQL 18 объявлена единственной поддерживаемой major-версией во всех актуальных точках входа.
- [x] В runtime-проверках существует один источник числа `18`; расхождение CI-проекции ловится тестом.
- [x] `assertPostgres16` удалена, все вызовы и тесты переведены на универсальную проверку major.
- [x] Catalog-запросы и нормализация проверены на изменениях `pg_catalog` PostgreSQL 18.
- [x] Remote audit принимает PostgreSQL 18, отклоняет другие major и остается строго read-only.
- [x] Регрессионные audit-тесты запускаются обычным локальным и CI-набором.
- [x] Bootstrap и verifier успешно выполнены на чистой PostgreSQL 18 с `ON_ERROR_STOP`.
- [x] Live manifest согласован с `pg_catalog` PostgreSQL 18 без пропуска ошибок подключения.
- [x] Проверены расширения, типы, ограничения, generated columns, индексы, views, функции и транзакционные инварианты.
- [x] Активная архитектурная документация и `scripts/database/README.md` описывают baseline 18 и способ воспроизведения доказательств.
- [x] Старая проверка PostgreSQL 16.15 и исторические ретро сохранены без изменения смысла.
- [x] В `traceability-matrix-log.md` добавлена новая строка для затронутых архитектурных артефактов.
- [x] STOP мастер-плана снят только после повторного аудита со статусом `COMPLETE + GO`.
- [x] Все обязательные локальные проверки прошли, фазы плана закрыты, `## Итог` заполнен и создано ретро.

## Фазы и статус

### Фаза 1. Инвентаризация и решение по baseline [x]

- [x] Повторно снять `git status --short`, `git diff --stat` и список измененных файлов; не перезаписывать появившиеся пользовательские изменения.
- [x] Повторить точный поиск `PostgreSQL 16`, `postgres:16`, `assertPostgres16`, `16.15`, `PostgreSQL 18` и всех version-проверок вне `graphify-out/`.
- [x] Зафиксировать PostgreSQL 18 единственным поддерживаемым major для нового baseline; совместимость с 16/17 не сохранять как runtime-режим.
- [x] Создать compatibility checklist по release notes 17 и 18 и отметить для каждого несовместимого изменения: затронуто, доказанно не затронуто или вынесено в отдельный scope.
- [x] Создать единый machine-readable источник major в `scripts/database/postgres-baseline.mjs` и его CLI-контракт для JavaScript/Bash; проверить, что CI и документация являются контролируемыми проекциями.
- [x] Оставить manifest v2 без смены формата и реализовать отдельный compatibility-слой для объектов, которые manifest сейчас не моделирует.
- [x] Зафиксировать, что fresh-bootstrap baseline не является upgrade существующего кластера с данными.

Контрольная точка: инвентаризация подтверждает один baseline PostgreSQL 18,
единый baseline-модуль и неизменный формат manifest v2; открытых развилок перед
переходом к коду нет.

### Фаза 2. Исполняемые проверки и тесты [x]

- [x] Добавить baseline-модуль и unit-тесты для `180000`/`1800xx`, отклонения 16, 17, 19, пустого, нечислового, отрицательного и неоднозначного ввода.
- [x] Заменить `assertPostgres16` на `assertPostgresMajor`; обновить оба production-вызова, публичные экспорты, сообщения ошибок и все фикстуры `postgres-catalog.test.mjs`.
- [x] Сохранить fail-closed обертки ошибок подключения/catalog и тест, что mismatch major не скрывается сообщением `catalog read failed`.
- [x] Адаптировать запросы `postgres-catalog.mjs` к PostgreSQL 18 и добавить нормализацию compatibility-фактов: расширения, enum-типы, PK/FK/UNIQUE/CHECK/NOT NULL, `convalidated`/`conenforced`, generated columns, валидность индексов, views и пользовательские функции в управляемых схемах.
- [x] Сохранить текущую manifest-сверку таблиц, порядка колонок, PK, составных FK и действий, зависимостей/колонок views и logical-ID индексов.
- [x] Обновить `audit-remote.sh`: получать ожидаемый major из baseline, проверять оба snapshot, не ослаблять `default_transaction_read_only=on`, `BEGIN TRANSACTION READ ONLY`, allowlist SQL, запрет meta-команд и финальный `ROLLBACK`.
- [x] Добавить offline-регрессии audit wrapper: PostgreSQL 18 проходит, 16/17/19 и malformed snapshot дают policy failure; отказ baseline CLI тоже завершает аудит до SSH-записи артефактов.
- [x] Добавить `test:sql-audit` либо эквивалентную явную npm-команду для `audit-read-only.test.mjs` и включить ее в `test`, `ci:check` и `ci:check:changed`.
- [x] Проверить транзакционные сценарии `verify-modular-integrity.sql`: положительные вставки, CHECK/UNIQUE/FK RESTRICT, фильтры read-contract views и гарантированный `ROLLBACK`.

Контрольная точка: unit/regression-тесты зеленые без подключения к внешнему
серверу, а любой major кроме 18 отклоняется одинаково во всех runtime-путях.

### Фаза 3. CI и чистая PostgreSQL 18 [x]

- [x] Заменить `postgres:16` на `postgres:18` в `database-smoke`; до bootstrap вывести и проверить `server_version_num` через общий baseline assertion.
- [x] На чистой PostgreSQL 18 применить `sql/database/postgresql-bootstrap.sql` с `psql -X -v ON_ERROR_STOP=1`.
- [x] Сразу после bootstrap выполнить `npm run db:manifest:check:postgres` против этого же PostgreSQL 18.
- [x] Выполнить `sql/database/verify-modular-integrity.sql` с `ON_ERROR_STOP` и подтвердить успешный `ROLLBACK` транзакционных тестов.
- [x] Выполнить catalog-аудит расширений: bootstrap не требует `CREATE EXTENSION`; отделить системное `plpgsql` от пользовательских зависимостей.
- [x] Сверить 33 enum-типа и их метки, типы колонок и отсутствие неожиданной смены форматирования `format_type`.
- [x] Сверить PK/FK/UNIQUE/CHECK/NOT NULL, их валидность и enforced-state с учетом новых строк `NOT NULL` в `pg_constraint` PostgreSQL 18.
- [x] Подтвердить отсутствие generated columns; тест будущего DDL должен требовать явный `STORED` или `VIRTUAL`.
- [x] Проверить все пользовательские индексы на `indisvalid`/`indisready`, предикаты и покрытие logical ID, не смешивая явные и constraint-backed индексы.
- [x] Проверить 11 views, порядок и типы колонок, зависимости и выполнение read-contract запросов.
- [x] Подтвердить отсутствие пользовательских функций в управляемых схемах; при появлении функции требовать явный безопасный `search_path` с учетом PostgreSQL 17.
- [x] Проверить отсутствие зависимости bootstrap/audit от измененного `COPY FROM \\.` и от несовместимого psql-клиента.
- [x] Сохранить обезличенное доказательство версии и результатов проверок; не сохранять пароли, адреса, container ID или полный environment.

Контрольная точка: `database-smoke` воспроизводит чистую PostgreSQL 18 и падает
при version mismatch, catalog drift или любом нарушении DDL/transaction checks.

### Фаза 4. Документация и трассировка [x]

- [x] Обновить актуальный индекс архитектуры БД `docs/architecture/database/readme.md` и `docs/architecture/database/erd/readme.md`: PostgreSQL 18 — единственный baseline, PostgreSQL 16.15 — историческое доказательство прежнего состояния.
- [x] Обновить `scripts/database/README.md`: единый baseline, команды offline/live, чистый PostgreSQL 18, список проверяемых объектов и fail-closed поведение.
- [x] Не редактировать generated `docs/architecture/database/modular-integrity-matrix.md`: формат manifest в этой миграции не меняется, поэтому регенерация матрицы не требуется.
- [x] Не менять файлы `docs/specs/`; найденная необходимость такой правки останавливает фазу до отдельного разрешения пользователя.
- [x] Не переписывать `docs/process/retro/2026-08-21-*`, ретро аудита 2026-08-27 и существующую строку трассировки с PostgreSQL 16.15.
- [x] Добавить новую строку в `docs/process/traceability-matrix-log.md` по цепочке `Источник → ADR-009 → изменения → проверки → доказательство`; строка должна быть короче 500 символов.
- [x] Добавить новые доказательства PostgreSQL 18 отдельной датированной записью, не заменяя прежние результаты.

Контрольная точка: активная документация однозначна, история не переписана,
а трассировка связывает baseline-решение с исполняемыми проверками.

### Фаза 5. Повторный read-only аудит внешнего контейнера [x]

- [x] Использовать уже настроенные защищенные параметры того же внешнего хоста/контейнера и сохраненный независимый SSH host-key fingerprint; перед подключением автоматически проверить их наличие, не выводя значения и не сохраняя секреты в Git.
- [x] Запустить только обновленный `scripts/sql-practice/audit-remote.sh`; не выполнять команды создания/изменения БД, ролей, схем, контейнера или сервера.
- [x] Повторно проверить identity хоста/контейнера, immutable image ID, фактический `server_version_num`, timezone, доступные/установленные расширения и свободное точное имя `parking_sql_practice`.
- [x] Подтвердить session-level и transaction-level read-only, allowlist запросов, `ROLLBACK`, совпадение before/after snapshots и отсутствие drift.
- [x] Сформировать обезличенное доказательство и независимые поля `audit status` и `verdict`: только `COMPLETE + GO`, `COMPLETE + STOP` или `INCOMPLETE + NOT_EVALUATED`.
- [x] При недоступности цели, mismatch identity/image, major не 18, существующей целевой БД/ролях или любом drift завершить фазу без исправлений на сервере.

Контрольная точка: аудит ничего не меняет и выдает воспроизводимый вердикт с
достаточными доказательствами.

### Фаза 6. Разблокировка мастер-плана только при COMPLETE + GO [x]

- [x] Проверить совместно два независимых gate: чистая PostgreSQL 18 полностью прошла Фазу 3, внешний повторный аудит завершен как `COMPLETE + GO`.
- [x] Только при выполнении обоих gate обновить `plans/2026-08-20-parking-sql-practice.md`: признать baseline 18, снять STOP и разблокировать подготовку Фаз 2–4.
- [x] Не считать `GO` разрешением на Фазы 5–6 мастер-плана: любые операции записи на внешнем сервере по-прежнему требуют отдельного явного подтверждения пользователя.
- [x] Не менять `plans/2026-08-27-parking-sql-practice-phase-1-audit.md`: его исходные статус `COMPLETE + STOP`, итог и доказательства остаются историческим снимком. Новый re-audit зафиксировать в текущем плане, его итоге, новом ретро и traceability log.
- [x] Если получен `COMPLETE + STOP` или `INCOMPLETE + NOT_EVALUATED`, оставить мастер-план заблокированным и записать причину в итог этого плана без попытки обхода.

Контрольная точка: разблокировка возможна только логическим AND —
`clean PostgreSQL 18 compatible` и `external audit COMPLETE + GO`.

### Фаза 7. Финальные проверки и ретро [x]

- [x] Запустить database unit-тесты: `npm run test:db-manifest`.
- [x] Запустить audit regression-тесты через добавленную npm-команду и полный SQL-набор.
- [x] Запустить offline-сверку: `npm run db:manifest:check`.
- [x] На подготовленной PostgreSQL 18 повторно запустить `npm run db:manifest:check:postgres`.
- [x] Запустить `npm run check:plans`, `npm run lint:file-names`, `npm run ci:check` и `git diff --check`.
- [x] Проверить остаточные литералы `PostgreSQL 16`, `postgres:16`, `assertPostgres16` и классифицировать каждое совпадение как удаляемую актуальную ссылку или сохраняемый исторический факт.
- [x] После изменений кода запустить `npm run graph:update:ast`, затем `npm run graph:check-update`; `npm run graph:update:semantic` не запускать без явного разрешения.
- [x] Отметить все завершенные фазы `[x]`, заполнить фактический `## Итог` и создать `docs/process/retro/2026-08-28-postgresql-18-baseline-migration.md` по шаблону ретро.
- [x] Повторно проверить рабочее дерево и перечислить пользователю измененные файлы; не коммитить и не пушить без отдельной просьбы.

## Матрица проверок и доказательств

| Риск/контракт                   | Проверка                                                         | Доказательство готовности                                                          |
| ------------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Неверный major                  | Unit-тест baseline + runtime version check                       | Только major 18 проходит; CI сообщает фактическую версию                           |
| Drift offline DDL               | `npm run db:manifest:check`                                      | Bootstrap и оба производных DDL совпадают с manifest                               |
| Drift live catalog              | `npm run db:manifest:check:postgres` на PostgreSQL 18            | Нет расхождений schemas/tables/PK/FK/views/logical IDs                             |
| Изменения catalog PostgreSQL 18 | Catalog unit fixtures + реальная live-инспекция                  | Запросы выполняются без обращения к удаленным полям, новые semantics нормализованы |
| Поведение ограничений/views     | `verify-modular-integrity.sql`                                   | Все positive/negative DML-проверки прошли, транзакция завершилась `ROLLBACK`       |
| Remote safety                   | `test:sql-audit` + повторный wrapper audit                       | Read-only guards и before/after drift check прошли                                 |
| Документация/история            | Точный residual search + traceability lint                       | Актуальный baseline 18, исторические 16.15 факты сохранены                         |
| Репозиторные правила            | `check:plans`, `lint:file-names`, `ci:check`, `git diff --check` | Все команды завершились с кодом 0                                                  |

## Риски

- PostgreSQL 18 хранит больше constraint-метаданных в `pg_constraint`; наивная
  сверка по количеству даст ложный drift. Нужна семантическая нормализация по
  типу ограничения и управляемой схеме.
- Generated columns теперь virtual по умолчанию. Хотя текущий bootstrap их не
  содержит, отсутствие явного режима в будущем изменит семантику между 16 и 18.
- Текущий manifest v2 не является полным контрактом типов, CHECK/NOT NULL,
  generated columns, всех индексов и функций. Смешивание этой миграции с
  manifest v3 резко расширит scope.
- `postgres:18` следует последнему minor-релизу 18.x. Будущая смена minor может
  обнаружить регрессию, поэтому CI должен каждый раз выполнять bootstrap,
  live-catalog и transaction checks, а доказательство должно содержать полный
  `server_version`, не только major.
- `initdb` в PostgreSQL 18 включает checksums по умолчанию. Для чистого CI это
  ожидаемо; для upgrade существующего кластера настройки должны совпадать, но
  такой upgrade не входит в этот план.
- Внешний контейнер мог измениться после первого аудита. Старые image/container
  доказательства нельзя автоматически переносить в новый вердикт.
- Обновление завершенного audit-плана без явной политики может выглядеть как
  переписывание истории; допустимо только датированное дополнение или новый
  связанный артефакт.

## Принятые решения

1. PostgreSQL 18 является единственным поддерживаемым major baseline. Режим
   совместимости с PostgreSQL 16 или 17 не сохраняется.
2. Единственный machine-readable источник major — новый исполняемый
   `scripts/database/postgres-baseline.mjs`. Явный `postgres:18` в GitHub
   Actions является проверяемой проекцией этого значения.
3. Manifest остается в формате v2. Полнота PostgreSQL 18 доказывается отдельным
   compatibility-слоем catalog-инспектора, чистым bootstrap, live-сверкой и
   транзакционным verifier; manifest v3 не нужен для этой задачи.
4. Отдельный re-audit план не создается. Текущий migration-план является
   исполняемым планом повторной проверки, а фактические доказательства попадут
   в его итог, новое ретро и новую строку traceability log.
5. Завершенный план аудита 2026-08-27 и исторические ретро не изменяются. Старый
   `COMPLETE + STOP` остается верным фактом на момент проверки PostgreSQL 16
   baseline против внешнего PostgreSQL 18.
6. Повторный аудит использует уже настроенную цель и сохраненный fingerprint.
   Wrapper самостоятельно перепроверяет host/container identity, immutable
   image ID, major 18 и отсутствие drift, не запрашивая повторный выбор цели.
7. CI использует `postgres:18` как rolling minor внутри major 18. Каждое
   обновление образа заново проходит bootstrap, live catalog и transactional
   regression, поэтому отдельное закрепление digest не требуется.
8. До начала реализации дополнительных решений пользователя не требуется.
   Реальные safety-ошибки внешнего контура фиксируются как fail-closed verdict,
   но несовпадение старого baseline 16 больше не является STOP-условием.

## Итог

Миграция baseline реализована целиком. Единственный machine-readable источник
задает major 18 и образ `postgres:18`; catalog и audit wrapper используют его
fail-closed. Unit/regression-наборы завершились успешно: 32 database-теста,
16 audit-тестов и 6 SQL-oracle тестов. `database-smoke` переведен на
`postgres:18`, а regression проверяет соответствие CI-образа baseline CLI.

В локальной среде Docker и системный `psql` отсутствовали, поэтому clean-live
доказательство выполнено на изолированной PostgreSQL 18.6, собранной во
временном каталоге из официального release tarball с проверенным SHA-256.
Фактический `server_version_num=180006`, checksums включены. Bootstrap прошел с
`ON_ERROR_STOP`, live manifest подтвердил 50 таблиц, 39 FK и 11 views, а
verifier завершился финальным `ROLLBACK`. Дополнительно подтверждены 33
enum-типа и 115 непустых меток, отсутствие пользовательских расширений,
generated columns и функций, а также валидность и enforced-state ограничений и
индексов. Для PostgreSQL 18 verifier адаптирован к SQLSTATE `23001` операции
`RESTRICT`, сохранив поддержку прежнего общего FK-кода.

Повторный внешний аудит запущен только через обновленный read-only wrapper:
все 12 этапов от inputs до drift получили `pass`, код выхода 0, verdict —
`COMPLETE + GO`; before/after не различаются. Оба gate выполнены, поэтому в
мастер-плане разблокирована подготовка Фаз 2–4. Внешние write-операции Фаз 5–6
по-прежнему запрещены без отдельного явного подтверждения пользователя.

Актуальная документация переведена на PostgreSQL 18, исторические доказательства
PostgreSQL 16.15 и завершенный audit-план не переписаны, `docs/specs/` и
generated manifest-матрица не изменялись. Трассировка дополнена записью
`CHG-20260828-001`. Offline manifest, plan/file-name проверки, полный
`npm run ci:check`, `git diff --check`, Graphify AST update и check-update
завершились с кодом 0; semantic update не запускался. Commit, push и PR не
создавались.
