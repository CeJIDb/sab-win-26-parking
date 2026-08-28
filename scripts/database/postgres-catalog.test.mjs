import assert from "node:assert/strict";
import test from "node:test";

import {
  PG_ACTIONS,
  comparePostgresCatalog,
  inspectPostgresCatalog,
  normalizePostgresCatalog,
} from "./postgres-catalog.mjs";

const result = (rows) => ({ rows });

function baseResultSets(overrides = {}) {
  return {
    version: result([{ server_version_num: 180004 }]),
    extensions: result([
      { extension_name: "plpgsql", extension_version: "1.0", schema_name: "pg_catalog" },
    ]),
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
    constraints: result([]),
    generatedColumns: result([]),
    indexes: result([]),
    enumTypes: result([]),
    userFunctions: result([]),
    ...overrides,
  };
}

test("exports PostgreSQL action codes", () => {
  assert.deepEqual(PG_ACTIONS, {
    a: "NO ACTION",
    r: "RESTRICT",
    c: "CASCADE",
    n: "SET NULL",
    d: "SET DEFAULT",
  });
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
    serverMajor: 18,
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
        return result([{ server_version_num: 180001 }]);
      }
      return result([]);
    },
  };
  const manifest = {
    modules: [{ schemas: ["client", "booking"] }],
    logicalIds: [{ source: "booking.bookings.client_id", indexed: true }],
  };

  const catalog = await inspectPostgresCatalog(client, manifest);

  assert.equal(catalog.serverMajor, 18);
  assert.equal(calls[1].sql, "SET search_path TO pg_catalog");
  assert.match(calls[2].sql, /pg_extension/);
  assert.equal(calls[3].parameters, undefined);
  assert.match(calls[3].sql, /nspname !~ '\^pg_'/);
  assert.match(calls[4].sql, /relkind IN \('r', 'p'\)/);
  assert.match(calls[4].sql, /format_type\(a\.atttypid, a\.atttypmod\)/);
  assert.match(calls[6].sql, /unnest\(constraint_record\.conkey\) WITH ORDINALITY/);
  assert.match(calls[6].sql, /target_key\.ordinality = source_key\.ordinality/);
  assert.match(calls[9].sql, /pg_rewrite/);
  assert.match(calls[9].sql, /pg_depend/);
  assert.match(calls[10].sql, /index_record\.indisvalid/);
  assert.deepEqual(calls[10].parameters, [
    ["booking.bookings.client_id"],
    ["booking.bookings"],
    ["client_id"],
  ]);
  assert.match(calls[11].sql, /constraint_record\.conenforced/);
  assert.match(calls[12].sql, /a\.attgenerated <> ''/);
  assert.match(calls[13].sql, /index_record\.indisready/);
  assert.match(calls[14].sql, /pg_enum/);
  assert.match(calls[15].sql, /pg_get_function_identity_arguments/);
  for (const call of calls.slice(11)) assert.deepEqual(call.parameters, [["booking", "client"]]);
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
          if (call === 1) return result([{ server_version_num: 180001 }]);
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
    /^Error: PostgreSQL 18 required, got server_version_num 170000$/,
  );
});

test("normalizes PostgreSQL 18 compatibility catalog facts", () => {
  const catalog = normalizePostgresCatalog(
    baseResultSets({
      constraints: result([
        {
          schema_name: "booking",
          relation_name: "bookings",
          constraint_name: "bookings_status_check",
          constraint_type: "c",
          is_validated: true,
          is_enforced: "t",
          definition: "CHECK (status IS NOT NULL)",
        },
      ]),
      generatedColumns: result([
        {
          schema_name: "booking",
          relation_name: "bookings",
          column_name: "computed_total",
          generation_kind: "s",
          generation_expression: "price * quantity",
        },
      ]),
      indexes: result([
        {
          schema_name: "booking",
          relation_name: "bookings",
          index_name: "bookings_client_idx",
          is_valid: "t",
          is_ready: true,
          is_primary: false,
          is_unique: false,
          expressions: null,
          predicate: "deleted_at IS NULL",
        },
      ]),
      views: result([
        {
          schema_name: "booking",
          relation_name: "v_booking",
          relation_kind: "v",
          view_definition: "SELECT id FROM booking.bookings",
        },
      ]),
      enumTypes: result([
        { schema_name: "booking", type_name: "booking_status", enum_label: "paid", sort_order: 2 },
        { schema_name: "booking", type_name: "booking_status", enum_label: "new", sort_order: 1 },
      ]),
      userFunctions: result([
        {
          schema_name: "booking",
          function_name: "calculate_total",
          function_kind: "f",
          identity_arguments: "uuid",
          security_definer: false,
          configuration: ["search_path=pg_catalog, booking"],
        },
      ]),
    }),
  );

  assert.deepEqual(catalog.compatibility.constraints[0], {
    name: "booking.bookings.bookings_status_check",
    type: "c",
    validated: true,
    enforced: true,
    definition: "CHECK (status IS NOT NULL)",
  });
  assert.equal(catalog.compatibility.generatedColumns[0].kind, "s");
  assert.equal(catalog.compatibility.indexes[0].predicate, "deleted_at IS NULL");
  assert.deepEqual(catalog.compatibility.views[0], {
    name: "booking.v_booking",
    kind: "v",
    definition: "SELECT id FROM booking.bookings",
  });
  assert.deepEqual(catalog.compatibility.enumTypes, [
    { name: "booking.booking_status", labels: ["new", "paid"] },
  ]);
  assert.equal(catalog.compatibility.extensions[0].name, "plpgsql");
  assert.equal(catalog.compatibility.userFunctions[0].name, "booking.calculate_total(uuid)");
});

test("fails closed on PostgreSQL 18 compatibility violations without extending manifest v2", () => {
  const { manifest, catalog } = matchingManifestAndCatalog();
  assert.equal(manifest.formatVersion, undefined);
  catalog.compatibility = {
    constraints: [{ name: "booking.bookings.c1", validated: false, enforced: false }],
    generatedColumns: [{ name: "booking.bookings.total", kind: "" }],
    indexes: [{ name: "booking.bookings.bad_idx", valid: false, ready: false }],
    views: [{ name: "booking.v_booking", kind: "v", definition: null }],
    enumTypes: [{ name: "booking.status", labels: ["new", "new"] }],
    extensions: [{ name: "postgis" }],
    userFunctions: [{ name: "booking.unsafe()" }],
  };

  assert.deepEqual(comparePostgresCatalog(manifest, catalog), [
    "compatibility: ambiguous generated column booking.bookings.total",
    "compatibility: constraint not enforced booking.bookings.c1",
    "compatibility: constraint not validated booking.bookings.c1",
    "compatibility: index not ready booking.bookings.bad_idx",
    "compatibility: invalid enum booking.status",
    "compatibility: invalid index booking.bookings.bad_idx",
    "compatibility: unexpected extension postgis",
    "compatibility: unexpected user function booking.unsafe()",
    "compatibility: unreadable view booking.v_booking",
  ]);
});
