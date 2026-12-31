// 取得したデータの整形
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONFIG, SOURCES } from "../site/sources.mjs";
import { NOW, URLS, responses, useFixtures } from "./fixtures.mjs";

const load = (id, changes = {}, ...rest) => {
  useFixtures({ ...responses(), ...changes });
  return SOURCES[id].load(NOW, ...rest);
};

test("気温：気温のある最新の観測を使い、欠けた値は 0 にしない", async () => {
  assert.deepEqual(await load("now"), {
    time: "2026-12-30T07:20:00+09:00",
    temp: 4.2,
    humidity: null,
    wind: 1.5,
    windDir: "北",
  });
});

test("予報：これからの降水確率の最大値を使い、欠けている日は決めない", async () => {
  const { days, hours, popHours } = await load("forecast");
  assert.deepEqual(days, [
    { date: "2026-12-30", label: "晴れ", pop: 30, min: null, max: 11 },
    { date: "2026-12-31", label: "くもり一時雨", pop: null, min: 2, max: 11 },
  ]);
  assert.deepEqual(
    hours.map((h) => [h.temp, h.label]),
    [
      [3, "晴れ"],
      [6, "晴れ"],
      [10, null],
    ],
  );
  assert.deepEqual(
    popHours.map((p) => p.pop),
    [10, 30, 20],
  );
});

test("予報：3 時間ごとの予報が取れなくても、日ごとの予報は出す", async () => {
  const { days, hours } = await load("forecast", { [URLS.fine]: 503 });
  assert.equal(days.length, 2);
  assert.deepEqual(hours, []);
});

test("予報：設定した区域や地点が見つからないときは、別の場所の予報を出さずに失敗させる", async () => {
  for (const [key, choice] of [
    ["area", "130010 東京地方"],
    ["tempStation", "44132 東京"],
  ]) {
    useFixtures();
    CONFIG[key] = "999999";
    await assert.rejects(
      SOURCES.forecast.load(NOW),
      (e) => e.message.includes(`${key}（999999）`) && e.message.includes(choice),
    );
  }
});

test("警報：対象の区域だけを強い順に並べ、解除されたものは除く", async () => {
  assert.deepEqual(await load("warnings"), [
    { name: "レベル3大雨警報", level: 2 },
    { name: "雷注意報", level: 1 },
  ]);
});

test("警報：区域が見つからないときと更新が止まったときは、「発表なし」にせず失敗させる", async () => {
  await assert.rejects(load("warnings", { [URLS.warnings]: [] }), /区域が見つかりません/);
  const [report] = responses()[URLS.warnings];
  await assert.rejects(
    load("warnings", {
      [URLS.warnings]: [{ ...report, reportDatetime: "2026-12-01T00:00:00+09:00" }],
    }),
    /止まっています/,
  );
});

test("地震：基準の震度以上を新しい順に載せ、続報はまとめる", async () => {
  const { items, total, covered } = await load("quakes");
  assert.deepEqual(
    items.map((q) => [q.place, q.mag, q.intensity]),
    [
      ["茨城県沖", "4.8", "5弱"],
      ["宮城県沖", "4.0", "3"],
    ],
  );
  assert.equal(total, 2);
  assert.equal(covered, true);
});

test("為替・金利：古い順に並べ、欠けた日は除く", async () => {
  assert.deepEqual(await load("fx"), {
    usd: [
      ["2026-12-28", 159],
      ["2026-12-29", 160],
    ],
    eur: [
      ["2026-12-28", 159 / 0.8],
      ["2026-12-29", 160 / 0.8],
    ],
  });
  assert.deepEqual(await load("jgb"), {
    y5: [
      ["2026-11-30", 2],
      ["2026-12-25", 2.05],
    ],
    y10: [
      ["2026-11-30", 2.5],
      ["2026-12-25", 2.6],
      ["2026-12-28", 2.65],
    ],
  });
  assert.deepEqual(await load("ust"), {
    y2: [
      ["2026-12-24", 3.45],
      ["2026-12-28", 3.5],
    ],
    y10: [
      ["2026-12-24", 4.1],
      ["2026-12-28", 4.2],
    ],
  });
});

test("金利：どちらかの年限が 2 日分に満たなければ失敗させる（前の営業日と比べられないため）", async () => {
  await assert.rejects(load("jgb", { [URLS.jgbPast]: "" }), /足りません/); // 5 年だけが 1 日分になる
  await assert.rejects(
    load("ust", { [URLS.ust]: 'Date,"2 Yr","10 Yr"\n12/28/2026,3.50,4.20\n12/24/2026,,4.10\n' }),
    /足りません/,
  );
});

test("注意喚起：対象外の記事と http 以外のリンクを除き、前回の分と合わせて上限まで残す", async () => {
  const old = (n) => ({
    title: `注意喚起: 過去${n}`,
    link: `https://www.jpcert.or.jp/old${n}`,
    time: `2026-11-${n}T00:00:00.000Z`,
  });
  const updated = {
    title: "注意喚起: C の脆弱性 (公開)",
    link: "https://www.jpcert.or.jp/at/2026/at260040.html",
    time: "2026-12-01T00:00:00.000Z",
  };
  const items = await load("alerts", {}, [
    updated,
    ...Array.from({ length: 12 }, (_, i) => old(10 + i)),
  ]);
  assert.equal(items.length, CONFIG.alertsMax);
  assert.deepEqual(
    items.slice(0, 3).map((i) => i.title),
    ["注意喚起: A & B の脆弱性 (公開)", "注意喚起: C の脆弱性 (更新)", "注意喚起: 過去21"],
  );
});

test("祝日：今日以降だけを返し、1 件もなければ失敗させる", async () => {
  assert.deepEqual(await load("holidays"), [
    ["2027-01-01", "元日"],
    ["2027-01-11", "成人の日"],
  ]);
  await assert.rejects(
    load("holidays", { [URLS.holidays]: "2026/11/23,past\r\n" }),
    /見つかりません/,
  );
});
