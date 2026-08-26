#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const scriptPath = fileURLToPath(import.meta.url);
export const repoRoot = path.resolve(path.dirname(scriptPath), "../..");
export const renderManifestPath = path.join(
  repoRoot,
  "scripts/diagrams/drawio-render-manifest.json",
);

export function loadRenderManifest() {
  return JSON.parse(fs.readFileSync(renderManifestPath, "utf8"));
}

function platformKey() {
  const arch = process.arch === "x64" ? "x64" : process.arch;
  return `${process.platform}-${arch}`;
}

async function fileSha256(filePath) {
  const hash = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(filePath)) {
    hash.update(chunk);
  }
  return hash.digest("hex");
}

function download(url, targetPath) {
  return new Promise((resolve, reject) => {
    const request = https.get(
      url,
      { headers: { "User-Agent": "sab-win-26-parking-drawio-installer" } },
      (response) => {
        if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
          response.resume();
          download(response.headers.location, targetPath).then(resolve, reject);
          return;
        }

        if (response.statusCode !== 200) {
          response.resume();
          reject(new Error(`HTTP ${response.statusCode} при загрузке ${url}`));
          return;
        }

        const output = fs.createWriteStream(targetPath, { flags: "wx" });
        response.pipe(output);
        output.on("finish", () => output.close(resolve));
        output.on("error", reject);
      },
    );
    request.on("error", reject);
  });
}

function rendererFromOverride() {
  if (!process.env.DRAWIO_BIN) {
    return null;
  }
  const renderer = path.resolve(process.env.DRAWIO_BIN);
  fs.accessSync(renderer, fs.constants.X_OK);
  return renderer;
}

export async function ensureDrawio(manifest = loadRenderManifest()) {
  const override = rendererFromOverride();
  if (override) {
    return override;
  }

  const asset = manifest.renderer.platforms[platformKey()];
  if (!asset) {
    throw new Error(
      `Нет автоматической установки draw.io для ${platformKey()}. ` +
        "Укажите исполняемый файл в DRAWIO_BIN.",
    );
  }

  const versionDir = path.resolve(
    repoRoot,
    manifest.renderer.cacheDir,
    manifest.renderer.version,
    platformKey(),
  );
  const appImagePath = path.join(versionDir, asset.fileName);
  const appDir = path.join(versionDir, "app");
  const appRunPath = path.join(appDir, "AppRun");
  fs.mkdirSync(versionDir, { recursive: true });

  if (!fs.existsSync(appImagePath)) {
    const partialPath = `${appImagePath}.partial`;
    fs.rmSync(partialPath, { force: true });
    console.log(`Загрузка draw.io Desktop ${manifest.renderer.version}...`);
    try {
      await download(asset.url, partialPath);
      const actualHash = await fileSha256(partialPath);
      if (actualHash !== asset.sha256) {
        throw new Error(
          `SHA-256 draw.io не совпал: ожидался ${asset.sha256}, получен ${actualHash}`,
        );
      }
      fs.chmodSync(partialPath, 0o755);
      fs.renameSync(partialPath, appImagePath);
    } catch (error) {
      fs.rmSync(partialPath, { force: true });
      throw error;
    }
  } else {
    const actualHash = await fileSha256(appImagePath);
    if (actualHash !== asset.sha256) {
      throw new Error(`Поврежден кеш draw.io: ожидался ${asset.sha256}, получен ${actualHash}`);
    }
  }

  if (!fs.existsSync(appRunPath)) {
    const extractedPath = path.join(versionDir, "squashfs-root");
    fs.rmSync(extractedPath, { recursive: true, force: true });
    fs.rmSync(appDir, { recursive: true, force: true });
    console.log("Распаковка draw.io Desktop в репозиторный кеш...");
    const result = spawnSync(appImagePath, ["--appimage-extract"], {
      cwd: versionDir,
      encoding: "utf8",
    });
    if (result.status !== 0 || !fs.existsSync(extractedPath)) {
      throw new Error(
        `Не удалось распаковать draw.io (код ${result.status}): ` +
          `${result.stderr || result.stdout || "нет вывода"}`,
      );
    }
    fs.renameSync(extractedPath, appDir);
  }

  fs.accessSync(appRunPath, fs.constants.X_OK);
  return appRunPath;
}

async function main() {
  const renderer = await ensureDrawio();
  console.log(`draw.io готов: ${path.relative(repoRoot, renderer)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === scriptPath) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
