// データの取得と整形。GitHub Actions（Node.js）とブラウザの両方から読み込む。
// どの取得元も、無料・登録不要・API キー不要。

/** ページの設定。地域、載せる範囲、古いと知らせるまでの時間などを決める */
export const CONFIG = {
  /** 画面に出す地名 */
  place: "東京",
  /** 緯度。日の出・日の入りの計算に使う */
  lat: 35.69,
  /** 経度。日の出・日の入りの計算に使う */
  lon: 139.75,
  /** 予報区（都道府県）のコード */
  office: "130000",
  /** 一次細分区域（東京地方）のコード。警報・注意報もこの区域で見る */
  area: "130010",
  /** 予報気温の地点のコード */
  tempStation: "44132",
  /** 現在の気温などを測るアメダス地点のコード */
  amedas: "44132",
  /** 地震は最大震度がこの値以上のものだけ載せる */
  quakeMin: 3,
  /** 何日前までの地震を載せるか */
  quakeDays: 7,
  /** 地震を何件まで載せるか。超えた分は件数だけ示す */
  quakesMax: 5,
  /** 脆弱性の注意喚起を何件まで載せるか */
  alertsMax: 10,
  /** 何日前までの注意喚起を「新着」とするか */
  alertsNewDays: 7,
  /** 別のタブやアプリから戻ったとき、前回の取得から何分たっていれば取り直すか。`staleHours` のどれよりも短くする */
  refetchMinutes: 60,
  /** 気温・予報・警報・地震を、何時間たったら「古い」と知らせるか */
  staleHours: { now: 6, forecast: 4, warnings: 2, quakes: 3 },
};

const JMA = "https://www.jma.go.jp/bosai";

/** URL の中身を文字列で返す。失敗したら 1 回だけやり直す */
async function get(url, charset = "utf-8") {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return new TextDecoder(charset).decode(await res.arrayBuffer());
    } catch (e) {
      if (i >= 2) throw new Error(`${url}: ${e.message}`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

const getJson = async (url) => JSON.parse(await get(url));

/** 数値にする。欠けている値を 0 と取り違えないよう、数値として読めないものは `null` にする */
const num = (v) => {
  const s = String(v ?? "").trim();
  return s === "" || !Number.isFinite(Number(s)) ? null : Number(s);
};

// ---- 日付（閲覧する場所に関係なく日本時間で扱う。ymd は "2026-12-30" の形） ----
/** 日本時間の `2026-12-30T07:30:00.000Z` の形にする（末尾の Z は残るが、時刻は日本時間） */
export const jst = (d) => new Date(d.getTime() + 9 * 3600_000).toISOString();

/** 日本時間での日付（ymd） */
export const ymdOf = (d) => jst(d).slice(0, 10);

/** ymd の `n` 日後。負の数なら前 */
export const addDays = (ymd, n) =>
  new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

/** 年月日を ymd にする。月と日は文字列で渡す。1 桁なら 0 を補う */
const toYmd = (y, m, d) => `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;

/** `{ ymd: 値 }` を古い順の `[ymd, 値]` の並びにする */
const byDate = (o) => Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1));

// ---- 天気 ----
/** 天気コードと言葉の対応表。画面のアイコンも、この言葉から選ぶ */
const TELOPS = {
  100: "晴れ",
  101: "晴れ時々くもり",
  102: "晴れ一時雨",
  103: "晴れ時々雨",
  104: "晴れ一時雪",
  105: "晴れ時々雪",
  106: "晴れ一時雨か雪",
  107: "晴れ時々雨か雪",
  108: "晴れ一時雨か雷雨",
  110: "晴れのち時々くもり",
  111: "晴れのちくもり",
  112: "晴れのち一時雨",
  113: "晴れのち時々雨",
  114: "晴れのち雨",
  115: "晴れのち一時雪",
  116: "晴れのち時々雪",
  117: "晴れのち雪",
  118: "晴れのち雨か雪",
  119: "晴れのち雨か雷雨",
  120: "晴れ朝夕一時雨",
  121: "晴れ朝の内一時雨",
  122: "晴れ夕方一時雨",
  123: "晴れ山沿い雷雨",
  124: "晴れ山沿い雪",
  125: "晴れ午後は雷雨",
  126: "晴れ昼頃から雨",
  127: "晴れ夕方から雨",
  128: "晴れ夜は雨",
  130: "朝の内霧のち晴れ",
  131: "晴れ明け方霧",
  132: "晴れ朝夕くもり",
  140: "晴れ時々雨で雷",
  160: "晴れ一時雪か雨",
  170: "晴れ時々雪か雨",
  181: "晴れのち雪か雨",
  200: "くもり",
  201: "くもり時々晴れ",
  202: "くもり一時雨",
  203: "くもり時々雨",
  204: "くもり一時雪",
  205: "くもり時々雪",
  206: "くもり一時雨か雪",
  207: "くもり時々雨か雪",
  208: "くもり一時雨か雷雨",
  209: "霧",
  210: "くもりのち時々晴れ",
  211: "くもりのち晴れ",
  212: "くもりのち一時雨",
  213: "くもりのち時々雨",
  214: "くもりのち雨",
  215: "くもりのち一時雪",
  216: "くもりのち時々雪",
  217: "くもりのち雪",
  218: "くもりのち雨か雪",
  219: "くもりのち雨か雷雨",
  220: "くもり朝夕一時雨",
  221: "くもり朝の内一時雨",
  222: "くもり夕方一時雨",
  223: "くもり日中時々晴れ",
  224: "くもり昼頃から雨",
  225: "くもり夕方から雨",
  226: "くもり夜は雨",
  228: "くもり昼頃から雪",
  229: "くもり夕方から雪",
  230: "くもり夜は雪",
  231: "くもり海上海岸は霧か霧雨",
  240: "くもり時々雨で雷",
  250: "くもり時々雪で雷",
  260: "くもり一時雪か雨",
  270: "くもり時々雪か雨",
  281: "くもりのち雪か雨",
  300: "雨",
  301: "雨時々晴れ",
  302: "雨時々止む",
  303: "雨時々雪",
  304: "雨か雪",
  306: "大雨",
  308: "雨で暴風",
  309: "雨一時雪",
  311: "雨のち晴れ",
  313: "雨のちくもり",
  314: "雨のち時々雪",
  315: "雨のち雪",
  316: "雨か雪のち晴れ",
  317: "雨か雪のちくもり",
  320: "朝の内雨のち晴れ",
  321: "朝の内雨のちくもり",
  322: "雨朝晩一時雪",
  323: "雨昼頃から晴れ",
  324: "雨夕方から晴れ",
  325: "雨夜は晴れ",
  326: "雨夕方から雪",
  327: "雨夜は雪",
  328: "雨一時強く降る",
  329: "雨一時みぞれ",
  340: "雪か雨",
  350: "雨で雷",
  361: "雪か雨のち晴れ",
  371: "雪か雨のちくもり",
  400: "雪",
  401: "雪時々晴れ",
  402: "雪時々止む",
  403: "雪時々雨",
  405: "大雪",
  406: "風雪強い",
  407: "暴風雪",
  409: "雪一時雨",
  411: "雪のち晴れ",
  413: "雪のちくもり",
  414: "雪のち雨",
  420: "朝の内雪のち晴れ",
  421: "朝の内雪のちくもり",
  422: "雪昼頃から雨",
  423: "雪夕方から雨",
  425: "雪一時強く降る",
  426: "雪のちみぞれ",
  427: "雪一時みぞれ",
  450: "雪で雷",
};

/** 天気コードを言葉にする。表にないコードは、先頭の数字で大まかに分ける */
const telop = (code) =>
  TELOPS[code] ?? { 1: "晴れ", 2: "くもり", 3: "雨", 4: "雪" }[String(code)[0]] ?? "不明";

/** 風向の番号（0〜16）と言葉の対応表 */
const WIND = [
  "静穏",
  "北北東",
  "北東",
  "東北東",
  "東",
  "東南東",
  "南東",
  "南南東",
  "南",
  "南南西",
  "南西",
  "西南西",
  "西",
  "西北西",
  "北西",
  "北北西",
  "北",
];

async function loadNow() {
  const latest = (await get(`${JMA}/amedas/data/latest_time.txt`)).trim();
  // 観測データは 3 時間ごとのファイルに分かれている
  const date = latest.slice(0, 10).replaceAll("-", "");
  const block = String(Math.floor(Number(latest.slice(11, 13)) / 3) * 3).padStart(2, "0");
  const data = await getJson(`${JMA}/amedas/data/point/${CONFIG.amedas}/${date}_${block}.json`);
  const key = Object.keys(data)
    .sort()
    .reverse()
    .find((k) => num(data[k].temp?.[0]) != null);
  if (!key) throw new Error("観測データに気温がありません");
  const [, year, month, day, hour, minute] = key.match(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)/);
  const v = (name) => num(data[key][name]?.[0]);
  const dir = v("windDirection");
  return {
    time: `${year}-${month}-${day}T${hour}:${minute}:00+09:00`,
    temp: v("temp"),
    humidity: v("humidity"),
    wind: v("wind"),
    windDir: dir == null ? null : (WIND[dir] ?? null),
  };
}

async function loadForecast(now) {
  const [[short, weekly], fine] = await Promise.all([
    getJson(`${JMA}/forecast/data/forecast/${CONFIG.office}.json`),
    // 3 時間ごとの予報。取れなくても日ごとの予報は出す
    getJson(`${JMA}/jmatile/data/wdist/VPFD/${CONFIG.area}.json`).catch(() => null),
  ]);
  const today = ymdOf(now);
  const days = {};
  const set = (time, key, value) => {
    const v = key === "code" ? value : num(value);
    if (v != null && v !== "") (days[time.slice(0, 10)] ??= {})[key] = v;
  };
  // 設定の誤りで別の地域の予報を出さないよう、見つからなければ失敗にする
  const pick = (areas, key) => {
    const found = areas.find((a) => a.area.code === CONFIG[key]);
    if (!found) {
      const names = areas.map((a) => `${a.area.code} ${a.area.name}`).join("、");
      throw new Error(`CONFIG の ${key}（${CONFIG[key]}）が予報にありません。選べるもの：${names}`);
    }
    return found;
  };

  // 週間予報を先に入れ、新しくて細かい予報で順に上書きする。
  // 週間予報は区域の分け方が粗い県があり、同じコードがないときは先頭（県の代表）を使う
  if (weekly) {
    const [w, t] = weekly.timeSeries;
    const wa = w.areas.find((a) => a.area.code === CONFIG.area) ?? w.areas[0];
    const ta = t.areas.find((a) => a.area.code === CONFIG.tempStation) ?? t.areas[0];
    w.timeDefines.forEach((d, i) => {
      set(d, "code", wa.weatherCodes[i]);
      set(d, "pop", wa.pops[i]);
    });
    t.timeDefines.forEach((d, i) => {
      set(d, "min", ta.tempsMin[i]);
      set(d, "max", ta.tempsMax[i]);
    });
  }
  const [weather, pops, temps] = short.timeSeries;
  const wa = pick(weather.areas, "area");
  weather.timeDefines.forEach((d, i) => set(d, "code", wa.weatherCodes[i]));

  // 降水確率は 6 時間ごと。まだ終わっていない時間帯の最大値をその日の値にする。
  // 欠けている時間帯がある日は、低く見せてしまわないよう最大値を決めない
  const pa = pick(pops.areas, "area");
  const popHours = pops.timeDefines
    .map((time, i) => ({ time, pop: num(pa.pops[i]) }))
    .filter((p) => Date.parse(p.time) + 6 * 3600_000 > now.getTime());
  for (const day of new Set(popHours.map((p) => p.time.slice(0, 10)))) {
    const list = popHours.filter((p) => p.time.startsWith(day)).map((p) => p.pop);
    if (!list.includes(null)) set(day, "pop", Math.max(...list));
  }

  // 0 時が最低、9 時が最高。当日分は最低が欠けるので翌日以降だけ使う
  const ta = pick(temps.areas, "tempStation");
  temps.timeDefines.forEach((d, i) => {
    if (d.slice(0, 10) > today) set(d, d.slice(11, 13) === "00" ? "min" : "max", ta.temps[i]);
  });

  let hours = [];
  if (fine) {
    const { areaTimeSeries: a, pointTimeSeries: p } = fine;
    p.timeDefines.forEach((t, i) => {
      set(t.dateTime, "max", p.maxTemperature[i]);
      set(t.dateTime, "min", p.minTemperature[i]);
    });
    const label = Object.fromEntries(a.timeDefines.map((t, i) => [t.dateTime, a.weather[i]]));
    hours = p.timeDefines
      .map((t, i) => ({
        time: t.dateTime,
        temp: num(p.temperature[i]),
        label: label[t.dateTime] ?? null,
      }))
      .filter((h) => h.temp != null);
  }
  if (!days[today]?.code) throw new Error(`${today} の予報が見つかりません`);
  return {
    days: Object.keys(days)
      .sort()
      .filter((d) => d >= today && days[d].code)
      .slice(0, 7)
      .map((date) => ({
        date,
        label: telop(days[date].code),
        pop: days[date].pop ?? null,
        min: days[date].min ?? null,
        max: days[date].max ?? null,
      })),
    hours,
    popHours: popHours.filter((p) => p.pop != null),
  };
}

// ---- 警報・注意報（2026 年 5 月からの新しい形式） ----
/** 警報・注意報のコードと名前の対応表 */
const WARNINGS = Object.fromEntries([
  ["10", "レベル2大雨注意報"],
  ["03", "レベル3大雨警報"],
  ["43", "レベル4大雨危険警報"],
  ["33", "レベル5大雨特別警報"],
  ["29", "レベル2土砂災害注意報"],
  ["09", "レベル3土砂災害警報"],
  ["49", "レベル4土砂災害危険警報"],
  ["39", "レベル5土砂災害特別警報"],
  ["19", "レベル2高潮注意報"],
  ["08", "レベル3高潮警報"],
  ["48", "レベル4高潮危険警報"],
  ["38", "レベル5高潮特別警報"],
  ["15", "強風注意報"],
  ["05", "暴風警報"],
  ["35", "暴風特別警報"],
  ["13", "風雪注意報"],
  ["02", "暴風雪警報"],
  ["32", "暴風雪特別警報"],
  ["12", "大雪注意報"],
  ["06", "大雪警報"],
  ["36", "大雪特別警報"],
  ["16", "波浪注意報"],
  ["07", "波浪警報"],
  ["37", "波浪特別警報"],
  ["14", "雷注意報"],
  ["17", "融雪注意報"],
  ["20", "濃霧注意報"],
  ["21", "乾燥注意報"],
  ["22", "なだれ注意報"],
  ["23", "低温注意報"],
  ["24", "霜注意報"],
  ["25", "着氷注意報"],
  ["26", "着雪注意報"],
]);

/** 警報・注意報の強さ。1（注意報）から 4（特別警報）まで */
const levelOf = (name) => {
  if (name.includes("特別警報")) return 4;
  if (name.includes("危険警報")) return 3;
  return name.endsWith("警報") ? 2 : 1;
};

async function loadWarnings(now) {
  const reports = await getJson(`${JMA}/warning/data/r8/${CONFIG.office}.json`);
  const active = {};
  let seen = 0;
  let newest = 0;
  for (const r of reports) {
    newest = Math.max(newest, Date.parse(r.reportDatetime) || 0);
    for (const item of (r.warning?.class10Items ?? []).filter((x) => x.areaCode === CONFIG.area)) {
      seen++;
      for (const k of item.kinds ?? []) {
        if (!k.code || k.status === "解除" || /なし$/.test(k.status ?? "")) continue;
        const name = WARNINGS[k.code] ?? `警報・注意報（コード ${k.code}）`;
        active[k.code] = { name, level: levelOf(name) };
      }
    }
  }
  // 形式が変わったり更新が止まったりしたときに「発表なし」と誤って出さない
  if (!seen) throw new Error("対象の区域が見つかりません");
  if (now.getTime() - newest > 14 * 86400_000) {
    throw new Error("警報データの更新が 14 日以上止まっています");
  }
  return Object.values(active).sort((a, b) => b.level - a.level);
}

// ---- 地震 ----
/** 震度（`5-`、`5+` など）を、強さを比べられる数値にする */
const strength = (maxi) => parseInt(maxi, 10) + (maxi.endsWith("+") ? 0.5 : 0);

async function loadQuakes(now) {
  const list = await getJson(`${JMA}/quake/data/list.json`);
  const since = now.getTime() - CONFIG.quakeDays * 86400_000;
  // 1 つの地震について「震度速報」「震源に関する情報」「震源・震度情報」が順に出る。新しい報から順に、埋まっている値を採る。
  // 速報だけの段階では震源と規模が空になるが、強い揺れを見落とさないよう、その状態でも載せる
  const quakes = new Map();
  for (const q of [...list].sort((a, b) => (b.ctt ?? "").localeCompare(a.ctt ?? ""))) {
    if (!q.eid || /注意情報|解説情報/.test(q.ttl ?? "")) continue;
    const e = quakes.get(q.eid) ?? {};
    quakes.set(q.eid, {
      time: e.time || q.at,
      place: e.place || q.anm || "",
      mag: e.mag || q.mag || "",
      maxi: e.maxi || q.maxi || "",
    });
  }
  const newest = (a, b) => Date.parse(b.time) - Date.parse(a.time);
  const found = [...quakes.values()].filter(
    (q) => parseInt(q.maxi, 10) >= CONFIG.quakeMin && Date.parse(q.time) >= since,
  );
  // 件数が多いときは揺れの強いものを優先して絞り、新しい順に並べ直す（"5-" < "5+" になるよう数値化）
  const items = found
    .sort((a, b) => strength(b.maxi) - strength(a.maxi) || newest(a, b))
    .slice(0, CONFIG.quakesMax)
    .sort(newest)
    .map(({ maxi, ...q }) => ({ ...q, intensity: maxi.replace("-", "弱").replace("+", "強") }));
  // 配信元の一覧が指定した日数より短いときに「地震なし」と言い切らないよう、実際に確認できた範囲を添える
  const oldest = Math.min(...list.map((q) => Date.parse(q.at)).filter(Number.isFinite));
  if (!Number.isFinite(oldest)) throw new Error("地震の一覧が空です");
  return {
    items,
    total: found.length,
    covered: oldest <= since,
    from: new Date(Math.max(oldest, since)).toISOString(),
  };
}

// ---- 為替と金利 ----
/** グラフに使う期間の初日。約 6 週間分（休日を含めて余裕を見る） */
const graphFrom = (now) => addDays(ymdOf(now), -45);

async function loadFx(now) {
  const { rates } = await getJson(
    `https://api.frankfurter.dev/v1/${graphFrom(now)}..?base=USD&symbols=JPY,EUR`,
  );
  const rows = byDate(rates);
  if (rows.length < 2) throw new Error("為替データが足りません");
  return {
    usd: rows.map(([d, r]) => [d, r.JPY]),
    eur: rows.map(([d, r]) => [d, r.JPY / r.EUR]),
  };
}

/**
 * 国債の表を、年限ごとの古い順の推移にする。前の営業日と比べるため、2 日分に満たなければ失敗にする
 * @param name - 国の名前。失敗したときの文に使う
 * @param terms - 取り出す年限
 * @param rows - `[ymd, { 年限: 値 }]` の並び
 * @param from - この日（ymd）より前は除く
 */
function yields(name, terms, rows, from) {
  return Object.fromEntries(
    terms.map((term) => {
      const valid = rows.filter(([date, values]) => date >= from && num(values[term]) != null);
      const series = byDate(
        Object.fromEntries(valid.map(([date, values]) => [date, num(values[term])])),
      );
      if (series.length < 2) throw new Error(`${name}の金利データが足りません`);
      return [term, series];
    }),
  );
}

async function loadJgb(now) {
  const base = "https://www.mof.go.jp/jgbs/reference/interest_rate";
  const [current, past] = await Promise.all([
    get(`${base}/jgbcm.csv`, "shift_jis"),
    // 先月までの分。月初のグラフに使う
    get(`${base}/data/jgbcm_all.csv`, "shift_jis").catch(() => ""),
  ]);
  const era = { S: 1925, H: 1988, R: 2018 };
  const rows = [];
  for (const line of `${past}\n${current}`.split(/\r?\n/)) {
    const m = line.match(/^([SHR])(\d+)\.(\d+)\.(\d+),/);
    if (!m) continue;
    const c = line.split(",");
    rows.push([toYmd(era[m[1]] + Number(m[2]), m[3], m[4]), { y5: c[5], y10: c[10] }]);
  }
  return yields("日本国債", ["y5", "y10"], rows, graphFrom(now));
}

/** 米国債。CSV は年ごとに分かれているので、年初は前年分も合わせて読む */
async function loadUst(now) {
  const from = graphFrom(now);
  const years = [...new Set([from, ymdOf(now)].map((d) => d.slice(0, 4)))];
  const base = "https://home.treasury.gov/resource-center/data-chart-center/interest-rates";
  const url = (y) =>
    `${base}/daily-treasury-rates.csv/${y}/all` +
    `?type=daily_treasury_yield_curve&field_tdr_date_value=${y}&page&_format=csv`;
  const files = await Promise.all(
    years.map((y) =>
      get(url(y)).catch((e) => {
        if (years.length === 1) throw e;
        return ""; // 年明け直後は新しい年のファイルがまだ空のことがある
      }),
    ),
  );
  const rows = [];
  for (const csv of files) {
    const [head, ...lines] = csv
      .trim()
      .split(/\r?\n/)
      .map((l) => l.split(",").map((c) => c.replace(/"/g, "").trim()));
    // 列は年によって増減するので名前で探す
    const i2 = head.indexOf("2 Yr");
    const i10 = head.indexOf("10 Yr");
    if (i2 < 0 || i10 < 0) continue;
    for (const c of lines) {
      const m = c[0].match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
      if (m) rows.push([`${m[3]}-${m[1]}-${m[2]}`, { y2: c[i2], y10: c[i10] }]);
    }
  }
  return yields("米国債", ["y2", "y10"], rows, from);
}

// ---- 注意喚起 ----
/** XML の文字参照と CDATA を、元の文字に戻す */
const decode = (s) =>
  s
    .replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, "$1")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .trim();

/** RSS 1.0 の `item` から、題名・URL・日時を取り出す */
function parseRss(xml) {
  const tag = (body, name) =>
    decode(body.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`))?.[1] ?? "");
  return [...xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/g)]
    .map(([, body]) => {
      const date = new Date(tag(body, "dc:date") || NaN);
      return {
        title: tag(body, "title"),
        link: tag(body, "link"),
        time: Number.isNaN(date.getTime()) ? null : date.toISOString(),
      };
    })
    .filter((x) => x.title && /^https?:\/\//.test(x.link));
}

/**
 * JPCERT/CC の注意喚起。引用元・資料名・URL を示すため、題名は書き換えずに載せる。
 * RSS には最新 6 件しか載らないため、前回までに取得した分と合わせて `alertsMax` 件まで残す
 */
async function loadAlerts(_now, previous = []) {
  const items = parseRss(await get("https://www.jpcert.or.jp/rss/jpcert.rdf")).filter((x) =>
    /^(注意喚起|緊急報告)/.test(x.title),
  );
  if (!items.length) throw new Error("注意喚起が見つかりません");
  // 更新された分は新しい内容で置き換わる
  const byLink = new Map([...previous, ...items].map((x) => [x.link, x]));
  return [...byLink.values()]
    .sort((a, b) => (b.time ?? "").localeCompare(a.time ?? ""))
    .slice(0, CONFIG.alertsMax);
}

// ---- 祝日 ----
/** 内閣府の CSV。毎年 2 月に翌年の分が加わる。振替休日の名前は、どれも「休日」になっている */
async function loadHolidays(now) {
  const csv = await get("https://www8.cao.go.jp/chosei/shukujitsu/syukujitsu.csv", "shift_jis");
  const all = [...csv.matchAll(/^(\d{4})\/(\d{1,2})\/(\d{1,2}),([^,\r\n]+)/gm)].map(
    ([, y, m, d, name]) => [toYmd(y, m, d), name],
  );
  const items = byDate(Object.fromEntries(all))
    .filter(([d]) => d >= ymdOf(now))
    .slice(0, 12);
  if (!items.length) throw new Error("今日以降の祝日が見つかりません");
  return items;
}

/**
 * 取得元の一覧。`load` には現在の時刻と、前回の値（GitHub Actions で、あるときだけ）を渡す。
 * `live: true` のものは、ページを開いたときと戻ってきたときに、ブラウザからも取り直す
 */
export const SOURCES = {
  now: { live: true, load: loadNow },
  forecast: { live: true, load: loadForecast },
  warnings: { live: true, load: loadWarnings },
  quakes: { live: true, load: loadQuakes },
  fx: { live: false, load: loadFx },
  jgb: { live: false, load: loadJgb },
  ust: { live: false, load: loadUst },
  alerts: { live: false, load: loadAlerts },
  holidays: { live: false, load: loadHolidays },
};
