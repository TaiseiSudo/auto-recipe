# auto-recipe

レシピを提案するアプリ。いまは、手元で動く空のアプリだけがある。

## 使うもの

- [Docker](https://docs.docker.com/get-docker/)(動いていること)
- [Nix](https://nixos.org/download/)(flakes を有効にする)と [direnv](https://direnv.net/)
  - Node.js 24 と AWS CLI 2.44.5 は、`flake.nix` で決めた版が入る。pnpm は、`package.json` の `packageManager` で決めた版に自動で切り替わる
  - Nix を使わないときは、Node.js 24.2 以降の 24、pnpm 12.10.0 以降、AWS CLI 2.43.0 以降を自分で入れる

AWS のアカウントとサインインは要らない。

## 動かす

```bash
git clone https://github.com/TaiseiSudo/auto-recipe.git
cd auto-recipe
direnv allow                 # Nix を使わないときは飛ばす
pnpm install --frozen-lockfile --lockfile-only   # 部品の一覧を確かめる
pnpm install --frozen-lockfile                   # 確かめた部品を入れる
aws amplifygen3 local run    # 初回はバックエンドのイメージを取得するので時間がかかる
```

- 画面:<http://localhost:3000>
- DB につながるかの確認:<http://localhost:3000/api/health>(つながれば 200、つながらなければ 503)

3000 番が使われているときは、別の番号になる。表示された URL を開く。

止めるときは、別のターミナルで `aws amplifygen3 local stop`。手元のデータごと消すときは `aws amplifygen3 local destroy`。

## コマンド

| コマンド | 内容 |
|---|---|
| `pnpm build` | 本番用に組み立てる |
| `pnpm typecheck` | 型を確かめる |
| `pnpm lint` | 書き方を確かめる |
| `pnpm test:unit` | 単体テスト |
| `pnpm test:e2e` | 手元の環境を起動し、画面を操作して確かめる。初回は、先に `pnpm exec playwright install chromium` で確認用のブラウザを入れる。終わっても DB は動いたまま残るので、`aws amplifygen3 local stop` で止める |

## 部品を足すとき

`pnpm-workspace.yaml` で、次のように決めている。

- 公開から7日たっていない版があれば、導入はエラーで止まる。`pnpm-lock.yaml` に書いてある版も確かめる
- ただし、エラーで止まる前に、ファイルが `node_modules` に置かれることがある。先に `--lockfile-only` で確かめれば置かれない
- 部品を足すときも、`pnpm add --lockfile-only <名前>` で確かめてから、`pnpm install --frozen-lockfile` で入れる
- 導入時に自動で動くスクリプトは動かない。`allowBuilds` で許すか断るかを決めるまで、導入はエラーで止まる

## AWS のスキルを更新するとき

`.claude/skills/aws-amplify` は、AWS 公式の [aws/agent-toolkit-for-aws](https://github.com/aws/agent-toolkit-for-aws) を無変更で写したもの(Apache-2.0。ライセンスは `licenses/aws-amplify/`)。元のコミットは `skills-lock.json` にある。

```bash
DISABLE_TELEMETRY=1 pnpm dlx skills@1.11.0 update aws-amplify -p -y
```

差分を PR で見て、`CLAUDE.md` の「AWS のスキル」と食い違う所が増えていないかを確かめる。`licenses/aws-amplify/` も、同じコミットのものに替える。
