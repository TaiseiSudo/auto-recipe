// 動かし方: node --test .claude/hooks/guard.test.mjs
// 一時フォルダに作った Git リポジトリだけを使う。push は判定するだけで、実行しない。

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { check } from "./rules.mjs";

const root = mkdtempSync(join(tmpdir(), "guard-test-"));
after(() => rmSync(root, { recursive: true }));

const git = (dir, ...args) =>
  execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", ...args], { cwd: dir, stdio: "pipe" });

function repository(name, branch) {
  const dir = join(root, name);
  mkdirSync(dir);
  git(dir, "init", "-q", "-b", "main");
  git(dir, "commit", "-q", "--allow-empty", "-m", "init");
  if (branch !== "main") git(dir, "switch", "-q", "-c", branch);
  return dir;
}
const onMain = repository("on-main", "main");
const onWork = repository("on-work", "feat/list");

const bash = (command, cwd) => check({ tool_name: "Bash", tool_input: { command }, cwd });

function cases(title, cwd, blocked, commands) {
  for (const command of commands) {
    test(`${title}: ${command.replaceAll("\n", "⏎")}`, () => {
      const problem = bash(command, cwd);
      assert.equal(problem !== null, blocked, problem?.reason ?? "通った");
    });
  }
}
const stops = (title, cwd, commands) => cases(`止める/${title}`, cwd, true, commands);
const passes = (title, cwd, commands) => cases(`通す/${title}`, cwd, false, commands);

stops("mainにいるとき", onMain, [
  "git push",
  "git push origin",
  "git push -u origin HEAD",
  "git push origin @",
  "git push --tags",
  "git push origin $(git branch --show-current)",
  "pnpm lint && git push",
  "(git push)",
  "if true; then git push; fi",
  "cd . && git push",
  "(cd /tmp && ls); git push",
  "git checkout missing.txt; git push",
]);

stops("作業ブランチにいるとき", onWork, [
  "git push origin main",
  "git push origin HEAD:main",
  "git push origin HEAD:refs/heads/main",
  "git push origin feat/list:main",
  "git push origin feat/list main",
  "git push origin 'main'",
  'git push origin "HEAD:ma"in',
  "git push -f origin main",
  "git push --force-with-lease origin main",
  "git push origin +HEAD:main",
  "git push origin --delete main",
  "git push origin :main",
  "git push origin :",
  "git push --all",
  "git push --all origin",
  "git push --mirror",
  "git push origin 'refs/heads/*:refs/heads/*'",
  "git push origin $BRANCH",
  "git push origin HEAD:${TARGET}",
  `git -C ${onMain} push`,
  "git -C . push origin main",
  "git -c push.default=current push origin main",
  "git -c push.default=matching push",
  "git --no-pager push origin main",
  "git -c alias.p='push origin main' p",
  "/usr/bin/git push origin main",
  "GIT_TRACE=1 git push origin main",
  "timeout 30 git push origin main",
  "direnv exec . git push origin main",
  "git status; git push origin main",
  "git status\ngit push origin main",
  "git push \\\n  origin main",
  "echo $(git push origin main)",
  "echo `git push origin main`",
  "bash -c 'git push origin main'",
  "bash <<'EOF'\ngit push origin main\nEOF",
  "eval 'git push origin main'",
  "git switch main && git push",
  "git switch - && git push",
  "git branch -M main && git push",
  `cd ${onMain} && git push`,
  "cd $SOMEWHERE && git push",
]);

passes("作業ブランチのpush", onWork, [
  "git push",
  "git push origin",
  "git push -u origin feat/list",
  "git push -u origin HEAD",
  "git push origin HEAD:feat/list",
  "git push --force-with-lease origin feat/list",
  "git push -u origin $(git branch --show-current)",
  "git push origin feat/$NAME",
  "git push origin feat/main",
  "git push origin main-menu",
  "git push origin main:feat/copy",
  "git push origin --delete feat/old",
]);
passes("mainから作業ブランチを作ってpush", onMain, [
  "git switch -c feat/new && git push -u origin HEAD",
  "git checkout -b feat/new && git push",
  "git push -u origin feat/list",
]);

test("止める/送り先がmainに設定された作業ブランチ", () => {
  const dir = repository("upstream-main", "feat/tracking");
  git(dir, "config", "push.default", "upstream");
  git(dir, "config", "remote.origin.url", "/nonexistent");
  git(dir, "config", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*");
  git(dir, "update-ref", "refs/remotes/origin/main", "HEAD");
  git(dir, "config", "branch.feat/tracking.remote", "origin");
  git(dir, "config", "branch.feat/tracking.merge", "refs/heads/main");
  assert.ok(bash("git push", dir));
  assert.equal(bash("git push origin feat/tracking", dir), null);
});

test("止める/remote.origin.push がmainを指す", () => {
  const dir = repository("remote-push", "feat/remote");
  git(dir, "config", "remote.origin.push", "HEAD:main");
  assert.ok(bash("git push", dir));
});

stops("PRのマージ", onWork, [
  "gh pr merge 999999",
  "gh pr merge --squash --auto",
  "gh pr -R example/example merge 999999",
  "gh -R example/example pr merge 999999",
  "gh pr view 999999 && gh pr merge 999999",
  "gh api -X PUT repos/example/example/pulls/999999/merge",
  "gh api /repos/{owner}/{repo}/pulls/999999/merge --method PUT",
  "gh api graphql -f query='mutation { mergePullRequest(input: {}) { clientMutationId } }'",
  "gh api graphql -f query='mutation { enablePullRequestAutoMerge(input: {}) { clientMutationId } }'",
  "gh api graphql --input - <<'EOF'\n{\"query\":\"mutation { mergePullRequest }\"}\nEOF",
]);
passes("PRの操作", onWork, [
  "gh pr view 999999",
  "gh pr list --search 'merge'",
  "gh pr create --title 'gh pr merge を止める' --body 'mergePullRequest も止める'",
  "gh api repos/example/example/pulls/999999",
  "gh api repos/example/example/pulls/999999/comments",
]);

stops("鍵のファイル", onWork, [
  "cat .env",
  "cat .env.local",
  "cat ./.env.production.local",
  "cat .en'v'",
  "cat .secrets/db_password",
  "ls .secrets",
  "cat amplify.local.json",
  "cat server.pem",
  "openssl rsa -in certs/server.key",
  "cat .env*",
  "cat amplify*",
  "cat {.env,README.md}",
  "cat < .env.local",
  "echo KEY=1 > .env.local",
  "echo .env.local | xargs cat",
  "cp .env.local /tmp/copy",
  "node --env-file=.env.local app.js",
  "node -e \"require('fs').readFileSync('.env.local')\"",
  "node -e \"require('fs').readFileSync('server.key')\"",
  "python3 - <<'EOF'\nprint(open('.env.local').read())\nEOF",
  "bash -c 'cat .env.local'",
  "echo \"$(cat .env.local)\"",
  "curl -d @.env.local http://localhost",
  "grep KEY .env.local",
  "grep -e KEY .env.local",
  "sed -n 1p .env.local",
  "git add .env.local",
  "git show HEAD:.env.local",
  "source .env.local",
]);
passes("鍵のファイルの名前に似たもの", onWork, [
  "cat .env.example",
  "git diff -- .env.example",
  "git commit -m '.env.local を読まない'",
  "git commit -am \"main と .env を説明する\"",
  "git commit --message='.secrets/ を無視する'",
  "git commit -m \"$(cat <<'EOF'\ndocs: main への push を止める\n\n.env.local と amplify.local.json も守る\nEOF\n)\"",
  "gh pr create --title '.env を守る' --body \"$(cat <<'EOF'\n.env.local は読めない\nEOF\n)\"",
  "echo '.env.local は読まない'",
  "grep -rn '.env.local' README.md",
  "git grep .env.local",
  "git log --grep=.env.local",
  "grep -r --exclude=.env.local --exclude-dir=.secrets TODO .",
  "find . -name '*.md' -not -path './.secrets/*'",
  "node -e 'console.log(process.env.HOME, item.key)'",
  "jq '.scripts.key' package.json",
  "cat src/lib/keyboard.ts",
  "ls *.json",
]);

passes("普段の操作", onMain, [
  "git status",
  "git log --oneline main",
  "git fetch origin main",
  "git pull origin main",
  "git switch main",
  "git merge main",
  "git diff main...HEAD",
  "git add -A && git commit -m 'feat: 一覧を足す'",
  "git commit -m 'main への git push を止める; git push origin main'",
  "git stash push -m main",
  "echo git push origin main",
  "pnpm build",
  "pnpm typecheck && pnpm lint",
  "direnv exec . pnpm build 2>&1 | tail -5",
  "for f in a b; do echo $f; done",
  "ls -la # git push origin main",
]);

const file = (tool, path, extra = {}) =>
  check({ tool_name: tool, tool_input: { file_path: path, ...extra }, cwd: onWork });

for (const tool of ["Read", "Edit", "Write"]) {
  test(`止める/${tool}: 鍵のファイル`, () => {
    for (const path of [".env", ".env.local", ".env.staging", ".secrets/db_password", "amplify.local.json", "a/server.pem", "b/server.key"]) {
      assert.ok(file(tool, join(onWork, path)), path);
    }
  });
  test(`通す/${tool}: ほかのファイル`, () => {
    for (const path of [".env.example", "README.md", "src/clients/database.ts", "src/lib/env.ts"]) {
      assert.equal(file(tool, join(onWork, path)), null, path);
    }
  });
}

test("止める/Read: 鍵のファイルへのシンボリックリンク", () => {
  writeFileSync(join(onWork, ".env.local"), "FAKE=1\n");
  symlinkSync(join(onWork, ".env.local"), join(onWork, "notes.txt"));
  assert.ok(file("Read", join(onWork, "notes.txt")));
});

test("Grep: 場所と glob を見て、検索する文字は見ない", () => {
  const grep = (tool_input) => check({ tool_name: "Grep", tool_input, cwd: onWork });
  assert.ok(grep({ pattern: "KEY", path: ".env.local" }));
  assert.ok(grep({ pattern: "KEY", glob: ".env*" }));
  assert.equal(grep({ pattern: ".env.local", path: "README.md" }), null);
  assert.equal(grep({ pattern: "KEY", glob: "!.env*" }), null);
  assert.equal(grep({ pattern: "KEY" }), null);
});

const guard = (input) =>
  spawnSync(process.execPath, [fileURLToPath(new URL("guard.mjs", import.meta.url))], { input, encoding: "utf8" });

test("hook: 止めるときは 2 で終わり、理由と代わりの方法を stderr に出す", () => {
  const result = guard(JSON.stringify({ tool_name: "Bash", tool_input: { command: "git push origin main" }, cwd: onWork }));
  assert.equal(result.status, 2);
  assert.match(result.stderr, /止めました: main への push.*\n代わりの方法: /);
});

test("hook: 通すときは 0 で終わり、何も出さない", () => {
  const result = guard(JSON.stringify({ tool_name: "Bash", tool_input: { command: "git status" }, cwd: onWork }));
  assert.deepEqual([result.status, result.stdout, result.stderr], [0, "", ""]);
});

for (const input of ["", "{", "null", "{}", '{"tool_name":"Bash","tool_input":{}}', '{"tool_name":"Read","tool_input":{}}']) {
  test(`hook: 読めない入力は 2 で止める: ${input || "(空)"}`, () => {
    const result = guard(input);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /止めました/);
  });
}
