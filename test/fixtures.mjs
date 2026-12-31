// テスト用の応答。取得元には接続せず、時刻も 2026-12-30 7:30（日本時間）に固定する
import { mock } from "node:test";
import { CONFIG } from "../site/sources.mjs";

export const NOW = new Date("2026-12-30T07:30:00+09:00");
const JMA = "https://www.jma.go.jp/bosai";
const MOF = "https://www.mof.go.jp/jgbs/reference/interest_rate";

const NAMES = { 130010: "東京地方", 44132: "東京" };
const area = (code, values) => ({ area: { code, name: NAMES[code] }, ...values });
const day = (d) => `2026-12-${d}T00:00:00+09:00`;
const week = ["30", "31"].map(day);

export const URLS = {
  latest: `${JMA}/amedas/data/latest_time.txt`,
  amedas: `${JMA}/amedas/data/point/44132/20261230_06.json`,
  forecast: `${JMA}/forecast/data/forecast/130000.json`,
  fine: `${JMA}/jmatile/data/wdist/VPFD/130010.json`,
  warnings: `${JMA}/warning/data/r8/130000.json`,
  quakes: `${JMA}/quake/data/list.json`,
  fx: "https://api.frankfurter.dev/v1/2026-11-15..?base=USD&symbols=JPY,EUR",
  jgb: `${MOF}/jgbcm.csv`,
  jgbPast: `${MOF}/data/jgbcm_all.csv`,
  ust: "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/2026/all?type=daily_treasury_yield_curve&field_tdr_date_value=2026&page&_format=csv",
  alerts: "https://www.jpcert.or.jp/rss/jpcert.rdf",
  holidays: "https://www8.cao.go.jp/chosei/shukujitsu/syukujitsu.csv",
};

export const responses = () => ({
  [URLS.latest]: "2026-12-30T07:30:00+09:00\n",
  [URLS.amedas]: {
    20261230072000: { temp: [4.2, 0], humidity: [null, 5], wind: [1.5, 0], windDirection: [16, 0] },
    20261230073000: { temp: [null, 5], humidity: [50, 0], wind: [2, 0], windDirection: [16, 0] },
  },
  [URLS.forecast]: [
    {
      timeSeries: [
        { timeDefines: week, areas: [area("130010", { weatherCodes: ["100", "202"] })] },
        {
          // 0〜6 時は終わっているので数えない。31 日は一部が欠けている
          timeDefines: ["30T00", "30T06", "30T12", "31T00", "31T06"].map(
            (t) => `2026-12-${t}:00:00+09:00`,
          ),
          areas: [area("130010", { pops: ["90", "10", "30", "20", ""] })],
        },
        {
          timeDefines: [day("31"), "2026-12-31T09:00:00+09:00"],
          areas: [area("44132", { temps: ["2", "11"] })],
        },
      ],
    },
    {
      timeSeries: [
        {
          timeDefines: week,
          areas: [area("130010", { weatherCodes: ["100", "202"], pops: ["", ""] })],
        },
        {
          timeDefines: week,
          areas: [area("44132", { tempsMin: ["", "3"], tempsMax: ["", "12"] })],
        },
      ],
    },
  ],
  [URLS.fine]: {
    areaTimeSeries: {
      timeDefines: ["06", "09", "12"].map((h) => ({ dateTime: `2026-12-30T${h}:00:00+09:00` })),
      weather: ["晴れ", "晴れ", "くもり"],
    },
    pointTimeSeries: {
      timeDefines: ["06", "09", "12", "15"].map((h) => ({
        dateTime: `2026-12-30T${h}:00:00+09:00`,
      })),
      temperature: ["3", "6", "", "10"],
      maxTemperature: ["", "11", "11", "11"],
      minTemperature: ["", "", "", ""],
    },
  },
  [URLS.warnings]: [
    {
      reportDatetime: "2026-12-30T04:00:00+09:00",
      warning: {
        class10Items: [
          {
            areaCode: "130010",
            kinds: [
              { code: "14", status: "発表" },
              { code: "03", status: "継続" },
              { code: "15", status: "解除" },
            ],
          },
          { areaCode: "130020", kinds: [{ code: "16", status: "発表" }] },
        ],
      },
    },
  ],
  [URLS.quakes]: [
    {
      eid: "a",
      ctt: "20261229100500",
      at: "2026-12-29T10:00:00+09:00",
      anm: "茨城県沖",
      mag: "4.8",
      maxi: "",
    },
    {
      eid: "a",
      ctt: "20261229100200",
      at: "2026-12-29T10:00:00+09:00",
      anm: "",
      mag: "",
      maxi: "5-",
    },
    {
      eid: "b",
      ctt: "20261228100000",
      at: "2026-12-28T10:00:00+09:00",
      anm: "千葉県北西部",
      mag: "3.1",
      maxi: "2",
    },
    {
      eid: "c",
      ctt: "20261227100000",
      at: "2026-12-27T10:00:00+09:00",
      anm: "宮城県沖",
      mag: "4.0",
      maxi: "3",
    },
    {
      eid: "d",
      ctt: "20261210100000",
      at: "2026-12-10T10:00:00+09:00",
      anm: "期間外",
      mag: "6.0",
      maxi: "5+",
    },
  ],
  [URLS.fx]: {
    rates: { "2026-12-29": { JPY: 160, EUR: 0.8 }, "2026-12-28": { JPY: 159, EUR: 0.8 } },
  },
  [URLS.jgb]:
    "header\r\nR8.12.25,1,1,1,1,2.05,1,1,1,1,2.6,1\r\nR8.12.28,1,1,1,1,-,1,1,1,1,2.65,1\r\n",
  [URLS.jgbPast]: "S49.9.24,10,9,8,8,8,8,8,8,8,-,-\r\nR8.11.30,1,1,1,1,2.0,1,1,1,1,2.5,1\r\n",
  [URLS.ust]: 'Date,"1 Mo","2 Yr","10 Yr"\n12/28/2026,4,3.50,4.20\n12/24/2026,4,3.45,4.10\n',
  [URLS.alerts]: `<rdf:RDF><channel><title>JPCERT/CC</title></channel>${[
    [
      "注意喚起: A &amp; B の脆弱性 (公開)",
      "https://www.jpcert.or.jp/at/2026/at260042.html",
      "2026-12-28T10:00:00+09:00",
    ],
    [
      "注意喚起: C の脆弱性 (更新)",
      "https://www.jpcert.or.jp/at/2026/at260040.html",
      "2026-12-10T10:00:00+09:00",
    ],
    [
      "Weekly Report: 対象外",
      "https://www.jpcert.or.jp/wr/2026/wr1.html",
      "2026-12-29T10:00:00+09:00",
    ],
    ["注意喚起: 開けないリンク", "javascript:alert(1)", "2026-12-29T10:00:00+09:00"],
  ]
    .map(
      ([title, link, date]) =>
        `<item rdf:about="x"><title>${title}</title><link>${link}</link><dc:date>${date}</dc:date></item>`,
    )
    .join("")}</rdf:RDF>`,
  // 実物と同じ Shift_JIS のバイト列。名前は「元日」と「成人の日」
  [URLS.holidays]: Buffer.from(
    "date,name\r\n2026/11/23,past\r\n2027/1/1,\x8c\xb3\x93\xfa\r\n2027/1/11,\x90\xac\x90\x6c\x82\xcc\x93\xfa\r\n",
    "latin1",
  ),
});

/** 地域や件数の設定を変えてもテストが失敗しないよう、テスト中だけこの設定にする */
const SETTINGS = {
  place: "東京",
  lat: 35.69,
  lon: 139.75,
  office: "130000",
  area: "130010",
  tempStation: "44132",
  amedas: "44132",
  quakeMin: 3,
  quakeDays: 7,
  quakesMax: 5,
  alertsMax: 10,
  alertsNewDays: 7,
};

class FixedDate extends Date {
  constructor(...args) {
    super(...(args.length ? args : [NOW]));
  }
  static now() {
    return NOW.getTime();
  }
}

/** 設定・fetch・時刻・待ち時間を差し替え、やり直しは待たずに進める。`bodies` にない URL には 404、値が数値ならその HTTP ステータスを返す */
export function useFixtures(bodies = responses()) {
  mock.reset();
  Object.assign(CONFIG, SETTINGS);
  globalThis.Date = FixedDate;
  mock.method(globalThis, "setTimeout", (done) => queueMicrotask(done));
  mock.method(globalThis, "fetch", async (url) => {
    const body = (await bodies[url]) ?? 404;
    if (typeof body === "number") return new Response("", { status: body });
    return new Response(
      typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body),
    );
  });
}
