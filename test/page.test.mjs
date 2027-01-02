// 画面の表示と、ファイルをまたぐ決まり。ブラウザは使わず、最小限の代用品の上で app.js を動かす
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mock, test } from "node:test";
import { CONFIG, SOURCES } from "../site/sources.mjs";
import { NOW, URLS, responses, useFixtures } from "./fixtures.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const html = read("site/index.html");

function fakeElement() {
  const classes = new Set();
  return {
    innerHTML: "",
    textContent: "",
    hidden: false,
    dataset: {},
    clientWidth: 360,
    classList: {
      contains: (c) => classes.has(c),
      remove: (c) => classes.delete(c),
      toggle: (c) => (classes.has(c) ? classes.delete(c) : classes.add(c)),
    },
    setAttribute() {},
  };
}

/** `data.json`（公開中のデータ）を作る。`at` は取得した時刻 */
async function saved(bodies, at) {
  useFixtures(bodies);
  return Object.fromEntries(
    await Promise.all(
      Object.entries(SOURCES).map(async ([id, { load }]) => [
        id,
        { at: new Date(at).toISOString(), value: await load(NOW) },
      ]),
    ),
  );
}

let count = 0;

/** ページを開き、読み込みが終わったときの各要素と、コンソールに出た内容を返す */
async function open(bodies, { loading = false } = {}) {
  useFixtures(bodies);
  mock.method(globalThis, "setInterval", () => 0);
  const logs = { error: [], warn: [] };
  for (const [level, list] of Object.entries(logs)) {
    mock.method(console, level, (...args) => list.push(args.map(String).join(" ")));
  }
  // index.html にある id だけを返す。片方だけ名前を変えると、ここで失敗する
  const elements = Object.fromEntries(
    [...html.matchAll(/\sid="([^"]+)"/g)].map(([, id]) => [id, fakeElement()]),
  );
  elements.main.classList.toggle("loading"); // index.html では、最初から付いている
  Object.assign(globalThis, {
    document: {
      getElementById: (id) => elements[id] ?? null,
      addEventListener() {},
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    ResizeObserver: class {
      observe() {}
    },
  });
  await import(`../site/app.js?${++count}`); // 毎回、最初から実行させる
  for (let i = 0; i < 20; i++) await new Promise((done) => setImmediate(done));
  assert.equal(elements.main.classList.contains("loading"), loading, "冒頭より下を隠しているか");
  return { elements, ...logs };
}

const NOTICES = ["forecast", "money", "quakes", "alerts"];
const includes = (elements, texts) => {
  for (const [id, text] of Object.entries(texts)) {
    const { innerHTML } = elements[id];
    assert.ok(innerHTML.includes(text), `${id} に「${text}」がない：${innerHTML}`);
  }
};

test("画面：エラーなく表示でき、外から来た文字列をタグとして扱わない", async () => {
  const attack = '<img src=x onerror="alert(1)">';
  const bodies = responses();
  bodies[URLS.alerts] = bodies[URLS.alerts].replace(
    "C の脆弱性",
    attack.replaceAll("<", "&lt;").replaceAll(">", "&gt;"),
  );
  bodies[URLS.quakes][0].anm = attack;
  bodies["./data.json"] = await saved(bodies, NOW);
  const { elements, error, warn } = await open(bodies);
  assert.deepEqual(error, []);
  assert.deepEqual(warn, []);
  assert.equal(elements.date.textContent, "12月30日 水曜日　07:30");
  includes(elements, {
    almanac: "元日まであと2日",
    say: "今日は晴れ",
    now: "4.2",
    week: "くもり<wbr>一時雨",
    sky: "降水確率",
    warnings: "レベル3大雨警報",
    money: "160.00",
    quakes: "5弱",
    alerts: "A &#38; B の脆弱性",
  });
  for (const [id, e] of Object.entries(elements)) assert.ok(!e.innerHTML.includes("<img"), id);
  assert.ok(!elements.almanac.innerHTML.includes("祝日を取得できていません"));
  for (const id of NOTICES) assert.equal(elements[`${id}-stale`].hidden, true, `${id}-stale`);
});

test("画面：祝日は、色だけでなく文字でも示す", async () => {
  const bodies = responses();
  bodies[URLS.holidays] = "2026/12/31,test\r\n";
  bodies["./data.json"] = await saved(bodies, NOW);
  const { elements } = await open(bodies);
  includes(elements, { week: "<span>12/31 木</span> 祝" });
  assert.ok(!elements.week.innerHTML.includes("<span>今日 水</span> 祝"));
});

test("画面：「以前の件数を表示」を押すと開き、もう一度押すと閉じる", async () => {
  const bodies = responses();
  bodies["./data.json"] = await saved(bodies, NOW);
  const {
    elements: { alerts, "alerts-more": button },
  } = await open(bodies);
  const state = () => [alerts.classList.contains("open"), button.textContent];
  assert.deepEqual(state(), [false, "以前の1件を表示"]);
  button.onclick();
  assert.deepEqual(state(), [true, "閉じる"]);
  button.onclick();
  assert.deepEqual(state(), [false, "以前の1件を表示"]);
});

test("画面：何も取得できないときは、「なし」と見せずに取得できていないと知らせる", async () => {
  const { elements, error } = await open({});
  assert.deepEqual(error, []);
  includes(elements, {
    almanac: "祝日を取得できていません",
    say: "予報を取得できていません",
    now: "最新の気温を確認できていません",
    warnings: "最新の警報・注意報を確認できていません",
    money: "取得できていません",
    "forecast-stale": "予報を取得できていません",
    "quakes-stale": "地震の情報を取得できていません",
    "alerts-stale": "注意喚起を取得できていません",
  });
  assert.equal(elements.quakes.innerHTML, "");
  assert.ok(!elements.warnings.innerHTML.includes("注意報なし"));
});

test("画面：予報が先に届いても、data.json の読み込みが終わるまでは冒頭だけを出す", async () => {
  const { elements } = await open(
    { ...responses(), "./data.json": new Promise(() => {}) },
    { loading: true },
  );
  includes(elements, { say: "今日は晴れ" });
});

test("画面：つながらないときは端末の保存版を出し、古いことを知らせる。つながれば保存し直す", async () => {
  const saves = new Map();
  globalThis.caches = {
    open: async (name) => ({
      match: async (key) => saves.get(`${name} ${key}`)?.clone(),
      put: async (key, res) => void saves.set(`${name} ${key}`, res),
    }),
  };
  try {
    await open({ "./data.json": await saved(responses(), "2026-12-29T01:30:00+09:00") });
    assert.deepEqual([...saves.keys()], ["daily-board:data ./data.json"]);

    const { elements, error, warn } = await open({});
    assert.deepEqual(error, []);
    assert.ok(warn.some((line) => line.startsWith("saved を取得できませんでした")));
    includes(elements, {
      week: "晴れ",
      money: "160.00",
      warnings: "最新の警報・注意報を確認できていません",
      "money-stale": "12/29 01:30 に取得した内容",
    });
  } finally {
    delete globalThis.caches;
  }
});

test("画面：降水確率は、図の範囲にかかる時間帯だけを示す", async () => {
  const bodies = responses();
  const data = await saved(bodies, NOW);
  data.forecast.value.popHours = ["30T00", "30T06", "30T12", "30T18"].map((t, i) => ({
    time: `2026-12-${t}:00:00+09:00`,
    pop: 10 + i,
  }));
  const {
    elements: { sky },
  } = await open({ "./data.json": data }); // 図は 6 時から 15 時まで
  for (const [pop, visible] of [
    [10, false],
    [11, true],
    [12, true],
    [13, false],
  ])
    assert.equal(sky.innerHTML.includes(`${pop}%`), visible, `${pop}%`);
});

test("画面：地震の一覧が指定した日数に足りないときは、確認できた範囲を示す", async () => {
  const bodies = responses();
  const text = async () =>
    (await open({ ...bodies, "./data.json": await saved(bodies, NOW) })).elements["quakes-sub"]
      .textContent;
  assert.equal(await text(), "過去7日間");
  bodies[URLS.quakes] = bodies[URLS.quakes].filter((q) => q.eid === "a");
  assert.equal(await text(), "過去7日間のうち、12/29 10:00 以降");
});

test("画面：古いデータしかないときは、内容を出したうえで、いつ取得したものかを知らせる", async () => {
  const { elements, error } = await open({
    "./data.json": await saved(responses(), "2026-12-29T01:30:00+09:00"),
  });
  assert.deepEqual(error, []);
  includes(elements, {
    week: "晴れ",
    warnings: "レベル3大雨警報",
    money: "160.00",
    quakes: "5弱",
    alerts: "A &#38; B の脆弱性",
  });
  includes(elements, { warnings: "最新の警報・注意報を確認できていません" });
  for (const id of NOTICES) {
    assert.equal(elements[`${id}-stale`].hidden, false, `${id}-stale`);
    includes(elements, { [`${id}-stale`]: "12/29 01:30 に取得した内容" });
  }
});

test("画面：為替・金利は、最新の値の日付から 14 日を過ぎた項目だけ、更新が止まっていると知らせる", async () => {
  const data = await saved(responses(), NOW);
  data.jgb.value.y10 = [
    ["2026-12-14", 2.6],
    ["2026-12-15", 2.65],
  ];
  data.jgb.value.y5 = [
    ["2026-12-15", 2],
    ["2026-12-16", 2.05],
  ];
  const { elements } = await open({ "./data.json": data });
  includes(elements, { money: "12/15時点。更新が止まっています" });
  assert.equal(elements.money.innerHTML.split("更新が止まっています").length - 1, 1);
});

test("設定：ブラウザから直接つなぐ相手が、index.html の Content-Security-Policy で許可されている", async () => {
  useFixtures();
  await Promise.all(
    Object.values(SOURCES)
      .filter((s) => s.live)
      .map((s) => s.load(NOW)),
  );
  const allowed = html.match(/connect-src ([^;]*)/)[1].split(" ");
  for (const {
    arguments: [url],
  } of fetch.mock.calls)
    assert.ok(allowed.includes(new URL(url).origin), url);
});

test("設定：Content-Security-Policy で止められる <style> と style 属性を使っていない", () => {
  assert.ok(!html.match(/style-src ([^;]*)/)[1].includes("unsafe-inline"));
  for (const [name, text] of [
    ["index.html", html.replace(/<!--[\s\S]*?-->/g, "")],
    ["app.js", read("site/app.js")],
  ])
    assert.doesNotMatch(text, /<style|\sstyle=/, name);
});

test("設定：取り直す間隔は、古いと知らせるまでの時間より短い", () => {
  for (const [id, hours] of Object.entries(CONFIG.staleHours)) {
    assert.ok(CONFIG.refetchMinutes < hours * 60, id);
  }
});

test("設定：更新時刻は、前日の 19 時から当日の朝 7 時までの間（日本時間）", () => {
  const hours = [
    ...read(".github/workflows/pages.yml").matchAll(/cron: "\d+ (\d+) \* \* [^"]+"/g),
  ].map(([, utc]) => (Number(utc) + 9) % 24);
  assert.ok(hours.length);
  for (const hour of hours) assert.ok(hour >= 19 || hour < 7, `日本時間 ${hour} 時台`);
});
