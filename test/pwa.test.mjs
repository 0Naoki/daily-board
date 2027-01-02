// インストールと、つながらないときの表示（マニフェスト、アイコン、Service Worker）
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const file = (path) => readFileSync(new URL(`../site/${path}`, import.meta.url));
const read = (path) => file(path).toString("utf8");
const html = read("index.html");
const SCOPE = "https://example.github.io/daily-board/";
const PAGE = { url: SCOPE, mode: "navigate" };
const STYLE = { url: `${SCOPE}style.css`, mode: "no-cors", destination: "style" };
const DATA = { url: `${SCOPE}data.json`, mode: "cors" };
const FONTS = { url: "https://fonts.googleapis.com/css2", mode: "no-cors", destination: "style" };

/**
 * sw.js を代用品の上で動かす。`net.reply` が通信の応答（本文か `Response`）を決める。
 * `request` は応答の本文を返す。Service Worker が関わらない通信は `undefined`
 */
function worker(reply) {
  const net = { reply };
  const saves = new Map();
  const handlers = {};
  const get = async (request, options) => {
    const body = await net.reply(request.url, options);
    return body instanceof Response ? body : new Response(body);
  };
  const cache = {
    addAll: async (requests) => {
      const all = await Promise.all(requests.map(async (r) => [r.url, await get(r)]));
      for (const [url, response] of all) saves.set(url, response);
    },
  };
  const names = new Set();
  runInNewContext(read("sw.js"), {
    self: {
      registration: { scope: SCOPE },
      addEventListener: (type, handler) => (handlers[type] = handler),
    },
    caches: {
      open: async (name) => names.add(name) && cache,
      match: async (url) => saves.get(url)?.clone(),
    },
    fetch: get,
    setTimeout: (done) => setTimeout(done, 5),
    clearTimeout,
    AbortController,
    Request,
    Response,
    URL,
  });
  const fire = async (type, event = {}) => {
    const waits = [];
    let response;
    handlers[type]({
      ...event,
      waitUntil: (p) => waits.push(p),
      respondWith: (p) => (response = p),
    });
    const result = await response;
    await Promise.all(waits);
    return result;
  };
  const request = async (req, id = "a") => {
    const ids = req.mode === "navigate" ? { resultingClientId: id } : { clientId: id };
    const response = await fire("fetch", { request: req, ...ids });
    return response && (response.type === "error" ? "失敗" : response.text());
  };
  return { net, saves, names, install: () => fire("install"), request };
}

const down = async () => {
  throw new TypeError("Failed to fetch");
};

test("マニフェスト：インストールに要る項目とアイコンがそろい、CSP で許可されている", () => {
  const manifest = JSON.parse(read("manifest.webmanifest"));
  for (const key of ["id", "start_url", "scope"]) assert.equal(manifest[key], "./", key);
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.name, html.match(/<title>(.*)<\/title>/)[1]);
  assert.equal(manifest.description, html.match(/name="description" content="([^"]*)"/)[1]);
  assert.equal(manifest.theme_color, html.match(/name="theme-color"[^>]*content="([^"]*)"/)[1]);
  assert.ok(manifest.icons.some((icon) => icon.purpose === "maskable"));

  const apple = html.match(/rel="apple-touch-icon" href="([^"]*)"/)[1];
  for (const { src, sizes } of [...manifest.icons, { src: apple, sizes: "180x180" }]) {
    const png = file(src);
    assert.equal(png.toString("latin1", 1, 4), "PNG", src);
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, sizes, src);
  }
  assert.match(html, /rel="manifest" href="\.\/manifest\.webmanifest"/);
  assert.match(html, /manifest-src 'self'/);
  assert.match(html, /img-src 'self'/);
});

test("Service Worker：画面と、site/ にある JavaScript と CSS をすべて保存する", async () => {
  const sw = worker(async (url) => url);
  await sw.install();
  const files = readdirSync(new URL("../site/", import.meta.url), { recursive: true }).filter(
    (path) => /\.(m?js|css)$/.test(path) && path !== "sw.js",
  );
  const needed = ["./", ...files].map((path) => new URL(path, SCOPE).href);
  assert.deepEqual([...sw.saves.keys()].sort(), needed.sort());
  assert.deepEqual([...sw.names], ["daily-board:files"]);
});

test("Service Worker：つながるときは新しい画面を出して保存し直し、つながらないときに保存版を出す", async () => {
  const sw = worker(async () => "旧");
  await sw.install();
  sw.net.reply = async () => "新";
  assert.equal(await sw.request(PAGE), "新");
  sw.net.reply = down;
  assert.equal(await sw.request({ ...PAGE, url: `${SCOPE}?utm_source=x` }, "b"), "新");
  assert.equal(await sw.request(STYLE, "b"), "新");
});

test("Service Worker：一部を取得できないときは、前の保存版をそのまま残す", async () => {
  const sw = worker(async () => "旧");
  await sw.install();
  sw.net.reply = async (url) => (url.endsWith("sources.mjs") ? down() : "新");
  assert.equal(await sw.request(PAGE), "新");
  for (const [url, response] of sw.saves) assert.equal(await response.clone().text(), "旧", url);
});

test("Service Worker：応答がなければ保存版に切り替え、残りは待たない。data.json は次から通信する", async () => {
  const sw = worker(async () => "保存");
  await sw.install();
  let count = 0;
  sw.net.reply = (url, { cache, signal }) => {
    count++;
    assert.equal(cache, "no-cache"); // ブラウザのキャッシュが応じると、つながらないことに気づけない
    return new Promise((_, reject) =>
      signal.addEventListener("abort", () => reject(signal.reason)),
    );
  };
  assert.equal(await sw.request(PAGE), "保存");
  assert.equal(await sw.request(STYLE), "保存");
  assert.equal(await sw.request(FONTS), "失敗");
  assert.equal(await sw.request(DATA), "失敗");
  assert.equal(count, 1);
  assert.equal(await sw.request(DATA), undefined);
});

test("Service Worker：サーバーの障害でエラーが返るときも、保存版を出す", async () => {
  const sw = worker(async () => "保存");
  await sw.install();
  sw.net.reply = async () => new Response("障害", { status: 503 });
  assert.equal(await sw.request(PAGE), "保存");
  assert.equal(await sw.request(STYLE), "保存");
  assert.equal(await sw.request(DATA), "失敗");
});

test("Service Worker：ふだんは、data.json と外部への通信に関わらない", async () => {
  const sw = worker(async () => "新");
  await sw.install();
  await sw.request(PAGE);
  for (const req of [DATA, FONTS, { url: "https://www.jma.go.jp/bosai/quake/data/list.json" }]) {
    assert.equal(await sw.request(req), undefined, req.url);
  }
});
