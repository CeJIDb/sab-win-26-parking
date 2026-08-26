import assert from "node:assert/strict";
import test from "node:test";

import {
  PG_ACTIONS,
  assertPostgres16,
  comparePostgresCatalog,
  inspectPostgresCatalog,
  normalizePostgresCatalog,
} from "./postgres-catalog.mjs";

const result = (rows) => ({ rows });

function baseResultSets(overrides = {}) {
  return {
    version: result([{ server_version_num: 160004 }]),
    schemas: result([{ schema_name: "booking" }, { schema_name: "client" }]),
    tableColumns: result([
      {
        schema_name: "booking",
        relation_name: "bookings",
        column_name: "client_id",
        ordinal_position: 2,
        data_type: "uuid",
      },
      {
        schema_name: "booking",
        relation_name: "bookings",
        column_name: "id",
        ordinal_position: 1,
        data_type: "uuid",
      },
    ]),
    primaryKeys: result([
      {
        schema_name: "booking",
        relation_name: "bookings",
        column_name: "id",
        ordinal_position: 1,
      },
    ]),
    foreignKeys: result([]),
    views: result([]),
    viewColumns: result([]),
    viewDependencies: result([]),
    indexedLogicalIds: result([{ source: "booking.bookings.client_id" }]),
    ...overrides,
  };
}

test("exports PostgreSQL action codes and accepts only PostgreSQL 16", () => {
  assert.deepEqual(PG_ACTIONS, {
    a: "NO ACTION",
    r: "RESTRICT",
    c: "CASCADE",
    n: "SET NULL",
    d: "SET DEFAULT",
  });
  assert.equal(assertPostgres16("160012"), 16);
  assert.throws(
    () => assertPostgres16(150009),
    /PostgreSQL 16 required, got server_version_num 150009/,
  );
  assert.throws(
    () => assertPostgres16("unknown"),
    /PostgreSQL 16 required, got server_version_num unknown/,
  );
});

test("normalizes composite foreign keys in ordinal order with actions", () => {
  const catalog = normalizePostgresCatalog(
    baseResultSets({
      foreignKeys: result([
        {
          constraint_oid: 42,
          source_schema: "booking",
          source_table: "bookings",
          source_column: "client_kind",
          target_schema: "client",
          target_table: "clients",
          target_column: "kind",
          ordinal_position: 2,
          on_update: "c",
          on_delete: "r",
        },
        {
          constraint_oid: 42,
          source_schema: "booking",
          source_table: "bookings",
          source_column: "client_id",
          target_schema: "client",
          target_table: "clients",
          target_column: "id",
          ordinal_position: 1,
          on_update: "c",
          on_delete: "r",
        },
      ]),
    }),
  );

  assert.deepEqual(catalog.foreignKeys, [
    {
      key: "booking.bookings(client_id,client_kind)->client.clients(id,kind)",
      source: "booking.bookings",
      columns: ["client_id", "client_kind"],
      target: "client.clients",
      targetColumns: ["id", "kind"],
      onUpdate: "CASCADE",
      onDelete: "RESTRICT",
    },
  ]);
});

test("normalizes view dependencies and preserves column order and types", () => {
  const catalog = normalizePostgresCatalog(
    baseResultSets({
      views: result([{ schema_name: "booking", relation_name: "v_booking" }]),
      viewColumns: result([
        {
          schema_name: "booking",
          relation_name: "v_booking",
          column_name: "amount",
          ordinal_position: 2,
          data_type: "numeric(12,2)",
        },
        {
          schema_name: "booking",
          relation_name: "v_booking",
          column_name: "id",
          ordinal_position: 1,
          data_type: "uuid",
        },
      ]),
      viewDependencies: result([
        {
          view_schema: "booking",
          view_name: "v_booking",
          dependency_schema: "client",
          dependency_name: "clients",
        },
        {
          view_schema: "booking",
          view_name: "v_booking",
          dependency_schema: "booking",
          dependency_name: "bookings",
        },
        {
          view_schema: "booking",
          view_name: "v_booking",
          dependency_schema: "booking",
          dependency_name: "bookings",
        },
      ]),
    }),
  );

  assert.deepEqual(catalog.views, [
    {
      name: "booking.v_booking",
      dependencies: ["booking.bookings", "client.clients"],
      columns: [
        { name: "id", dataType: "uuid" },
        { name: "amount", dataType: "numeric(12,2)" },
      ],
    },
  ]);
});

function matchingManifestAndCatalog() {
  const manifest = {
    modules: [
      { name: "Booking", schemas: ["booking"] },
      { name: "Client", schemas: ["client"] },
    ],
    tables: [{ name: "booking.bookings", columns: ["id", "client_id"], primaryKey: ["id"] }],
    foreignKeys: [
      {
        key: "booking.bookings(client_id)->client.clients(id)",
        source: "booking.bookings",
        columns: ["client_id"],
        target: "client.clients",
        targetColumns: ["id"],
        onUpdate: "NO ACTION",
        onDelete: "RESTRICT",
      },
    ],
    views: [{ name: "booking.v_booking", dependencies: ["booking.bookings"] }],
    readContracts: [
      {
        view: "booking.v_booking",
        owner: "Booking",
        consumers: ["Access"],
        columns: [{ name: "id", dataType: "uuid" }],
      },
    ],
    logicalIds: [{ source: "booking.bookings.client_id", indexed: true }],
  };
  const catalog = {
    serverMajor: 16,
    schemas: ["booking", "client"],
    tables: [
      {
        name: "booking.bookings",
        columns: [
          { name: "id", dataType: "uuid" },
          { name: "client_id", dataType: "uuid" },
        ],
        primaryKey: ["id"],
      },
    ],
    foreignKeys: structuredClone(manifest.foreignKeys),
    views: [
      {
        name: "booking.v_booking",
        dependencies: ["booking.bookings"],
        columns: [{ name: "id", dataType: "uuid" }],
      },
    ],
    indexedLogicalIds: ["booking.bookings.client_id"],
  };
  return { manifest, catalog };
}

test("compares an exact live catalog to manifest policy", () => {
  const { manifest, catalog } = matchingManifestAndCatalog();
  assert.deepEqual(comparePostgresCatalog(manifest, catalog), []);
});

test("reports deterministic missing, extra and drift errors", () => {
  const { manifest, catalog } = matchingManifestAndCatalog();
  catalog.schemas = ["booking", "audit"];
  catalog.tables[0].columns[1].name = "customer_id";
  catalog.foreignKeys[0].onDelete = "CASCADE";
  catalog.views.push({ name: "booking.v_extra", dependencies: [], columns: [] });
  catalog.views[0].columns[0].dataType = "text";
  catalog.indexedLogicalIds = [];

  assert.deepEqual(comparePostgresCatalog(manifest, catalog), [
    "foreignKeys: drift booking.bookings(client_id)->client.clients(id)",
    "logicalIds: missing valid index booking.bookings.client_id",
    "readContracts: drift booking.v_booking",
    "schemas: extra audit",
    "schemas: missing client",
    "tables: drift booking.bookings",
    "views: extra booking.v_extra",
  ]);
});

test("inspector uses deterministic pg_catalog queries and manifest parameters", async () => {
  const calls = [];
  const client = {
    async query(sql, parameters) {
      calls.push({ sql, parameters });
      if (sql.includes("postgres-catalog:version")) {
        return result([{ server_version_num: 160001 }]);
      }
      return result([]);
    },
  };
  const manifest = {
    modules: [{ schemas: ["client", "booking"] }],
    logicalIds: [{ source: "booking.bookings.client_id", indexed: true }],
  };

  const catalog = await inspectPostgresCatalog(client, manifest);

  assert.equal(catalog.serverMajor, 16);
  assert.equal(calls[1].sql, "SET search_path TO pg_catalog");
  assert.equal(calls[2].parameters, undefined);
  assert.match(calls[2].sql, /nspname !~ '\^pg_'/);
  assert.match(calls[3].sql, /relkind IN \('r', 'p'\)/);
  assert.match(calls[3].sql, /format_type\(a\.atttypid, a\.atttypmod\)/);
  assert.match(calls[5].sql, /unnest\(constraint_record\.conkey\) WITH ORDINALITY/);
  assert.match(calls[5].sql, /target_key\.ordinality = source_key\.ordinality/);
  assert.match(calls[8].sql, /pg_rewrite/);
  assert.match(calls[8].sql, /pg_depend/);
  assert.match(calls[9].sql, /index_record\.indisvalid/);
  assert.deepEqual(calls[9].parameters, [
    ["booking.bookings.client_id"],
    ["booking.bookings"],
    ["client_id"],
  ]);
});

test("wraps connection and catalog query errors without silent skip", async () => {
  await assert.rejects(
    inspectPostgresCatalog(
      { query: async () => Promise.reject(new Error("connection refused")) },
      { modules: [], logicalIds: [] },
    ),
    /PostgreSQL catalog read failed: connection refused/,
  );

  let call = 0;
  await assert.rejects(
    inspectPostgresCatalog(
      {
        async query() {
          call += 1;
          if (call === 1) return result([{ server_version_num: 160001 }]);
          if (call === 2) return result([]);
          throw new Error("catalog unavailable");
        },
      },
      { modules: [], logicalIds: [] },
    ),
    /PostgreSQL catalog read failed: catalog unavailable/,
  );
});

test("does not hide a server major mismatch inside a catalog read error", async () => {
  await assert.rejects(
    inspectPostgresCatalog(
      { query: async () => result([{ server_version_num: 170000 }]) },
      { modules: [], logicalIds: [] },
    ),
    /^Error: PostgreSQL 16 required, got server_version_num 170000$/,
  );
});
