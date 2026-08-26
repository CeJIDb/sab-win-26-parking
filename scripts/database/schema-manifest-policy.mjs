import fs from "node:fs";
import { fileURLToPath } from "node:url";

import Ajv2020 from "ajv/dist/2020.js";

export const FK_ACTIONS = Object.freeze([
  "NO ACTION",
  "RESTRICT",
  "CASCADE",
  "SET NULL",
  "SET DEFAULT",
]);

const DERIVED_ARTIFACTS = new Map([
  ["docs/architecture/database/modular-integrity-matrix.md", "modular-integrity-matrix"],
]);

const DERIVED_DDL = new Map([
  [
    "sql/database/chartdb-postgresql-erd-normalized.sql",
    { role: "multi-schema-visual", flattenSchemas: false, includeLogicalRelations: false },
  ],
  [
    "sql/database/chartdb-postgresql-erd-normalized-public.sql",
    { role: "flat-visual", flattenSchemas: true, includeLogicalRelations: true },
  ],
]);

const schemaPath = fileURLToPath(
  new URL("../../sql/database/schema-manifest.schema.json", import.meta.url),
);
const schema = JSON.parse(fs.readFileSync(schemaPath, "utf8"));
const ajv = new Ajv2020({ allErrors: true, strict: true });
const validateSchema = ajv.compile(schema);

function list(value) {
  return Array.isArray(value) ? value : [];
}

function nonEmpty(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function duplicateValues(values) {
  const seen = new Set();
  const duplicates = new Set();

  for (const value of values) {
    if (seen.has(value)) {
      duplicates.add(value);
    }
    seen.add(value);
  }

  return [...duplicates].sort();
}

function tableSchema(tableName) {
  if (typeof tableName !== "string") {
    return null;
  }
  const parts = tableName.split(".");
  return parts.length === 2 && parts.every(nonEmpty) ? parts[0] : null;
}

function schemaError(error) {
  const location = error.instancePath || "/";

  if (error.keyword === "required") {
    return `schema ${location}: missing required property ${error.params.missingProperty}`;
  }
  if (error.keyword === "additionalProperties") {
    return `schema ${location}: unknown property ${error.params.additionalProperty}`;
  }
  if (error.keyword === "const") {
    return `schema ${location}: expected ${JSON.stringify(error.params.allowedValue)}`;
  }
  if (error.keyword === "enum") {
    return `schema ${location}: expected one of ${error.params.allowedValues.join(", ")}`;
  }

  return `schema ${location}: ${error.message}`;
}

export function foreignKeyKey(foreignKey) {
  const columns = list(foreignKey?.columns).join(",");
  const targetColumns = list(foreignKey?.targetColumns).join(",");
  return `${foreignKey?.source ?? ""}(${columns})->${foreignKey?.target ?? ""}(${targetColumns})`;
}

export function resolveTableOwner(manifest, tableName) {
  const override = list(manifest?.tableOwnerOverrides).find(
    (candidate) => candidate?.table === tableName,
  );
  if (override) {
    return override.owner;
  }

  const schemaName = tableSchema(tableName);
  if (!schemaName) {
    return undefined;
  }

  return list(manifest?.modules).find((module) => list(module?.schemas).includes(schemaName))?.id;
}

export function validateManifestSchema(manifest) {
  if (validateSchema(manifest)) {
    return [];
  }

  return [...(validateSchema.errors ?? [])].map(schemaError).sort();
}

export function validateManifestPolicy(manifest, catalog = null) {
  const errors = [];
  const modules = list(manifest?.modules);
  const tables = list(manifest?.tables);
  const foreignKeys = list(manifest?.foreignKeys);
  const views = list(manifest?.views);
  const moduleIds = new Set(modules.map((module) => module?.id));
  const moduleById = new Map(modules.map((module) => [module?.id, module]));
  const tableByName = new Map(tables.map((table) => [table?.name, table]));
  const viewNames = new Set(views.map((view) => view?.name));

  for (const id of duplicateValues(modules.map((module) => module?.id))) {
    errors.push(`modules: duplicate id ${id}`);
  }
  for (const name of duplicateValues(modules.map((module) => module?.name))) {
    errors.push(`modules: duplicate name ${name}`);
  }

  const schemaOwners = new Map();
  for (const module of modules) {
    for (const schemaName of list(module?.schemas)) {
      if (schemaOwners.has(schemaName)) {
        errors.push(
          `modules: schema ${schemaName} is owned by both ${schemaOwners.get(schemaName)} and ${module?.id}`,
        );
      } else {
        schemaOwners.set(schemaName, module?.id);
      }
    }
  }

  for (const table of tables) {
    const schemaName = tableSchema(table?.name);
    if (!schemaName || !schemaOwners.has(schemaName)) {
      errors.push(`tables: schema has no owner for ${table?.name}`);
    }
  }
  for (const view of views) {
    const schemaName = tableSchema(view?.name);
    if (!schemaName || !schemaOwners.has(schemaName)) {
      errors.push(`views: schema has no owner for ${view?.name}`);
    }
  }

  if (Array.isArray(catalog?.schemas)) {
    const catalogSchemas = new Set(catalog.schemas);
    for (const schemaName of schemaOwners.keys()) {
      if (!catalogSchemas.has(schemaName)) {
        errors.push(`modules: schema ${schemaName} is not declared in canonical DDL`);
      }
    }
    for (const schemaName of catalogSchemas) {
      if (!schemaOwners.has(schemaName)) {
        errors.push(`modules: canonical schema ${schemaName} has no owner`);
      }
    }
  }

  const derivedDdlByPath = new Map();
  for (const derivedDdl of list(manifest?.derivedDdl)) {
    if (derivedDdlByPath.has(derivedDdl?.path)) {
      errors.push(`derivedDdl: duplicate path ${derivedDdl?.path}`);
    }
    derivedDdlByPath.set(derivedDdl?.path, derivedDdl);
  }
  for (const [ddlPath, expected] of DERIVED_DDL) {
    const actual = derivedDdlByPath.get(ddlPath);
    if (!actual) {
      errors.push(`derivedDdl: missing required path ${ddlPath}`);
      continue;
    }
    if (
      actual.role !== expected.role ||
      actual.flattenSchemas !== expected.flattenSchemas ||
      (actual.includeLogicalRelations ?? false) !== expected.includeLogicalRelations
    ) {
      errors.push(`derivedDdl: invalid configuration for ${ddlPath}`);
    }
  }
  for (const ddlPath of derivedDdlByPath.keys()) {
    if (!DERIVED_DDL.has(ddlPath)) {
      errors.push(`derivedDdl: unsupported path ${ddlPath}`);
    }
  }

  const overrideTables = new Set();
  for (const override of list(manifest?.tableOwnerOverrides)) {
    if (overrideTables.has(override?.table)) {
      errors.push(`tableOwnerOverrides: duplicate table ${override?.table}`);
    }
    overrideTables.add(override?.table);

    if (!tableByName.has(override?.table)) {
      errors.push(`tableOwnerOverrides: unknown table ${override?.table}`);
    }
    if (!moduleIds.has(override?.owner)) {
      errors.push(`tableOwnerOverrides: unknown owner ${override?.owner}`);
    }
    if (!nonEmpty(override?.rationale)) {
      errors.push(`tableOwnerOverrides: empty rationale for ${override?.table}`);
    }
  }

  const foreignKeyByKey = new Map();
  for (const foreignKey of foreignKeys) {
    const computedKey = foreignKeyKey(foreignKey);
    if (foreignKey?.key !== computedKey) {
      errors.push(`foreignKeys: key mismatch ${foreignKey?.key}; expected ${computedKey}`);
    }
    if (foreignKeyByKey.has(computedKey)) {
      errors.push(`foreignKeys: duplicate key ${computedKey}`);
    } else {
      foreignKeyByKey.set(computedKey, foreignKey);
    }

    const sourceTable = tableByName.get(foreignKey?.source);
    const targetTable = tableByName.get(foreignKey?.target);
    if (!sourceTable) {
      errors.push(`foreignKeys: unknown source table ${foreignKey?.source}`);
    }
    if (!targetTable) {
      errors.push(`foreignKeys: unknown target table ${foreignKey?.target}`);
    }

    for (const column of list(foreignKey?.columns)) {
      if (sourceTable && !list(sourceTable.columns).includes(column)) {
        errors.push(`foreignKeys: unknown source column ${foreignKey?.source}.${column}`);
      }
    }
    for (const column of list(foreignKey?.targetColumns)) {
      if (targetTable && !list(targetTable.columns).includes(column)) {
        errors.push(`foreignKeys: unknown target column ${foreignKey?.target}.${column}`);
      }
    }
    if (list(foreignKey?.columns).length !== list(foreignKey?.targetColumns).length) {
      errors.push(`foreignKeys: column arity mismatch ${computedKey}`);
    }
  }

  const crossContextCounts = new Map();
  for (const crossContextFk of list(manifest?.crossContextFks)) {
    const key = crossContextFk?.foreignKey;
    crossContextCounts.set(key, (crossContextCounts.get(key) ?? 0) + 1);
    if (crossContextCounts.get(key) > 1) {
      errors.push(`crossContextFks: duplicate foreignKey ${key}`);
    }

    const foreignKey = foreignKeyByKey.get(key);
    if (!foreignKey) {
      errors.push(`crossContextFks: unknown foreignKey ${key}`);
    } else {
      const sourceOwner = resolveTableOwner(manifest, foreignKey.source);
      const targetOwner = resolveTableOwner(manifest, foreignKey.target);
      if (sourceOwner && targetOwner && sourceOwner === targetOwner) {
        errors.push(`crossContextFks: same-owner foreignKey ${key}`);
      }
    }
    if (!nonEmpty(crossContextFk?.lifecycle)) {
      errors.push(`crossContextFks: empty lifecycle for ${key}`);
    }
    if (!nonEmpty(crossContextFk?.rationale)) {
      errors.push(`crossContextFks: empty rationale for ${key}`);
    }
  }

  for (const [key, foreignKey] of foreignKeyByKey) {
    const sourceOwner = resolveTableOwner(manifest, foreignKey.source);
    const targetOwner = resolveTableOwner(manifest, foreignKey.target);
    if (sourceOwner && targetOwner && sourceOwner !== targetOwner) {
      const count = crossContextCounts.get(key) ?? 0;
      if (count !== 1) {
        errors.push(`crossContextFks: expected exactly one entry for ${key}; found ${count}`);
      }
    }
  }

  const contractViews = new Set();
  for (const contract of list(manifest?.readContracts)) {
    if (contractViews.has(contract?.view)) {
      errors.push(`readContracts: duplicate view ${contract?.view}`);
    }
    contractViews.add(contract?.view);

    if (!viewNames.has(contract?.view)) {
      errors.push(`readContracts: unknown view ${contract?.view}`);
    }
    if (!moduleIds.has(contract?.owner)) {
      errors.push(`readContracts: unknown owner ${contract?.owner} for ${contract?.view}`);
    } else {
      const schemaOwner = resolveTableOwner(manifest, contract?.view);
      if (schemaOwner && schemaOwner !== contract.owner) {
        errors.push(`readContracts: owner mismatch for ${contract?.view}; expected ${schemaOwner}`);
      }
    }

    for (const consumer of list(contract?.consumers)) {
      if (!moduleIds.has(consumer)) {
        errors.push(`readContracts: unknown consumer ${consumer} for ${contract?.view}`);
      }
    }
    for (const consumer of duplicateValues(list(contract?.consumers))) {
      errors.push(`readContracts: duplicate consumer ${consumer} for ${contract?.view}`);
    }
    for (const column of duplicateValues(
      list(contract?.columns).map((candidate) => candidate?.name),
    )) {
      errors.push(`readContracts: duplicate column ${contract?.view}.${column}`);
    }
  }
  for (const view of views.filter((candidate) => /_v\d+$/.test(candidate?.name))) {
    if (!contractViews.has(view.name)) {
      errors.push(`readContracts: missing versioned view ${view.name}`);
    }
  }

  const artifactPaths = new Set();
  for (const artifact of list(manifest?.derivedArtifacts)) {
    if (artifactPaths.has(artifact?.path)) {
      errors.push(`derivedArtifacts: duplicate path ${artifact?.path}`);
    }
    artifactPaths.add(artifact?.path);

    const expectedGenerator = DERIVED_ARTIFACTS.get(artifact?.path);
    if (!expectedGenerator || artifact?.generator !== expectedGenerator) {
      errors.push(
        `derivedArtifacts: unsupported artifact ${artifact?.path} with generator ${artifact?.generator}`,
      );
    }
  }
  for (const artifactPath of DERIVED_ARTIFACTS.keys()) {
    if (!artifactPaths.has(artifactPath)) {
      errors.push(`derivedArtifacts: missing required artifact ${artifactPath}`);
    }
  }

  const logicalSources = new Set();
  for (const logicalId of list(manifest?.logicalIds)) {
    if (logicalSources.has(logicalId?.source)) {
      errors.push(`logicalIds: duplicate source ${logicalId?.source}`);
    }
    logicalSources.add(logicalId?.source);

    const parts = typeof logicalId?.source === "string" ? logicalId.source.split(".") : [];
    const tableName = parts.slice(0, 2).join(".");
    const columnName = parts[2];
    if (parts.length !== 3 || parts.some((part) => !nonEmpty(part))) {
      errors.push(`logicalIds: invalid source ${logicalId?.source}`);
      continue;
    }

    const table = tableByName.get(tableName);
    if (!table) {
      errors.push(`logicalIds: unknown source table ${tableName}`);
      continue;
    }
    if (!list(table.columns).includes(columnName)) {
      errors.push(`logicalIds: unknown source column ${logicalId.source}`);
    }

    const ownerId = resolveTableOwner(manifest, tableName);
    const expectedOwnerName = moduleById.get(ownerId)?.name;
    if (expectedOwnerName && logicalId?.sourceOwner !== expectedOwnerName) {
      errors.push(
        `logicalIds: sourceOwner mismatch for ${logicalId.source}; expected ${expectedOwnerName}`,
      );
    }
  }

  return errors.sort();
}
