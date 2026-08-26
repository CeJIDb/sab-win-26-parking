import assert from "node:assert/strict";
import test from "node:test";

import {
  DERIVED_ARTIFACTS,
  buildDerivedArtifacts,
  renderModularIntegrityMatrix,
  validateDerivedArtifactPath,
} from "./schema-manifest-artifacts.mjs";

const matrixPath = "docs/architecture/database/modular-integrity-matrix.md";

const fixture = {
  formatVersion: 2,
  modules: [
    { id: "zeta", name: "Zeta", schemas: ["zeta_two", "zeta_one"] },
    { id: "alpha", name: "Alpha | Core", schemas: ["alpha"] },
  ],
  tables: [],
  foreignKeys: [
    {
      source: "zeta.orders",
      columns: ["account_id"],
      target: "alpha.accounts",
      targetColumns: ["id"],
      onUpdate: "NO ACTION",
      onDelete: "RESTRICT",
    },
  ],
  tableOwnerOverrides: [
    {
      table: "zeta.audit",
      owner: "alpha",
      rationale: "Temporary | shared\nownership",
    },
  ],
  crossContextFks: [
    {
      foreignKey: "zeta.orders(account_id)->alpha.accounts(id)",
      lifecycle: "target-owned",
      rationale: "Account lifecycle",
    },
  ],
  readContracts: [
    {
      view: "zeta.account_summary",
      owner: "zeta",
      consumers: ["zeta", "alpha"],
      columns: [
        { name: "account_id", dataType: "uuid" },
        { name: "display|name", dataType: "character varying" },
      ],
    },
  ],
  derivedArtifacts: [{ path: matrixPath, generator: "modular-integrity-matrix" }],
};

function reversedManifest(manifest) {
  const result = structuredClone(manifest);
  for (const key of [
    "modules",
    "foreignKeys",
    "tableOwnerOverrides",
    "crossContextFks",
    "readContracts",
    "derivedArtifacts",
  ]) {
    result[key].reverse();
  }
  result.modules.forEach((module) => module.schemas.reverse());
  result.readContracts.forEach((contract) => contract.consumers.reverse());
  return result;
}

test("exports the supported derived artifact allowlist", () => {
  assert.deepEqual(DERIVED_ARTIFACTS, {
    "modular-integrity-matrix": matrixPath,
  });
  assert.equal(Object.isFrozen(DERIVED_ARTIFACTS), true);
});

test("renders deterministically when unordered manifest arrays are permuted", () => {
  const original = structuredClone(fixture);
  original.modules.push({ id: "beta", name: "Beta", schemas: ["beta"] });
  original.tableOwnerOverrides.push({
    table: "alpha.archive",
    owner: "beta",
    rationale: "Archive owner",
  });
  original.readContracts.push({
    view: "alpha.accounts_view",
    owner: "alpha",
    consumers: ["beta"],
    columns: [{ name: "id", dataType: "uuid" }],
  });

  assert.equal(
    renderModularIntegrityMatrix(original),
    renderModularIntegrityMatrix(reversedManifest(original)),
  );
});

test("preserves read-contract column order and escapes Markdown cells", () => {
  const markdown = renderModularIntegrityMatrix(structuredClone(fixture));

  assert.ok(markdown.includes("Alpha \\| Core"));
  assert.ok(markdown.includes("Temporary \\| shared<br>ownership"));
  assert.ok(markdown.includes("account_id: uuid<br>display\\|name: character varying"));
  assert.ok(markdown.indexOf("account_id: uuid") < markdown.indexOf("display\\|name"));
  assert.match(markdown, /\| alpha, zeta \|/);
});

test("validates the generator and exact allowlisted path", () => {
  assert.deepEqual(validateDerivedArtifactPath(matrixPath, "modular-integrity-matrix"), []);
  assert.deepEqual(
    validateDerivedArtifactPath("../modular-integrity-matrix.md", "modular-integrity-matrix"),
    [`derivedArtifacts: generator modular-integrity-matrix разрешен только для ${matrixPath}`],
  );
  assert.deepEqual(validateDerivedArtifactPath(matrixPath, "unknown"), [
    "derivedArtifacts: неподдерживаемый generator unknown",
  ]);
});

test("builds declared artifacts and rejects path traversal", () => {
  const artifacts = buildDerivedArtifacts(structuredClone(fixture));
  assert.deepEqual(artifacts, [
    { path: matrixPath, content: renderModularIntegrityMatrix(fixture) },
  ]);

  const invalid = structuredClone(fixture);
  invalid.derivedArtifacts[0].path = "docs/architecture/database/../secrets.md";
  assert.throws(() => buildDerivedArtifacts(invalid), /разрешен только для/);
});

test("renders exactly one final newline", () => {
  const markdown = renderModularIntegrityMatrix(structuredClone(fixture));
  assert.match(markdown, /[^\n]\n$/);
  assert.doesNotMatch(markdown, /\n\n$/);
});
