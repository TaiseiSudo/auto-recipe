// PreToolUse の hook。標準入力の JSON を判定し、止めるときは理由を stderr に出して 2 で終わる。
// 利用者の確認が要るときは、許可カードを出す指示を stdout に出して 0 で終わる。
// 読めない入力も止める(通してしまうより、気づけるほうがよいため)。

import { readFileSync } from "node:fs";
import { check } from "./rules.mjs";

try {
  const problem = check(JSON.parse(readFileSync(0, "utf8")));
  if (problem?.ask) {
    const output = { hookEventName: "PreToolUse", permissionDecision: "ask", permissionDecisionReason: `確認が必要: ${problem.ask}` };
    console.log(JSON.stringify({ hookSpecificOutput: output }));
  } else if (problem) {
    console.error(`止めました: ${problem.reason}\n代わりの方法: ${problem.instead}`);
    process.exitCode = 2;
  }
} catch (error) {
  console.error(
    `止めました: hook が操作を判定できなかった(${error.message})\n代わりの方法: .claude/hooks/ の不具合として、利用者に報告する`,
  );
  process.exitCode = 2;
}
