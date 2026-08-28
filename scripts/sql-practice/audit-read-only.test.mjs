import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const auditSqlPath = fileURLToPath(new URL("./audit-read-only.sql", import.meta.url));
const auditWrapperPath = fileURLToPath(new URL("./audit-remote.sh", import.meta.url));
const baselinePath = fileURLToPath(new URL("../database/postgres-baseline.mjs", import.meta.url));
const ciWorkflowPath = fileURLToPath(new URL("../../.github/workflows/ci.yml", import.meta.url));

function writeExecutable(path, content) {
  writeFileSync(path, content, { mode: 0o700 });
  chmodSync(path, 0o700);
}

function runAuditWrapper({
  serverVersionNum = "180001",
  failBaseline = false,
  malformedSecondSnapshot = false,
} = {}) {
  const fixtureDir = mkdtempSync(join(tmpdir(), "parking-sql-audit-test-"));
  const binDir = join(fixtureDir, "bin");
  const keyPath = join(fixtureDir, "id_ed25519");
  const remoteLog = join(fixtureDir, "remote.log");
  const snapshotCountPath = join(fixtureDir, "snapshot-count");
  const fingerprint = `SHA256:${"A".repeat(43)}`;
  const containerId = "a".repeat(64);
  const imageId = `sha256:${"b".repeat(64)}`;

  try {
    writeFileSync(keyPath, "offline-test-key\n", { mode: 0o600 });
    chmodSync(keyPath, 0o600);
    mkdirSync(binDir);

    writeExecutable(
      join(binDir, "node"),
      `#!/usr/bin/env bash
set -Eeuo pipefail
if [[ \${AUDIT_TEST_BASELINE_FAILURE:-0} == 1 && \${1-} == *postgres-baseline.mjs ]]; then
  exit 23
fi
exec ${JSON.stringify(process.execPath)} "$@"
`,
    );
    writeExecutable(
      join(binDir, "ssh-keyscan"),
      `#!/usr/bin/env bash
set -Eeuo pipefail
printf '[audit.example]:2222 ssh-ed25519 AAAATESTKEY\\n'
printf 'ssh-keyscan\\n' >>"\${AUDIT_TEST_REMOTE_LOG}"
`,
    );
    writeExecutable(
      join(binDir, "ssh-keygen"),
      `#!/usr/bin/env bash
set -Eeuo pipefail
printf '256 ${fingerprint} audit.example (ED25519)\\n'
`,
    );
    writeExecutable(
      join(binDir, "ssh"),
      `#!/usr/bin/env bash
set -Eeuo pipefail
printf 'ssh %s\\n' "$*" >>"\${AUDIT_TEST_REMOTE_LOG}"
case " $* " in
  *" hostname ") printf 'audit-host\\n' ;;
  *" docker ps "*) printf '${containerId}\\n' ;;
  *" docker inspect "*) printf 'running,${imageId},${containerId},2026-08-28T00:00:00Z\\n' ;;
  *" docker exec "*)
    cat >/dev/null
    snapshot_count=0
    if [[ -f \${AUDIT_TEST_SNAPSHOT_COUNT_PATH} ]]; then
      snapshot_count=$(<"\${AUDIT_TEST_SNAPSHOT_COUNT_PATH}")
    fi
    snapshot_count=$((snapshot_count + 1))
    printf '%s\\n' "\${snapshot_count}" >"\${AUDIT_TEST_SNAPSHOT_COUNT_PATH}"
    if [[ \${AUDIT_TEST_SERVER_VERSION_NUM} == malformed || (\${AUDIT_TEST_MALFORMED_SECOND_SNAPSHOT} == 1 && \${snapshot_count} -eq 2) ]]; then
      printf 'malformed\\n'
      exit 0
    fi
    server_major=$((10#\${AUDIT_TEST_SERVER_VERSION_NUM} / 10000))
    printf 'postgres|audit_admin|on|on\\n'
    printf 'on\\non\\n%s.1\\n%s\\nEurope/Moscow\\nEurope/Moscow\\n' "\${server_major}" "\${AUDIT_TEST_SERVER_VERSION_NUM}"
    printf 'plpgsql|1.0\\nplpgsql|1.0|1.0\\n'
    printf 'parking_sql_practice|f\\nowner|parking_owner|f\\nstudent|parking_student|f\\n'
    ;;
  *) exit 64 ;;
esac
`,
    );

    const result = spawnSync("bash", [auditWrapperPath], {
      cwd: fileURLToPath(new URL("../..", import.meta.url)),
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH}`,
        PARKING_SQL_AUDIT_WRAPPER_CHILD: "1",
        AUDIT_TEST_BASELINE_FAILURE: failBaseline ? "1" : "0",
        AUDIT_TEST_REMOTE_LOG: remoteLog,
        AUDIT_TEST_SNAPSHOT_COUNT_PATH: snapshotCountPath,
        AUDIT_TEST_SERVER_VERSION_NUM: serverVersionNum,
        AUDIT_TEST_MALFORMED_SECOND_SNAPSHOT: malformedSecondSnapshot ? "1" : "0",
        PARKING_SQL_SSH_HOST: "audit.example",
        PARKING_SQL_SSH_PORT: "2222",
        PARKING_SQL_SSH_USER: "auditor",
        PARKING_SQL_SSH_KEY_PATH: keyPath,
        PARKING_SQL_EXPECTED_HOSTNAME: "audit-host",
        PARKING_SQL_SSH_HOST_KEY_ALGORITHM: "ssh-ed25519",
        PARKING_SQL_SSH_HOST_KEY_FINGERPRINT: fingerprint,
        PARKING_SQL_SSH_HOST_KEY_VERIFIED: "yes",
        PARKING_SQL_PG_CONTAINER: "postgres-audit",
        PARKING_SQL_PG_IMAGE_ID: imageId,
        PARKING_SQL_PG_ADMIN_USER: "audit_admin",
        PARKING_SQL_DATABASE: "parking_sql_practice",
        PARKING_SQL_OWNER_ROLE: "parking_owner",
        PARKING_SQL_STUDENT_ROLE: "parking_student",
      },
    });

    return {
      ...result,
      remoteCalls: existsSync(remoteLog) ? readFileSync(remoteLog, "utf8") : "",
    };
  } finally {
    rmSync(fixtureDir, { recursive: true, force: true });
  }
}

const allowedFunctions = new Set(["count", "current_database", "current_setting"]);

const functionLikeKeywords = new Set([
  "all",
  "any",
  "array",
  "as",
  "case",
  "distinct",
  "exists",
  "extract",
  "filter",
  "in",
  "over",
  "position",
  "substring",
  "trim",
]);

const forbiddenKeywords = [
  "alter",
  "analyze",
  "call",
  "checkpoint",
  "cluster",
  "comment",
  "copy",
  "create",
  "deallocate",
  "delete",
  "discard",
  "do",
  "drop",
  "execute",
  "grant",
  "insert",
  "listen",
  "lock",
  "merge",
  "notify",
  "prepare",
  "refresh",
  "reindex",
  "reset",
  "revoke",
  "set",
  "truncate",
  "update",
  "vacuum",
];

function scanSql(sql, { maskQuoted = false, preserveQuotedIdentifiers = false } = {}) {
  let output = "";
  let mode = "code";
  let dollarTag = "";

  for (let index = 0; index < sql.length; index += 1) {
    const char = sql[index];
    const next = sql[index + 1];

    if (mode === "line-comment") {
      if (char === "\n") {
        mode = "code";
        output += "\n";
      } else {
        output += " ";
      }
      continue;
    }

    if (mode === "block-comment") {
      if (char === "*" && next === "/") {
        output += "  ";
        index += 1;
        mode = "code";
      } else {
        output += char === "\n" ? "\n" : " ";
      }
      continue;
    }

    if (mode === "single-quote") {
      if (char === "'" && next === "'") {
        output += maskQuoted ? "  " : "''";
        index += 1;
      } else if (char === "'") {
        output += char;
        mode = "code";
      } else {
        output += maskQuoted && char !== "\n" ? " " : char;
      }
      continue;
    }

    if (mode === "double-quote") {
      if (char === '"' && next === '"') {
        output += maskQuoted && !preserveQuotedIdentifiers ? "  " : '""';
        index += 1;
      } else if (char === '"') {
        output += char;
        mode = "code";
      } else {
        output += maskQuoted && !preserveQuotedIdentifiers && char !== "\n" ? " " : char;
      }
      continue;
    }

    if (mode === "dollar-quote") {
      if (sql.startsWith(dollarTag, index)) {
        output += dollarTag;
        index += dollarTag.length - 1;
        mode = "code";
      } else {
        output += maskQuoted && char !== "\n" ? " " : char;
      }
      continue;
    }

    if (char === "-" && next === "-") {
      output += "  ";
      index += 1;
      mode = "line-comment";
    } else if (char === "/" && next === "*") {
      output += "  ";
      index += 1;
      mode = "block-comment";
    } else if (char === "'") {
      output += char;
      mode = "single-quote";
    } else if (char === '"') {
      output += char;
      mode = "double-quote";
    } else if (char === "$") {
      const tag = sql.slice(index).match(/^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/)?.[0];
      if (tag) {
        dollarTag = tag;
        output += tag;
        index += tag.length - 1;
        mode = "dollar-quote";
      } else {
        output += char;
      }
    } else {
      output += char;
    }
  }

  assert.equal(mode, "code", `unterminated SQL construct: ${mode}`);
  return output;
}

function splitStatements(sqlWithoutComments) {
  const statements = [];
  let start = 0;
  let mode = "code";
  let dollarTag = "";

  for (let index = 0; index < sqlWithoutComments.length; index += 1) {
    const char = sqlWithoutComments[index];
    const next = sqlWithoutComments[index + 1];

    if (mode === "single-quote") {
      if (char === "'" && next === "'") {
        index += 1;
      } else if (char === "'") {
        mode = "code";
      }
    } else if (mode === "double-quote") {
      if (char === '"' && next === '"') {
        index += 1;
      } else if (char === '"') {
        mode = "code";
      }
    } else if (mode === "dollar-quote") {
      if (sqlWithoutComments.startsWith(dollarTag, index)) {
        index += dollarTag.length - 1;
        mode = "code";
      }
    } else if (char === "'") {
      mode = "single-quote";
    } else if (char === '"') {
      mode = "double-quote";
    } else if (char === "$") {
      const tag = sqlWithoutComments.slice(index).match(/^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/)?.[0];
      if (tag) {
        dollarTag = tag;
        index += tag.length - 1;
        mode = "dollar-quote";
      }
    } else if (char === ";") {
      const statement = sqlWithoutComments.slice(start, index).trim();
      if (statement) statements.push(statement);
      start = index + 1;
    }
  }

  const trailing = sqlWithoutComments.slice(start).trim();
  if (trailing) statements.push(trailing);
  return statements;
}

function requirePattern(sql, pattern, description) {
  assert.match(sql, pattern, `missing required ${description}`);
}

function requireExecutablePattern(sourceSql, executableSql, pattern, description) {
  const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
  const matches = sourceSql.matchAll(new RegExp(pattern.source, flags));

  for (const match of matches) {
    if (/\S/.test(executableSql[match.index])) return;
  }

  assert.fail(`missing required ${description}`);
}

function validateAuditSql(sql) {
  assert.doesNotMatch(sql, /`/, "backquote shell execution is forbidden");
  assert.doesNotMatch(sql, /\$\(|\$\{/, "shell expansion is forbidden");
  assert.doesNotMatch(
    sql,
    /(?:^|[;&|]\s*)(?:ba|z|fi)?sh\s+-c\b/im,
    "shell command execution is forbidden",
  );

  const withoutComments = scanSql(sql);
  const executableSql = scanSql(sql, { maskQuoted: true });
  const functionSql = scanSql(sql, {
    maskQuoted: true,
    preserveQuotedIdentifiers: true,
  });
  const statements = splitStatements(withoutComments);

  assert.doesNotMatch(
    executableSql,
    /\\/,
    "psql meta-commands are forbidden anywhere in executable SQL",
  );

  assert.ok(statements.length >= 3, "audit SQL must contain a transaction body");
  assert.match(
    statements[0],
    /^begin\s+transaction\s+read\s+only$/i,
    "the first statement must be BEGIN TRANSACTION READ ONLY",
  );
  assert.match(
    statements.at(-1),
    /^rollback(?:\s+work)?$/i,
    "the final statement must be ROLLBACK",
  );
  assert.equal(
    statements.filter((statement) => /^begin\b/i.test(statement)).length,
    1,
    "exactly one BEGIN is allowed",
  );
  assert.equal(
    statements.filter((statement) => /^rollback\b/i.test(statement)).length,
    1,
    "exactly one ROLLBACK is allowed",
  );

  for (const statement of statements.slice(1, -1)) {
    assert.match(statement, /^(?:select|show)\b/i, "only SELECT and SHOW are allowed");
  }

  const forbiddenPattern = new RegExp(`\\b(?:${forbiddenKeywords.join("|")})\\b`, "i");
  assert.doesNotMatch(executableSql, forbiddenPattern, "write or control SQL is forbidden");
  assert.doesNotMatch(executableSql, /\btemp(?:orary)?\b/i, "temporary objects are forbidden");
  assert.doesNotMatch(executableSql, /\bselect\b[\s\S]*?\binto\b/i, "SELECT INTO is forbidden");
  assert.doesNotMatch(
    executableSql,
    /\bfor\s+(?:no\s+key\s+update|key\s+share|update|share)\b/i,
    "row-locking SELECT is forbidden",
  );

  assert.doesNotMatch(
    functionSql,
    /"(?:[^"]|"")+"\s*\(/,
    "quoted function calls are outside the allowlist",
  );

  for (const match of functionSql.matchAll(/\b([A-Za-z_][\w$]*(?:\.[A-Za-z_][\w$]*)*)\s*\(/g)) {
    const functionName = match[1].toLowerCase();
    assert.ok(
      allowedFunctions.has(functionName) || functionLikeKeywords.has(functionName),
      `function ${match[1]} is outside the allowlist`,
    );
  }

  for (const [pattern, description] of [
    [/^show\s+server_version$/i, "SHOW server_version"],
    [/^show\s+server_version_num$/i, "SHOW server_version_num"],
    [/^show\s+time\s*zone$/i, "SHOW TimeZone"],
  ]) {
    assert.ok(
      statements.some((statement) => pattern.test(statement)),
      `missing required ${description}`,
    );
  }

  requirePattern(executableSql, /\bcurrent_database\s*\(\s*\)/i, "current_database()");
  requirePattern(executableSql, /\bcurrent_user\b/i, "current_user");
  requireExecutablePattern(
    withoutComments,
    executableSql,
    /\bcurrent_setting\s*\(\s*'default_transaction_read_only'\s*\)/i,
    "session-level default_transaction_read_only check",
  );
  requireExecutablePattern(
    withoutComments,
    executableSql,
    /\bcurrent_setting\s*\(\s*'transaction_read_only'\s*\)/i,
    "transaction_read_only check",
  );

  for (const catalog of [
    "pg_timezone_names",
    "pg_extension",
    "pg_available_extensions",
    "pg_database",
    "pg_roles",
  ]) {
    requirePattern(
      executableSql,
      new RegExp(`\\bfrom\\s+(?:pg_catalog\\.)?${catalog}\\b`, "i"),
      `query of ${catalog}`,
    );
  }

  for (const [pattern, description] of [
    [
      /\bfrom\s+(?:pg_catalog\.)?pg_timezone_names\b[\s\S]*?\bwhere\s+name\s*=\s*'Europe\/Moscow'/i,
      "exact Europe/Moscow lookup",
    ],
    [
      /\bfrom\s+(?:pg_catalog\.)?pg_database\b[\s\S]*?\bwhere\s+datname\s*=\s*'parking_sql_practice'/i,
      "exact parking_sql_practice lookup",
    ],
    [
      /\bfrom\s+(?:pg_catalog\.)?pg_roles\b[\s\S]*?\bwhere\s+rolname\s*=\s*:'owner_role'/i,
      "exact owner_role lookup",
    ],
    [
      /\bfrom\s+(?:pg_catalog\.)?pg_roles\b[\s\S]*?\bwhere\s+rolname\s*=\s*:'student_role'/i,
      "exact student_role lookup",
    ],
  ]) {
    requireExecutablePattern(withoutComments, executableSql, pattern, description);
  }
}

const validFixture = String.raw`
-- Comments are allowed before the transaction.
BEGIN TRANSACTION READ ONLY;
SHOW server_version;
SHOW server_version_num;
SHOW TimeZone;
SELECT current_database(), current_user,
       current_setting('default_transaction_read_only'),
       current_setting('transaction_read_only');
SELECT name FROM pg_catalog.pg_timezone_names WHERE name = 'Europe/Moscow';
SELECT extname FROM pg_catalog.pg_extension;
SELECT name FROM pg_catalog.pg_available_extensions;
SELECT datname FROM pg_catalog.pg_database WHERE datname = 'parking_sql_practice';
SELECT rolname FROM pg_catalog.pg_roles WHERE rolname = :'owner_role';
SELECT rolname FROM pg_catalog.pg_roles WHERE rolname = :'student_role';
ROLLBACK;
-- Comments are allowed after the rollback.
`;

test("accepts a complete read-only audit fixture", () => {
  assert.doesNotThrow(() => validateAuditSql(validFixture));
});

test("accepts forbidden words inside comments and string literals", () => {
  const fixture = validFixture.replace(
    "SHOW server_version;",
    "-- CREATE TEMP TABLE hidden(id integer);\nSHOW server_version;\nSELECT 'DROP COPY FROM literal';",
  );
  assert.doesNotThrow(() => validateAuditSql(fixture));
});

test("accepts backslashes inside comments and quoted literals", () => {
  const fixture = validFixture.replace(
    "SHOW server_version;",
    () => String.raw`-- \copy is inert inside a comment
SHOW server_version;
SELECT E'path\\to\\file', '\set is inert', $$\watch is inert$$;`,
  );
  assert.doesNotThrow(() => validateAuditSql(fixture));
});

test("rejects every psql meta-command, including indentation", () => {
  for (const command of [
    String.raw`\! id`,
    String.raw`\g output.txt`,
    String.raw`\o output.txt`,
    String.raw`\w output.sql`,
    String.raw`\copy pg_roles to stdout`,
    String.raw`\connect postgres`,
    String.raw`\include payload.sql`,
    String.raw`\set name value`,
    String.raw`\i payload.sql`,
    String.raw`\ir payload.sql`,
    String.raw`\watch 1`,
    String.raw`\timing on`,
  ]) {
    const fixture = validFixture.replace(
      "SHOW server_version;",
      `\t${command}\nSHOW server_version;`,
    );
    assert.throws(() => validateAuditSql(fixture), /psql meta-commands/);
  }

  const inlineCommand = validFixture.replace(
    "SHOW server_version;",
    String.raw`SELECT 1 \g
SHOW server_version;`,
  );
  assert.throws(() => validateAuditSql(inlineCommand), /psql meta-commands/);
});

test("rejects shell and backquote constructions", () => {
  for (const payload of ["`id`", "$(id)", "${SHELL}", "; sh -c id"]) {
    assert.throws(() => validateAuditSql(`${validFixture}\n${payload}`), /shell|backquote/);
  }
});

test("rejects SQL before BEGIN and after ROLLBACK", () => {
  assert.throws(() => validateAuditSql(`SELECT 1;\n${validFixture}`), /first statement/);
  assert.throws(() => validateAuditSql(`${validFixture}\nSELECT 1;`), /final statement/);
});

test("rejects DDL, DML, COPY FROM, temporary objects, and row locks", () => {
  for (const statement of [
    "CREATE TABLE audit_probe(id integer)",
    "ALTER TABLE audit_probe ADD COLUMN note text",
    "DROP TABLE audit_probe",
    "INSERT INTO audit_probe VALUES (1)",
    "UPDATE audit_probe SET id = 2",
    "DELETE FROM audit_probe",
    "TRUNCATE audit_probe",
    "COPY audit_probe FROM STDIN",
    "COPY audit_probe TO STDOUT",
    "CREATE TEMPORARY TABLE audit_probe(id integer)",
    "SELECT 1 INTO TEMPORARY audit_probe",
    "SELECT * FROM pg_catalog.pg_roles FOR UPDATE",
    "SELECT * FROM pg_catalog.pg_roles FOR NO KEY UPDATE",
    "SELECT * FROM pg_catalog.pg_roles FOR SHARE",
    "SELECT * FROM pg_catalog.pg_roles FOR KEY SHARE",
  ]) {
    const fixture = validFixture.replace(
      "SHOW server_version;",
      `${statement};\nSHOW server_version;`,
    );
    assert.throws(() => validateAuditSql(fixture), /forbidden|only SELECT|temporary|row-locking/);
  }
});

test("rejects function definitions and calls outside the allowlist", () => {
  const definition = validFixture.replace(
    "SHOW server_version;",
    "CREATE FUNCTION unsafe() RETURNS integer LANGUAGE SQL AS $$ SELECT 1 $$;\nSHOW server_version;",
  );
  const call = validFixture.replace(
    "SHOW server_version;",
    "SHOW server_version;\nSELECT pg_sleep(1);",
  );
  const qualifiedAllowlistedName = validFixture.replace(
    "current_database()",
    "evil.current_database()",
  );
  const quotedCall = validFixture.replace(
    "SHOW server_version;",
    'SHOW server_version;\nSELECT "pg_sleep"(1);',
  );
  assert.throws(() => validateAuditSql(definition), /forbidden|only SELECT/);
  assert.throws(() => validateAuditSql(call), /outside the allowlist/);
  assert.throws(() => validateAuditSql(qualifiedAllowlistedName), /outside the allowlist/);
  assert.throws(() => validateAuditSql(quotedCall), /quoted function calls/);
});

test("does not accept required checks hidden in quoted decoys", () => {
  const showDecoy = validFixture.replace("SHOW server_version;", "SELECT 'SHOW server_version';");
  const settingDecoy = validFixture.replace(
    "current_setting('transaction_read_only')",
    "'current_setting(''transaction_read_only'')'",
  );
  const dollarDecoy = validFixture.replace(
    "SHOW server_version_num;",
    () => "SELECT $$SHOW server_version_num$$;",
  );

  assert.throws(() => validateAuditSql(showDecoy), /SHOW server_version/);
  assert.throws(() => validateAuditSql(settingDecoy), /transaction_read_only check/);
  assert.throws(() => validateAuditSql(dollarDecoy), /SHOW server_version_num/);
});

test("requires exact timezone, database, and psql role variables", () => {
  for (const [from, to] of [
    ["'Europe/Moscow'", "'UTC'"],
    ["'parking_sql_practice'", "'postgres'"],
    [":'owner_role'", ":'student_role'"],
    [":'student_role'", ":'unexpected_role'"],
  ]) {
    assert.throws(() => validateAuditSql(validFixture.replaceAll(from, to)), /missing required/);
  }
});

test("requires transaction guards and every catalog query", () => {
  const requiredFragments = [
    "BEGIN TRANSACTION READ ONLY;",
    "SHOW server_version;",
    "SHOW server_version_num;",
    "SHOW TimeZone;",
    "current_database()",
    "current_user",
    "current_setting('default_transaction_read_only')",
    "current_setting('transaction_read_only')",
    "FROM pg_catalog.pg_timezone_names",
    "FROM pg_catalog.pg_extension",
    "FROM pg_catalog.pg_available_extensions",
    "FROM pg_catalog.pg_database",
    "FROM pg_catalog.pg_roles",
  ];

  for (const fragment of requiredFragments) {
    const fixture = validFixture.replace(
      fragment,
      fragment.startsWith("BEGIN") ? "BEGIN;" : "NULL",
    );
    assert.throws(() => validateAuditSql(fixture));
  }
});

test(
  "repository audit SQL satisfies the static read-only policy",
  { skip: !existsSync(auditSqlPath) },
  () => {
    validateAuditSql(readFileSync(auditSqlPath, "utf8"));
  },
);

test(
  "container snapshot parser avoids the readonly container id name",
  { skip: !existsSync(auditWrapperPath) },
  () => {
    const wrapper = readFileSync(auditWrapperPath, "utf8");
    assert.match(wrapper, /local state image_id snapshot_container_id started_at extra/);
    assert.doesNotMatch(wrapper, /local state image_id container_id started_at extra/);
  },
);

test(
  "offline wrapper accepts only the configured PostgreSQL baseline major",
  { skip: Boolean(process.env.PARKING_SQL_AUDIT_WRAPPER_CHILD) },
  () => {
    const accepted = runAuditWrapper({ serverVersionNum: "180001" });
    assert.equal(accepted.status, 0, accepted.stderr || accepted.stdout);
    assert.match(accepted.stdout, /postgresql-policy: pass/);
    assert.match(accepted.stdout, /drift: pass/);

    for (const serverVersionNum of ["160015", "170006", "190001"]) {
      const rejected = runAuditWrapper({ serverVersionNum });
      assert.equal(rejected.status, 1, `unexpected status for ${serverVersionNum}`);
      assert.match(rejected.stdout, /postgresql-policy: fail/);
      assert.doesNotMatch(rejected.stdout, /drift: pass/);
    }
  },
);

test(
  "offline wrapper rejects malformed snapshots and baseline CLI failure",
  { skip: Boolean(process.env.PARKING_SQL_AUDIT_WRAPPER_CHILD) },
  () => {
    const malformed = runAuditWrapper({ serverVersionNum: "malformed" });
    assert.equal(malformed.status, 1);
    assert.match(malformed.stdout, /postgresql-policy: fail/);

    const malformedAfter = runAuditWrapper({ malformedSecondSnapshot: true });
    assert.equal(malformedAfter.status, 1);
    assert.match(malformedAfter.stdout, /postgresql-policy: pass/);
    assert.match(malformedAfter.stdout, /drift: fail/);

    const baselineFailure = runAuditWrapper({ failBaseline: true });
    assert.equal(baselineFailure.status, 1);
    assert.match(baselineFailure.stdout, /inputs: fail/);
    assert.equal(baselineFailure.remoteCalls, "", "baseline failure must precede remote commands");
  },
);

test("CI PostgreSQL image matches the baseline CLI projection", () => {
  const baseline = spawnSync(process.execPath, [baselinePath, "image"], { encoding: "utf8" });
  assert.equal(baseline.status, 0, baseline.stderr);
  const expectedImage = baseline.stdout.trim();
  assert.match(expectedImage, /^postgres:[1-9][0-9]*$/);

  const workflow = readFileSync(ciWorkflowPath, "utf8");
  const configuredImage = workflow.match(/^\s*image:\s*(postgres:[1-9][0-9]*)\s*$/m)?.[1];
  assert.equal(configuredImage, expectedImage);
});
