---
name: implement-issue
description: 承認済みの Issue を実装する。ブランチ作成、テスト、実装、確認、reviewer の指摘への対応まで。「Issue 12 を実装して」のように、Issue の実装を頼まれたときに使う。
argument-hint: "[Issue の番号]"
---

# Issue を実装する

対象の Issue:$ARGUMENTS

コミットはしない。Issue にない機能を足さない。設計を黙って変えない。テストを緩めない。

## 1. 読む

- Issue の本文(`gh issue view 番号`)と、そこから指している `docs/` の設計
- 合格条件が分からない、設計と食い違う、設計にない判断が要るときは、作る前に確認する

## 2. ブランチを作る

最新の main から作る。名前は `feat/empty-app` の形(種類/短い英語)で、番号は入れない。未コミットの変更があれば、消さずに報告する。

## 3. テストを先に書く

自動テストが要る条件は、テストを先に書いて動かし、**期待した理由で失敗する**ことを見る。失敗の出力は証跡に使うので残す。

## 4. 実装する

`docs/development.md` の決まりに沿う。手順3のテストが通るまで直す。同じ失敗が3回続いたら、止めて報告する。

## 5. 確かめる

`pnpm typecheck`、`pnpm lint`、`pnpm build` と、関係するテストをすべて通す。

## 6. reviewer に見せる

1. Git 管理外の `.review/` に、Issue の本文と差分を書き出す

   ```bash
   mkdir -p .review
   gh issue view 番号 --json title,body --jq '.title, .body' > .review/issue.md
   git add --intent-to-add .
   git diff main > .review/changes.diff
   ```

   `git add --intent-to-add .` は、新しいファイルを差分に出すため。中身はまだコミットの対象にならない
2. reviewer に、2つのファイルのパスを渡す。実装の言い訳や、見てほしい結論は書かない
3. reviewer の報告は、要約せずに全文を利用者に示す。指摘ごとに、本当かを確かめた結果と、直すか、直さない理由を付ける
4. 直したら、手順5からやり直す。もう一度見せるのを省くときは、利用者に確認する

## 7. create-pr へ進む

`create-pr` のスキルに沿って、証跡を取り、差分と PR 文の案を示す。
