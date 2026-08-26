# Инструменты manifest схемы БД

[Schema manifest](../../sql/database/schema-manifest.json) — единый
машиночитаемый реестр таблиц, физических FK, logical ID и views. Каноническая
физическая модель остается в
[PostgreSQL bootstrap](../../sql/database/postgresql-bootstrap.sql); manifest
делает ее инвентарь проверяемым и заменяет ручное сравнение с двумя
ChartDB-экспортами.

## Проверяйте manifest одной командой

```bash
npm run db:manifest:check
npm run db:manifest:update
npm run test:db-manifest
```

- `db:manifest:check` сравнивает manifest с bootstrap и обоими производными DDL;
- `db:manifest:update` обновляет структурные разделы из bootstrap, сохраняя
  семантическую классификацию `logicalIds`;
- `test:db-manifest` проверяет парсер, плоское отображение схем и обнаружение
  дрейфа.

При изменении модели сначала обновите bootstrap и `logicalIds` в manifest. Затем
выполните `npm run db:manifest:update`, синхронизируйте оба ChartDB-файла и
запустите `npm run db:manifest:check`.
