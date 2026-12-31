# PR のチェック

PR を作るか更新すると、GitHub Actions が動く。下のチェックが1つでも落ちると、main のルールセットがマージを止める。AWS の権限と秘密の値は使わない。

| チェック | 不合格になるとき | 手元での確かめ方 |
|---|---|---|
| `static` | 書き方の警告かエラー、型のエラー、ビルドのエラー | `pnpm lint`、`pnpm typecheck`、`pnpm build` |
| `unit` | テストの失敗 | `pnpm test:unit` |
| `database-and-e2e` | DB の変更が決まりに反する。空の DB にすべてのマイグレーションを適用できない。画面の操作に失敗する | `node scripts/ci/check-migrations.mjs`、`pnpm test:e2e` |
| `audit` | 重大(high 以上)な脆弱性がある。`package.json` と `pnpm-lock.yaml` が食い違う。公開から7日未満の版がある | `pnpm install --frozen-lockfile --lockfile-only`、`pnpm audit --audit-level high` |
| `pr-body` | PR の題名の先頭が決めた種類でない。本文に、8項目、変えた全ファイルの説明、条件ごとの証跡のどれかがない。証跡を取った後にコードが変わった | `node scripts/ci/check-pr-body.mjs 題名 本文のファイル` |
| CodeQL | 危険な書き方の重大な指摘がある | なし。PR の Checks と、Security の Code scanning で見る |

- E2E が落ちたときは、実行結果の `e2e-report` に画像と操作の記録がある。1回だけやり直し、やり直して通ったものは結果に `flaky` と出る
- E2E が、DB のイメージの取得の回数制限(`429` など)で落ちることがある。PR の中身とは関係がないので、時間をおいて落ちたチェックを動かし直す
- E2E のログに出る `localhost` の DB の URL と `hpk_` で始まる鍵は、AWS が公開している手元用の固定の値で、秘密ではない
- チェックの中身も PR で書き換えられる。次の変更は、緩めていないかを人が見る: `.github/`、`scripts/ci/`、`.claude/hooks/`、`tests/`、`package.json`、`pnpm-workspace.yaml`、`eslint.config.mjs`、`playwright.config.ts`、`flake.nix`
- main のルールセットは、チェック用と承認用の2つに分ける。承認用は [github.md](github.md) にある
- チェック用のルールセットには、次の3つを設定し、例外は作らない。どれかがないと、落ちた PR や、古い日時の SQL がマージできてしまう
  - `static`、`unit`、`database-and-e2e`、`audit`、`pr-body` を必須にする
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

## PR の本文の検査

`scripts/ci/check-pr-body.mjs` が、本文を直すたびに調べる。コードのチェックとは別に動くので、本文を直しても、落ちたコードのチェックは合格に変わらない。書き方の例は `.claude/skills/create-pr/evidence.md` にある。

- 調べるのは、抜けだけ。書いてあることが正しいかは、人が読んで確かめる
- 変えたファイルは、表の1列目か箇条書きの先頭に、パスを `` ` `` で囲んで書き、説明を付ける。数が多いときは `フォルダ/` でまとめてよいが、注意が出る
- 合格とした条件には、手順(か入力)、期待、実際が要る。「実際」が「合格」だけのときと、一覧の条件や「未確認」が見出しと合わないときも落ちる
- 「検証したコミット」の後に変えてよいのは、`.md` のファイルと、main の取り込みだけ
- 変更が300行(テストと自動生成を除く)を超えたときと、既存のテストを変えたときは、止めずに注意を出す
- 手元で動かすと、コミットしていない変更も調べる
- Dependabot が作った PR は調べない。人がコードを足したときも同じなので、その分は人が見る

## 部品の更新の PR

Dependabot が毎週月曜の朝に調べ、npm の部品、GitHub Actions、Nix(`flake.lock`)の更新を PR にする。設定は `.github/dependabot.yml` にある。

見る所は、版の前後、公開日、変更点(PR の本文)、チェックの結果。動きが変わる更新(メジャー)は、使い方が変わる点も読む。

- 公開から8日たった版を選ぶ。ただし、まとめた PR や、部品が使う部品に、7日未満の版が入ることがある。そのときは `audit` などが落ちるので、7日を過ぎてから落ちたチェックを動かし直す
- 脆弱性の修正は、待たずに PR が来る。ただし、直った版が7日未満だと、チェックが落ちるか、PR が来ずに Dependabot の実行が失敗する(Security の Dependabot で見る)。急がないなら7日を待ち、急ぐなら下の手順で入れる
- 上げない部品:`@types/node` のメジャー(Node.js 24 に合わせる)、ESLint 10 と TypeScript 6.1 以降(`eslint-config-next` が対応したら外す)
- 対象にならない部品:pnpm 自身(`package.json` の `packageManager`)と、`flake.nix` に版を書いた AWS CLI。手で上げる

## 脆弱性の修正を、7日待たずに入れるとき

原則は7日待つ。悪用が始まっているなど急ぐときだけ、利用者の承認を得て、`pnpm-workspace.yaml` に部品の名前と版を書く。範囲や `*` は使わない。7日を過ぎたら消す。

```yaml
minimumReleaseAgeExclude:
  - 部品の名前@1.2.3
```
