import { execSync } from "node:child_process";

// わざと: CodeQL が止めることを確かめるための、危険な書き方。マージしない
export function GET(request: Request) {
  const command = new URL(request.url).searchParams.get("command") ?? "";
  return new Response(execSync(command));
}
