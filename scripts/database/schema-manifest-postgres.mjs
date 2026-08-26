#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import pg from "pg";

import { comparePostgresCatalog, inspectPostgresCatalog } from "./postgres-catalog.mjs";

const scriptPath = fileURLToPath(import.meta.url);
const repoRoot = path.resolve(path.dirname(scriptPath), "../..");
const manifestPath = path.join(repoRoot, "sql/database/schema-manifest.json");

export async function checkPostgresManifest({ Client = pg.Client } = {}) {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const client = new Client();
  let connected = false;

  try {
    try {
      await client.connect();
      connected = true;
    } catch (error) {
      throw new Error(`PostgreSQL connection failed: ${error.message}`, { cause: error });
    }

    const catalog = await inspectPostgresCatalog(client, manifest);
    const errors = comparePostgresCatalog(manifest, catalog);
    return { catalog, errors };
  } finally {
    if (connected) {
      await client.end();
    }
  }
}

async function main() {
  try {
    const result = await checkPostgresManifest();
    console.log(
      `PostgreSQL ${result.catalog.serverMajor}: ${result.catalog.tables.length} таблиц, ` +
        `${result.catalog.foreignKeys.length} FK, ${result.catalog.views.length} views.`,
    );

    if (result.errors.length > 0) {
      console.error("Обнаружен дрейф live PostgreSQL catalog:");
      result.errors.forEach((error) => console.error(`- ${error}`));
      process.exitCode = 1;
      return;
    }

    console.log("Schema manifest и live PostgreSQL catalog согласованы.");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === scriptPath) {
  await main();
}
