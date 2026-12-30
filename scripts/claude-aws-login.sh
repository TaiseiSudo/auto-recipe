#!/usr/bin/env bash
# Claude 用に AWS へサインインする。利用者が自分のターミナルで動かす(Claude は動かさない)。
# 認証は ~/.config/claude-aws だけに置き、利用者の ~/.aws は使わない。手順は docs/setup.md。
set -euo pipefail
umask 077

readonly DIR="$HOME/.config/claude-aws"
readonly REGION=ap-northeast-1

# 利用者の認証や設定が混ざらないように、AWS の環境変数をすべて外す
for name in "${!AWS_@}"; do unset "$name"; done
export AWS_CONFIG_FILE="$DIR/config"
export AWS_SHARED_CREDENTIALS_FILE="$DIR/credentials"
export AWS_LOGIN_CACHE_DIRECTORY="$DIR/login-cache"
# aws は、通信のたびに ~/.aws/cli/cache へ識別子を書く。上の3つでは場所を変えられないので止める
export AWS_CLI_SESSION_ID_DISABLED=true

remove_credentials() {
  rm -rf -- "$AWS_CONFIG_FILE" "$AWS_SHARED_CREDENTIALS_FILE" "$AWS_LOGIN_CACHE_DIRECTORY"
}

fail() {
  echo "失敗: $1" >&2
  exit 1
}

[[ ! -L "$DIR" ]] || fail "$DIR がほかの場所へのリンクになっている。外してからやり直す"
mkdir -p "$DIR"
chmod 700 "$DIR"

# 前のサインインを消してから始める。途中で止まったときも、確かめていない認証を残さない
remove_credentials
trap remove_credentials EXIT

cat > "$AWS_CONFIG_FILE" <<CONFIG
[profile claude-entry]
region = $REGION
CONFIG

echo "ブラウザでは、IAM ユーザー claude-entry でサインインしてください(owner や root ではない)。"
aws login --profile claude-entry || fail "サインインできなかった"

arn=$(aws sts get-caller-identity --profile claude-entry --query Arn --output text) || fail "サインインした相手を確かめられなかった"
[[ "$arn" =~ ^arn:aws:iam::([0-9]{12}):user/claude-entry$ ]] ||
  fail "claude-entry ではない相手でサインインした。認証は消した。ブラウザで AWS からサインアウトして、やり直す"

cat >> "$AWS_CONFIG_FILE" <<CONFIG

[profile claude-readonly]
role_arn = arn:aws:iam::${BASH_REMATCH[1]}:role/claude-readonly
source_profile = claude-entry
region = $REGION
CONFIG

trap - EXIT
echo "完了: Claude は claude-readonly で AWS を閲覧できます。最長12時間で切れるので、切れたらもう一度動かしてください。"
