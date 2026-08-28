import { pathToFileURL } from "node:url";

export const POSTGRES_BASELINE_MAJOR = 18;
export const POSTGRES_BASELINE_IMAGE = `postgres:${POSTGRES_BASELINE_MAJOR}`;

const integerText = /^\d+$/;

function parseUnsignedInteger(value) {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value >= 0 ? value : NaN;
  }

  if (typeof value !== "string" || !integerText.test(value)) return NaN;

  const numericValue = Number(value);
  return Number.isSafeInteger(numericValue) ? numericValue : NaN;
}

export function assertPostgresMajor(versionNum, expectedMajor = POSTGRES_BASELINE_MAJOR) {
  const numericVersion = parseUnsignedInteger(versionNum);
  const numericExpectedMajor = parseUnsignedInteger(expectedMajor);
  const major = Math.floor(numericVersion / 10_000);

  if (numericExpectedMajor < 1 || major !== numericExpectedMajor) {
    throw new Error(
      `PostgreSQL ${expectedMajor} required, got server_version_num ${String(versionNum)}`,
    );
  }

  return major;
}

export function runPostgresBaselineCli(argv = process.argv.slice(2)) {
  const [command, value, ...extra] = argv;

  if (extra.length === 0 && value === undefined && ["major", "--major"].includes(command)) {
    process.stdout.write(`${POSTGRES_BASELINE_MAJOR}\n`);
    return;
  }

  if (extra.length === 0 && value === undefined && ["image", "--image"].includes(command)) {
    process.stdout.write(`${POSTGRES_BASELINE_IMAGE}\n`);
    return;
  }

  if (extra.length === 0 && value !== undefined && ["assert", "--assert"].includes(command)) {
    process.stdout.write(`${assertPostgresMajor(value)}\n`);
    return;
  }

  throw new Error("Usage: postgres-baseline.mjs (major|image|assert SERVER_VERSION_NUM)");
}

const isDirectExecution =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectExecution) {
  try {
    runPostgresBaselineCli();
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
