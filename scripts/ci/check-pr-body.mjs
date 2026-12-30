// PR の題名と本文に、決めた項目、全ファイルの説明、証跡がそろっているかを調べる。中身が正しいかは人が見る。
// CI:GitHub が渡す PR の情報(GITHUB_EVENT_PATH)を読む
// 手元:node scripts/ci/check-pr-body.mjs 題名 本文のファイル

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const SECTIONS = [
  "目的と範囲",
  "処理の流れ",
  "異常時の挙動",
  "ファイルごとの説明",
  "設計との対応",
  "テストの証跡",
  "影響と戻し方",
  "申し送り",
];
const TITLE = /^(?:feat|fix|db|ci|deps|docs|refactor): \S/;
const BOILERPLATE = "ここにない点に問題がない、という意味ではない。";
const MAX_LINES = 300;
const isTest = (path) => /^tests\/|\.test\.[a-z]+$/.test(path);
const isGenerated = (path) => /(?:^|\/)(?:pnpm-lock\.yaml|flake\.lock|database\.types\.ts)$/.test(path);
const isDocument = (path) => path.endsWith(".md");

/** コメントと、コードの枠の中を空にする。出力の中の「## 」や「期待」を、本文と取り違えないため */
function visibleText(body) {
  let fence = "";
  let hidden = false; // コメントの中。閉じていなければ、最後まで見えないとみなす
  const withoutComments = (line) => {
    let shown = "";
    for (let i = 0; i < line.length; ) {
      let next = i + 1;
      if (hidden) {
        const end = line.indexOf("-->", i);
        hidden = end < 0;
        next = hidden ? line.length : end + 3;
      } else if (line.startsWith("<!--", i)) {
        hidden = true;
        next = i + 4;
      } else {
        // `<!--` のように、文中のコードに書いたものはコメントではない
        const ticks = /^`*/.exec(line.slice(i))[0];
        const end = ticks ? line.indexOf(ticks, i + ticks.length) : -1;
        if (ticks) next = (end < 0 ? i : end) + ticks.length;
        shown += line.slice(i, next);
      }
      i = next;
    }
    return shown;
  };
  return body
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => {
      const mark = hidden ? undefined : /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
      if (fence) {
        if (mark?.startsWith(fence) && line.trim() === mark) fence = "";
        return "";
      }
      if (mark) fence = mark;
      return mark ? "(コード)" : withoutComments(line);
    })
    .join("\n");
}

/** ひな形の空欄のままか。値のない「- 含む:」、表の見出しだけ、定型文だけを、空とみなす */
function isBlank(text) {
  const rows = text.split("\n").filter((line) => line.trim() && line.trim() !== BOILERPLATE);
  const table = rows.filter((line) => line.trim().startsWith("|"));
  const others = rows.filter((line) => !line.trim().startsWith("|") && !/^\s*[-*]\s+[^:\uff1a]+[:\uff1a]\s*$/.test(line));
  return !others.length && (!table.length || /^[\s|:-]+$/.test(table.at(-1)));
}

/** 見出しごとに分ける */
function splitBy(text, pattern) {
  const heads = [...text.matchAll(pattern)];
  return heads.map((head, i) => ({
    name: head[1].trim(),
    text: text.slice(head.index + head[0].length, heads[i + 1]?.index),
  }));
}

const cells = (line) => line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
const plain = (text) => text.replace(/[`*]/g, "").replace(/\s+/g, " ").trim();

/** 「- 期待:値」の値。続きの行に書いたものと、表の列も含む。なければ空の文字列 */
function labeled(text, label) {
  const lines = text.split("\n");
  const start = new RegExp(`^\\s*(?:[-*]\\s+)?\\**${label}\\**\\s*[:\\uff1a]\\**(.*)$`);
  const values = [];
  lines.forEach((line, i) => {
    const value = start.exec(line)?.[1].trim();
    if (value) values.push(value);
    else if (value === "") {
      // 値が次の行からのとき。同じ深さの「- 」か「名前:」で終わる
      const depth = /^\s*/.exec(line)[0].length;
      for (const next of lines.slice(i + 1)) {
        if (!next.trim()) continue;
        if (next.search(/\S/) <= depth && /^\s*(?:[-*]\s|[^\s:\uff1a]{1,10}[:\uff1a])/.test(next)) break;
        values.push(next.trim());
      }
    }
  });
  let column = -1;
  for (const line of lines) {
    if (!line.trim().startsWith("|")) column = -1;
    else if (column < 0) column = cells(line).map(plain).indexOf(label);
    else if (!/^[\s|:-]+$/.test(line)) {
      if (!cells(line)[column]) return ""; // 1行でも空なら、ないとみなす
      values.push(cells(line)[column]);
    }
  }
  return values.filter(Boolean).join("\n");
}

/** 一覧の表の行。「条件」か「合格条件」の列がある表を、一覧とみなす。「### 条件」の中で「期待」の列もある表は、証跡なので除く */
function listRows(text) {
  const rows = [];
  let column;
  let inBlock = false;
  for (const line of text.split("\n")) {
    if (line.startsWith("### ")) inBlock = true;
    if (!line.trim().startsWith("|")) column = undefined;
    else if (column === undefined) {
      const heads = cells(line).map(plain);
      column = inBlock && heads.includes("期待") ? -1 : heads.findIndex((head) => /^(?:合格)?条件$/.test(head));
    } else if (column >= 0 && !/^[\s|:-]+$/.test(line)) {
      const row = cells(line);
      rows.push({ name: plain(row[column] ?? ""), unchecked: row.some((cell, i) => i !== column && cell.includes("未確認")) });
    }
  }
  return rows;
}

/** ファイルの説明。表は1列目、箇条書きは先頭に `パス` があり、その後に説明があるものだけを数える */
function describedPaths(text) {
  const paths = [];
  for (const line of text.split("\n")) {
    const [first, ...rest] = line.trim().startsWith("|") ? cells(line) : (/^\s*[-*]\s+((?:`[^`]+`[、,\s]*)+)(.*)$/.exec(line)?.slice(1) ?? [""]);
    if (!/[^\s:\uff1a|]/.test(rest.join(""))) continue;
    for (const [, path] of first.matchAll(/`([^`]+)`/g)) paths.push(path);
  }
  return paths;
}

function checkEvidence(text) {
  const errors = [];
  const blocks = splitBy(text, /^### +(.+)$/gm);
  const list = listRows(text);
  if (!blocks.length && !list.length && /^\s*(?:[-*]\s+)?該当なし\s*[:\uff1a(\uff08]\s*\S/m.test(text)) return [];
  if (!blocks.length) errors.push("6. テストの証跡:条件ごとの「### 条件」がない。証跡が要らないときは「該当なし:理由」と書く");
  for (const block of blocks) {
    if (labeled(block.text, "未確認")) continue;
    const missing = ["手順", "期待", "実際"].filter((label) => !labeled(block.text, label) && !(label === "手順" && labeled(block.text, "入力")));
    if (missing.length) errors.push(`6. テストの証跡「${block.name}」:${missing.join("、")} がない。確かめていないときは「未確認:理由」と書く`);
    if (/^(?:合格|成功|OK)。?$/im.test(labeled(block.text, "実際"))) {
      errors.push(`6. テストの証跡「${block.name}」:「実際」に、起きたことを書く。「合格」だけでは確かめられない`);
    }
  }
  // 一覧の表にあって、証跡がない条件を見つける
  const byName = new Map(blocks.map((block) => [plain(block.name), block]));
  for (const { name, unchecked } of list) {
    const block = byName.get(name);
    if (!block) errors.push(`6. テストの証跡:一覧の「${name}」に、同じ名前の「### 条件」がない`);
    else if (unchecked !== Boolean(labeled(block.text, "未確認"))) errors.push(`6. テストの証跡「${name}」:「未確認」かどうかが、一覧と見出しの中で違う`);
  }
  return errors;
}

/**
 * @param {{ title: string, body: string, files: { status: string, path: string, from?: string, lines: number }[],
 *   changedSince: (commit: string) => boolean | undefined }} pr
 *   changedSince は、そのコミットの後にコードが変わったか。コミットが PR にないときは undefined
 */
export function checkPrBody({ title, body, files, changedSince }) {
  const errors = [];
  const notices = [];
  if (!TITLE.test(title)) errors.push("題名:先頭を feat、fix、db、ci、deps、docs、refactor のどれかにする。例「feat: 食材の一覧を見る」");

  const found = splitBy(visibleText(body), /^## +(.+)$/gm);
  const section = {};
  SECTIONS.forEach((name, i) => {
    const heading = `${i + 1}. ${name}`;
    const text = found.find((item) => item.name === heading)?.text;
    if (text === undefined) errors.push(`本文:「## ${heading}」がない`);
    else if (isBlank(text)) errors.push(`${heading}:空になっている。当てはまらないときは「該当なし」と理由を書く`);
    section[name] = text ?? "";
  });

  const written = describedPaths(section["ファイルごとの説明"]);
  const folders = written.filter((name) => name.endsWith("/"));
  const covered = new Set();
  for (const { path } of files) {
    if (written.includes(path)) continue;
    const folder = folders.find((name) => path.startsWith(name));
    if (folder) covered.add(folder);
    else errors.push(`4. ファイルごとの説明:\`${path}\` の説明がない`);
  }
  for (const folder of covered) notices.push(`4. ファイルごとの説明:\`${folder}\` は、フォルダでまとめて書いてある。中のファイルは差分で見る`);

  if (!isBlank(section["テストの証跡"])) errors.push(...checkEvidence(section["テストの証跡"]));
  const code = files.filter(({ path }) => !isDocument(path));
  if (code.length) {
    const commit = /検証したコミット\s*[:\uff1a]\s*`?([0-9a-f]{7,40})\b/.exec(section["テストの証跡"])?.[1];
    const changed = commit && changedSince(commit);
    if (!commit) errors.push("6. テストの証跡:「検証したコミット:番号」がない");
    else if (changed === undefined) errors.push(`6. テストの証跡:検証したコミット ${commit} が、この PR にない`);
    else if (changed) errors.push(`6. テストの証跡:検証したコミット ${commit} の後に、コードが変わっている。証跡を取り直す`);
  }

  const size = files.filter(({ path }) => !isTest(path) && !isGenerated(path)).reduce((sum, file) => sum + file.lines, 0);
  if (size > MAX_LINES) notices.push(`変更が ${size} 行ある(目安は ${MAX_LINES} 行。テストと自動生成を除く)。分けられない理由が本文にあるかを見る`);
  for (const { status, path, from = path } of files) {
    if (status !== "A" && isTest(from)) notices.push(`既存のテスト \`${from}\` が変わっている。緩めていないかを見る`);
  }
  return { errors, notices };
}

function git(...args) {
  return execFileSync("git", ["-c", "core.quotePath=false", ...args], { encoding: "utf8", maxBuffer: 2 ** 28 });
}

/** main から分かれた後の変更を比べる範囲。head がないときは、コミットしていない変更も含める */
const rangeOf = (base, head) => (head ? `${base}...${head}` : git("merge-base", base, "HEAD").trim());

const top = () => git("rev-parse", "--show-toplevel").trim();
const untrackedFiles = () => git("ls-files", "--others", "--exclude-standard", "--full-name", ":/").split("\n").filter(Boolean);

/** PR で変えたファイル。名前を変えたときは、元の名前を from に入れる */
export function readFiles(base, head) {
  const range = rangeOf(base, head);
  const rows = (...args) => git(...args).split("\n").filter(Boolean);
  const lines = new Map();
  for (const row of rows("diff", "--numstat", "--no-renames", range)) {
    const [added, removed, path] = row.split("\t");
    lines.set(path, (Number(added) || 0) + (Number(removed) || 0));
  }
  const files = rows("diff", "--name-status", range)
    .map((row) => row.split("\t"))
    .map((row) => ({ status: row[0][0], path: row.at(-1), from: row[1], lines: lines.get(row.at(-1)) ?? 0 }));
  const untracked = head ? [] : untrackedFiles();
  return [...files, ...untracked.map((path) => ({ status: "A", path, from: path, lines: readFileSync(`${top()}/${path}`, "utf8").split("\n").length - 1 }))];
}

/** その後に main を取り込んだだけなら、変わっていないとみなす。PR で変えた中身どうしを比べるため、行の番号は無視する */
export function readChangedSince(base, head) {
  const patch = (commit) =>
    git("diff", "--binary", "--full-index", rangeOf(base, commit), "--", ":/", ":(exclude,top)*.md")
      .replace(/^@@ .*$/gm, "@@")
      .replace(/^index .*$/gm, "");
  return (commit) => {
    try {
      execFileSync("git", ["merge-base", "--is-ancestor", commit, head ?? "HEAD"], { stdio: "ignore" });
    } catch {
      return undefined;
    }
    return patch(commit) !== patch(head) || (!head && untrackedFiles().some((path) => !isDocument(path)));
  };
}

if (import.meta.main) {
  const event = process.env.GITHUB_EVENT_PATH && !process.argv[2] ? JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8")).pull_request : undefined;
  if (event?.user.login === "dependabot[bot]") {
    console.log("Dependabot の PR なので、本文の8項目は調べない");
    process.exit(0);
  }
  const base = event?.base.sha ?? "origin/main";
  const head = event?.head.sha; // 手元では、コミットしていない変更も調べる
  const { errors, notices } = checkPrBody({
    title: event?.title ?? process.argv[2],
    body: event ? (event.body ?? "") : readFileSync(process.argv[3], "utf8"),
    files: readFiles(base, head),
    changedSince: readChangedSince(base, head),
  });
  // ファイル名や本文の改行で、別の命令を差し込まれないようにする
  const escape = (text) => text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
  const print = (kind, text) => console.log(process.env.GITHUB_ACTIONS ? `::${kind}::${escape(text)}` : text);
  notices.forEach((text) => print("warning", text));
  errors.forEach((text) => print("error", text));
  if (errors.length) process.exit(1);
  console.log("本文に、足りない項目は見つからなかった");
}
