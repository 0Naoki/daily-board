// 全データを取得して _site/ に公開用ファイルを作る: npm run build
import { cpSync, rmSync, writeFileSync } from "node:fs";
import { SOURCES } from "../site/sources.mjs";

/** エラー文を 1 行にする。取得元の文字列が混ざるので、改行を残すと GitHub Actions の命令（`::error::` など）として読まれるため */
const reason = (e) => e.message.replace(/\s+/g, " ");

/**
 * 公開中のページのデータを読む。取得に失敗したデータと、注意喚起の過去分を引き継ぐために使う。
 * 404 は初回の公開とみなす。それ以外の理由で読めないときは、過去分を消さないよう公開せずに終わる
 */
async function loadPrevious(url) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(20_000) });
      if (res.status === 404) return {};
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) {
      if (i >= 3) {
        const hint = "引き継がずに作り直すときは、手動実行で fresh を選ぶ";
        throw new Error(
          `公開中のデータを読めないため、公開を中止しました（${hint}）: ${reason(e)}`,
        );
      }
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

const { SITE_URL, FRESH } = process.env;
const previous =
  SITE_URL && FRESH !== "true"
    ? await loadPrevious(`${SITE_URL.replace(/\/$/, "")}/data.json`)
    : {};

const now = new Date();
const data = {};
let ok = 0;
await Promise.all(
  Object.entries(SOURCES).map(async ([id, { load }]) => {
    try {
      data[id] = { at: now.toISOString(), value: await load(now, previous[id]?.value) };
      ok++;
      console.log(`ok   ${id}`);
    } catch (e) {
      if (previous[id]) data[id] = previous[id];
      const result = previous[id] ? "前回の値を使います" : "前回の値もありません";
      console.log(`::warning::${id} を取得できませんでした（${result}）: ${reason(e)}`);
    }
  }),
);

if (!ok) throw new Error("すべての取得に失敗したため、公開中のページを残します");

rmSync("_site", { recursive: true, force: true });
cpSync("site", "_site", { recursive: true });
writeFileSync("_site/data.json", JSON.stringify(data));
