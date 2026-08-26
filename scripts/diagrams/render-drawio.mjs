#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { ensureDrawio, loadRenderManifest, repoRoot } from "./install-drawio.mjs";

const scriptPath = fileURLToPath(import.meta.url);
const excludedDirectories = new Set([".cache", ".git", "graphify-out", "node_modules"]);

function walkDrawio(directory, result = []) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory() && excludedDirectories.has(entry.name)) {
      continue;
    }
    const absolutePath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      walkDrawio(absolutePath, result);
    } else if (entry.name.endsWith(".drawio")) {
      result.push(path.relative(repoRoot, absolutePath));
    }
  }
  return result.sort();
}

export function parseDrawioPages(sourcePath) {
  const xml = fs.readFileSync(sourcePath, "utf8");
  return [...xml.matchAll(/<diagram\b[^>]*\bname="([^"]*)"/g)].map((match) => match[1]);
}

export function validateRenderManifest(manifest = loadRenderManifest()) {
  const errors = [];
  const listedSources = new Set();
  const outputs = new Set();

  for (const diagram of manifest.diagrams) {
    if (listedSources.has(diagram.source)) {
      errors.push(`Дублируется draw.io source: ${diagram.source}`);
      continue;
    }
    listedSources.add(diagram.source);

    const sourcePath = path.resolve(repoRoot, diagram.source);
    if (!fs.existsSync(sourcePath)) {
      errors.push(`Не найден draw.io source: ${diagram.source}`);
      continue;
    }

    const sourcePages = parseDrawioPages(sourcePath);
    if (sourcePages.length !== diagram.pages.length) {
      errors.push(
        `${diagram.source}: в source ${sourcePages.length} страниц, ` +
          `в manifest ${diagram.pages.length}`,
      );
    }

    for (const page of diagram.pages) {
      if (sourcePages[page.page - 1] !== page.name) {
        errors.push(
          `${diagram.source}: страница ${page.page} называется ` +
            `"${sourcePages[page.page - 1]}", ожидалось "${page.name}"`,
        );
      }
      if (outputs.has(page.output)) {
        errors.push(`Дублируется output: ${page.output}`);
      }
      outputs.add(page.output);

      const extension = path.extname(page.output).slice(1).toLowerCase();
      if (extension !== page.format && !(extension === "jpeg" && page.format === "jpg")) {
        errors.push(`${page.output}: расширение не соответствует format=${page.format}`);
      }
    }
  }

  for (const source of walkDrawio(repoRoot)) {
    if (!listedSources.has(source)) {
      errors.push(`draw.io source не внесен в manifest: ${source}`);
    }
  }

  return errors;
}

function outputRootFromArgs() {
  const inline = process.argv.find((arg) => arg.startsWith("--output-root="));
  if (inline) {
    return path.resolve(repoRoot, inline.slice("--output-root=".length));
  }
  const index = process.argv.indexOf("--output-root");
  if (index >= 0 && process.argv[index + 1]) {
    return path.resolve(repoRoot, process.argv[index + 1]);
  }
  return repoRoot;
}

function commandFor(renderer, args) {
  if (process.platform === "linux" && !process.env.DISPLAY) {
    return { command: "xvfb-run", args: ["-a", renderer, ...args] };
  }
  return { command: renderer, args };
}

function renderPage(renderer, diagram, page, outputRoot, cacheDir) {
  const sourcePath = path.join(repoRoot, diagram.source);
  const outputPath = path.join(outputRoot, page.output);
  const temporaryPath = path.join(
    path.dirname(outputPath),
    `.${path.basename(outputPath, path.extname(outputPath))}.rendering${path.extname(outputPath)}`,
  );
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.rmSync(temporaryPath, { force: true });

  const args = [
    "--no-sandbox",
    "--disable-update",
    "--disable-acceleration",
    "--export",
    "--page-index",
    String(page.page),
    "--format",
    page.format,
    "--scale",
    String(page.scale ?? 1),
    "--border",
    String(page.border ?? 0),
  ];
  if (page.quality) {
    args.push("--quality", String(page.quality));
  }
  if (page.transparent) {
    args.push("--transparent");
  }
  args.push("--output", temporaryPath, sourcePath);

  const command = commandFor(renderer, args);
  const result = spawnSync(command.command, command.args, {
    cwd: repoRoot,
    env: {
      ...process.env,
      DRAWIO_DISABLE_UPDATE: "true",
      XDG_CONFIG_HOME: path.join(cacheDir, "config"),
    },
    encoding: "utf8",
  });

  if (result.status !== 0 || !fs.existsSync(temporaryPath)) {
    fs.rmSync(temporaryPath, { force: true });
    throw new Error(
      `Не удалось отрендерить ${diagram.source}, страница ${page.page}: ` +
        `${result.stderr || result.stdout || `код ${result.status}`}`,
    );
  }
  fs.renameSync(temporaryPath, outputPath);
  console.log(`${diagram.source}#${page.page} -> ${path.relative(repoRoot, outputPath)}`);
}

export async function renderAll(manifest = loadRenderManifest()) {
  const errors = validateRenderManifest(manifest);
  if (errors.length > 0) {
    throw new Error(errors.join("\n"));
  }

  const outputRoot = outputRootFromArgs();
  const renderer = await ensureDrawio(manifest);
  const cacheDir = path.resolve(repoRoot, manifest.renderer.cacheDir);
  fs.mkdirSync(path.join(cacheDir, "config"), { recursive: true });

  for (const diagram of manifest.diagrams) {
    for (const page of diagram.pages) {
      renderPage(renderer, diagram, page, outputRoot, cacheDir);
    }
  }
}

async function main() {
  const manifest = loadRenderManifest();
  const errors = validateRenderManifest(manifest);
  if (errors.length > 0) {
    errors.forEach((error) => console.error(`- ${error}`));
    process.exitCode = 1;
    return;
  }
  console.log(
    `Draw.io manifest: ${manifest.diagrams.length} source, ` +
      `${manifest.diagrams.reduce((sum, item) => sum + item.pages.length, 0)} output.`,
  );

  if (process.argv.includes("--check")) {
    console.log("Все draw.io sources и страницы внесены в manifest.");
    return;
  }

  await renderAll(manifest);
}

if (process.argv[1] && path.resolve(process.argv[1]) === scriptPath) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
