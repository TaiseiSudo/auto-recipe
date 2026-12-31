# AWS の最初の設定と、サインインの手順

作業はすべて利用者が行う。Claude は、`claude-readonly` で見るだけ。
アカウント番号、メールアドレス、パスワードは、Issue や PR に書かない。

## 仕組み

入口のユーザーは、ほとんど何もできない。サインインした後、権限のあるロールを借りて使う。定義は [infra/iam.yaml](../infra/iam.yaml) にある。

| 使う人 | 入口(IAM ユーザー) | 借りるロール | できること |
|---|---|---|---|
| 利用者 | `owner` | `owner-admin`(多要素認証が必須) | すべて |
| Claude | `claude-entry` | `claude-readonly` | このテンプレートのスタックと、2つのロールの設定を見る。権限の判定を計算する |

- root は、最初の設定と、`owner` で入れなくなったときだけに使う
- アクセスキーは、だれも作らない
- 管理者の認証は PC に置かない。`owner` と `owner-admin` は、ブラウザ(AWS の画面と CloudShell)だけで使う。`aws login` は、AWS の権限で断る
- root の `aws login` は、AWS の権限では断れない。PC では root でサインインしない
- Claude の制限は、AWS の権限で行う。`.claude/hooks/` は、うっかりを先に止めるための補助

## 1. root で行う最初の設定

root で AWS の画面にサインインし、上から順に行う。

1. root に多要素認証を付ける(右上のアカウント名 → セキュリティ認証情報)
2. 同じ画面で、root のアクセスキーがあれば削除する。使っているものがないことを、先に確かめる(削除は戻せない)
3. 請求情報の閲覧を許す(右上のアカウント名 → アカウント → 「IAM ユーザーおよびロールによる請求情報へのアクセス」を有効にする)。`owner-admin` で請求を見るために要る
4. リージョンを東京(ap-northeast-1)にし、CloudFormation の画面でスタックを作る
   - テンプレート:`infra/iam.yaml` をアップロードする
   - スタックの名前:`auto-recipe-iam`
   - 名前の付いた IAM リソースを作ることの確認に、チェックを入れる
   - 作った後、スタックの「削除保護」を有効にする
5. IAM の画面で、`owner` と `claude-entry` のそれぞれに、コンソールのパスワードと多要素認証を付ける
   - パスワードは別々のものにし、パスワード管理ツールに置く
   - 「次回のサインインで変更する」は選ばない。`claude-entry` には、パスワードを変える権限がない
   - 多要素認証を付け終えるまで、そのユーザーではサインインしない
6. root からサインアウトし、次の「普段のサインイン」ができることを確かめる

## 2. 普段のサインイン

1. AWS の画面に、IAM ユーザー `owner` でサインインする
2. 右上のメニューの「ロールの切り替え」で、アカウント番号と `owner-admin` を入れる
3. コマンドを使うときは、画面の CloudShell を開く

`owner` のままでは、自分のパスワードと多要素認証のほかは操作できない。

## 3. Claude 用のサインイン

PC 全体の設定(このリポジトリの外)で、先に Claude の環境変数を次のとおりにする。

| 名前 | 値 |
|---|---|
| `AWS_CONFIG_FILE` | `~/.config/claude-aws/config` |
| `AWS_SHARED_CREDENTIALS_FILE` | `~/.config/claude-aws/credentials` |
| `AWS_LOGIN_CACHE_DIRECTORY` | `~/.config/claude-aws/login-cache` |

済んだら、**自分のターミナルで**動かす。

```bash
./scripts/claude-aws-login.sh
```

- ブラウザで開いた画面には、`claude-entry` でサインインする。`owner` や root でサインイン済みなら、先にサインアウトする
- `claude-entry` 以外でサインインすると、スクリプトは認証を消して失敗で終わる
- 最長12時間で切れる。切れたら、もう一度動かす
- サインインの認証は `~/.config/claude-aws` だけに置く。スクリプトは `~/.aws` に触れない

最初のサインインが済んだら、PC 全体の設定で、Claude の環境変数に `AWS_PROFILE=claude-readonly` を足す。先に足すと、プロファイルがまだないので、Claude からの `aws` が、手元用の `aws amplifygen3 local run` も含めて「profile (claude-readonly) could not be found」で止まる。

## 4. Claude の権限を足す

1. 見たいものが利用者のデータや鍵でないことを確かめる。`NeverReadDataOrSecrets` で禁止しているものは足さない
2. 次の3か所に同じ操作を足し、PR にする。どれかが抜けると断られるか、hook が止める。足せるのは閲覧だけ。アクション名は、[AWS の一覧](https://docs.aws.amazon.com/service-authorization/latest/reference/reference_policies_actions-resources-contextkeys.html)で確かめる
   - `infra/iam.yaml` の `ClaudeReadonly` の許可(操作と対象を絞る)
   - 同じ所の `NeverDoAnythingElse`(ここに書いた操作のほかは、すべて禁止される)
   - `.claude/hooks/rules.mjs` の `AWS_ALLOWED`(hook が通す操作)
3. マージした後、`owner-admin` で CloudFormation の画面を開き、変更セットを作る。変わる所が PR と同じことを見てから、実行する
4. 許した閲覧は、実際に動かして確かめる。変更が断られることは、変更コマンドを送らず、判定の計算(`aws iam simulate-principal-policy`)で確かめる

## 5. 戻し方

| 戻したいこと | 方法 |
|---|---|
| Claude を今すぐ止める | `owner-admin` で、`claude-entry` と `claude-readonly` の両方に、AWS 管理ポリシーの `AWSDenyAll` を付ける(発行済みの認証にも効く)。再開するときは外す |
| 権限の変更を戻す | 前の版の `infra/iam.yaml` で、スタックを更新する |
| `owner` で入れない | root でサインインし、`owner` のパスワードか多要素認証を付け直す |
| すべてやめる | root でサインインし、2つのユーザーのパスワードと多要素認証を外してから、削除保護を外してスタックを消す。`owner-admin` も消えるので、`owner` では操作できなくなる |

## 6. 予算を超えたときの停止

アカウント全体の今月の費用が上限(2ドル)を超えると、AWS Budgets が、Bedrock を呼ぶロールに禁止ポリシーを自動で付け、メールで知らせる。定義は [infra/budget.yaml](../infra/budget.yaml) にある。

- いま止まるのは、試験用のロール `auto-recipe-budget-test` だけ。計画の PR 5(検証環境と本番への配置)で、アプリの本物のロールに替える
- すぐには止まらない。請求データの更新は1日1回以上なので、超えてから止まるまでに、1日ほどかかることがある
- クレジットと返金は、費用から引かずに数える

### 初回の適用

`auto-recipe-iam` のスタックを作った後に行う。`owner-admin` に切り替え、リージョンを東京(ap-northeast-1)にし、CloudFormation の画面でスタックを作る。

- テンプレート:`infra/budget.yaml` をアップロードする
- スタックの名前:`auto-recipe-budget`
- `AlertEmail`:知らせを受けるメールアドレス。ここで入れるだけにし、ファイルには書かない
- `MonthlyLimitUsd`:2 のまま
- 名前の付いた IAM リソースを作ることの確認に、チェックを入れる

後で変えるときは、変更セットを作り、変わる所が PR と同じことを見てから実行する。`AlertEmail` は「既存の値を使用」を選ぶ。

### 試し方

月の1日から25日ごろまでに始める。途中で月が替わると、費用が数え直しになり、ポリシーが付いた理由も外れた理由も区別できなくなる。

1. 下の「確かめるコマンド」を動かし、適用の直後の結果を残す
2. スタックを更新し、`MonthlyLimitUsd` を 0.01 にする
3. 請求の画面で今月の費用を見る。0ドルなら、CloudShell で次を数回動かす。**1回ごとに0.01ドルかかる**

   ```bash
   aws ce get-cost-and-usage --time-period Start=$(date -u +%Y-%m-01),End=$(date -u -d tomorrow +%F) --granularity MONTHLY --metrics UnblendedCost
   ```

4. 1日ほど待つ。メールが届いたら、「確かめるコマンド」をもう一度動かす
5. スタックを更新し、`MonthlyLimitUsd` を 2 に戻す。禁止ポリシーは、試験用のロールに付けたままにする
6. 1日ほど待ち、月が替わる前にもう一度動かし、まだ付いていることを見る。ここで外れていたら、上限を戻したために外れたので、次の手順では翌月に外れるかを確かめられない
7. 翌月の2日ごろ、もう一度動かし、禁止ポリシーが自動で外れたかを見る。次の予算期間の始まりに自動で外れると [AWS のブログ](https://aws.amazon.com/blogs/mt/manage-cost-overruns-part-2/)にあるので、実際に外れることをここで確かめる

### 確かめるコマンド

`owner-admin` に切り替えて CloudShell を開き、次を貼る。

```bash
# 見るのと、判定の計算だけで、何も変わらない。アカウント番号は *** になる
N=$(aws sts get-caller-identity --query Account --output text)
ROLE=arn:aws:iam::$N:role
DENY=arn:aws:iam::$N:policy/auto-recipe-deny-bedrock
sim() { aws iam simulate-principal-policy --query 'EvaluationResults[].[EvalActionName,EvalDecision]' --output text "$@" 2>&1 | sed "s/$N/***/g"; }
switch() { sim --policy-source-arn "$ROLE/auto-recipe-budget-action" --action-names iam:AttachRolePolicy iam:DetachRolePolicy --resource-arns "$1" --context-entries "ContextKeyName=iam:PolicyARN,ContextKeyValues=$2,ContextKeyType=string"; }
echo "== 1 試験用のロールに付いているポリシー"
aws iam list-attached-role-policies --role-name auto-recipe-budget-test --query 'AttachedPolicies[].PolicyName' --output text
echo "== 2 試験用のロールで Bedrock を呼べるか"
sim --policy-source-arn "$ROLE/auto-recipe-budget-test" --action-names bedrock:InvokeModel
echo "== 3 Budgets 用のロールで、禁止ポリシーを試験用のロールに付け外しする(allowed)"
switch "$ROLE/auto-recipe-budget-test" "$DENY"
echo "== 4 Budgets 用のロールで、ほかのロールに付け外しする(implicitDeny)"
switch "$ROLE/owner-admin" "$DENY"
echo "== 5 Budgets 用のロールで、ほかのポリシーを付け外しする(implicitDeny)"
switch "$ROLE/auto-recipe-budget-test" arn:aws:iam::aws:policy/AdministratorAccess
```

| | 付く前 | 付いた後 |
|---|---|---|
| 1 | 空 | `auto-recipe-deny-bedrock` |
| 2 | `allowed` | `explicitDeny` |
| 3〜5 | 見出しの( )のとおり | 同じ |

### 戻し方と、消すとき

| したいこと | 方法 |
|---|---|
| 今月のうちに、また Bedrock を使う | 費用が増えた理由を確かめてから、Budgets の画面のアクションの履歴で取り消す。その月の残りは、超えてもアクションが働かない。もう一度働かせるには、同じ画面でリセットする |
| 設定の変更を戻す | 前の版の `infra/budget.yaml` で、スタックを更新する |
| スタックや試験用のロールを消す | 先に、IAM の画面で `auto-recipe-budget-test` から `auto-recipe-deny-bedrock` を外す。付いたままだと消せない。`auto-recipe-iam` も消すなら、`auto-recipe-budget` を先に消す |
