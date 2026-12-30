# PR のチェック

PR を作るか更新すると、GitHub Actions が動く。下のチェックが1つでも落ちると、main のルールセットがマージを止める。AWS の権限と秘密の値は使わない。

| チェック | 不合格になるとき | 手元での確かめ方 |
|---|---|---|
| `static` | 書き方の警告かエラー、型のエラー、ビルドのエラー | `pnpm lint`、`pnpm typecheck`、`pnpm build` |
| `unit` | テストの失敗 | `pnpm test:unit` |
| `database-and-e2e` | DB の変更が決まりに反する。空の DB にすべてのマイグレーションを適用できない。画面の操作に失敗する | `node scripts/ci/check-migrations.mjs`、`pnpm test:e2e` |
| `audit` | 重大(high 以上)な脆弱性がある。`package.json` と `pnpm-lock.yaml` が食い違う。公開から7日未満の版がある | `pnpm install --frozen-lockfile --lockfile-only`、`pnpm audit --audit-level high` |
| CodeQL | 危険な書き方の重大な指摘がある | なし。PR の Checks と、Security の Code scanning で見る |

- E2E が落ちたときは、実行結果の `e2e-report` に画像と操作の記録がある。1回だけやり直し、やり直して通ったものは結果に `flaky` と出る
- チェックの中身も PR で書き換えられる。次の変更は、緩めていないかを人が見る: `.github/`、`scripts/ci/`、`.claude/hooks/`、`tests/`、`package.json`、`pnpm-workspace.yaml`、`eslint.config.mjs`、`playwright.config.ts`、`flake.nix`
- main のルールセットには、次の3つを設定する。どれかがないと、落ちた PR や、古い日時の SQL がマージできてしまう
  - `static`、`unit`、`database-and-e2e`、`audit` を必須にする
  - ブランチを最新の main に合わせることを必須にする(main が進んでも、チェックは自動では動き直さないため)
  - CodeQL の結果を必須にする(Security alerts は High or higher、Alerts は Errors)
- 必須のジョブに `if` を付けて飛ばさない。GitHub は、飛ばしたジョブを成功とみなす

## DB の変更の検査

`scripts/ci/check-migrations.mjs` が、`migrations/` を main と比べる。

- main にあるファイルは、書き換えも削除もできない
- 新しいファイルの日時は、main の最後のファイルより後にし、重ねない
- 次のような、前の版のアプリが動かなくなるか、データが失われる操作は、止める
  - 表、列、既定値、制約、索引、トリガー、行を見る権限(policy)などを消す。権限を外す(`revoke`)。行を消す
  - 名前や型を変える
  - 空を禁止する(`set not null`、既定値のない `not null` の列の追加)

どうしても要るときは、使わなくなった後の別の PR に分け、SQL の1行目に理由を書く。消す操作でなくても、止まったものは同じ形で許可する。このときも、PR に注意が出る。

```sql
-- 削除を許可: 前のリリースで使わなくなった列を消す
alter table items drop column old_name;
```

次の書き方は見つけられない。検査に通っても、SQL は人が読む。

- 文字列を組み立てて動かす SQL
- 消す操作を関数の中に書き、同じファイルで呼ぶ SQL
- 制約の追加など、前の版が入れる値を後から禁止する SQL
- `update` などで値を書き換える SQL(列の移し替えに要るので、止めない)と、`merge` の中で行を消す SQL

## 脆弱性の修正を、7日待たずに入れるとき

原則は7日待つ。悪用が始まっているなど急ぐときだけ、利用者の承認を得て、`pnpm-workspace.yaml` に部品の名前と版を書く。範囲や `*` は使わない。7日を過ぎたら消す。

```yaml
minimumReleaseAgeExclude:
  - 部品の名前@1.2.3
```
