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
