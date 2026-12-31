# 開発の決まり

画面、データ、安全性、CI/CD の設計は、その段階の計画を作るときに足す。

## フォルダ

まだないフォルダもある。必要になった PR で足す。

| 場所 | 内容 |
|---|---|
| `src/app` | URL と画面 |
| `src/components` | 画面部品 |
| `src/actions` | コントローラー層 |
| `src/services` | 処理層 |
| `src/clients` | クライアント層(DB、AI、ログインの呼び出し) |
| `src/lib` | 共通の部品 |
| `migrations` | DB の定義 |
| `tests` | DB のテストと E2E |
| `scripts` | CI と手元の両方で動かす処理 |
| `infra` | Amplify の外に置く AWS の設定 |
| `docs` | 設計と手順書 |

単体テストは、対象の隣に置く(例:`services/recipes.test.ts`)。

## 3層

見るだけの処理もログインも、actions → services → clients の順に通す。

| 層 | 書くこと | 書かないこと |
|---|---|---|
| actions | 画面の入力を検査し、処理を呼び、結果か利用者向けのエラー文を返す | 判定、プロンプト、SQL |
| services | 手順、プロンプト、判定 | 画面の都合、SQL、Bedrock の呼び方 |
| clients | DB や AI の呼び出し方、時間切れ、再試行 | 判定、プロンプト |

- actions と services は、同じ名前のファイルが1対1
- services は clients を読み込まない。`suggestRecipes({ loadContext, generateRecipes, saveRecipes })` のように、actions が clients の関数を services に渡す
- services 同士は呼び合わない。共通の計算が要るようになったら、`lib/` に移す
- `proxy.ts` と `api/health` は、画面の外から呼ばれるので、clients を直接呼ぶ

## ログインとデータ

- すべての actions は `with-user.ts` を通して、本人を確かめる(ログイン前に使うものだけ例外)
- `proxy.ts` は、ログイン情報の更新だけに使う。見せてよいかの判断は、データを読む処理で行う
- 複数の表への保存は、DB の関数を1回だけ呼ぶ。Data API は、呼び出しごとに確定するため
- 表と、その表を守る RLS は、同じマイグレーションに書く
- AI の代役が本番で選ばれたら、起動を止める

## 名前

| 対象 | 名前 | 使わない名前 |
|---|---|---|
| 食材(量も含む) | `ingredients` | `inventory`、`foods` |
| レシピ | `recipes` | `suggest` |
| 調理履歴 | `cooking-logs`、表は `cooking_logs` | `cooking` |

## チェック

PR のチェックの一覧と、落ちたときの見方は [ci.md](ci.md) にある。

## 部品

版を固定し、公開から7日未満の版は入れない(急ぐ脆弱性の修正だけは、[例外の手順](ci.md#脆弱性の修正を7日待たずに入れるとき)で入れる)。手順は [README](../README.md#部品を足すとき) にある。

## ブランチと PR

- 長く残すのは main だけ。1つの PR に1本のブランチを作り、squash でマージする
- 1つの PR は、1つの処理の画面から DB まで
- 次の変更は、機能と混ぜない:DB の列や表を消す・変える変更、権限と CI/CD、動きを変えない整理、部品の更新
- 大きさの目安は300行(テストと自動生成を除く)。超えて分けられないときは、理由を PR に書く
- 急ぎの修正も、同じ道を通す
- 承認とマージは利用者が行う。利用者が自分で作った PR の扱いは [github.md](github.md) にある
