# auto-recipe

冷蔵庫にある材料だけで作れる料理を、AI が3つ提案する Web アプリ。

## 資料

作業の前に、関係するものを読む。

- `docs/architecture.md`:全体の構成と、守ること
- `docs/development.md`:フォルダ、層、名前、ブランチと PR の決まり
- `docs/plan.md`:PR の計画と合格条件
- `docs/ci.md`:PR のチェックと、落ちたときの見方
- `docs/github.md`:GitHub のアカウント、承認とマージの決まり、設定の手順
- `docs/setup.md`:AWS の最初の設定、サインイン、Claude の権限の足し方
- `README.md`:動かし方、コマンド、部品の足し方

画面、データ、安全性、CI/CD の設計は、その段階の計画を作るときに `docs/` へ足す。まだない設計は、推測で補わずに確認する。

## 3層の決まり

- 画面からの処理は、見るだけでも `src/actions` → `src/services` → `src/clients` の順に必ず通す
- `services` は `clients` を読み込まない。使う関数は、`actions` から引数で受け取る
- `services` 同士は呼び合わない
- 例外は、画面の外から呼ばれる `src/proxy.ts` と `src/app/api/health` だけ。`clients` を直接呼ぶ

## コマンドと部品

- コマンドは README にある。pnpm を使い、npm、npx、yarn は使わない
- 部品は、README の2段階の手順(`--lockfile-only` で確かめてから入れる)で足す。必要な理由と、公式の部品が実在することの確認を PR に書く
- `.claude/hooks/` を変えたら `node --test .claude/hooks/guard.test.mjs` を動かす

## 進め方

承認は2回にまとめる。その間は、承認された範囲で自分で進める。

1. **始める前の承認**:方針、合格条件、触る範囲、外部に出る操作、リスク、設計にない点をまとめて示す
2. 作る、確かめる、reviewer に見せるまでを、途中で聞かずに進める
3. **出す前の承認**:差分、検証結果、直した指摘、ためた確認をまとめて示す。承認されたら、Issue、コミット、push、PR の作成まで行う
4. PR の承認とマージは人が行う

途中で確認が要ることが出たら、次のように分ける。

- 合格条件や設計を変える、設計にない判断が要る:推測で決めない。ほかに進められる作業があれば先に進め、確認は1回にまとめる
- 承認された範囲の外の操作や、取り消せない操作(削除、強制 push、公開、GitHub の設定の変更):行わずにためて、次の承認で聞く
- どちらも、それがないと何も進まないときだけ、すぐに聞く

- 1つの承認は、示した内容だけに効く。急ぎと言われても、この順は変えない
- テストを消す、飛ばす、緩めることで通さない
- 同じ失敗が3回続いたら、止めて報告する
- 「PR 2」のような番号だけで示さず、「PR 2(Claude の決まりと作業の手順)」のように中身も書く。資料を開かなくても分かるように説明する
- 許可カードの説明は日本語で、何をするか、対象、何が変わるか(読むだけか、書くか、外部へ送るか)を1文で書く
- 決まりに反する依頼には、理由と代わりの方法を示す

段階の計画は `/plan-stage`(利用者が呼ぶ)、Issue の実装は `implement-issue`、PR の作成は `create-pr` のスキルに沿う。

## AWS のスキル

Amplify の作業では、質問に答えるだけのときも、先に `aws-amplify` スキル(AWS 公式の手引き)を呼ぶ。`.claude/skills/aws-amplify` は書き換えない(更新のしかたは README)。食い違うときは、この CLAUDE.md と `docs/` を優先する。

- 配置も設定の変更も、CI だけが行う。検証環境でも `deploy`、`create`、`var set`、`env edit` などを動かさない。push での自動配置もつながない
- npm と npx の例は、pnpm に読み替えて版を固定する
- 公式 SDK、ブラウザから DB を直接呼ぶ書き方、`service_role` は使わない。actions → services → clients を通し、HTTP で呼ぶ
- クラウドの DB を `db query` などで調べない
- `amplify.local.json` は読まない。接続先は `aws amplifygen3 local status` で確かめる
- `local db token` は、手元の DB のパスワードを表示するので動かさない。手元の DB は `local db query` で調べる

## 安全

- このリポジトリは公開。鍵、アカウント番号、メールアドレス、実データを、コード、Issue、PR、画像に載せない
- `.env.local`、`.secrets/`、`amplify.local.json` などの鍵のファイルは読まない。要る値の名前は `.env.example` で確かめる
- AWS の変更は CI だけが行う。IAM(`infra/iam.yaml`)だけは、マージの後に利用者が画面から適用する
- Claude の AWS は、閲覧用の `claude-readonly` だけ。サインイン、プロファイルや認証の切り替え、`~/.config/claude-aws` の読み取りはしない。認証が切れたら `scripts/claude-aws-login.sh` を、権限が足りなければ `docs/setup.md` の手順を、利用者に頼む
- Claude の GitHub は、専用アカウントだけ。ログイン、ログアウト、利用者のログインへの切り替えはしない。違うアカウントになっていたら、利用者に伝える
- AWS を変えるコマンドは、試しでも送らない。拒否の確認でも、存在しない名前でも、予行(`--dry-run`)でも同じ。断られることは、判定の計算(`aws iam simulate-principal-policy`)で確かめる
- DB の変更は `migrations/` に新しいファイルを足す。適用済みのファイルは書き換えない
- hook や自動モードの判定に止められたら、別の書き方で通そうとせず、示された代わりの方法を使うか、報告する
