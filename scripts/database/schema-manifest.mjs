#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { parse } from "pgsql-ast-parser";

import { buildDerivedArtifacts } from "./schema-manifest-artifacts.mjs";
import {
  foreignKeyKey,
  validateManifestPolicy,
  validateManifestSchema,
} from "./schema-manifest-policy.mjs";

const scriptPath = fileURLToPath(import.meta.url);
const repoRoot = path.resolve(path.dirname(scriptPath), "../..");
const manifestPath = path.join(repoRoot, "sql/database/schema-manifest.json");

function qualifiedName(name) {
  return name.schema ? `${name.schema}.${name.name}` : name.name;
}

function sortByJson(items) {
  return [...items].sort((left, right) => {
    const leftJson = JSON.stringify(left);
    const rightJson = JSON.stringify(right);
    return leftJson < rightJson ? -1 : leftJson > rightJson ? 1 : 0;
  });
}

function normalizeForeignKeyAction(action) {
  return String(action ?? "NO ACTION")
    .replaceAll("_", " ")
    .toUpperCase();
}

function manifestForeignKey(foreignKey, constraint) {
  const result = {
    ...foreignKey,
    onUpdate: normalizeForeignKeyAction(constraint.onUpdate),
    onDelete: normalizeForeignKeyAction(constraint.onDelete),
  };
  return { key: foreignKeyKey(result), ...result };
}

function canonicalName(name, canonicalByBareName) {
  if (
    canonicalByBareName &&
    (!name.schema || name.schema === "public") &&
    canonicalByBareName.has(name.name)
  ) {
    return canonicalByBareName.get(name.name);
  }

  return qualifiedName(name);
}

function columnNames(columns) {
  return columns.map((column) => column.name);
}

function collectViewDependencies(query, normalizeName) {
  const dependencies = new Set();

  function visit(value) {
    if (!value || typeof value !== "object") {
      return;
    }

    if (value.type === "table" && value.name?.name) {
      dependencies.add(normalizeName(value.name));
    }

    for (const child of Object.values(value)) {
      if (Array.isArray(child)) {
        child.forEach(visit);
      } else {
        visit(child);
      }
    }
  }

  visit(query);
  return [...dependencies].sort();
}

export function buildCanonicalNameMap(catalog) {
  const result = new Map();

  for (const item of [...catalog.tables, ...catalog.views]) {
    const bareName = item.name.split(".").at(-1);
    if (result.has(bareName) && result.get(bareName) !== item.name) {
      throw new Error(`Неоднозначное имя объекта без схемы: ${bareName}`);
    }
    result.set(bareName, item.name);
  }

  return result;
}

export function extractCatalog(sql, canonicalByBareName = null) {
  const statements = parse(sql);
  const normalizeName = (name) => canonicalName(name, canonicalByBareName);
  const tables = [];
  const foreignKeys = [];
  const indexes = [];
  const views = [];
  const schemas = [];

  for (const statement of statements) {
    if (statement.type === "create schema") {
      schemas.push(statement.name.name);
      continue;
    }

    if (statement.type === "create table") {
      const tableName = normalizeName(statement.name);
      const primaryKey = [];

      for (const column of statement.columns) {
        for (const constraint of column.constraints ?? []) {
          if (constraint.type === "primary key") {
            primaryKey.push(column.name.name);
            indexes.push({
              name: `${tableName}.${column.name.name}:primary-key`,
              table: tableName,
              columns: [column.name.name],
            });
          }

          if (constraint.type === "unique") {
            indexes.push({
              name: `${tableName}.${column.name.name}:unique`,
              table: tableName,
              columns: [column.name.name],
            });
          }

          if (constraint.type === "reference") {
            foreignKeys.push(
              manifestForeignKey(
                {
                  source: tableName,
                  columns: [column.name.name],
                  target: normalizeName(constraint.foreignTable),
                  targetColumns: columnNames(constraint.foreignColumns),
                },
                constraint,
              ),
            );
          }
        }
      }

      for (const constraint of statement.constraints ?? []) {
        if (constraint.type === "primary key" || constraint.type === "unique") {
          const columns = columnNames(constraint.columns);
          indexes.push({
            name:
              constraint.constraintName?.name ??
              `${tableName}.${columns.join("+")}:${constraint.type}`,
            table: tableName,
            columns,
          });
          if (constraint.type === "primary key") {
            primaryKey.push(...columns);
          }
        }

        if (constraint.type === "foreign key") {
          foreignKeys.push(
            manifestForeignKey(
              {
                source: tableName,
                columns: columnNames(constraint.localColumns),
                target: normalizeName(constraint.foreignTable),
                targetColumns: columnNames(constraint.foreignColumns),
              },
              constraint,
            ),
          );
        }
      }

      tables.push({
        name: tableName,
        columns: statement.columns.map((column) => column.name.name),
        primaryKey,
      });
      continue;
    }

    if (statement.type === "alter table") {
      for (const change of statement.changes) {
        const constraint = change.constraint;
        if (change.type === "add constraint" && constraint?.type === "foreign key") {
          foreignKeys.push(
            manifestForeignKey(
              {
                source: normalizeName(statement.table),
                columns: columnNames(constraint.localColumns),
                target: normalizeName(constraint.foreignTable),
                targetColumns: columnNames(constraint.foreignColumns),
              },
              constraint,
            ),
          );
        }
      }
      continue;
    }

    if (statement.type === "create index") {
      const columns = statement.expressions
        .map((item) => item.expression)
        .filter((expression) => expression?.type === "ref" && !expression.table)
        .map((expression) => expression.name);

      indexes.push({
        name: statement.indexName.name,
        table: normalizeName(statement.table),
        columns,
      });
      continue;
    }

    if (statement.type === "create view") {
      views.push({
        name: normalizeName(statement.name),
        dependencies: collectViewDependencies(statement.query, normalizeName),
      });
    }
  }

  return {
    schemas: [...new Set(schemas)].sort(),
    tables: sortByJson(tables),
    foreignKeys: sortByJson(foreignKeys),
    indexes: sortByJson(indexes),
    views: sortByJson(views),
  };
}

function itemKey(category, item) {
  if (category === "foreignKeys") {
    return item.key ?? foreignKeyKey(item);
  }
  return item.name;
}

export function diffCatalog(expected, actual, label = "catalog") {
  const errors = [];

  for (const category of ["tables", "foreignKeys", "views"]) {
    const expectedByKey = new Map(
      expected[category].map((item) => [itemKey(category, item), item]),
    );
    const actualByKey = new Map(actual[category].map((item) => [itemKey(category, item), item]));

    for (const [key, item] of expectedByKey) {
      if (!actualByKey.has(key)) {
        errors.push(`${label}: отсутствует ${category} ${key}`);
      } else if (JSON.stringify(item) !== JSON.stringify(actualByKey.get(key))) {
        errors.push(`${label}: отличается ${category} ${key}`);
      }
    }

    for (const key of actualByKey.keys()) {
      if (!expectedByKey.has(key)) {
        errors.push(`${label}: лишний ${category} ${key}`);
      }
    }
  }

  return errors;
}

function splitLogicalIdSource(source) {
  const parts = source.split(".");
  if (parts.length !== 3) {
    throw new Error(`Ожидался source в формате schema.table.column: ${source}`);
  }
  return { table: parts.slice(0, 2).join("."), column: parts[2] };
}

export function validateLogicalIds(manifest, catalog) {
  const errors = [];
  const tables = new Map(catalog.tables.map((table) => [table.name, table]));
  const seen = new Set();

  for (const logicalId of manifest.logicalIds) {
    if (seen.has(logicalId.source)) {
      errors.push(`logicalIds: дубликат ${logicalId.source}`);
      continue;
    }
    seen.add(logicalId.source);

    let source;
    try {
      source = splitLogicalIdSource(logicalId.source);
    } catch (error) {
      errors.push(error.message);
      continue;
    }

    const table = tables.get(source.table);
    if (!table) {
      errors.push(`logicalIds: отсутствует таблица ${source.table}`);
      continue;
    }
    if (!table.columns.includes(source.column)) {
      errors.push(`logicalIds: отсутствует колонка ${logicalId.source}`);
      continue;
    }

    if (
      logicalId.indexed &&
      !catalog.indexes.some(
        (index) => index.table === source.table && index.columns.includes(source.column),
      )
    ) {
      errors.push(`logicalIds: нет индекса для ${logicalId.source}`);
    }
  }

  return errors;
}

export function structuralManifest(catalog) {
  return {
    tables: catalog.tables,
    foreignKeys: catalog.foreignKeys,
    views: catalog.views,
  };
}

export function visualManifest(manifest) {
  const foreignKeys = [...manifest.foreignKeys];
  const physicalSourceColumns = new Set(
    manifest.foreignKeys.flatMap((foreignKey) =>
      foreignKey.columns.map((column) => `${foreignKey.source}.${column}`),
    ),
  );
  const tableNames = new Set(manifest.tables.map((table) => table.name));

  for (const logicalId of manifest.logicalIds) {
    const target = logicalId.target.match(/^([a-z_]+\.[a-z_]+)(?:\s*\/|$)/)?.[1];
    if (!target || !tableNames.has(target)) {
      continue;
    }

    const source = splitLogicalIdSource(logicalId.source);
    if (physicalSourceColumns.has(logicalId.source)) {
      continue;
    }

    foreignKeys.push({
      key: foreignKeyKey({
        source: source.table,
        columns: [source.column],
        target,
        targetColumns: ["id"],
      }),
      source: source.table,
      columns: [source.column],
      target,
      targetColumns: ["id"],
      onUpdate: "NO ACTION",
      onDelete: "NO ACTION",
    });
  }

  return {
    tables: manifest.tables,
    foreignKeys: sortByJson(foreignKeys),
    views: manifest.views,
  };
}

export function refreshManifest(manifest, catalog) {
  return {
    ...manifest,
    ...structuralManifest(catalog),
    logicalIds: sortByJson(manifest.logicalIds),
  };
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function readSql(relativePath) {
  return fs.readFileSync(path.join(repoRoot, relativePath), "utf8");
}

export function checkRepositoryManifest(manifest) {
  const canonicalCatalog = extractCatalog(readSql(manifest.canonicalDdl));
  const expected = structuralManifest(canonicalCatalog);
  const errors = [
    ...validateManifestSchema(manifest),
    ...validateManifestPolicy(manifest, canonicalCatalog),
    ...diffCatalog(manifest, expected, "schema-manifest.json"),
    ...validateLogicalIds(manifest, canonicalCatalog),
  ];
  const canonicalByBareName = buildCanonicalNameMap(canonicalCatalog);

  for (const derivedDdl of manifest.derivedDdl) {
    const derivedCatalog = extractCatalog(
      readSql(derivedDdl.path),
      derivedDdl.flattenSchemas ? canonicalByBareName : null,
    );
    const derivedExpected = derivedDdl.includeLogicalRelations
      ? visualManifest(manifest)
      : expected;
    errors.push(
      ...diffCatalog(derivedExpected, structuralManifest(derivedCatalog), derivedDdl.path),
    );
  }

  for (const artifact of buildDerivedArtifacts(manifest)) {
    const artifactPath = path.join(repoRoot, artifact.path);
    if (!fs.existsSync(artifactPath)) {
      errors.push(`${artifact.path}: отсутствует производный артефакт`);
    } else if (fs.readFileSync(artifactPath, "utf8") !== artifact.content) {
      errors.push(`${artifact.path}: отличается от schema manifest`);
    }
  }

  return { errors, canonicalCatalog };
}

function printSummary(manifest, catalog) {
  console.log(
    `Manifest: ${manifest.tables.length} таблиц, ` +
      `${manifest.foreignKeys.length} FK, ` +
      `${manifest.logicalIds.length} logical ID, ` +
      `${manifest.views.length} views, ${catalog.indexes.length} индексов.`,
  );
}

function main() {
  const manifest = readJson(manifestPath);
  const canonicalCatalog = extractCatalog(readSql(manifest.canonicalDdl));

  if (process.argv.includes("--write")) {
    const refreshed = refreshManifest(manifest, canonicalCatalog);
    const validationErrors = [
      ...validateManifestSchema(refreshed),
      ...validateManifestPolicy(refreshed, canonicalCatalog),
    ];
    if (validationErrors.length > 0) {
      console.error("Schema manifest не прошел валидацию:");
      validationErrors.forEach((error) => console.error(`- ${error}`));
      process.exitCode = 1;
      return;
    }
    fs.writeFileSync(manifestPath, `${JSON.stringify(refreshed, null, 2)}\n`);
    for (const artifact of buildDerivedArtifacts(refreshed)) {
      fs.writeFileSync(path.join(repoRoot, artifact.path), artifact.content);
    }
    printSummary(refreshed, canonicalCatalog);
    console.log(`Обновлен ${path.relative(repoRoot, manifestPath)}.`);
    return;
  }

  const result = checkRepositoryManifest(manifest);
  printSummary(manifest, result.canonicalCatalog);

  if (result.errors.length > 0) {
    console.error("Обнаружен дрейф schema manifest:");
    result.errors.forEach((error) => console.error(`- ${error}`));
    process.exitCode = 1;
    return;
  }

  console.log("Schema manifest и три DDL-представления согласованы.");
}

if (process.argv[1] && path.resolve(process.argv[1]) === scriptPath) {
  main();
}
