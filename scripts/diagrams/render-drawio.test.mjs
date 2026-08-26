import test from "node:test";
import assert from "node:assert/strict";

import { loadRenderManifest } from "./install-drawio.mjs";
import { parseDrawioPages, validateRenderManifest } from "./render-drawio.mjs";

test("render manifest covers every draw.io source and page", () => {
  const manifest = loadRenderManifest();
  assert.deepEqual(validateRenderManifest(manifest), []);
  assert.equal(manifest.diagrams.length, 4);
  assert.equal(
    manifest.diagrams.reduce((sum, diagram) => sum + diagram.pages.length, 0),
    8,
  );
});

test("page names are read from draw.io XML", () => {
  const manifest = loadRenderManifest();
  const first = manifest.diagrams[0];
  const pages = parseDrawioPages(first.source);
  assert.deepEqual(
    pages,
    first.pages.map((page) => page.name),
  );
});

test("render manifest rejects an incorrect page name", () => {
  const manifest = structuredClone(loadRenderManifest());
  manifest.diagrams[0].pages[0].name = "wrong-page";
  assert.match(validateRenderManifest(manifest)[0], /ожидалось "wrong-page"/);
});
