import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

import {
  buildCanonicalNameMap,
  checkRepositoryManifest,
  diffCatalog,
  extractCatalog,
  structuralManifest,
  visualManifest,
} from "./schema-manifest.mjs";
import {
  foreignKeyKey,
  validateManifestPolicy,
  validateManifestSchema,
} from "./schema-manifest-policy.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const databaseDir = path.join(repoRoot, "sql/database");
const manifest = JSON.parse(
  fs.readFileSync(path.join(databaseDir, "schema-manifest.json"), "utf8"),
);

test("canonical DDL has the expected inventory", () => {
  const catalog = extractCatalog(
    fs.readFileSync(path.join(repoRoot, manifest.canonicalDdl), "utf8"),
  );

  assert.equal(catalog.tables.length, 50);
  assert.equal(catalog.foreignKeys.length, 39);
  assert.equal(catalog.views.length, 11);
  assert.equal(manifest.logicalIds.length, 39);
});

test("flat ChartDB export maps back to canonical schema names", () => {
  const canonical = extractCatalog(
    fs.readFileSync(path.join(repoRoot, manifest.canonicalDdl), "utf8"),
  );
  const flat = extractCatalog(
    fs.readFileSync(path.join(repoRoot, manifest.derivedDdl[1].path), "utf8"),
    buildCanonicalNameMap(canonical),
  );

  assert.deepEqual(diffCatalog(visualManifest(manifest), structuralManifest(flat)), []);
});

test("repository manifest rejects structural drift", () => {
  const result = checkRepositoryManifest(manifest);
  assert.deepEqual(result.errors, []);

  const changed = structuredClone(structuralManifest(result.canonicalCatalog));
  changed.tables[0].columns.pop();
  assert.match(
    diffCatalog(structuralManifest(result.canonicalCatalog), changed)[0],
    /отличается tables/,
  );
});

test("manifest v2 passes schema and semantic policy validation", () => {
  assert.deepEqual(validateManifestSchema(manifest), []);
  assert.deepEqual(validateManifestPolicy(manifest), []);
});

test("manifest v2 rejects unknown versions and ownership drift", () => {
  const unknownVersion = structuredClone(manifest);
  unknownVersion.formatVersion = 3;
  assert.match(validateManifestSchema(unknownVersion).join("\n"), /expected 2/);

  const duplicateSchema = structuredClone(manifest);
  duplicateSchema.modules[1].schemas.push("access");
  assert.match(
    validateManifestPolicy(duplicateSchema).join("\n"),
    /schema access is owned by both/,
  );
});

test("manifest v2 requires canonical schemas and offline derived DDL", () => {
  const catalog = extractCatalog(
    fs.readFileSync(path.join(repoRoot, manifest.canonicalDdl), "utf8"),
  );
  const missingSchemaOwner = structuredClone(manifest);
  missingSchemaOwner.modules.find((module) => module.id === "calculation").schemas = [];
  assert.match(
    validateManifestPolicy(missingSchemaOwner, catalog).join("\n"),
    /canonical schema calculation has no owner/,
  );

  const missingDerivedDdl = structuredClone(manifest);
  missingDerivedDdl.derivedDdl.pop();
  assert.match(
    validateManifestPolicy(missingDerivedDdl, catalog).join("\n"),
    /derivedDdl: missing required path/,
  );
});

test("manifest v2 requires versioned read contracts and generated matrix", () => {
  const missingReadContract = structuredClone(manifest);
  missingReadContract.readContracts = [];
  assert.match(
    validateManifestPolicy(missingReadContract).join("\n"),
    /readContracts: missing versioned view/,
  );

  const missingArtifact = structuredClone(manifest);
  missingArtifact.derivedArtifacts = [];
  assert.match(
    validateManifestPolicy(missingArtifact).join("\n"),
    /derivedArtifacts: missing required artifact/,
  );
});

test("manifest v2 requires exactly one cross-context FK registration", () => {
  const missingRegistration = structuredClone(manifest);
  missingRegistration.crossContextFks.pop();
  assert.match(
    validateManifestPolicy(missingRegistration).join("\n"),
    /expected exactly one entry/,
  );

  const sameOwnerRegistration = structuredClone(manifest);
  const sameOwnerForeignKey = sameOwnerRegistration.foreignKeys.find(
    (foreignKey) =>
      foreignKey.source === "booking.booking_status_history" &&
      foreignKey.target === "booking.bookings",
  );
  sameOwnerRegistration.crossContextFks.push({
    foreignKey: foreignKeyKey(sameOwnerForeignKey),
    lifecycle: "test lifecycle",
    rationale: "test rationale",
  });
  assert.match(validateManifestPolicy(sameOwnerRegistration).join("\n"), /same-owner foreignKey/);
});

test("extractCatalog normalizes FK keys and actions", () => {
  const catalog = extractCatalog(`
    CREATE TABLE parent (id BIGINT PRIMARY KEY);
    CREATE TABLE child (
      id BIGINT PRIMARY KEY,
      parent_id BIGINT REFERENCES parent(id) ON UPDATE RESTRICT ON DELETE CASCADE
    );
  `);

  assert.deepEqual(catalog.foreignKeys, [
    {
      key: "child(parent_id)->parent(id)",
      source: "child",
      columns: ["parent_id"],
      target: "parent",
      targetColumns: ["id"],
      onUpdate: "RESTRICT",
      onDelete: "CASCADE",
    },
  ]);
});
