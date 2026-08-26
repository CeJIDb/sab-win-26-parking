const rowValue = (row, ...names) => names.map((name) => row[name]).find((value) => value != null);

const qualifiedName = (row) =>
  rowValue(row, "name", "qualified_name") ??
  `${rowValue(row, "schema_name", "schema")}.${rowValue(row, "relation_name", "table_name", "view_name")}`;

const resultRows = (resultSets, name) => {
  const result = resultSets?.[name];
  return Array.isArray(result) ? result : (result?.rows ?? []);
};

const compareCodePoints = (left, right) => (left < right ? -1 : left > right ? 1 : 0);

const uniqueSorted = (values) => [...new Set(values)].sort(compareCodePoints);

const sortByName = (items) =>
  [...items].sort((left, right) => compareCodePoints(left.name, right.name));

const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

const fkKey = (source, columns, target, targetColumns) =>
  `${source}(${columns.join(",")})->${target}(${targetColumns.join(",")})`;

export const PG_ACTIONS = Object.freeze({
  a: "NO ACTION",
  r: "RESTRICT",
  c: "CASCADE",
  n: "SET NULL",
  d: "SET DEFAULT",
});

export function assertPostgres16(versionNum) {
  const numericVersion = Number.parseInt(String(versionNum), 10);
  const major = Number.isFinite(numericVersion) ? Math.floor(numericVersion / 10_000) : NaN;

  if (major !== 16) {
    throw new Error(`PostgreSQL 16 required, got server_version_num ${versionNum}`);
  }

  return major;
}

function managedSchemas(manifest) {
  const modules = Array.isArray(manifest.modules)
    ? manifest.modules
    : Object.values(manifest.modules ?? {});
  return uniqueSorted(modules.flatMap((module) => module.schemas ?? []));
}

function indexedLogicalIdParts(manifest) {
  return (manifest.logicalIds ?? [])
    .filter((logicalId) => logicalId.indexed === true)
    .map((logicalId) => {
      const parts = logicalId.source.split(".");
      return {
        source: logicalId.source,
        table: parts.slice(0, -1).join("."),
        column: parts.at(-1),
      };
    })
    .sort((left, right) => compareCodePoints(left.source, right.source));
}

const QUERIES = Object.freeze({
  version: `/* postgres-catalog:version */
SELECT current_setting('server_version_num')::integer AS server_version_num`,
  schemas: `/* postgres-catalog:schemas */
SELECT n.nspname AS schema_name
FROM pg_namespace AS n
WHERE n.nspname <> 'public'
  AND n.nspname <> 'information_schema'
  AND n.nspname !~ '^pg_'
ORDER BY n.nspname`,
  tableColumns: `/* postgres-catalog:table-columns */
SELECT n.nspname AS schema_name,
       c.relname AS relation_name,
       a.attname AS column_name,
       a.attnum AS ordinal_position,
       format_type(a.atttypid, a.atttypmod) AS data_type
FROM pg_class AS c
JOIN pg_namespace AS n ON n.oid = c.relnamespace
JOIN pg_attribute AS a ON a.attrelid = c.oid
WHERE n.nspname = ANY($1::text[])
  AND c.relkind IN ('r', 'p')
  AND a.attnum > 0
  AND NOT a.attisdropped
ORDER BY n.nspname, c.relname, a.attnum`,
  primaryKeys: `/* postgres-catalog:primary-keys */
SELECT n.nspname AS schema_name,
       c.relname AS relation_name,
       a.attname AS column_name,
       key_column.ordinality AS ordinal_position
FROM pg_constraint AS constraint_record
JOIN pg_class AS c ON c.oid = constraint_record.conrelid
JOIN pg_namespace AS n ON n.oid = c.relnamespace
JOIN LATERAL unnest(constraint_record.conkey) WITH ORDINALITY
  AS key_column(attnum, ordinality) ON true
JOIN pg_attribute AS a
  ON a.attrelid = c.oid AND a.attnum = key_column.attnum
WHERE constraint_record.contype = 'p'
  AND n.nspname = ANY($1::text[])
ORDER BY n.nspname, c.relname, key_column.ordinality`,
  foreignKeys: `/* postgres-catalog:foreign-keys */
SELECT constraint_record.oid AS constraint_oid,
       source_namespace.nspname AS source_schema,
       source_table.relname AS source_table,
       source_column.attname AS source_column,
       target_namespace.nspname AS target_schema,
       target_table.relname AS target_table,
       target_column.attname AS target_column,
       source_key.ordinality AS ordinal_position,
       constraint_record.confupdtype AS on_update,
       constraint_record.confdeltype AS on_delete
FROM pg_constraint AS constraint_record
JOIN pg_class AS source_table ON source_table.oid = constraint_record.conrelid
JOIN pg_namespace AS source_namespace ON source_namespace.oid = source_table.relnamespace
JOIN pg_class AS target_table ON target_table.oid = constraint_record.confrelid
JOIN pg_namespace AS target_namespace ON target_namespace.oid = target_table.relnamespace
JOIN LATERAL unnest(constraint_record.conkey) WITH ORDINALITY
  AS source_key(attnum, ordinality) ON true
JOIN LATERAL unnest(constraint_record.confkey) WITH ORDINALITY
  AS target_key(attnum, ordinality) ON target_key.ordinality = source_key.ordinality
JOIN pg_attribute AS source_column
  ON source_column.attrelid = source_table.oid AND source_column.attnum = source_key.attnum
JOIN pg_attribute AS target_column
  ON target_column.attrelid = target_table.oid AND target_column.attnum = target_key.attnum
WHERE constraint_record.contype = 'f'
  AND source_namespace.nspname = ANY($1::text[])
ORDER BY source_namespace.nspname, source_table.relname,
         constraint_record.oid, source_key.ordinality`,
  views: `/* postgres-catalog:views */
SELECT n.nspname AS schema_name, c.relname AS relation_name
FROM pg_class AS c
JOIN pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname = ANY($1::text[])
  AND c.relkind IN ('v', 'm')
ORDER BY n.nspname, c.relname`,
  viewColumns: `/* postgres-catalog:view-columns */
SELECT n.nspname AS schema_name,
       c.relname AS relation_name,
       a.attname AS column_name,
       a.attnum AS ordinal_position,
       format_type(a.atttypid, a.atttypmod) AS data_type
FROM pg_class AS c
JOIN pg_namespace AS n ON n.oid = c.relnamespace
JOIN pg_attribute AS a ON a.attrelid = c.oid
WHERE n.nspname = ANY($1::text[])
  AND c.relkind IN ('v', 'm')
  AND a.attnum > 0
  AND NOT a.attisdropped
ORDER BY n.nspname, c.relname, a.attnum`,
  viewDependencies: `/* postgres-catalog:view-dependencies */
SELECT view_namespace.nspname AS view_schema,
       view_relation.relname AS view_name,
       target_namespace.nspname AS dependency_schema,
       target_relation.relname AS dependency_name
FROM pg_rewrite AS rewrite_rule
JOIN pg_class AS view_relation ON view_relation.oid = rewrite_rule.ev_class
JOIN pg_namespace AS view_namespace ON view_namespace.oid = view_relation.relnamespace
JOIN pg_depend AS dependency ON dependency.objid = rewrite_rule.oid
  AND dependency.classid = 'pg_rewrite'::regclass
  AND dependency.refclassid = 'pg_class'::regclass
  AND dependency.deptype = 'n'
JOIN pg_class AS target_relation ON target_relation.oid = dependency.refobjid
JOIN pg_namespace AS target_namespace ON target_namespace.oid = target_relation.relnamespace
WHERE view_namespace.nspname = ANY($1::text[])
  AND view_relation.relkind IN ('v', 'm')
  AND target_namespace.nspname = ANY($1::text[])
  AND target_relation.oid <> view_relation.oid
ORDER BY view_namespace.nspname, view_relation.relname,
         target_namespace.nspname, target_relation.relname`,
  indexedLogicalIds: `/* postgres-catalog:indexed-logical-ids */
SELECT requested.source
FROM unnest($1::text[], $2::text[], $3::text[]) WITH ORDINALITY
  AS requested(source, table_name, column_name, ordinality)
WHERE EXISTS (
  SELECT 1
  FROM pg_index AS index_record
  JOIN pg_class AS table_record ON table_record.oid = index_record.indrelid
  JOIN pg_namespace AS table_namespace ON table_namespace.oid = table_record.relnamespace
  JOIN LATERAL unnest(index_record.indkey) AS index_key(attnum) ON true
  JOIN pg_attribute AS indexed_column
    ON indexed_column.attrelid = table_record.oid
   AND indexed_column.attnum = index_key.attnum
  WHERE index_record.indisvalid
    AND table_namespace.nspname || '.' || table_record.relname = requested.table_name
    AND indexed_column.attname = requested.column_name
)
ORDER BY requested.ordinality`,
});

export async function inspectPostgresCatalog(client, manifest) {
  let versionResult;
  try {
    versionResult = await client.query(QUERIES.version);
  } catch (error) {
    throw new Error(`PostgreSQL catalog read failed: ${error.message}`, { cause: error });
  }

  const versionNum = rowValue(versionResult.rows?.[0] ?? {}, "server_version_num");
  assertPostgres16(versionNum);

  const schemas = managedSchemas(manifest);
  const indexedIds = indexedLogicalIdParts(manifest);
  const resultSets = { version: versionResult };

  try {
    await client.query("SET search_path TO pg_catalog");
    resultSets.schemas = await client.query(QUERIES.schemas);
    resultSets.tableColumns = await client.query(QUERIES.tableColumns, [schemas]);
    resultSets.primaryKeys = await client.query(QUERIES.primaryKeys, [schemas]);
    resultSets.foreignKeys = await client.query(QUERIES.foreignKeys, [schemas]);
    resultSets.views = await client.query(QUERIES.views, [schemas]);
    resultSets.viewColumns = await client.query(QUERIES.viewColumns, [schemas]);
    resultSets.viewDependencies = await client.query(QUERIES.viewDependencies, [schemas]);
    resultSets.indexedLogicalIds = await client.query(QUERIES.indexedLogicalIds, [
      indexedIds.map((item) => item.source),
      indexedIds.map((item) => item.table),
      indexedIds.map((item) => item.column),
    ]);
  } catch (error) {
    throw new Error(`PostgreSQL catalog read failed: ${error.message}`, { cause: error });
  }

  return normalizePostgresCatalog(resultSets);
}

function normalizeColumns(rows) {
  return [...rows]
    .sort(
      (left, right) =>
        Number(rowValue(left, "ordinal_position", "ordinality", "attnum")) -
        Number(rowValue(right, "ordinal_position", "ordinality", "attnum")),
    )
    .map((row) => ({
      name: rowValue(row, "column_name", "name"),
      dataType: rowValue(row, "data_type", "dataType"),
    }));
}

export function normalizePostgresCatalog(resultSets) {
  const versionNum = rowValue(resultRows(resultSets, "version")[0] ?? {}, "server_version_num");
  const serverMajor = assertPostgres16(versionNum);
  const tableRows = resultRows(resultSets, "tableColumns");
  const primaryKeyRows = resultRows(resultSets, "primaryKeys");
  const viewRows = resultRows(resultSets, "views");
  const viewColumnRows = resultRows(resultSets, "viewColumns");
  const dependencyRows = resultRows(resultSets, "viewDependencies");

  const tableNames = uniqueSorted(tableRows.map(qualifiedName));
  const tables = tableNames.map((name) => ({
    name,
    columns: normalizeColumns(tableRows.filter((row) => qualifiedName(row) === name)),
    primaryKey: [...primaryKeyRows]
      .filter((row) => qualifiedName(row) === name)
      .sort(
        (left, right) =>
          Number(rowValue(left, "ordinal_position", "ordinality")) -
          Number(rowValue(right, "ordinal_position", "ordinality")),
      )
      .map((row) => rowValue(row, "column_name", "name")),
  }));

  const foreignKeysByConstraint = new Map();
  for (const row of resultRows(resultSets, "foreignKeys")) {
    const source =
      rowValue(row, "source") ??
      `${rowValue(row, "source_schema")}.${rowValue(row, "source_table")}`;
    const target =
      rowValue(row, "target") ??
      `${rowValue(row, "target_schema")}.${rowValue(row, "target_table")}`;
    const constraintIdentity =
      rowValue(row, "constraint_oid", "constraint_id", "constraint_name") ?? `${source}->${target}`;
    const groupKey = `${source}:${constraintIdentity}`;
    if (!foreignKeysByConstraint.has(groupKey)) {
      foreignKeysByConstraint.set(groupKey, {
        source,
        target,
        onUpdate:
          PG_ACTIONS[rowValue(row, "on_update", "onUpdate")] ??
          rowValue(row, "on_update", "onUpdate"),
        onDelete:
          PG_ACTIONS[rowValue(row, "on_delete", "onDelete")] ??
          rowValue(row, "on_delete", "onDelete"),
        pairs: [],
      });
    }
    foreignKeysByConstraint.get(groupKey).pairs.push({
      position: Number(rowValue(row, "ordinal_position", "ordinality", "position")),
      source: rowValue(row, "source_column"),
      target: rowValue(row, "target_column"),
    });
  }

  const foreignKeys = [...foreignKeysByConstraint.values()]
    .map((foreignKey) => {
      const pairs = foreignKey.pairs.sort((left, right) => left.position - right.position);
      const columns = pairs.map((pair) => pair.source);
      const targetColumns = pairs.map((pair) => pair.target);
      return {
        key: fkKey(foreignKey.source, columns, foreignKey.target, targetColumns),
        source: foreignKey.source,
        columns,
        target: foreignKey.target,
        targetColumns,
        onUpdate: foreignKey.onUpdate,
        onDelete: foreignKey.onDelete,
      };
    })
    .sort((left, right) => compareCodePoints(left.key, right.key));

  const viewNames = uniqueSorted(viewRows.map(qualifiedName));
  const views = viewNames.map((name) => ({
    name,
    dependencies: uniqueSorted(
      dependencyRows
        .filter((row) => `${rowValue(row, "view_schema")}.${rowValue(row, "view_name")}` === name)
        .map((row) => `${rowValue(row, "dependency_schema")}.${rowValue(row, "dependency_name")}`),
    ),
    columns: normalizeColumns(viewColumnRows.filter((row) => qualifiedName(row) === name)),
  }));

  return {
    serverMajor,
    schemas: uniqueSorted(
      resultRows(resultSets, "schemas").map((row) => rowValue(row, "schema_name", "name")),
    ),
    tables,
    foreignKeys,
    views,
    indexedLogicalIds: uniqueSorted(
      resultRows(resultSets, "indexedLogicalIds").map((row) => rowValue(row, "source")),
    ),
  };
}

function compareNamed(expected, actual, category, errors, key = (item) => item.name) {
  const expectedByKey = new Map(expected.map((item) => [key(item), item]));
  const actualByKey = new Map(actual.map((item) => [key(item), item]));

  for (const [itemKey, expectedItem] of expectedByKey) {
    const actualItem = actualByKey.get(itemKey);
    if (!actualItem) errors.push(`${category}: missing ${itemKey}`);
    else if (!same(expectedItem, actualItem)) errors.push(`${category}: drift ${itemKey}`);
  }
  for (const itemKey of actualByKey.keys()) {
    if (!expectedByKey.has(itemKey)) errors.push(`${category}: extra ${itemKey}`);
  }
}

export function comparePostgresCatalog(manifest, catalog) {
  const errors = [];
  const expectedSchemas = managedSchemas(manifest);
  for (const schema of expectedSchemas) {
    if (!catalog.schemas.includes(schema)) errors.push(`schemas: missing ${schema}`);
  }
  for (const schema of catalog.schemas) {
    if (!expectedSchemas.includes(schema)) errors.push(`schemas: extra ${schema}`);
  }

  const expectedTables = sortByName(
    manifest.tables.map((table) => ({
      name: table.name,
      columns: table.columns,
      primaryKey: table.primaryKey,
    })),
  );
  const actualTables = sortByName(
    catalog.tables.map((table) => ({
      name: table.name,
      columns: table.columns.map((column) => column.name),
      primaryKey: table.primaryKey,
    })),
  );
  compareNamed(expectedTables, actualTables, "tables", errors);

  const normalizeForeignKey = (foreignKey) => ({
    key: foreignKey.key,
    source: foreignKey.source,
    columns: foreignKey.columns,
    target: foreignKey.target,
    targetColumns: foreignKey.targetColumns,
    onUpdate: foreignKey.onUpdate,
    onDelete: foreignKey.onDelete,
  });
  const expectedForeignKeys = manifest.foreignKeys
    .map(normalizeForeignKey)
    .sort((left, right) => compareCodePoints(left.key, right.key));
  const actualForeignKeys = catalog.foreignKeys
    .map(normalizeForeignKey)
    .sort((left, right) => compareCodePoints(left.key, right.key));
  compareNamed(expectedForeignKeys, actualForeignKeys, "foreignKeys", errors, (item) => item.key);

  const expectedViews = sortByName(
    manifest.views.map((view) => ({
      name: view.name,
      dependencies: [...view.dependencies].sort(),
    })),
  );
  const actualViews = sortByName(
    catalog.views.map((view) => ({ name: view.name, dependencies: view.dependencies })),
  );
  compareNamed(expectedViews, actualViews, "views", errors);

  const catalogViews = new Map(catalog.views.map((view) => [view.name, view]));
  for (const contract of [...(manifest.readContracts ?? [])].sort((left, right) =>
    compareCodePoints(left.view, right.view),
  )) {
    const view = catalogViews.get(contract.view);
    if (!view) {
      errors.push(`readContracts: missing ${contract.view}`);
    } else if (!same(contract.columns, view.columns)) {
      errors.push(`readContracts: drift ${contract.view}`);
    }
  }

  const expectedIndexed = uniqueSorted(
    (manifest.logicalIds ?? [])
      .filter((logicalId) => logicalId.indexed === true)
      .map((logicalId) => logicalId.source),
  );
  for (const source of expectedIndexed) {
    if (!catalog.indexedLogicalIds.includes(source)) {
      errors.push(`logicalIds: missing valid index ${source}`);
    }
  }

  return errors.sort(compareCodePoints);
}
