# GitHub のアカウントと、マージの決まり

Claude は、利用者とは別の専用アカウントで GitHub を使う。同じアカウントだと、GitHub から見て、利用者の承認と Claude の操作を区別できないため。
設定は、すべて利用者が行う。アカウントのメールアドレス、パスワード、トークンは、Issue や PR に書かない。

## 仕組み

| 使う人 | アカウント | 権限 | すること |
|---|---|---|---|
| 利用者 | `TaiseiSudo` | 所有者 | PR の承認とマージ、設定の変更 |
| Claude | 専用アカウント | 書き込みだけの共同作業者 | ブランチの push、Issue と PR の作成、コメント |

- 全ファイルの所有者は、`.github/CODEOWNERS` で利用者だけにする。専用アカウントが承認しても、必要な承認には数えられない
- `.claude/settings.json` でも、Claude による承認とマージを止める。これは、うっかりを先に止めるための補助

## main のルールセット

2つに分ける。1つにまとめると、承認を省略するときに、チェックまで省略できてしまう。

| ルールセット | 内容 | 例外 |
|---|---|---|
| チェック用(今ある `main`) | 今のまま変えない。中身は [ci.md](ci.md) | なし |
| 承認用(新しく作る) | 承認が1件要る。コード所有者の承認が要る。新しい push で承認を取り消す | 管理者が、PR でマージするときだけ |

## だれが PR を作ったかで変わること

| PR を作った人 | マージのしかた |
|---|---|
| Claude、Dependabot | 利用者が承認し、マージする |
| 利用者 | 自分の PR は承認できないので、利用者が承認を省略してマージする。チェックの合格は、同じように要る |

どちらも、Claude はマージしない。

## 設定の手順

上から順に行う。`.github/CODEOWNERS` が main に入る前に4を行うと、コード所有者がいない状態になる。

1. `.github/CODEOWNERS` を main に入れる
2. 専用アカウントを作り、2要素認証を付ける。リポジトリの Settings → Collaborators で招待し、専用アカウントで受ける。同じ PC(WSL と Windows)から使うほかのリポジトリがあれば、そこにも招待する
3. Claude が使う PC の `gh` を、専用アカウントに替える。**自分のターミナルで**行う
   - `gh auth logout` で、利用者のログインを外す。残すと、Claude が利用者として操作できてしまう
   - 次のコマンドでログインする。ブラウザは、専用アカウントでサインインした別のウィンドウを使う

     ```bash
     gh auth login --hostname github.com --git-protocol https --web --expiring --scopes workflow
     ```

     `--expiring` は、期限のある認証を優先する(更新は `gh` が自動で行う)。`--scopes workflow` は、`.github/workflows/` の変更を push するために要る
   - `gh auth status` に、専用アカウントだけが出ることを確かめる
   - Windows の `gh` も、同じように替える。WSL から `gh.exe` として呼べるため
4. Settings → Rules → Rulesets で、main を対象に承認用のルールセットを作る
   - Enforcement status:Active にする。Active でないと、承認は必須にならない
   - Require a pull request before merging:必要な承認は1件。「Dismiss stale pull request approvals when new commits are pushed」と「Require review from Code Owners」を選ぶ
   - Bypass list:Repository admin を足し、「For pull requests only」にする
5. 確かめる
   - Claude が作った PR は、利用者が承認するまでマージできない
   - 利用者が作った PR は、チェックに合格した後、利用者が承認を省略してマージできる。チェックが落ちていると、省略してもマージできない

## 戻し方

承認用のルールセットを無効(Disabled)にすると、承認なしでマージできる元の状態に戻る。チェックは残る。専用アカウントを止めるときは、Settings → Collaborators から外す。
