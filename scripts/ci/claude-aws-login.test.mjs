// scripts/claude-aws-login.sh のテスト。CI の対象(scripts/ci/*.test.mjs)に入れるため、ここに置く。
// 偽の aws と、一時フォルダの HOME だけを使う。AWS と本物の認証には触れない。

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../claude-aws-login.sh", import.meta.url));
const root = mkdtempSync(join(tmpdir(), "claude-aws-login-test-"));
after(() => rmSync(root, { recursive: true }));

// 呼ばれたときの引数と環境変数を calls に残す
const FAKE = `#!/bin/bash
echo "$* | $AWS_CONFIG_FILE | $AWS_SHARED_CREDENTIALS_FILE | $AWS_LOGIN_CACHE_DIRECTORY | [$AWS_PROFILE$AWS_ACCESS_KEY_ID$AWS_REGION] $AWS_CLI_SESSION_ID_DISABLED" >> "$HOME/calls"
if [ "$1" = login ]; then
  mkdir -p "$AWS_LOGIN_CACHE_DIRECTORY"; echo fake > "$AWS_LOGIN_CACHE_DIRECTORY/a.json"; echo "login_session = x" >> "$AWS_CONFIG_FILE"
  exit "$FAKE_LOGIN_RC"
fi
[ "$FAKE_STS_RC" = 0 ] && echo "$FAKE_ARN"; exit "$FAKE_STS_RC"
`;

function run({ arn = "arn:aws:iam::123456789012:user/claude-entry", login = 0, sts = 0, prepare } = {}) {
  const home = mkdtempSync(join(root, "home-"));
  mkdirSync(join(home, "bin"));
  writeFileSync(join(home, "bin", "aws"), FAKE, { mode: 0o755 });
  prepare?.(home);
  const result = spawnSync("bash", [script], {
    encoding: "utf8",
    env: {
      HOME: home,
      PATH: `${home}/bin:${process.env.PATH}`,
      FAKE_ARN: arn,
      FAKE_LOGIN_RC: `${login}`,
      FAKE_STS_RC: `${sts}`,
      // 利用者の認証が混ざらないことを確かめるための値
      AWS_PROFILE: "owner",
      AWS_ACCESS_KEY_ID: "leak",
      AWS_REGION: "us-east-1",
    },
  });
  return { ...result, home, dir: join(home, ".config", "claude-aws") };
}
const mode = (path) => (statSync(path).mode & 0o777).toString(8);
const topLevel = (home) => readdirSync(home).filter((n) => n !== "calls" && n !== "bin").sort();

test("成功: プロファイルが2つでき、本人だけが読め、ほかの場所に書かない", () => {
  const r = run();
  assert.equal(r.status, 0, r.stderr);
  const config = readFileSync(join(r.dir, "config"), "utf8");
  assert.match(config, /\[profile claude-entry\]\nregion = ap-northeast-1\nlogin_session = x\n/);
  assert.match(config, /\[profile claude-readonly\]\nrole_arn = arn:aws:iam::123456789012:role\/claude-readonly\nsource_profile = claude-entry\n/);
  assert.equal(mode(r.dir), "700");
  assert.equal(mode(join(r.dir, "config")), "600");
  assert.ok(existsSync(join(r.dir, "login-cache", "a.json")));
  assert.deepEqual(topLevel(r.home), [".config"]);
  const calls = readFileSync(join(r.home, "calls"), "utf8").trim().split("\n");
  assert.equal(calls.length, 2);
  for (const c of calls) assert.ok(c.endsWith(`| ${r.dir}/config | ${r.dir}/credentials | ${r.dir}/login-cache | [] true`), c);
});

for (const [name, arn] of [
  ["owner", "arn:aws:iam::123456789012:user/owner"],
  ["root", "arn:aws:iam::123456789012:root"],
  ["似た名前", "arn:aws:iam::123456789012:user/claude-entry2"],
  ["ロール", "arn:aws:sts::123456789012:assumed-role/claude-entry/x"],
  ["空", ""],
]) {
  test(`相手違い(${name}): 失敗で終わり、認証を消す`, () => {
    const r = run({ arn });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /claude-entry ではない相手/);
    assert.deepEqual(readdirSync(r.dir), []);
  });
}

for (const [name, options] of [["サインイン", { login: 1 }], ["相手の確認", { sts: 255 }]]) {
  test(`失敗(${name}): 失敗で終わり、認証を残さない`, () => {
    const r = run(options);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /^失敗: /m);
    assert.deepEqual(readdirSync(r.dir), []);
  });
}
test("やり直し: 前の認証を消してから始める", () => {
  const prepare = (home) => {
    const cache = join(home, ".config", "claude-aws", "login-cache");
    mkdirSync(cache, { recursive: true });
    writeFileSync(join(cache, "old.json"), "old");
  };
  assert.ok(!existsSync(join(run({ prepare }).dir, "login-cache", "old.json")));
  assert.deepEqual(readdirSync(run({ login: 1, prepare }).dir), []);
});

test("置き場所がほかの場所へのリンクなら、リンクの先を触らずに失敗で終わる", () => {
  const prepare = (home) => {
    mkdirSync(join(home, "other"));
    writeFileSync(join(home, "other", "config"), "keep");
    mkdirSync(join(home, ".config"));
    symlinkSync(join(home, "other"), join(home, ".config", "claude-aws"));
  };
  const r = run({ prepare });
  assert.equal(r.status, 1);
  assert.equal(readFileSync(join(r.home, "other", "config"), "utf8"), "keep");
  assert.ok(!existsSync(join(r.home, "calls")));
});
