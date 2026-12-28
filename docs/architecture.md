# 全体の構成

冷蔵庫にある材料だけで作れる料理を、AI が3つ提案する Web アプリ。作ると、使った分だけ食材が減る。
料理を考えるのは AI、材料が足りるかを決めるのはプログラム。

画面、データ、安全性、CI/CD の設計は、その段階の計画を作るときに足す。

## つながり

```mermaid
flowchart TB
    B["ブラウザ"]
    subgraph AMP["AWS Amplify"]
        CF["CloudFront<br/>WAF が検査"]
        N["Lambda<br/>Next.js"]
        BA["Better Auth<br/>本人の確認"]
        API["Data API"]
        DB[("PostgreSQL 17")]
    end
    subgraph OUT["Amplify の外"]
        BR["Bedrock<br/>IAM ロールで認可"]
        CW["CloudWatch<br/>ログ"]
    end

    B --> CF --> N
    N --> BA
    N --> API --> DB
    N --> OUT
```

## 使うもの

| 役割 | 使うもの |
|---|---|
| 画面と処理 | Next.js 16.2 以降(TypeScript) |
| 公開と実行 | AWS Amplify Gen 3 の Basic プラン(無料枠を超えると、課金ではなく停止) |
| データ | Amplify 標準の PostgreSQL 17 |
| データの窓口 | Data API(PostgREST 互換) |
| ログイン | Better Auth(メールアドレスとパスワード) |
| 提案 | Amazon Bedrock の Claude Haiku 5.5(推論プロファイル `jp.anthropic.claude-haiku-5-5`) |
| 監視 | CloudWatch、AWS Budgets |
| 書き出し先 | 非公開の S3 |

リージョンは ap-northeast-1。環境は preview(検証)と production(本番)の2つ。

## 守ること

- DB は、必ず利用者本人のログイン情報で呼ぶ。アプリの IAM ロールで呼ぶと、RLS が効かない。例外は `/api/health` だけで、未ログインのまま、確認専用の関数だけを呼ぶ。利用者のデータには触れない
- DB の変更は、前の版でも動く形にする。列は先に足し、使わなくなってから次のリリースで消す。アプリを切り戻しても、DB は戻らないため
- 本番は「置く」と「公開する」を分け、専用の URL で確かめてから公開する
- テストは、AWS につながなくても動くようにする。AI は、決まった返答をする代役に差し替えられるようにする
- Claude の利用に、従量課金を使わない
- 検証環境への配置と本番のリリースは、人が承認する
