// 動かし方: node --test scripts/ci/check-migrations.test.mjs

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkMigrations } from "./check-migrations.mjs";

const EXISTING = ["20260101000000_create_items.sql"];
const NEW = "20260201000000_change.sql";
const add = (sql, name = NEW) => checkMigrations([{ status: "A", name, sql }], EXISTING);

const DESTRUCTIVE = [
  "drop table items;",
  "DROP TABLE IF EXISTS public.items CASCADE;",
  "drop view stock;",
  "drop function add_items();",
  "alter table items drop column name;",
  "alter table items drop name;",
  'alter table "items" drop "name";',
  "alter table items\n  drop /* 古い列 */ column name;",
  "alter table items rename to foods;",
  "alter table items rename column name to title;",
  "alter table items rename name to title;",
  "alter table items alter column amount type integer;",
  "alter table items alter amount set data type integer;",
  "alter table items set schema private;",
  "truncate items;",
  "delete from items;",
  "do $$ begin drop table items; end $$;",
  "do $$ begin drop /* 古い表 */ table items; end $$;",
  "do $$ begin execute 'drop table items'; end $$;",
  "do 'begin drop table items; end';",
  "do language plpgsql E'begin drop table items; end';",
  "select E'it\\'s'; drop table items;",
  "drop policy p on items;",
  "drop trigger t on items;",
  "drop index items_name;",
  "alter table items drop constraint c;",
  "revoke select on items from app;",
  "alter table items alter column name drop default;",
  "alter table items alter column id drop identity;",
  "alter table items alter column total drop expression;",
  "alter table items alter column name set not null;",
  "alter table items add column note text not null;",
  "alter table items add note numeric(10, 2) not null, add column memo text default '';",
  "alter type size alter attribute width type integer;",
  "alter type size rename attribute width to w;",
];
for (const sql of DESTRUCTIVE) {
  test(`止める: ${sql.replaceAll("\n", "⏎")}`, () => {
    assert.equal(add(sql).errors.length, 1);
  });
  test(`理由があれば通し、注意を出す: ${sql.replaceAll("\n", "⏎")}`, () => {
    const { errors, notices } = add(`-- 削除を許可: 使わなくなったため\n${sql}`);
    assert.deepEqual(errors, []);
    assert.match(notices[0], /使わなくなったため/);
  });
}

const SAFE = [
  "create table items (id uuid primary key);",
  "alter table items add column note text;",
  "-- drop table items;\nselect 1;",
  "/* drop /* 入れ子 */ table items; */ select 1;",
  "comment on table items is 'drop table items; it''s old';",
  'create table "drop table" (id int);',
  "create function f() returns void language sql as $$ delete from items $$;",
  "create function f() returns void language plpgsql as $body$ begin truncate items; end $body$;",
  "alter table items alter column name drop not null;",
  "alter table items add column note text not null default '';",
  "alter table items add column n int not null default 0, add constraint c check (n is not null);",
  "alter table items add column no bigserial not null;",
  "alter table items add column id2 int generated always as identity not null;",
  "alter table items add constraint pk primary key (id);",
  "create table foods (name text not null);",
  "select E'a\\\\'; select 'drop table items';",
];
for (const sql of SAFE) {
  test(`通す: ${sql.replaceAll("\n", "⏎")}`, () => {
    assert.deepEqual(add(sql), { errors: [], notices: [] });
  });
}

for (const first of ["-- 削除を許可:", "-- 削除を許可:   ", "-- 削除を許可", "select 1; -- 削除を許可: 理由", "\n-- 削除を許可: 理由"]) {
  test(`許可の形が違えば止める: ${JSON.stringify(first)}`, () => {
    assert.equal(add(`${first}\ndrop table items;`).errors.length, 1);
  });
}

test("消す操作がないのに許可があれば止める", () => {
  assert.match(add("-- 削除を許可: 念のため\nselect 1;").errors[0], /操作がないのに/);
});

for (const status of ["M", "D"]) {
  test(`適用済みのファイルの変更(${status})を止める`, () => {
    assert.match(checkMigrations([{ status, name: EXISTING[0] }], EXISTING).errors[0], /適用済み/);
  });
}
for (const name of ["20250101000000_old.sql", "20260101000000_same_time.sql", "change.sql", "20260201000000_Change.sql", "memo.txt"]) {
  test(`日時と名前の誤りを止める: ${name}`, () => {
    assert.equal(add("select 1;", name).errors.length, 1);
  });
}
test("同じ日時の新しいファイルが2つあれば止める", () => {
  const changes = ["a", "b"].map((name) => ({ status: "A", name: `20260201000000_${name}.sql`, sql: "select 1;" }));
  assert.match(checkMigrations(changes, EXISTING).errors[0], /同じ日時/);
});
test("最初のファイルを通す", () => {
  assert.deepEqual(checkMigrations([{ status: "A", name: NEW, sql: "select 1;" }], []).errors, []);
});

// Git から変更を読む所まで、一時フォルダのリポジトリで動かす
const root = mkdtempSync(join(tmpdir(), "check-migrations-"));
after(() => rmSync(root, { recursive: true }));

test("Git の差分から、追加、書き換え、未追跡のファイルを見つける", () => {
  const git = (...args) =>
    execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", ...args], { cwd: root, stdio: "pipe" });
  const run = () =>
    spawnSync(process.execPath, [fileURLToPath(new URL("./check-migrations.mjs", import.meta.url)), "main"], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, GITHUB_ACTIONS: "" },
    });
  const write = (name, sql) => writeFileSync(join(root, "migrations", name), sql);

  mkdirSync(join(root, "migrations"));
  git("init", "-q", "-b", "main");
  write(EXISTING[0], "create table items (id int);");
  git("add", ".");
  git("commit", "-q", "-m", "init");
  git("switch", "-q", "-c", "work");
  assert.equal(run().status, 0);

  write(NEW, "drop table items;");
  assert.equal(run().status, 1); // 未追跡
  git("add", ".");
  git("commit", "-q", "-m", "drop");
  assert.match(run().stdout, /DROP/);
  assert.equal(run().status, 1); // コミット済み

  write(NEW, "-- 削除を許可: 使わなくなったため\ndrop table items;");
  assert.equal(run().status, 0);

  write(EXISTING[0], "create table items (id bigint);");
  assert.match(run().stdout, /適用済み/);
  assert.equal(run().status, 1);
  git("restore", `migrations/${EXISTING[0]}`);

  rmSync(join(root, "migrations", EXISTING[0]));
  assert.equal(run().status, 1); // 適用済みのファイルの削除
  git("restore", `migrations/${EXISTING[0]}`);
  assert.equal(run().status, 0);

  // main が先に進み、新しい日時のファイルが入ったとき
  git("stash", "-q");
  git("switch", "-q", "main");
  write("20260301000000_later.sql", "select 1;");
  git("add", ".");
  git("commit", "-q", "-m", "later");
  git("switch", "-q", "work");
  git("stash", "pop", "-q");
  assert.match(run().stdout, /より後の日時/);
  assert.equal(run().status, 1);
});
