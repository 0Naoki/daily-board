// つながらないときも開けるよう、画面のファイルを保存する Service Worker。
// data.json の保存と読み出しは app.js が行う。気象庁への通信には関わらない

/** 画面のファイルの保存先。キャッシュは同じドメインのほかのページと共用なので、名前で区別する */
const CACHE = "daily-board:files";

/** 保存するファイル。画面のファイルを増やしたら、ここにも足す */
const FILES = ["./", "./style.css", "./app.js", "./sources.mjs"].map(
  (path) => new URL(path, self.registration.scope).href,
);

/** 応答をこの時間（ミリ秒）待っても届かなければ、保存版を使う */
const WAIT = 3000;

/** 保存版で開いた画面の ID。残りの読み込みでも待たされないよう、`data.json` を読むまで覚えておく */
const offline = new Set();

/** 全ファイルを保存し直す。新旧が混ざらないよう、1 つでも取得できなければ前の保存版を残す */
async function save() {
  const cache = await caches.open(CACHE);
  await cache.addAll(FILES.map((url) => new Request(url, { cache: "no-cache" })));
}

/** 通信を優先し、つながらないとき、サーバーの障害のとき、応答が遅いときは保存版を返す */
async function load(request, url, id) {
  const saved = await caches.match(url, { cacheName: CACHE });
  if (!saved) return fetch(request);
  if (offline.has(id)) return saved;

  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), WAIT);
  try {
    // ブラウザのキャッシュで済ませると、つながらないことに気づけないので、必ずサーバーに確かめる
    const response = await fetch(request, { cache: "no-cache", signal: stop.signal });
    if (response.status >= 500) throw new Error(`HTTP ${response.status}`);
    return response;
  } catch {
    if (id) offline.add(id); // ID を返さないブラウザもある
    return saved;
  } finally {
    clearTimeout(timer);
  }
}

self.addEventListener("install", (event) => event.waitUntil(save()));

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const opening = request.mode === "navigate";
  const id = opening ? event.resultingClientId : event.clientId;
  const { origin, pathname } = new URL(request.url);
  const url = origin + pathname;

  if (FILES.includes(url)) {
    const response = load(request, url, id);
    event.respondWith(response);
    if (opening) {
      // 保存できなくても、表示には影響させない
      event.waitUntil(response.then((r) => r.ok && !offline.has(id) && save()).catch(() => {}));
    }
  } else if (url === new URL("./data.json", self.registration.scope).href) {
    // 保存版で開いた直後は、待たずに失敗させて app.js の保存版を使わせる。次からは通信する
    if (offline.delete(id)) event.respondWith(Response.error());
  } else if (offline.has(id) && request.destination === "style") {
    // Google Fonts の応答を待つ間、画面が空白になるのを防ぐ
    event.respondWith(Response.error());
  }
});
