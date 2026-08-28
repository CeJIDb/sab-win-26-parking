import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";

const scriptPath = fileURLToPath(new URL("./play-sound.sh", import.meta.url));
const tempDirectories = [];
const socketServers = [];

afterEach(async () => {
  await Promise.all(
    socketServers.splice(0).map(
      (server) =>
        new Promise((resolve) => {
          server.close(resolve);
        }),
    ),
  );
  await Promise.all(
    tempDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function createSocket(socketPath) {
  await mkdir(path.dirname(socketPath), { recursive: true });
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(socketPath, resolve);
  });
  socketServers.push(server);
}

async function createFixture() {
  const directory = await mkdtemp(path.join(os.tmpdir(), "play-sound-test-"));
  tempDirectories.push(directory);

  const binaryDirectory = path.join(directory, "bin");
  const runtimeDirectory = path.join(directory, "runtime");
  const wslgSocket = path.join(directory, "wslg", "PulseServer");
  const runtimeSocket = path.join(runtimeDirectory, "pulse", "native");
  const logPath = path.join(directory, "paplay.log");
  await mkdir(binaryDirectory, { recursive: true });
  await createSocket(wslgSocket);
  await createSocket(runtimeSocket);

  const fakePaplay = path.join(binaryDirectory, "paplay");
  await writeFile(
    fakePaplay,
    `#!/usr/bin/env bash
printf '%s\\n' "\${PULSE_SERVER:-<unset>}" >>"$SOUND_TEST_LOG"
[ "\${PULSE_SERVER:-}" = "$SOUND_EXPECT_SERVER" ]
`,
    { mode: 0o755 },
  );

  return { binaryDirectory, logPath, runtimeDirectory, wslgSocket };
}

function runHook(fixture, extraEnvironment = {}) {
  const expectedServer = `unix:${fixture.wslgSocket}`;
  return spawnSync("/usr/bin/bash", [scriptPath, "stop"], {
    encoding: "utf8",
    env: {
      PATH: `${fixture.binaryDirectory}:/usr/bin:/bin`,
      XDG_RUNTIME_DIR: fixture.runtimeDirectory,
      CODEX_WSLG_PULSE_SOCKET: fixture.wslgSocket,
      CODEX_WSLG_RUNTIME_PULSE_SOCKET: path.join(fixture.runtimeDirectory, "missing-wslg-native"),
      SOUND_EXPECT_SERVER: expectedServer,
      SOUND_TEST_LOG: fixture.logPath,
      ...extraEnvironment,
    },
  });
}

test("prefers the WSLg socket over a stale per-user socket after restart", async () => {
  const fixture = await createFixture();

  const result = runHook(fixture);

  assert.equal(result.status, 0, result.stderr);
  assert.equal(await readFile(fixture.logPath, "utf8"), `unix:${fixture.wslgSocket}\n`);
});

test("recovers from a stale PULSE_SERVER by using WSLg", async () => {
  const fixture = await createFixture();

  const result = runHook(fixture, { PULSE_SERVER: "unix:/stale/pulse/native" });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    await readFile(fixture.logPath, "utf8"),
    `unix:/stale/pulse/native\nunix:${fixture.wslgSocket}\n`,
  );
});
