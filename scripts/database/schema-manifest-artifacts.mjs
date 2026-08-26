const MODULAR_INTEGRITY_MATRIX_PATH = "docs/architecture/database/modular-integrity-matrix.md";

export const DERIVED_ARTIFACTS = Object.freeze({
  "modular-integrity-matrix": MODULAR_INTEGRITY_MATRIX_PATH,
});

function compareCodePoints(left, right) {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function sortedBy(items, key) {
  return [...items].sort((left, right) => compareCodePoints(key(left), key(right)));
}

function escapeCell(value) {
  return String(value)
    .replaceAll("\\", "\\\\")
    .replaceAll("|", "\\|")
    .replaceAll("\r\n", "<br>")
    .replaceAll("\r", "<br>")
    .replaceAll("\n", "<br>");
}

function foreignKeyKey(foreignKey) {
  return `${foreignKey.source}(${foreignKey.columns.join(",")})->${foreignKey.target}(${foreignKey.targetColumns.join(",")})`;
}

function moduleRows(manifest) {
  return sortedBy(manifest.modules, (module) => module.id).flatMap((module) =>
    sortedBy(module.schemas, (schema) => schema).map((schema) => [module.id, module.name, schema]),
  );
}

function overrideRows(manifest) {
  return sortedBy(
    manifest.tableOwnerOverrides,
    (override) => `${override.table}\u0000${override.owner}`,
  ).map((override) => [override.table, override.owner, override.rationale]);
}

function crossContextRows(manifest) {
  const foreignKeys = new Map(
    manifest.foreignKeys.map((foreignKey) => [foreignKeyKey(foreignKey), foreignKey]),
  );

  return sortedBy(manifest.crossContextFks, (crossContextFk) => crossContextFk.foreignKey).map(
    (crossContextFk) => {
      const foreignKey = foreignKeys.get(crossContextFk.foreignKey);
      return [
        crossContextFk.foreignKey,
        foreignKey?.source ?? "",
        foreignKey?.target ?? "",
        crossContextFk.lifecycle,
        crossContextFk.rationale,
      ];
    },
  );
}

function readContractRows(manifest) {
  return sortedBy(manifest.readContracts, (contract) => contract.view).map((contract) => [
    contract.view,
    contract.owner,
    sortedBy(contract.consumers, (consumer) => consumer).join(", "),
    contract.columns.map((column) => `${column.name}: ${column.dataType}`).join("<br>"),
  ]);
}

function derivedArtifactRows(manifest) {
  return sortedBy(
    manifest.derivedArtifacts,
    (artifact) => `${artifact.path}\u0000${artifact.generator}`,
  ).map((artifact) => [artifact.path, artifact.generator]);
}

function tableSection(title, header, rows) {
  const body = rows.length > 0 ? rows : [["-", ...header.slice(1).map(() => "-")]];
  const escapedRows = [header, ...body].map((cells) => cells.map(escapeCell));
  const widths = header.map((_, index) =>
    Math.max(3, ...escapedRows.map((cells) => cells[index].length)),
  );
  const formatRow = (cells) =>
    `| ${cells.map((cell, index) => cell.padEnd(widths[index])).join(" | ")} |`;

  return [
    `## ${title}`,
    "",
    formatRow(escapedRows[0]),
    formatRow(widths.map((width) => "-".repeat(width))),
    ...escapedRows.slice(1).map(formatRow),
  ];
}

export function renderModularIntegrityMatrix(manifest) {
  const lines = [
    "# Матрица модульной целостности",
    "",
    "<!-- GENERATED FILE. DO NOT EDIT. Source: sql/database/schema-manifest.json -->",
    "",
    "Этот файл сгенерирован из schema manifest. Ручные изменения будут перезаписаны.",
    "",
    ...tableSection("Модули и схемы", ["Module ID", "Module", "Schema"], moduleRows(manifest)),
    "",
    ...tableSection(
      "Исключения владения таблицами",
      ["Table", "Owner", "Rationale"],
      overrideRows(manifest),
    ),
    "",
    ...tableSection(
      "Межконтекстные внешние ключи",
      ["Key", "Source", "Target", "Lifecycle", "Rationale"],
      crossContextRows(manifest),
    ),
    "",
    ...tableSection(
      "Read-контракты",
      ["View", "Owner", "Consumers", "Columns"],
      readContractRows(manifest),
    ),
    "",
    ...tableSection("Производные артефакты", ["Path", "Generator"], derivedArtifactRows(manifest)),
  ];

  return `${lines.join("\n").trimEnd()}\n`;
}

export function validateDerivedArtifactPath(artifactPath, generator) {
  const errors = [];
  const expectedPath = DERIVED_ARTIFACTS[generator];

  if (!expectedPath) {
    errors.push(`derivedArtifacts: неподдерживаемый generator ${generator}`);
    return errors;
  }

  if (artifactPath !== expectedPath) {
    errors.push(`derivedArtifacts: generator ${generator} разрешен только для ${expectedPath}`);
  }

  return errors;
}

export function buildDerivedArtifacts(manifest) {
  return sortedBy(
    manifest.derivedArtifacts,
    (artifact) => `${artifact.path}\u0000${artifact.generator}`,
  ).map((artifact) => {
    const errors = validateDerivedArtifactPath(artifact.path, artifact.generator);
    if (errors.length > 0) {
      throw new Error(errors.join("\n"));
    }

    return {
      path: artifact.path,
      content: renderModularIntegrityMatrix(manifest),
    };
  });
}
