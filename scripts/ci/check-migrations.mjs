// DB の変更(migrations/)が、公開中の版を壊さないかを調べる。
// 使い方: node scripts/ci/check-migrations.mjs [比べる元。既定は origin/main]
// うっかりを止めるためのもの。見つけられない書き方は docs/ci.md に書いてある。

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { basename } from "node:path";

const DIR = "migrations";
const NAME = /^(\d{14})_[a-z0-9_]+\.sql$/;
const ALLOW = /^-- 削除を許可: *(\S.*)$/;

// 消しても、保存したデータと前の版のアプリに影響しないもの
const HARMLESS_DROP = "(?:trigger|index|constraint|not\\s+null)\\b";
const DESTRUCTIVE = [
  ["DROP(消す)", new RegExp(`\\bdrop\\s+(?!${HARMLESS_DROP})\\w+`)],
  ["TRUNCATE(行をすべて消す)", /\btruncate\b/],
  ["DELETE(行を消す)", /\bdelete\s+from\b/],
  ["RENAME(名前を変える)", /\brename\s+(?:to|column|attribute|\w+\s+to)\b/],
  ["列の型の変更", /\balter\s+(?:(?:column|attribute)\s+)?\w+\s+(?:set\s+data\s+)?type\b/],
  ["SET SCHEMA(置き場所を変える)", /\bset\s+schema\b/],
  ["SET NOT NULL(空を禁止する)", /\bset\s+not\s+null\b/],
];

/**
 * コメント、文字列、関数の中身を除いた SQL を返す。すぐに動く DO の中身は、文字列も含めて残す
 * @param {boolean} [inDo] DO の中身を調べているとき true
 */
export function stripSql(sql, inDo = false) {
  const token = /--[^\n]*|\/\*|(?<!\w)e'(?:[^'\\]|\\[^]|'')*'|'(?:[^']|'')*'|"(?:[^"]|"")*"|\$(\w*)\$/gi;
  const keep = () => inDo || /\bdo(?:\s+language\s+\w+)?\s*$/i.test(out);
  let out = "";
  let at = 0;
  for (let m; (m = token.exec(sql)); ) {
    out += sql.slice(at, m.index);
    at = token.lastIndex;
    if (m[0] === "/*") {
      at = endOfComment(sql, m.index);
      out += " ";
    } else if (m[1] !== undefined) {
      const end = sql.indexOf(m[0], at);
      const body = sql.slice(at, end === -1 ? sql.length : end);
      out += keep() ? ` ${stripSql(body, true)} ` : " body ";
      at = end === -1 ? sql.length : end + m[0].length;
    } else if (m[0].startsWith('"')) {
      out += "name";
    } else if (m[0].startsWith("--")) {
      out += " ";
    } else {
      out += keep() ? ` ${stripSql(m[0].slice(m[0].indexOf("'") + 1, -1).replaceAll("''", "'"), true)} ` : " ";
    }
    token.lastIndex = at;
  }
  return out + sql.slice(at);
}

function endOfComment(sql, start) {
  let depth = 0;
  for (const m of sql.slice(start).matchAll(/\/\*|\*\//g)) {
    depth += m[0] === "/*" ? 1 : -1;
    if (depth === 0) return start + m.index + 2;
  }
  return sql.length;
}

/** 既定値のない NOT NULL の列の追加。前の版のアプリは、その列に値を入れないので失敗する */
function addsRequiredColumn(text) {
  let flat = text;
  for (let before; before !== flat; ) {
    before = flat;
    flat = flat.replace(/\([^()]*\)/g, " ");
  }
  return flat
    .split(";")
    .filter((statement) => /\balter\s+table\b/.test(statement))
    .flatMap((statement) => statement.split(","))
    .some(
      (clause) =>
        /\badd\s+(?!constraint\b|primary\b|unique\b|foreign\b|check\b|exclude\b)\w+/.test(clause) &&
        /\bnot\s+null\b|\bprimary\s+key\b/.test(clause) &&
        !/\bdefault\b|\bgenerated\b|serial\b/.test(clause),
    );
}

/** 前の版のアプリを壊すか、データを消す操作の一覧 */
export function findDestructive(sql) {
  const text = stripSql(sql).toLowerCase();
  const found = DESTRUCTIVE.filter(([, pattern]) => pattern.test(text)).map(([label]) => label);
  return addsRequiredColumn(text) ? [...found, "既定値のない NOT NULL の列の追加"] : found;
}

/**
 * @param {{ status: string, name: string, sql?: string }[]} changes 変わったファイル。status は A(追加)、M、D など
 * @param {string[]} existing main にあるファイル名
 */
export function checkMigrations(changes, existing) {
  const errors = [];
  const notices = [];
  const seen = new Set();
  const latest = existing.map((name) => NAME.exec(name)?.[1]).filter(Boolean).sort().at(-1) ?? "";

  for (const { status, name, sql } of changes) {
    if (status !== "A") {
      errors.push(`${name}: 適用済みのファイルは、書き換えも削除もできない。新しいファイルを足して直す`);
      continue;
    }
    const version = NAME.exec(name)?.[1];
    if (!version) {
      errors.push(`${name}: 名前を 20261227140021_create_health_check.sql の形(日時14桁_英小文字)にする`);
      continue;
    }
    if (version <= latest) {
      errors.push(`${name}: main の最後のファイル(${latest})より後の日時にする。順番が前後すると、適用されないことがある`);
    }
    if (seen.has(version)) errors.push(`${name}: 同じ日時のファイルが、この PR にもう1つある。日時を変える`);
    seen.add(version);
    const found = findDestructive(sql);
    const reason = ALLOW.exec(sql.split(/\r?\n/, 1)[0])?.[1];
    if (found.length && !reason) {
      errors.push(
        `${name}: ${found.join("、")} がある。前の版のアプリが動かなくなるか、データが失われるおそれがある。` +
          "必要なら、前の版が使わなくなった後の別の PR に分け、1行目に「-- 削除を許可: 理由」と書く",
      );
    } else if (found.length) {
      notices.push(`${name}: ${found.join("、")} を許可している。理由: ${reason}`);
    } else if (reason) {
      errors.push(`${name}: 止める対象の操作がないのに「-- 削除を許可:」がある。1行目を消す`);
    }
  }
  return { errors, notices };
}

function readChanges(base) {
  const git = (...args) => execFileSync("git", ["-c", "core.quotePath=false", ...args], { encoding: "utf8" });
  const lines = (text) => text.split("\n").filter(Boolean);
  const from = git("merge-base", base, "HEAD").trim();
  const changes = lines(git("diff", "--name-status", "--no-renames", from, "--", DIR)).map((line) => line.split("\t"));
  const untracked = lines(git("ls-files", "--others", "--exclude-standard", "--", DIR)).map((path) => ["A", path]);
  return {
    changes: [...changes, ...untracked].map(([status, path]) => ({
      status,
      name: path.slice(DIR.length + 1),
      sql: status === "A" ? readFileSync(path, "utf8") : undefined,
    })),
    existing: lines(git("ls-tree", "--name-only", base, `${DIR}/`)).map((path) => basename(path)),
  };
}

if (import.meta.main) {
  const { changes, existing } = readChanges(process.argv[2] ?? "origin/main");
  const { errors, notices } = checkMigrations(changes, existing);
  const print = (kind, text) => console.log(process.env.GITHUB_ACTIONS ? `::${kind}::${text}` : text);
  notices.forEach((text) => print("warning", text));
  errors.forEach((text) => print("error", text));
  if (errors.length) process.exit(1);
  console.log(`DB の変更 ${changes.length} 件に、問題は見つからなかった`);
}
