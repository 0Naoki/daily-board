// 画面の表示と、ブラウザからの取り直し
import { CONFIG, SOURCES, ymdOf, addDays, jst } from "./sources.mjs";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** 取得済みのデータ。`{ id: { at: 取得した時刻, value: 値 } }` */
const data = {};

/** `put` で最後に入れた HTML */
const shown = {};

/** 要素の中身を入れ替える。選択中のリンクや、読み上げの状態を保つため、変わったときだけ書き換える */
const put = (id, html) => {
  if (shown[id] !== html) $(id).innerHTML = shown[id] = html;
};

/** 天気の文を、語の途中ではなく切れ目で折り返せるようにする（CSS の `word-break:keep-all` と組み合わせる） */
const phrase = (s) =>
  esc(s).replace(
    /一時|時々|のち|朝|昼頃|夕方|夜は|明け方|山沿い|午後|日中|海上|霧か|傘を|あると/g,
    "<wbr>$&",
  );

/** 1 時間（ミリ秒） */
const H = 3600_000;

// ---- 情報が古い・取得できないときの知らせ ----
/** 取得中のもの（`data.json` は `"saved"`）。終わるまでは知らせを出さない */
const busy = new Set();

/** まだ届くかもしれないか */
const pending = (id) => busy.has(id) || (!data[id] && busy.has("saved"));

/** 取得した時刻（`at` を渡せばその時刻）から `staleHours` 時間を過ぎたか。時刻がなければ、過ぎたとみなす */
const isOld = (id, now, at = data[id]?.at) =>
  !at || now - Date.parse(at) > CONFIG.staleHours[id] * H;

/** 古いと知らせるか。取得中は知らせない */
const isStale = (id, now) => isOld(id, now) && !pending(id);

/** GitHub Actions で取得する分が、直近の朝 7 時に間に合わなかったか。前日の 19 時以降に取得したものを、その朝の分とみなす */
const isMissed = (id, now) => {
  const at = data[id]?.at;
  const seven = Date.parse(`${ymdOf(now)}T07:00:00+09:00`);
  const since = (now < seven ? seven - 24 * H : seven) - 12 * H;
  return !busy.has("saved") && (!at || Date.parse(at) < since);
};

const REOPEN = "通信できるときに開き直すと更新します。";
const LATE = "通信できるときに開き直しても変わらないときは、公開側の更新が遅れています。";

/** 欄ごとの知らせを出す。`html` が空なら隠す */
const notice = (id, html) => {
  $(`${id}-stale`).hidden = !html;
  put(`${id}-stale`, html || "");
};

// ---- 日付の表記 ----
/** ymd を月・日・曜日に分ける */
const parts = (ymd) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  return { m: d.getUTCMonth() + 1, d: d.getUTCDate(), w: "日月火水木金土"[d.getUTCDay()] };
};

const clock = (iso) => jst(new Date(iso)).slice(11, 16);
const hourOf = (iso) => Number(clock(iso).slice(0, 2));

/** `12/30 07:30` の形 */
const when = (iso) => {
  const p = parts(ymdOf(new Date(iso)));
  return `${p.m}/${p.d} ${clock(iso)}`;
};

/** 祝日の名前。祝日でなければ `undefined` */
const holiday = (ymd) => data.holidays?.value.find(([d]) => d === ymd)?.[1];

// ---- 日の出・日の入り（NOAA の近似式。誤差は 1〜2 分） ----
/** その日の `[日の出, 日の入り]`（ミリ秒の時刻） */
function sun(ymd) {
  const rad = Math.PI / 180;
  const noon = Date.parse(`${ymd}T03:00:00Z`);
  const n = (noon - Date.UTC(2000, 0, 1, 12)) / 86400_000;
  const g = (357.529 + 0.98560028 * n) * rad;
  const q = 280.459 + 0.98564736 * n;
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad;
  const e = 23.439 * rad;
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)) / rad;
  const eot = (((((q - ra) % 360) + 540) % 360) - 180) * 4; // 分
  const transit =
    Date.parse(`${ymd}T00:00:00+09:00`) + (720 - 4 * (CONFIG.lon - 135) - eot) * 60_000;
  const cos =
    (Math.sin(-0.833 * rad) - Math.sin(CONFIG.lat * rad) * Math.sin(dec)) /
    (Math.cos(CONFIG.lat * rad) * Math.cos(dec));
  const half = (Math.acos(Math.max(-1, Math.min(1, cos))) / rad) * 4 * 60_000;
  return [transit - half, transit + half];
}

const isNight = (t) => {
  const [r, s] = sun(ymdOf(new Date(t)));
  return t < r || t > s;
};

// ---- 天気アイコン（48×48） ----
/**
 * 天気の言葉に合う絵（SVG の中身）を作る。合うものがなければ空にする
 * @param label - 天気の言葉（「晴れのちくもり」など）
 * @param options - `night` は夜の絵（月）にするか、`onSky` は 3 時間ごとの予報の図に載せる色にするか
 */
function icon(label, { night = false, onSky = false } = {}) {
  const has = (w) => label.includes(w);
  const c =
    onSky && night
      ? { cloud: "#b4c2d8", rain: "#8cc8ff", snow: "#fff", bolt: "#ffd34d", sun: "#ffe08a" }
      : {
          cloud: onSky ? "#5c6f88" : "var(--cloud)",
          rain: onSky ? "#0b55a5" : "var(--line)",
          snow: onSky ? "#0b55a5" : "var(--line)",
          bolt: onSky ? "#9a5b00" : "var(--sun)",
          sun: onSky ? "#b85c00" : "var(--sun)",
        };
  const rain = has("雨") || has("みぞれ");
  const snow = has("雪") || has("みぞれ");
  const bolt = has("雷");
  const sunny = has("晴");
  const wet = rain || snow || bolt;

  const orb = (x, y, r) => {
    if (night) {
      return `<path
        transform="translate(${x} ${y}) scale(${r / 10})"
        d="M3-10A10 10 0 1 0 10 3 8 8 0 0 1 3-10Z"
        fill="${c.sun}"
      />`;
    }
    let rays = "";
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const p = (k) =>
        `${(x + Math.cos(a) * r * k).toFixed(1)} ${(y + Math.sin(a) * r * k).toFixed(1)}`;
      rays += `M${p(1.4)}L${p(1.8)}`;
    }
    return `
      <circle cx="${x}" cy="${y}" r="${r}" fill="${c.sun}"/>
      <path
        d="${rays}"
        stroke="${c.sun}"
        stroke-width="${r > 8 ? 3 : 2.4}"
        stroke-linecap="round"
      />`;
  };
  const cloud = `<path
    transform="translate(0 ${wet ? -4 : 2})"
    d="M13 36a8.5 8.5 0 0 1-.6-17A11.5 11.5 0 0 1 34 20.6 7.8 7.8 0 0 1 35 36Z"
    fill="${c.cloud}"
  />`;
  const drop = (x) =>
    `<path d="M${x} 37l-2.5 7" stroke="${c.rain}" stroke-width="3" stroke-linecap="round"/>`;
  const flake = (x) => `<circle cx="${x}" cy="40.5" r="2.7" fill="${c.snow}"/>`;

  if (label === "不明") return "";
  if (label === "霧") {
    return `<path
      d="M8 16H34M14 24H42M6 32H36"
      stroke="${c.cloud}"
      stroke-width="4"
      stroke-linecap="round"
    />`;
  }
  if (sunny && !wet && !has("くもり")) return orb(24, 24, 11);

  let s = (sunny ? orb(33, 13, 7.5) : "") + cloud;
  if (rain && snow) s += drop(16) + flake(24) + drop(34);
  else if (snow) s += (bolt ? [14, 36] : [15, 24, 33]).map(flake).join("");
  else if (rain) s += (bolt ? [14, 36] : [16, 25, 34]).map(drop).join("");
  if (bolt) s += `<path d="M26 32l-6 8h4l-2 7 7-9h-4l3-6Z" fill="${c.bolt}"/>`;
  return s;
}

// ---- 冒頭：日付と暦 ----
function renderHeader(now) {
  const today = ymdOf(now);
  const p = parts(today);
  const h = holiday(today);
  $("date").textContent = `${p.m}月${p.d}日 ${p.w}曜日${h ? ` ${h}` : ""}　${clock(now)}`;

  // 日の出・日の入りの前後 40 分は薄明の色にする
  const [rise, set] = sun(today);
  const near = Math.min(Math.abs(now - rise), Math.abs(now - set));
  const sky = near < 40 * 60_000 ? "dusk" : now > rise && now < set ? "day" : "night";
  $("hero").dataset.sky = sky;
  // スマホのブラウザの枠も空の色にそろえる
  $("theme").content = getComputedStyle($("hero")).getPropertyValue("--sky-top").trim();

  const items = [`日の出 ${clock(rise)}`, `日の入り ${clock(set)}`];
  const next = data.holidays?.value.find(([d]) => d > today);
  if (next) {
    const left = Math.round((Date.parse(next[0]) - Date.parse(today)) / 86400_000);
    items.push(`${next[1]}まであと${left}日`);
  }
  let html = items.map((t) => `<span>${esc(t)}</span>`).join("");
  if (!data.holidays && !pending("holidays")) {
    html += `<span class="stale">祝日を取得できていません</span>`;
  }
  put("almanac", html);
}

// ---- 警報・注意報 ----
function renderWarnings(now) {
  const w = data.warnings;
  const stale = isStale("warnings", now);
  const link = `https://www.jma.go.jp/bosai/warning/#area_type=offices&area_code=${CONFIG.office}`;
  const time = `<span class="sub keep" id="warnings-at" aria-live="off"></span>`;
  const list = (w?.value ?? [])
    .map((x) => `<a class="lv lv${esc(x.level)}" href="${link}">${esc(x.name)}</a>`)
    .join("");

  if (stale) {
    const message = `最新の警報・注意報を確認できていません。${REOPEN}`;
    const page = `<a href="${link}">気象庁のページで確認する</a>`;
    put("warnings", `${list && list + time}<span class="stale">${message}${page}</span>`);
  } else if (!w || isOld("warnings", now)) {
    put("warnings", `<span class="sub">警報・注意報を確認しています</span>`);
  } else if (list) {
    put("warnings", list + time);
  } else {
    put("warnings", `<span class="sub">${esc(CONFIG.place)}に警報・注意報なし${time}</span>`);
  }

  // 時刻だけの更新では読み上げさせない
  const at = $("warnings-at");
  if (at) at.textContent = `（${stale ? when(w.at) : clock(w.at)} 確認）`;
}

// ---- 天気 ----
function renderWeather(now) {
  const f = data.forecast?.value;
  const today = ymdOf(now);
  const days = (f?.days ?? []).filter((d) => d.date >= today);
  const message = f
    ? `予報は ${when(data.forecast.at)} に取得した内容です。${REOPEN}`
    : `予報を取得できていません。${REOPEN}`;
  notice("forecast", isStale("forecast", now) && message);

  // 夕方 5 時以降は翌日の話をする
  const late = hourOf(now) >= 17;
  const day = days.find((d) => d.date === (late ? addDays(today, 1) : today));
  if (day) {
    // なるべく句読点で改行する
    const phrases = summary(day, late ? "明日" : "今日").match(/[^、。]+[、。]?/g);
    put("say", phrases.map((t) => `<span>${phrase(t)}</span>`).join(""));
  } else {
    put("say", pending("forecast") ? "読み込んでいます" : "予報を取得できていません");
  }

  renderNow(now);
  put("week", days.map((d) => weekRow(d, today)).join(""));
  renderSky(now);
}

/** 冒頭の文。天気、気温、傘が要るかをまとめる */
function summary(day, name) {
  const temps = [];
  if (day.max != null) temps.push(`、最高${day.max}℃`);
  if (day.min != null) temps.push(`、最低${day.min}℃`);

  let umbrella = "";
  if (day.pop >= 50) {
    const wet = /雪/.test(day.label) && !/雨/.test(day.label) ? "雪" : "雨";
    umbrella = `${wet}に備えて傘を持ちましょう。`;
  } else if (day.pop >= 30) {
    umbrella = "折りたたみ傘があると安心です。";
  } else if (day.pop != null) {
    umbrella = "傘はいらなそうです。";
  }
  return `${name}は${day.label}${temps.join("")}。${umbrella}`;
}

/** 現在の気温・湿度・風 */
function renderNow(now) {
  const n = data.now?.value;
  if (!isOld("now", now, n?.time)) {
    put(
      "now",
      `<div class="current num">
        <b>${n.temp.toFixed(1)}<small>℃</small></b>
        <dl>
          <dt>${esc(CONFIG.place)}</dt>
          <dd>${clock(n.time)} 観測</dd>
          <dt>湿度</dt>
          <dd>${esc(n.humidity ?? "—")}%</dd>
          <dt>風</dt>
          <dd>${esc(n.windDir ?? "")} ${esc(n.wind ?? "—")}m/s</dd>
        </dl>
      </div>`,
    );
  } else if (pending("now")) {
    put("now", `<p class="sub">現在の気温を確認しています</p>`);
  } else {
    put("now", `<p class="stale">最新の気温を確認できていません。${REOPEN}</p>`);
  }
}

/** 週間天気の 1 日分 */
function weekRow(d, today) {
  const p = parts(d.date);
  const h = holiday(d.date);
  const color = h || p.w === "日" ? " off" : p.w === "土" ? " sat" : "";
  const name = `${d.date === today ? "今日" : `${p.m}/${p.d}`} ${p.w}`;
  // 横に並ぶ要素の間に改行を入れると、すき間が空いてしまうので、続けて書く
  const hi = `<span class="hi">${esc(d.max ?? "—")}</span>`;
  const lo = `<span class="lo">${esc(d.min ?? "—")}</span>`;
  const temp = d.max == null && d.min == null ? "&nbsp;" : `${hi}<i>/</i>${lo}`;
  const pop = `<b>${esc(d.pop ?? "—")}<small>%</small></b>`;
  return `<li>
    <div class="d num${color}"><span>${name}</span>${h ? " 祝" : ""}</div>
    <svg class="icon" viewBox="0 0 48 48" aria-hidden="true">${icon(d.label)}</svg>
    <div class="w">${phrase(d.label)}</div>
    <div class="t num"><span class="sr">最高と最低</span>${temp}</div>
    <div class="p num${d.pop >= 50 ? " high" : ""}">
      <span class="cap" aria-hidden="true">降水</span><span class="sr">降水確率</span>${pop}
      <svg class="meter" aria-hidden="true">
        <rect width="${esc(d.pop ?? 0)}%" height="100%"/>
      </svg>
    </div>
  </li>`;
}

/** 空の帯：昼夜を色で、天気を絵で、気温を線で重ねる */
function renderSky(now) {
  const W = Math.round($("sky").clientWidth);
  const narrow = W < 620;
  const pts = (data.forecast?.value.hours ?? [])
    .filter((h) => Date.parse(h.time) + 3 * H > now.getTime())
    .slice(0, narrow ? 8 : 15);
  if (pts.length < 3 || !W) {
    put("sky", "");
    return;
  }

  const pad = 24;
  const top = 72;
  const bot = 144;
  const HGT = 168;
  const t0 = Date.parse(pts[0].time);
  const t1 = Date.parse(pts.at(-1).time);
  const lo = Math.min(...pts.map((p) => p.temp));
  const hi = Math.max(...pts.map((p) => p.temp));
  const x = (t) => pad + ((t - t0) / (t1 - t0)) * (W - pad * 2);
  const y = (v) => bot - ((v - lo) / Math.max(hi - lo, 4)) * (bot - top - 6);

  // 夜と昼の帯
  const band = (from, to, fill) => {
    const a = Math.max(0, x(from));
    const b = Math.min(W, x(to));
    return b > a ? `<rect x="${a}" width="${b - a}" height="${HGT}" fill="${fill}"/>` : "";
  };
  const first = ymdOf(new Date(t0));
  let nights = "";
  let days = "";
  // その日の朝まで続く夜の始まり
  let start = Date.parse(`${addDays(first, -1)}T18:00:00+09:00`);
  for (let d = first; Date.parse(`${d}T00:00:00+09:00`) <= t1 + 24 * H; d = addDays(d, 1)) {
    const [rise, set] = sun(d);
    nights += band(start, rise, "var(--sky-night)");
    days += band(rise, set, "var(--sky-day)");
    start = set;
  }

  // 気温の線と、3 時間ごとの絵・気温・時刻
  const line = pts
    .map((p, i) => `${i ? "L" : "M"}${x(Date.parse(p.time)).toFixed(1)} ${y(p.temp).toFixed(1)}`)
    .join("");
  const size = narrow ? 24 : 40;
  const items = pts.map((p, i) => {
    const t = Date.parse(p.time);
    const cx = x(t);
    const ink = isNight(t) ? "#fff" : "#14233b";
    const halo = isNight(t) ? "var(--halo-night)" : "var(--halo-day)";
    const hour = hourOf(t);
    const date = parts(p.time.slice(0, 10));

    let ico = "";
    if (p.label && i < pts.length - 1) {
      // 昼夜の境目に絵が重なると見づらいので、属する側へ寄せる
      const mid = t + 1.5 * H;
      const half = size / 2 + 4;
      let ix = x(mid);
      for (const edge of sun(ymdOf(new Date(mid))).map(x)) {
        if (Math.abs(ix - edge) < half) ix = ix < edge ? edge - half : edge + half;
      }
      ico = `<svg
        x="${ix - size / 2}"
        y="12"
        width="${size}"
        height="${size}"
        viewBox="0 0 48 48"
      >
        <title>${esc(p.label)}</title>
        ${icon(p.label, { night: isNight(mid), onSky: true })}
      </svg>`;
    }
    return `${ico}
      <circle cx="${cx}" cy="${y(p.temp)}" r="4" fill="${ink}" stroke="${halo}" stroke-width="2"/>
      <text
        x="${cx}"
        y="${y(p.temp) - 12}"
        text-anchor="middle"
        font-size="${narrow ? 16 : 20}"
        font-weight="700"
        fill="${ink}"
        stroke="${halo}"
        stroke-width="3"
        paint-order="stroke"
      >${esc(p.temp)}°</text>
      <text
        x="${cx}"
        y="${HGT + 24}"
        text-anchor="middle"
        font-size="${narrow ? 14 : 16}"
        fill="var(--sub)"
        ${hour === 0 ? 'font-weight="700"' : ""}
      >${hour === 0 ? `${date.m}/${date.d}` : `${hour}時`}</text>`;
  });

  // 6 時間ごとの降水確率。図の範囲にかかるものだけを示す。
  // 確率が高いほど青を強くする（上に載る文字が読めるよう、強さは 0.3 まで）。
  // どの枠にも「降水」が入らないほど狭いときは、下に説明を添える
  let named = false;
  const popHours = data.forecast.value.popHours.filter((p) => {
    const s = Date.parse(p.time);
    return s < t1 && s + 6 * H > t0;
  });
  const pops = popHours.map((p) => {
    const s = Date.parse(p.time);
    const a = Math.max(x(s), 0) + 1;
    const b = Math.min(x(s + 6 * H), W) - 1;
    const fits = b - a >= (narrow ? 84 : 96);
    named ||= fits;
    return `<g>
      <title>${hourOf(p.time)}時から6時間の降水確率 ${esc(p.pop)}%</title>
      <rect
        x="${a}"
        y="${HGT + 40}"
        width="${b - a}"
        height="36"
        rx="4"
        fill="var(--line)"
        fill-opacity="${(0.12 + (p.pop / 100) * 0.18).toFixed(2)}"
      />
      <text
        x="${(a + b) / 2}"
        y="${HGT + 64}"
        text-anchor="middle"
        font-size="${narrow ? 16 : 18}"
        font-weight="700"
        fill="var(--ink)"
      >${fits ? "降水 " : ""}${esc(p.pop)}%</text>
    </g>`;
  });
  let note = "";
  if (pops.length && !named) {
    note = `<text
      x="${W / 2}"
      y="${HGT + 96}"
      text-anchor="middle"
      font-size="14"
      fill="var(--sub)"
    >6時間ごとの降水確率</text>`;
  }

  const height = HGT + (note ? 104 : 80);
  const alt = pts.map((p) => `${hourOf(p.time)}時 ${p.label ?? ""} ${p.temp}度`).join("、");
  const popAlt = popHours.map((p) => `${hourOf(p.time)}時から ${p.pop}%`).join("、");
  put(
    "sky",
    `<svg
      viewBox="0 0 ${W} ${height}"
      height="${height}"
      role="img"
      aria-label="3時間ごとの予報。${esc(alt)}。6時間ごとの降水確率。${esc(popAlt)}"
    >
      <defs>
        <clipPath id="band"><rect width="${W}" height="${HGT}" rx="8"/></clipPath>
      </defs>
      <g clip-path="url(#band)">${days}${nights}</g>
      <path d="${line}" fill="none" stroke="#d4501a" stroke-width="3" stroke-linejoin="round"/>
      ${items.join("")}
      ${pops.join("")}
      ${note}
    </svg>`,
  );
}

// ---- 為替と金利 ----
/** 画面の幅が 600px 以上か。CSS の「600px から」と同じ条件 */
const wide = matchMedia("(min-width:37.5em)");

function renderMoney(now) {
  const fx = { unit: "円", n: 2, up: "円安", down: "円高" };
  const bond = { long: " 利回り", unit: "%", up: "上昇", down: "低下" };
  const rows = [
    { ...fx, name: "米ドル／円", s: data.fx?.value.usd },
    { ...fx, name: "ユーロ／円", s: data.fx?.value.eur },
    { ...bond, name: "日本国債 10年", s: data.jgb?.value.y10, n: 3 },
    { ...bond, name: "日本国債 5年", s: data.jgb?.value.y5, n: 3 },
    { ...bond, name: "米国債 10年", s: data.ust?.value.y10, n: 2 },
    { ...bond, name: "米国債 2年", s: data.ust?.value.y2, n: 2 },
  ];
  const oldest = ["fx", "jgb", "ust"]
    .filter((id) => data[id])
    .sort((a, b) => Date.parse(data[a].at) - Date.parse(data[b].at))[0];
  notice(
    "money",
    oldest && isMissed(oldest, now) && `${when(data[oldest].at)} に取得した内容を含みます。${LATE}`,
  );
  put("money", rows.map((r) => moneyRow(r, now)).join(""));
}

/** 為替・金利の 1 項目。`up` と `down` は、上がったときと下がったときの言葉 */
function moneyRow({ name, long = "", s, unit, n, up, down }, now) {
  const title = `<p class="n">${name}<span class="long">${long}</span></p>`;
  if (!s?.length) return `<li>${title}<p class="none stale">取得できていません</p></li>`;

  const [ymd, last] = s.at(-1);
  const p = parts(ymd);
  // 国債は年末年始や大型連休に 10 日ほど更新されないので、それより長く取る
  const old = now - Date.parse(ymd) > 14 * 24 * H;
  const diff = Number((last - s.at(-2)[1]).toFixed(n));
  const sign = diff > 0 ? "+" : diff < 0 ? "−" : "±";
  const word = diff > 0 ? ` ${up}` : diff < 0 ? ` ${down}` : " 変わらず";

  // 小さなグラフ。スマホでは 1 行に収まる大きさにする
  const [W, HGT, R] = wide.matches ? [216, 56, 5] : [72, 32, 3];
  const v = s.map(([, value]) => value);
  const lo = Math.min(...v);
  const hi = Math.max(...v);
  const x = (k) => R + (k / (v.length - 1)) * (W - R * 2);
  const y = (value) => HGT - R - 1 - ((value - lo) / (hi - lo || 1)) * (HGT - R * 2 - 2);
  const line = v.map((q, k) => `${k ? "L" : "M"}${x(k).toFixed(1)} ${y(q).toFixed(1)}`).join("");
  const alt = `${name}${long}の約6週間の推移。最低${lo.toFixed(n)}、最高${hi.toFixed(n)}`;
  return `<li>
    ${title}
    <p class="v num">${last.toFixed(n)}<small>${unit}</small></p>
    <svg viewBox="0 0 ${W} ${HGT}" role="img" aria-label="${alt}">
      <path d="${line}" fill="none" stroke="var(--line)" stroke-width="2" stroke-linejoin="round"/>
      <circle
        cx="${x(v.length - 1)}"
        cy="${y(last)}"
        r="${R}"
        fill="var(--line)"
      />
    </svg>
    <p class="c num">${sign}${Math.abs(diff).toFixed(n)}${word}</p>
    <p class="m small num">${p.m}/${p.d}時点${old ? "。更新が止まっています" : ""}</p>
  </li>`;
}

// ---- 地震 ----
function renderQuakes(now) {
  const q = data.quakes;
  const items = q?.value.items ?? [];
  const rank = (t) => Math.min(7, parseInt(t, 10));
  const rows = items.map((e) => {
    const mag = /^\d/.test(e.mag) ? `　M${esc(e.mag)}` : "";
    return `<li>
      <div class="s s${rank(e.intensity)}"><small>震度</small>${esc(e.intensity)}</div>
      <div>
        <b>${e.place ? esc(e.place) : "震源を調査中"}</b><br>
        <span class="sub num">${when(e.time)}${mag}</span>
      </div>
    </li>`;
  });
  if (q && !rows.length) rows.push(`<li>震度${CONFIG.quakeMin}以上の地震はありませんでした</li>`);
  put("quakes", rows.join(""));

  const range = q && !q.value.covered ? `のうち、${when(q.value.from)} 以降` : "";
  $("quakes-sub").textContent = `過去${CONFIG.quakeDays}日間${range}`;

  const rest = q ? q.value.total - items.length : 0;
  const page = "https://www.jma.go.jp/bosai/map.html#contents=earthquake_map";
  $("quakes-rest").hidden = rest <= 0;
  put(
    "quakes-rest",
    `ほかに${rest}件あります。揺れの強いものを優先して載せています。<a href="${page}">気象庁の地震情報</a>`,
  );

  const message = q
    ? `${when(q.at)} に取得した内容です。${REOPEN}`
    : `地震の情報を取得できていません。${REOPEN}`;
  notice("quakes", isStale("quakes", now) && message);
}

// ---- 脆弱性の注意喚起 ----
/** スマホで以前の注意喚起を開くボタンの文字を、開閉の状態に合わせる */
function labelMore() {
  const b = $("alerts-more");
  const open = $("alerts").classList.contains("open");
  b.setAttribute("aria-expanded", open);
  b.textContent = open ? "閉じる" : b.dataset.label;
}

$("alerts-more").onclick = () => {
  $("alerts").classList.toggle("open");
  labelMore();
};

function renderAlerts(now) {
  const a = data.alerts;
  const items = a?.value ?? [];
  const isNew = (i) => i.time && now - Date.parse(i.time) < CONFIG.alertsNewDays * 24 * H;
  const rows = items.map((i) => {
    const mark = isNew(i) ? '<span class="new">新着</span>' : "";
    return `<li${isNew(i) ? "" : ' class="past"'}>
      <div>${mark}<a href="${esc(i.link)}">${esc(i.title)}</a></div>
      <span class="small num">${i.time ? when(i.time) : ""}</span>
    </li>`;
  });
  put("alerts", rows.join(""));

  const past = items.filter((i) => !isNew(i)).length;
  $("alerts-none").hidden = !past || past < items.length;
  $("alerts-more").hidden = !past;
  $("alerts-more").dataset.label = `以前の${past}件を表示`;
  labelMore();

  const message = a
    ? `${when(a.at)} に取得した内容です。${LATE}`
    : "注意喚起を取得できていません。";
  const page = `<a href="https://www.jpcert.or.jp/at/">JPCERT/CCのページで確認する</a>`;
  notice("alerts", isMissed("alerts", now) && message + page);
}

/** 今の時刻とデータで描き直す */
function render() {
  const now = new Date();
  const all = [
    renderHeader,
    renderWarnings,
    renderWeather,
    renderMoney,
    renderQuakes,
    renderAlerts,
  ];
  for (const f of all) {
    try {
      f(now);
    } catch (e) {
      console.error(f.name, e);
    }
  }
  if (!busy.has("saved") && (data.forecast || !busy.has("forecast"))) {
    $("main").classList.remove("loading");
  }
}

// ---- 読み込み ----
/** 取得を始めた時刻 */
const fetched = {};

/**
 * 気象庁に負担をかけないよう、取得は開いたときと、`refetchMinutes` 分以上たって戻ってきたときだけにする。
 * 失敗したものは `fetched` から消し、次に戻ってきたときに取り直す
 */
async function fetchOnce(id, load) {
  if (Date.now() - fetched[id] < CONFIG.refetchMinutes * 60_000) return;
  fetched[id] = Date.now();
  busy.add(id);
  try {
    await load();
  } catch (e) {
    delete fetched[id];
    console.warn(`${id} を取得できませんでした`, e.message);
  }
  busy.delete(id);
  render();
}

/** 端末に保存した `data.json` の置き場所。同じドメインのほかのページと共用なので、名前で区別する */
const openSaved = async () => caches.open("daily-board:data");

/** `data.json` の中身のうち、手元のデータより新しいものを取り込む */
async function merge(res) {
  for (const [id, v] of Object.entries(await res.json())) {
    if (!data[id] || v.at > data[id].at) data[id] = v;
  }
}

/** `data.json` を読む。つながらないときは端末の保存版を使うが、次に戻ってきたときに取り直すよう、失敗として終える */
async function loadSaved() {
  try {
    const res = await fetch("./data.json", {
      cache: "no-cache",
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const copy = res.clone();
    await merge(res);
    // 保存できない環境でも、表示は続ける
    openSaved()
      .then((cache) => cache.put("./data.json", copy))
      .catch(() => {});
  } catch (e) {
    const old = await openSaved()
      .then((cache) => cache.match("./data.json"))
      .catch(() => {});
    if (old) await merge(old);
    throw e;
  }
}

function refresh() {
  fetchOnce("saved", loadSaved);
  for (const [id, { live, load }] of Object.entries(SOURCES)) {
    if (!live) continue;
    fetchOnce(id, async () => {
      const now = new Date();
      data[id] = { at: now.toISOString(), value: await load(now) };
    });
  }
  render();
}

// ---- 設定に合わせた見出しと説明 ----
$("quakes-title").textContent = `震度${CONFIG.quakeMin}以上の地震`;
$("alerts-sub").textContent = `JPCERT/CCの発表。「新着」は${CONFIG.alertsNewDays}日以内`;
$("alerts-none").textContent = `${CONFIG.alertsNewDays}日以内の発表はありません`;

// ---- 起動 ----
refresh();
navigator.serviceWorker
  ?.register("./sw.js")
  .catch((e) => console.warn("オフライン用の保存を準備できませんでした", e.message));
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refresh();
});

// 通信はせず、時計と「古い」の知らせだけを進める
setInterval(() => {
  if (!document.hidden) render();
}, 30_000);

new ResizeObserver(() => renderSky(new Date())).observe($("sky"));
wide.addEventListener("change", () => renderMoney(new Date()));
