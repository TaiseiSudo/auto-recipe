# AWS の最初の設定と、サインインの手順

作業はすべて利用者が行う。Claude は、`claude-readonly` で見るだけ。
アカウント番号、メールアドレス、パスワードは、Issue や PR に書かない。

## 仕組み

入口のユーザーは、ほとんど何もできない。サインインした後、権限のあるロールを借りて使う。定義は [infra/iam.yaml](../infra/iam.yaml) にある。

| 使う人 | 入口(IAM ユーザー) | 借りるロール | できること |
|---|---|---|---|
| 利用者 | `owner` | `owner-admin`(多要素認証が必須) | すべて |
| Claude | `claude-entry` | `claude-readonly` | このテンプレートのスタックと、2つのロールの設定を見る |

- root は、最初の設定と、`owner` で入れなくなったときだけに使う
- アクセスキーは、だれも作らない
- Claude の制限は、AWS の権限、PC のサンドボックス、`.claude/hooks/` の3つを重ねる。AWS の変更とデータの閲覧を最後に止めるのは、AWS の権限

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
6. root からサインアウトし、次の「普段のサインイン」の「AWS の画面」ができることを確かめる

## 2. 普段のサインイン

### AWS の画面

1. AWS の画面に、IAM ユーザー `owner` でサインインする
2. 右上のメニューの「ロールの切り替え」で、アカウント番号と `owner-admin` を入れる

`owner` のままでは、自分のパスワードと多要素認証のほかは操作できない。

### PC のターミナル(WSL)

**PC 全体のサンドボックス設定を適用した後に使う。** サインインすると、管理者のロールを借りられる認証が `~/.aws` に置かれる。Claude からはサンドボックスと hook で隠すが、完全な隔離ではない。使うときだけサインインし、終わったら必ずサインアウトする。

最初に1回だけ、`~/.aws/config` に書き足す。

```ini
[profile owner]
region = ap-northeast-1

[profile owner-admin]
role_arn = arn:aws:iam::<アカウント番号>:role/owner-admin
source_profile = owner
region = ap-northeast-1
```

使うときは、自分のターミナルで動かす。

```bash
aws login --profile owner                             # ブラウザで owner を選び、多要素認証まで済ませる
aws sts get-caller-identity --profile owner-admin     # owner-admin を借りられたかを確かめる
aws logout --profile owner                            # 終わったら
```

- `aws login` は `owner` にだけ使う。`owner-admin` は、`--profile owner-admin` を付けると自動で借りる
- サインアウトしても、借りたロールの一時認証は `~/.aws/cli/cache` に残り、最長1時間使える
- `owner-admin` を借りるには、多要素認証が要る。`aws login` でこの条件を満たせたという[検証記事](https://dev.classmethod.jp/articles/aws-login-switch-role/)はあるが、AWS の公式資料には書かれていない。最初の設定のときに確かめ、借りられなければ AWS の画面を使う

## 3. Claude 用のサインイン

**PC での最初の `aws login` は、PC 全体のサンドボックス設定を適用した後に行う。** 先に行うと、Claude から隠す前に認証が置かれる。

PC 全体の設定(このリポジトリの外)で、先に次を済ませる。

- `~/.aws` を、Claude のサンドボックスから見えなくする(中身を隠し、書き込みは失敗させない形。`credentials.files` の `deny` は、この形になる)。`aws` は、借りたロールの一時認証を `~/.aws/cli/cache` に書くため
- Claude の環境変数を、次のとおりにする

  | 名前 | 値 |
  |---|---|
  | `AWS_CONFIG_FILE` | `~/.config/claude-aws/config` |
  | `AWS_SHARED_CREDENTIALS_FILE` | `~/.config/claude-aws/credentials` |
  | `AWS_LOGIN_CACHE_DIRECTORY` | `~/.config/claude-aws/login-cache` |

- `~/.config/claude-aws/login-cache` への書き込みを、サンドボックスで許す。認証は約15分ごとに更新され、そのたびに書き直されるため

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
2. `infra/iam.yaml` の `ClaudeReadonly` に、操作と対象を絞って足し、PR にする。アクション名は、[AWS の一覧](https://docs.aws.amazon.com/service-authorization/latest/reference/reference_policies_actions-resources-contextkeys.html)で確かめる
3. マージした後、`owner-admin` で CloudFormation の画面を開き、変更セットを作る。変わる所が PR と同じことを見てから、実行する
4. 許した操作ができることと、禁止した操作が断られることの両方を確かめる

## 5. 戻し方

| 戻したいこと | 方法 |
|---|---|
| Claude を今すぐ止める | `owner-admin` で、`claude-entry` と `claude-readonly` の両方に、AWS 管理ポリシーの `AWSDenyAll` を付ける(発行済みの認証にも効く)。再開するときは外す |
| 権限の変更を戻す | 前の版の `infra/iam.yaml` で、スタックを更新する |
| `owner` で入れない | root でサインインし、`owner` のパスワードか多要素認証を付け直す |
| すべてやめる | root でサインインし、2つのユーザーのパスワードと多要素認証を外してから、削除保護を外してスタックを消す。`owner-admin` も消えるので、`owner` では操作できなくなる |
