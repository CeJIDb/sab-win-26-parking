# Индекс архитектуры данных и БД

Раздел для материалов, которые объясняют решения по данным, ERD, СУБД и развитию модели хранения.

## Оглавление

- [Назначение](#назначение)
- [Что хранить в разделе](#что-хранить-в-разделе)
- [Используйте PostgreSQL 18 как единственный baseline](#используйте-postgresql-18-как-единственный-baseline)
- [Проверяйте совместимость с PostgreSQL 17 и 18](#проверяйте-совместимость-с-postgresql-17-и-18)
- [Текущие опорные материалы](#текущие-опорные-материалы)
- [Ближайшие кандидаты на добавление](#ближайшие-кандидаты-на-добавление)
- [Связанные документы](#связанные-документы)

## Назначение

Раздел подготовлен как единая точка входа для архитектуры данных и БД.

Он нужен, чтобы связать логическую модель предметной области, ERD, выбор СУБД, физическую модель, ограничения и эксплуатационные решения.

## Что хранить в разделе

Подходящие документы для этого каталога:

- ERD и доменные фрагменты связей;
- обоснование выбора PostgreSQL;
- принципы физической модели данных;
- решения по ключам, индексам и типам данных;
- решения по миграциям, аудиту, soft delete, журналированию и версиям схемы;
- архитектурные заметки по границе между ERD и физической моделью.

## Используйте PostgreSQL 18 как единственный baseline

PostgreSQL 18 — единственная поддерживаемая major-версия для нового чистого
развертывания учебной БД. Значение major задает
[`postgres-baseline.mjs`](../../../scripts/database/postgres-baseline.mjs), а
CI, live-проверки и remote audit должны отклонять другую major-версию.

Успешная проверка PostgreSQL 16.15 остается историческим доказательством
состояния проекта до смены baseline. Она не означает, что PostgreSQL 16 или 17
поддерживаются как текущий runtime-режим.

Этот baseline описывает fresh bootstrap на пустом кластере. Upgrade кластера с
данными через `pg_upgrade`, dump/restore или logical replication не входит в
scope и требует отдельного плана миграции.

## Проверяйте совместимость с PostgreSQL 17 и 18

Checklist основан на официальных разделах
[Migration to Version 17](https://www.postgresql.org/docs/17/release-17.html#RELEASE-17-MIGRATION),
[Migration to Version 18](https://www.postgresql.org/docs/18/release-18.html#RELEASE-18-MIGRATION),
[Constraints](https://www.postgresql.org/docs/18/release-18.html#RELEASE-18-CONSTRAINTS),
[Utility Commands](https://www.postgresql.org/docs/18/release-18.html#RELEASE-18-UTILITY)
и
[Source Code](https://www.postgresql.org/docs/18/release-18.html#RELEASE-18-SOURCE-CODE).

| Изменение                                                                                                        | Статус                 | Решение и доказательство                                                                                                                                                    |
| ---------------------------------------------------------------------------------------------------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL 17: безопасный `search_path` для функций в expression indexes и materialized views                    | Доказанно не затронуто | Bootstrap не создает пользовательские функции, expression indexes или materialized views. Catalog-инспектор сам устанавливает `search_path` в `pg_catalog`.                 |
| PostgreSQL 17: удаленные параметры и поля системных представлений                                                | Доказанно не затронуто | Bootstrap не задает удаленные параметры, а catalog-запросы не обращаются к удаленным полям. Live-проверка выполняет запросы на PostgreSQL 18.                               |
| PostgreSQL 18: checksums включены в `initdb` по умолчанию                                                        | Затронуто              | Чистый кластер PostgreSQL 18 принимается с настройкой по умолчанию. Перенос старого кластера с другой настройкой вынесен из scope.                                          |
| PostgreSQL 18: новое поведение `COPY FROM` для `\.` в CSV                                                        | Доказанно не затронуто | Bootstrap и verifier не используют `COPY FROM`; remote audit запрещает операции записи.                                                                                     |
| PostgreSQL 18: запрет unlogged partitioned tables                                                                | Доказанно не затронуто | В bootstrap нет `UNLOGGED` и partitioned tables.                                                                                                                            |
| PostgreSQL 18: роль выполнения отложенных `AFTER` triggers                                                       | Доказанно не затронуто | Bootstrap не создает пользовательские triggers, включая отложенные constraint triggers.                                                                                     |
| PostgreSQL 18: `pg_constraint.conenforced`, хранение `NOT NULL` в `pg_constraint` и правила collations для PK/FK | Затронуто              | Compatibility-инспектор отдельно нормализует ограничения, `convalidated`/`conenforced` и выполняется на чистой PostgreSQL 18. PK/FK bootstrap создаются и проверяются live. |
| PostgreSQL 18: virtual generated columns стали режимом по умолчанию                                              | Доказанно не затронуто | В bootstrap есть identity columns, но нет generated expression columns. Будущая generated column должна явно задавать `STORED` или `VIRTUAL`.                               |
| PostgreSQL 18: удален `pg_attribute.attcacheoff` и изменены catalog API                                          | Доказанно не затронуто | Catalog-инспектор не использует `attcacheoff`; весь набор запросов проверяется на реальной PostgreSQL 18, а не только на unit-фикстурах.                                    |
| Перенос существующего кластера и данных между major-версиями                                                     | Вне scope              | Для `pg_upgrade`, dump/restore или logical replication нужен отдельный план с инвентаризацией данных и эксплуатационных настроек.                                           |

## Текущие опорные материалы

- [Индекс ERD](erd/readme.md) — каноничный каталог ERD и связанных моделей.
- [Матрица модульной целостности](modular-integrity-matrix.md) — генерируемое из
  schema manifest представление владельцев, межконтекстных FK и read-контрактов.
- [DDD bounded contexts](../ddd/ddd-bounded-contexts.md) — описывают модульные контексты, которые помогают понять границы данных.

Практические SQL-материалы пока остаются в `sql/practice/`.

## Ближайшие кандидаты на добавление

Полезные стартовые документы для этого раздела:

- `postgresql-rationale.md`
- `data-modeling-decisions.md`
- `storage-and-indexing-notes.md`

## Связанные документы

- [Индекс архитектуры](../readme.md) — верхний каталог архитектурных материалов.
- [Индекс ERD](erd/readme.md) — собирает модель данных и связанные материалы.
- [История развития проекта](../../process/project-journey.md) — показывает, как проект пришел к текущей модели данных.
- [Гайд по размещению артефактов](../../process/artifact-placement-guide.md) — подсказывает, где хранить материалы по данным и БД.
