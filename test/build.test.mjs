// 公開用ファイルの作成と、前回の値の引き継ぎ
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, mock, test } from "node:test";
import { fileURLToPath } from "node:url";
import { SOURCES } from "../site/sources.mjs";
import { NOW, URLS, responses, useFixtures } from "./fixtures.mjs";

// 手元の _site/ を書き換えないよう、一時フォルダで作る
const root = fileURLToPath(new URL("..", import.meta.url));
const home = process.cwd();
const dir = mkdtempSync(join(tmpdir(), "daily-board-"));
cpSync(join(root, "site"), join(dir, "site"), { recursive: true });
process.chdir(dir);
after(() => {
  process.chdir(home);
  rmSync(dir, { recursive: true, force: true });
});

const SITE_URL = "https://example.github.io/board/";
const PREVIOUS = "https://example.github.io/board/data.json";
let count = 0;
async function build(bodies, env = {}) {
  rmSync("_site", { recursive: true, force: true });
  useFixtures(bodies);
  const log = mock.method(console, "log", () => {});
  Object.assign(process.env, { SITE_URL, FRESH: "", ...env });
  await import(`../scripts/build.mjs?${++count}`); // 毎回、最初から実行させる
  return {
    data: JSON.parse(readFileSync("_site/data.json", "utf8")),
    log: log.mock.calls.map((c) => c.arguments[0]),
  };
}

test("初回の公開：すべてのデータと画面のファイルがそろう", async () => {
  const { data } = await build(responses());
  assert.deepEqual(Object.keys(data).sort(), Object.keys(SOURCES).sort());
  for (const file of [
    "index.html",
    "style.css",
    "app.js",
    "sources.mjs",
    "sw.js",
    "manifest.webmanifest",
  ]) {
    assert.ok(existsSync(`_site/${file}`), file);
  }
});

test("一部の取得に失敗したら、その分だけ前回の値を残す", async () => {
  const previous = {
    fx: { at: "2026-12-29T00:00:00.000Z", value: "前回" },
    jgb: { at: "2026-12-29T00:00:00.000Z", value: "前回" },
  };
  const { data, log } = await build({ ...responses(), [URLS.fx]: 503, [PREVIOUS]: previous });
  assert.deepEqual(data.fx, previous.fx);
  assert.equal(data.jgb.at, NOW.toISOString());
  assert.ok(log.some((line) => line.startsWith("::warning::fx ")));
});

test("公開中のデータを読めないときは公開しない。fresh を選べば作り直せる", async () => {
  await assert.rejects(build({ ...responses(), [PREVIOUS]: 503 }), /公開を中止しました/);
  assert.equal(existsSync("_site"), false);
  const { data } = await build({ ...responses(), [PREVIOUS]: 503 }, { FRESH: "true" });
  assert.equal(data.fx.at, NOW.toISOString());
});

test("すべての取得に失敗したら公開しない", async () => {
  await assert.rejects(
    build(Object.fromEntries(Object.values(URLS).map((url) => [url, 503]))),
    /すべての取得に失敗/,
  );
  assert.equal(existsSync("_site"), false);
});
