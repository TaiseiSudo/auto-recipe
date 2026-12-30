// 動かし方: node --test scripts/ci/check-pr-body.test.mjs

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkPrBody } from "./check-pr-body.mjs";

const EVIDENCE = `検証したコミット:a1b2c3d

| 条件 | 結果 |
|---|---|
| 0を断る | 合格 |
| 実機で開く | 未確認 |

### 0を断る
- 手順:0を入れる
- 期待:断る
- 実際:断った

### 実機で開く
- 未確認:実機が要る`;
const body = ({ files = "| `app/page.tsx` | 画面 |", evidence = EVIDENCE } = {}) => `<!-- 説明 -->
## 1. 目的と範囲
目的
## 2. 処理の流れ
流れ
## 3. 異常時の挙動
該当なし:動きを変えない
## 4. ファイルごとの説明
${files}
## 5. 設計との対応
一致
## 6. テストの証跡
${evidence}
## 7. 影響と戻し方
なし
## 8. 申し送り
なし`;
const FILE = { status: "M", path: "app/page.tsx", lines: 10 };
const check = (pr = {}) => checkPrBody({ title: "feat: 画面を足す", body: body(), files: [FILE], changedSince: () => false, ...pr });
const stops = (name, pr, pattern, count = 1) =>
  test(`止める: ${name}`, () => {
    const { errors } = check(pr);
    assert.equal(errors.length, count, errors.join("\n"));
    assert.match(errors[0], pattern);
  });
const passes = (name, pr) => test(`通す: ${name}`, () => assert.deepEqual(check(pr), { errors: [], notices: [] }));

passes("そろった本文", {});
passes("改行が CRLF", { body: body().replaceAll("\n", "\r\n") });
passes("証跡が「該当なし」と理由", { body: body({ evidence: "検証したコミット:a1b2c3d\n該当なし:文書だけ" }) });
passes("手順、期待、実際が表の列", {
  body: body({ evidence: "検証したコミット:`a1b2c3d`\n### 量\n| 手順 | 期待 | 実際 |\n|---|---|---|\n| 0 | 断る | 断った |" }),
});
passes("手順の代わりに入力の列がある", {
  body: body({ evidence: "検証したコミット:a1b2c3d\n### 量\n| 入力 | 期待 | 実際 |\n|---|---|---|\n| 0 | 断る | 断った |" }),
});
passes("ファイルの説明が箇条書き", { body: body({ files: "- `app/page.tsx`:画面" }) });
passes("全角のコロン", { body: body({ evidence: EVIDENCE.replaceAll(":", "\uff1a") }) });
passes("手順が次の行からの箇条書き、実際がコードの枠", {
  body: body({ evidence: "検証したコミット:a1b2c3d\n### 量\n- 手順:\n  1. 0を入れる\n- 期待:断る\n- 実際:\n\n```text\n断った\n```" }),
});
passes("コードの枠の中に見出しがある", { body: body({ evidence: `${EVIDENCE}\n\`\`\`text\n## 4. ファイルごとの説明\n### 出力\n\`\`\`` }) });
passes("コードの枠と文中のコードに「<!--」があり、後ろに別のコメントがある", {
  body: body({ evidence: `${EVIDENCE}\n文中の \`<!--\`\n\`\`\`text\n<!--\n\`\`\`` }).replace("## 8.", "<!-- 説明 -->\n## 8."),
});
passes("複数の行のコメントの中に、見出しとコードの枠がある", { body: body().replace("\n流れ\n", "\n<!--\n## 4. ファイルごとの説明\n```\n-->流れ\n") });
passes("文書だけの変更に、検証したコミットがない", {
  files: [{ status: "M", path: "docs/a.md", lines: 1 }],
  body: body({ files: "- `docs/a.md`:説明", evidence: "該当なし:文書だけ" }),
});

for (const title of ["画面を足す", "test: 画面", "feat 画面", "feat:画面", "Feat: 画面"]) stops(`題名「${title}」`, { title }, /題名/);
for (const heading of body().match(/^## .+$/gm)) {
  test(`止める: ${heading} がない`, () => {
    assert.ok(check({ body: body().replace(heading, "") }).errors.some((text) => text.includes(`「${heading}」がない`)));
  });
}
stops("コメントだけの項目", { body: body().replace("目的\n## 2", "<!-- 何のためか -->\n## 2") }, /1\. 目的と範囲:空/);
test("止める: 閉じていないコメントの後にある証跡", () => {
  const { errors } = check({ body: body({ evidence: `<!--\n${EVIDENCE}` }) });
  assert.match(errors.join("\n"), /6\. テストの証跡:空[^]*検証したコミット/);
});
stops("複数の行のコメントだけの項目", { body: body().replace("目的\n## 2", "<!-- 何の\nためか -->\n## 2") }, /1\. 目的と範囲:空/);
stops("説明のないファイル", { files: [FILE, { ...FILE, path: "app/new.tsx" }] }, /app\/new\.tsx/);
stops("名前が途中まで同じファイル", { files: [FILE, { ...FILE, path: "app/page.ts" }] }, /app\/page\.ts`/);
stops("ほかの項目だけに書いたファイル", { body: body({ files: "なし" }).replace("\n流れ\n", "\n`app/page.tsx`\n") }, /ファイルごとの説明/);
stops("ほかのファイルの説明にだけ出てくるファイル", { body: body({ files: "| `app/a.tsx` | `app/page.tsx` から呼ぶ。`app/` にある |" }) }, /`app\/page\.tsx` の説明がない/);
stops("説明が空のファイル", { body: body({ files: "| `app/page.tsx` | |" }) }, /`app\/page\.tsx` の説明がない/);
stops("検証したコミットがない", { body: body({ evidence: EVIDENCE.replace("a1b2c3d", "") }) }, /番号」がない/);
stops("検証したコミットが PR にない", { changedSince: () => undefined }, /この PR にない/);
stops("証跡の後にコードが変わった", { changedSince: () => true }, /取り直す/);
stops("条件の見出しがない", { body: body({ evidence: "検証したコミット:a1b2c3d\nすべて合格" }) }, /条件ごと/);
for (const label of ["手順", "期待", "実際"]) {
  stops(`${label}がない`, { body: body({ evidence: EVIDENCE.replace(new RegExp(`- ${label}.*\n`), "") }) }, new RegExp(`「0を断る」:${label} がない`));
}
for (const label of ["手順", "期待", "実際"]) {
  stops(`${label}の値が空`, { body: body({ evidence: EVIDENCE.replace(new RegExp(`(- ${label}:).*`), "$1") }) }, new RegExp(`「0を断る」:${label} がない`));
}
stops("証跡の表に行がない", { body: body({ evidence: "検証したコミット:a1b2c3d\n### 量\n| 手順 | 期待 | 実際 |\n|---|---|---|" }) }, /手順、期待、実際 がない/);
stops("条件の中だけの「該当なし」", { body: body({ evidence: EVIDENCE.replace(/- 手順[^]*断った/, "- 該当なし:理由") }) }, /「0を断る」:手順、期待、実際 がない/);
stops("一覧は合格、見出しの中は未確認", { body: body({ evidence: EVIDENCE.replace("開く | 未確認", "開く | 合格") }) }, /「実機で開く」:「未確認」かどうか/);
stops("一覧は未確認、見出しの中は実際", { body: body({ evidence: EVIDENCE.replace("断る | 合格", "断る | 未確認") }) }, /「0を断る」:「未確認」かどうか/);
stops("一覧に合格があるのに、見出しがなく「該当なし」", { body: body({ evidence: `${EVIDENCE.split("\n| 実機")[0]}\n\n該当なし:理由` }) }, /条件ごと|0を断る/, 2);
for (const head of ["| 合格条件 | 結果 |\n|---|---|\n", "| # | 条件 | 結果 |\n|---|---|---|\n| 1 "]) {
  stops(`一覧「${head.split("\n")[0]}」だけにある条件`, { body: body({ evidence: `${EVIDENCE}\n\n${head}| 文字を断る | 合格 |` }) }, /文字を断る/);
}
stops("期待の列がある一覧だけにある条件", {
  body: body({ evidence: EVIDENCE.replace(/\| 条件[^]*?\n\n/, "| 条件 | 期待 | 実際 |\n|---|---|---|\n| 0を断る | 断る | 断った |\n| 文字を断る | 断る | 合格 |\n\n") }),
}, /文字を断る/);
stops("実際が「合格」だけ", { body: body({ evidence: EVIDENCE.replace("断った", "合格") }) }, /起きたこと/);
stops("証跡の表に、実際が「合格」だけの行がある", {
  body: body({ evidence: "検証したコミット:a1b2c3d\n### 量\n| 手順 | 期待 | 実際 |\n|---|---|---|\n| 0 | 断る | 断った |\n| 1 | 通す | 合格 |" }),
}, /起きたこと/);
stops("証跡の表に、実際が空の行がある", {
  body: body({ evidence: "検証したコミット:a1b2c3d\n### 量\n| 手順 | 期待 | 実際 |\n|---|---|---|\n| 0 | 断る | 断った |\n| 1 | 通す | |" }),
}, /実際 がない/);
test("止める: 未確認の理由がない", () => {
  const { errors } = check({ body: body({ evidence: EVIDENCE.replace("未確認:実機が要る", "未確認:") }) });
  assert.match(errors[0], /「実機で開く」:手順、期待、実際 がない/);
});
stops("一覧だけにある条件", { body: body({ evidence: EVIDENCE.replace("| 実機で開く", "| 文字を断る | 合格 |\n| 実機で開く") }) }, /文字を断る/);

test("本文が空なら、8項目すべてを挙げる", () => {
  assert.equal(check({ body: "" }).errors.filter((text) => text.startsWith("本文:")).length, 8);
});
test("ひな形の空欄のままなら、8項目すべてを止める", () => {
  const template = readFileSync(new URL("../../.github/pull_request_template.md", import.meta.url), "utf8");
  const { errors } = check({ body: template });
  for (const number of [1, 2, 3, 4, 5, 7, 8]) assert.ok(errors.some((text) => new RegExp(`^${number}\\. .*:空`).test(text)), `${number}`);
  assert.ok(errors.some((text) => text.includes("### 条件")));
});
test("文書も300行に数え、名前を変えたテストにも注意を出す", () => {
  const { notices } = check({
    files: [{ status: "M", path: "docs/a.md", lines: 301 }, { status: "R", from: "tests/e2e/a.spec.ts", path: "old/a.ts", lines: 0 }],
    body: body({ files: "- `docs/a.md`、`old/a.ts`:整理" }),
  });
  assert.equal(notices.length, 2);
  assert.match(notices.join("\n"), /301 行[^]*tests\/e2e\/a\.spec\.ts/);
});
test("止めずに注意を出す: フォルダでの説明、300行超え、既存のテストの変更", () => {
  const { errors, notices } = check({
    files: [{ status: "A", path: "app/a.ts", lines: 301 }, { status: "M", path: "tests/e2e/a.spec.ts", lines: 900 }, { status: "M", path: "pnpm-lock.yaml", lines: 900 }],
    body: body({ files: "- `app/`:画面\n- `tests/e2e/a.spec.ts`、`pnpm-lock.yaml`:画面に合わせた" }),
  });
  assert.deepEqual(errors, []);
  assert.match(notices.join("\n"), /`app\/`[^]*301 行[^]*a\.spec\.ts/);
  assert.equal(notices.length, 3);
});

// Git と、GitHub が渡すファイルを読む所まで、一時フォルダのリポジトリで動かす
const root = mkdtempSync(join(tmpdir(), "check-pr-body-"));
after(() => rmSync(root, { recursive: true }));

test("Git の差分と PR の情報から調べる", () => {
  const git = (...args) =>
    execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", ...args], { cwd: root, encoding: "utf8", stdio: "pipe" }).trim();
  const write = (path, text) => writeFileSync(join(root, path), text);
  const commit = (message) => {
    git("add", ".");
    git("commit", "-q", "-m", message);
    return git("rev-parse", "HEAD");
  };
  const run = (verified, { login = "someone", files = "- `app/page.tsx`、`docs/メモ.md`:画面", args = [] } = {}) => {
    const text = body({ files, evidence: EVIDENCE.replace("a1b2c3d", verified) });
    const pull = { title: "feat: 画面を足す", body: text, user: { login }, base: { sha: git("rev-parse", "main") }, head: { sha: git("rev-parse", "HEAD") } };
    writeFileSync(join(root, "../", `${root.split("/").at(-1)}.json`), JSON.stringify({ pull_request: pull }));
    return spawnSync(process.execPath, [fileURLToPath(new URL("./check-pr-body.mjs", import.meta.url)), ...args], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, GITHUB_ACTIONS: "", GITHUB_EVENT_PATH: `${root}.json` },
    });
  };
  after(() => rmSync(`${root}.json`, { force: true }));

  mkdirSync(join(root, "app"));
  mkdirSync(join(root, "docs"));
  git("init", "-q", "-b", "main");
  write("app/other.ts", "1\n");
  commit("init");
  git("switch", "-q", "-c", "work");
  write("app/page.tsx", "1\n");
  write("docs/メモ.md", "1\n");
  const verified = commit("page");
  assert.equal(run(verified).status, 0, run(verified).stdout);
  assert.match(run(verified, { files: "- `app/page.tsx`:画面" }).stdout, /docs\/メモ\.md/);
  assert.match(run("0000000").stdout, /この PR にない/);

  write("docs/メモ.md", "2\n");
  commit("docs");
  assert.equal(run(verified).status, 0); // 文書だけ

  git("switch", "-q", "main");
  write("app/other.ts", "2\n");
  commit("other");
  git("switch", "-q", "work");
  git("merge", "-q", "--no-edit", "main");
  assert.equal(run(verified).status, 0, run(verified).stdout); // main の取り込みだけ

  write("app/page.tsx", "2 \n");
  commit("page 2");
  assert.match(run(verified).stdout, /取り直す/);
  assert.equal(run(verified).status, 1);
  assert.equal(run(git("rev-parse", "HEAD")).status, 0);
  assert.equal(run(verified, { login: "dependabot[bot]" }).status, 0);

  // 手元では、コミットしていない変更と、Git に入れていないファイルも調べる
  const local = () => {
    writeFileSync(`${root}.md`, body({ files: "- `app/page.tsx`、`docs/メモ.md`:画面", evidence: EVIDENCE.replace("a1b2c3d", git("rev-parse", "HEAD")) }));
    return run(verified, { args: ["feat: 画面を足す", `${root}.md`] });
  };
  after(() => rmSync(`${root}.md`, { force: true }));
  git("update-ref", "refs/remotes/origin/main", "main");
  assert.equal(local().status, 0, local().stdout);
  write("app/new.tsx", "1\n");
  assert.match(local().stdout, /app\/new\.tsx/);
  assert.match(local().stdout, /取り直す/);
  write("app/new.tsx", "1\n".repeat(301));
  assert.match(local().stdout, /変更が 30\d 行/);
  rmSync(join(root, "app/new.tsx"));
  write("app/page.tsx", "3\n");
  assert.match(local().stdout, /取り直す/);
  git("checkout", "-q", ".");

  // 名前を変えたテスト
  mkdirSync(join(root, "tests"));
  write("tests/a.spec.ts", "test\n".repeat(20));
  git("switch", "-q", "-c", "base2");
  const base = commit("test");
  git("mv", "tests/a.spec.ts", "app/a.ts");
  commit("rename");
  git("update-ref", "refs/remotes/origin/main", base);
  assert.match(local().stdout, /既存のテスト `tests\/a\.spec\.ts`/);
});
