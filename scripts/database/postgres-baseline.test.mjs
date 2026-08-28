import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  POSTGRES_BASELINE_IMAGE,
  POSTGRES_BASELINE_MAJOR,
  assertPostgresMajor,
} from "./postgres-baseline.mjs";

const modulePath = fileURLToPath(new URL("./postgres-baseline.mjs", import.meta.url));

test("defines PostgreSQL 18 as the single computed baseline", () => {
  assert.equal(POSTGRES_BASELINE_MAJOR, 18);
  assert.equal(POSTGRES_BASELINE_IMAGE, `postgres:${POSTGRES_BASELINE_MAJOR}`);
});

test("accepts PostgreSQL 18 server_version_num values", () => {
  assert.equal(assertPostgresMajor(180000), 18);
  assert.equal(assertPostgresMajor("180001"), 18);
  assert.equal(assertPostgresMajor(180099), 18);
  assert.equal(assertPostgresMajor(189999), 18);
});

test("can assert an explicit major without changing the production default", () => {
  assert.equal(assertPostgresMajor(170012, 17), 17);
  assert.throws(() => assertPostgresMajor(180000, 17), /PostgreSQL 17 required/);
});

test("rejects unsupported PostgreSQL majors", () => {
  for (const versionNum of [160000, 170000, 190000]) {
    assert.throws(
      () => assertPostgresMajor(versionNum),
      new RegExp(`PostgreSQL 18 required, got server_version_num ${versionNum}`),
    );
  }
});

test("rejects empty, negative, nonnumeric and ambiguous version values", () => {
  for (const versionNum of [
    "",
    -180000,
    "unknown",
    "180000foo",
    "180000 170000",
    " 180000",
    "180000 ",
    "18.0",
    Number.NaN,
    Number.POSITIVE_INFINITY,
    null,
    undefined,
  ]) {
    assert.throws(() => assertPostgresMajor(versionNum), /PostgreSQL 18 required/);
  }
});

test("exposes a stdout-only Bash CLI contract", () => {
  assert.equal(execFileSync(process.execPath, [modulePath, "major"], { encoding: "utf8" }), "18\n");
  assert.equal(
    execFileSync(process.execPath, [modulePath, "--image"], { encoding: "utf8" }),
    "postgres:18\n",
  );
  assert.equal(
    execFileSync(process.execPath, [modulePath, "assert", "180099"], { encoding: "utf8" }),
    "18\n",
  );
});

test("CLI fails closed without writing a misleading stdout value", () => {
  for (const args of [[], ["unknown"], ["assert"], ["assert", "170000"], ["major", "extra"]]) {
    const execution = spawnSync(process.execPath, [modulePath, ...args], { encoding: "utf8" });
    assert.equal(execution.status, 1);
    assert.equal(execution.stdout, "");
    assert.notEqual(execution.stderr, "");
  }
});
