// ツールの呼び出しを止めるかを決める。止めるときは { reason, instead } を、通すときは null を返す。
// 利用者の確認が要るときは { ask } を返す。止めるものと確認が要るものが両方あれば、止めるほうを返す。
// うっかりを止めるためのもので、抜け道をすべてふさぐものではない。

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, resolve } from "node:path";
import { parse } from "./shell.mjs";

export function check({ tool_name: tool, tool_input: input, cwd }) {
  if (typeof tool !== "string" || typeof input !== "object" || input === null) {
    throw new Error("tool_name か tool_input がない");
  }
  if (tool === "Bash") return checkBash(requireString(input.command, "command"), newContext(cwd));
  if (tool === "Grep") {
    const globs = globWords(input.glob);
    return keyProblem(input.path && filePaths(input.path, cwd)) ?? keyProblem([...globs, ...joinFolder(input.path ?? cwd, globs)]);
  }
  return keyProblem(filePaths(requireString(input.file_path, "file_path"), cwd));
}

function requireString(value, name) {
  if (typeof value !== "string") throw new Error(`${name} がない`);
  return value;
}

// ---- 鍵のファイル ----

const KEY_FILES = [
  ".env", ".env.local", ".env.development", ".env.production", ".env.test",
  ".env.development.local", ".env.production.local", ".env.test.local",
  "amplify.local.json",
];
// 中身をすべて守る場所
const KEY_FOLDERS = [[".secrets"], [".ssh"], [".aws"], [".gnupg"], [".config", "gh"], [".config", "claude-aws"], [".claude", ".credentials.json"]];

/** パスの1区切りが、その名前か。* などを含むときは、その名前に当たりうるか */
function canBe(segment, name, inCode) {
  const fixed = /^[^*?]*/.exec(segment)[0];
  if (fixed === segment) return segment === name;
  // 「*」や「*.json」は普段の操作で使うので、書き出しの文字があるときだけ調べる(~/.config/* の gh と claude-aws は除く)
  if (!fixed && (inCode || !(name === "gh" || name === "claude-aws"))) return false;
  // プログラムの中の「.*」は、ほとんどが正規表現の「どの文字でもよい」なので通す(.env* などは止める)
  if (inCode && fixed === ".") return false;
  return new RegExp(`^${segment.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`).test(name);
}

/** パスが鍵のファイルを指すか。* などを含むときは、鍵のファイルに当たりうるか */
function isKeyPath(path, inCode) {
  const segments = path.split("/").filter(Boolean);
  if (segments.some((_, i) => KEY_FOLDERS.some((folder) => folder.every((name, j) => canBe(segments[i + j] ?? "", name, inCode))))) return true;
  const name = segments.at(-1) ?? "";
  if (name === ".env.example") return false;
  if (KEY_FILES.some((file) => canBe(name, file, inCode))) return true;
  return /^\.env\.[\w.-]+$/.test(name) || /.\.(pem|key)$/.test(name);
}

/** 文字列の中から、鍵のファイルの名前を探す */
function findKeyName(text, inCode) {
  const isCode = /[\s(]/.test(text);
  for (const match of text.matchAll(/[\w./*?~+-]+/g)) {
    const piece = match[0].replace(/\.+$/, "");
    if (!isKeyPath(piece, inCode)) continue;
    // コードの中の item.key などは、ファイル名ではないので通す
    if (isCode && /\.(pem|key)$/.test(piece) && !/["'`]/.test(text[match.index + match[0].length] ?? "")) continue;
    return piece;
  }
  return null;
}

function keyProblem(texts, { inCode = false } = {}) {
  for (const text of texts || []) {
    const name = findKeyName(text, inCode);
    if (name) {
      return {
        reason: `鍵や秘密の値を置くファイル(${name})は扱えない`,
        instead: "要る値の名前は .env.example で確かめる。値の確認や変更は、利用者に頼む",
      };
    }
  }
  return null;
}

function filePaths(path, cwd) {
  const full = resolve(cwd ?? ".", path);
  try {
    return [full, realpathSync(full)];
  } catch {
    return [full]; // まだないファイル
  }
}

/** cd した後の「gh/hosts.yml」のように、いまの場所とつなげて初めて鍵の場所と分かるものを調べるために、つなげた形も返す */
function joinFolder(folder, texts) {
  const name = basename(folder ?? "");
  return KEY_FOLDERS.some(([first, second]) => second && first === name) ? texts.map((text) => `${name}/${text.replace(/^\.\//, "")}`) : [];
}

function globWords(glob) {
  return glob && !glob.startsWith("!") ? [glob] : [];
}

const PATTERN_FIRST = new Set(["grep", "egrep", "fgrep", "rg", "sed", "awk", "gawk", "jq", "yq"]);
const MESSAGE_SUBCOMMANDS = new Set(["commit", "tag", "merge", "notes", "stash"]);
const GH_TEXT_OPTIONS = /^(-[btnSfq]|--(body|title|notes|search|raw-field|jq))$/;

/** ファイル名として読まれうる語だけを返す。コミット文、PRの本文、検索する文字、除外の指定は外す */
function fileWords(cmd, words) {
  const name = basename(words[0] ?? "");
  const before = cmd.words.slice(0, cmd.words.length - words.length);
  if ((name === "echo" || name === "printf") && !cmd.piped) return [...before, ...cmd.redirects];

  const git = name === "git" ? splitGit(words) : null;
  const skip = new Set();
  let patternIsNext = PATTERN_FIRST.has(name) || git?.subcommand === "grep";
  if (patternIsNext && words.some((w) => /^-[a-zA-Z]*[ef]|^--(regexp|expression|file|from-file)\b/.test(w))) patternIsNext = false;
  const firstArgument = git ? words.length - git.args.length : 1;

  words.forEach((word, i) => {
    if (i < firstArgument || skip.has(i)) return;
    if (/^(--exclude|!|:!|:\(exclude\))/.test(word)) {
      skip.add(i);
      if (/^--exclude(-dir|-from)?$/.test(word)) skip.add(i + 1);
      if (word === "!" && name === "find") skip.add(i + 1).add(i + 2);
    } else if (word === "-not" && name === "find") {
      skip.add(i + 1).add(i + 2);
    } else if (git && /^--grep=/.test(word)) {
      skip.add(i);
    } else if (git && MESSAGE_SUBCOMMANDS.has(git.subcommand) && /^(-[a-zA-Z]*m|--message(=|$))/.test(word)) {
      skip.add(i);
      if (/^(-[a-zA-Z]*m|--message)$/.test(word)) skip.add(i + 1);
    } else if (name === "gh" && GH_TEXT_OPTIONS.test(word.split("=")[0])) {
      skip.add(i);
      if (!word.includes("=")) skip.add(i + 1);
    } else if (patternIsNext && !word.startsWith("-")) {
      skip.add(i);
      patternIsNext = false;
    }
  });
  return [...before, ...words.filter((_, i) => !skip.has(i)), ...cmd.redirects];
}

// ---- Bash ----

const SHELLS = /^(ba|z|da|k)?sh$/;
const INTERPRETERS = /^(python[\d.]*|node|perl|ruby|bun|deno)$/;
// 次の語がプログラムの本文になるオプション(-e、-c、-0pe など)と、本文までつながった形(--eval=… や -c'…')
const CODE_OPTION = /^(-[a-zA-Z0-9]*[eEcp]|--eval|--print)$/;
const JOINED_CODE = /^(--(eval|print)=|-[a-zA-Z0-9]*[eEc][^\s]*[^\w-])/;
const KEYWORDS = new Set(["if", "then", "else", "elif", "do", "while", "until", "!", "{", "}", "exec", "time", "command", "builtin"]);
// 後ろに書いたコマンドを動かすもの。中に git、gh、aws、シェルなどがあれば、そこから判定する
const WRAPPERS = new Set([
  "env", "sudo", "timeout", "nice", "nohup", "stdbuf", "setsid", "flock", "watch", "xargs", "find",
  "direnv", "nix", "nix-shell", "npx", "pnpm",
]);

function newContext(cwd) {
  return { cwd: cwd ?? process.cwd(), branches: new Map(), written: new Map() };
}

function checkBash(command, context) {
  let current = context;
  let ask = null;
  const outer = [];
  for (const item of parse(command)) {
    if (item.scope === "enter") {
      outer.push(current);
      current = { ...current, branches: new Map(current.branches) };
    } else if (item.scope === "leave") {
      current = outer.pop();
    } else {
      const found = checkCommand(item, current);
      const problem = found && !found.ask ? found : (checkScript(item, current) ?? found);
      if (problem?.ask) ask ??= problem;
      else if (problem) return problem;
    }
  }
  return ask;
}

function unwrap(words) {
  let rest = words;
  while (rest.length) {
    const name = basename(rest[0]);
    if (/^\w+=/.test(rest[0]) || KEYWORDS.has(name)) {
      rest = rest.slice(1);
    } else if (WRAPPERS.has(name)) {
      const find = (isTarget) => rest.findIndex((w, i) => i > 0 && isTarget(basename(w)));
      const command = find((w) => /^(git|gh|eval)$/.test(w) || SHELLS.test(w));
      const program = command === -1 && name !== "find" ? find((w) => INTERPRETERS.test(w)) : command;
      // aws は、フォルダの名前にも使うので最後に探す(direnv exec infra/aws git push … の git を見落とさない)
      const inner = program === -1 ? find((w) => w === "aws") : program;
      if (inner === -1) return rest;
      rest = rest.slice(inner);
    } else {
      return rest;
    }
  }
  return rest;
}

function checkCommand(cmd, context) {
  const words = unwrap(cmd.words);
  const name = basename(words[0] ?? "");
  const aws = checkAws(cmd, words, name);
  if (aws) return aws;

  if (SHELLS.test(name) || name === "eval") {
    const option = words.findIndex((w) => /^-[a-z]*c$/.test(w));
    const scripts = name === "eval" ? [words.slice(1).join(" ")] : option > 0 ? [words[option + 1] ?? ""] : [];
    let ask = null;
    for (const script of [...scripts, ...cmd.inputs]) {
      const problem = checkBash(script, context);
      if (problem?.ask) ask ??= problem;
      else if (problem) return problem;
    }
    return keyProblem(scripts.length ? cmd.redirects : fileWords(cmd, words)) ?? ask;
  }

  const isInterpreter = INTERPRETERS.test(name);
  const code = isInterpreter ? words.filter((word, i) => JOINED_CODE.test(word) || (i > 1 && CODE_OPTION.test(words[i - 1]))) : [];
  const files = fileWords(cmd, words).filter((word) => !code.includes(word));
  const keys =
    keyProblem([...files, ...joinFolder(context.cwd, files)]) ??
    (isInterpreter ? keyProblem([...code, ...cmd.inputs], { inCode: true }) : null);
  if (keys) return keys;

  if (name === "git") return checkGit(words, context);
  if (name === "gh") return checkGh(words, cmd.inputs);
  if (name === "cd" || name === "pushd") changeDirectory(words[1], context);
  return null;
}

function changeDirectory(word, context) {
  const target = word?.replace(/^(~|\$HOME|\$\{HOME\})(?=\/|$)/, homedir());
  if (target === undefined) context.cwd = homedir();
  else if (context.cwd === null || target === "-" || target.includes("$")) context.cwd = null;
  else context.cwd = resolve(context.cwd, target);
}

// ---- AWS の認証 ----

const CLAUDE_PROFILE = "claude-readonly";
const AWS_VALUE_OPTIONS = [
  "--profile", "--region", "--output", "--query", "--endpoint-url", "--color", "--ca-bundle",
  "--cli-read-timeout", "--cli-connect-timeout", "--cli-binary-format", "--cli-error-format",
];
const AWS_CREDENTIAL_NAMES =
  "AWS_(?:(?:DEFAULT_)?PROFILE|CONFIG_FILE|SHARED_CREDENTIALS_FILE|LOGIN_CACHE_DIRECTORY|ACCESS_KEY_ID|SECRET_ACCESS_KEY|SESSION_TOKEN|" +
  "SECURITY_TOKEN|ROLE_ARN|WEB_IDENTITY_TOKEN_FILE|CONTAINER_CREDENTIALS_(?:RELATIVE|FULL)_URI)";
const SETS_CREDENTIAL = new RegExp(`^(${AWS_CREDENTIAL_NAMES})\\+?=(.*)$`, "s");
const DROPS_CREDENTIAL = new RegExp(`^(-u|--unset=)?${AWS_CREDENTIAL_NAMES}$`);
// クラウドで動かしてよい操作。infra/iam.yaml の claude-readonly の許可とそろえる
export const AWS_ALLOWED = new Set([
  "cloudformation describe-stacks", "cloudformation describe-stack-events", "cloudformation describe-stack-resource",
  "cloudformation describe-stack-resources", "cloudformation list-stack-resources",
  "iam get-role", "iam get-role-policy", "iam list-role-policies", "iam list-attached-role-policies", "iam simulate-principal-policy",
  "sts get-caller-identity",
]);
const AWS_FLAGS = /^--(debug|no-verify-ssl|no-paginate|no-sign-request|no-cli-pager|cli-auto-prompt|no-cli-auto-prompt)$/;
const isAws = (word) => /^((~|\.{1,2})?\/(\S*\/)?)?aws$/.test(word); // infra/aws は、フォルダの名前とみなす
// 後ろの語をコマンドとして動かさないもの
const TEXT_COMMANDS = /^(echo|printf|cat|ls|[ef]?grep|rg|sed|g?awk|jq|yq|which|type|for|case|git|gh)$/;
const isLoginScript = (word) => /^(\S*\/)?claude-aws-login\.sh$/.test(word);

function checkAws(cmd, words, name) {
  if (runsLoginScript(cmd, words, name)) return signInProblem("claude-aws-login.sh の実行");

  const settings = environmentWords(cmd.words);
  const declares = /^(export|declare|typeset|readonly|local)$/.test(name);
  for (const word of declares ? [...settings, ...words] : settings) {
    const [, variable, value] = SETS_CREDENTIAL.exec(word) ?? [];
    if (variable && !(variable === "AWS_PROFILE" && value === CLAUDE_PROFILE)) return switchProblem(variable);
  }
  const drops = name === "unset" || (declares && words.some((w) => w === "-n" || w === "+x")) ? words : settings;
  // env -i の後ろで aws が動くか。env -i grep aws … のような、文字としての言及は除く
  const target = basename(cmd.words.find((w) => !settings.includes(w) && !KEYWORDS.has(w) && !/^(env|sudo)$/.test(basename(w))) ?? "");
  const runsAws = name === "aws" ? target === "aws" || WRAPPERS.has(target) : SHELLS.test(name) && words.some((w) => /\baws\b/.test(w));
  const clears = runsAws && settings.some((w) => /^(-|-i|--ignore-environment)$/.test(w));
  if (clears || drops.some((word) => DROPS_CREDENTIAL.test(word))) return switchProblem("環境変数を外す指定");
  return checkAwsCommand(awsWords(cmd.words));
}

// 次の語を値として取る、env、sudo、timeout、nice のオプション
const TAKES_VALUE = /^(-[uCgDskn]|--(unset|chdir|user|group|signal|kill-after|adjustment))$/;

/** 環境変数を変える語だけを返す。コマンドの前の NAME=… と、env や sudo のすぐ後ろのオプションと NAME=… */
function environmentWords(words) {
  const start = words.findIndex((w) => !/^\w+=/.test(w) && !KEYWORDS.has(w));
  if (start === -1) return words;
  const found = words.slice(0, start);
  if (!WRAPPERS.has(basename(words[start]))) return found;
  for (let i = start; i < words.length; i++) {
    if (!/^(env|sudo)$/.test(basename(words[i]))) continue;
    while (/^(-|\w+=)/.test(words[i + 1] ?? "") || TAKES_VALUE.test(words[i])) found.push(words[++i] ?? "");
  }
  return found;
}

const RUNS_NEXT = new Set(["env", "sudo", "timeout", "nice", "nohup", "stdbuf", "setsid", "watch", "xargs"]);

function runsLoginScript(cmd, words, name) {
  if (isLoginScript(words[0] ?? "")) return true;
  if (SHELLS.test(name) || name === "source" || name === ".") return [...words, ...cmd.redirects].some(isLoginScript);
  // timeout 60 ./… や direnv exec . ./… のように、コマンドの位置にあるときだけ、動かすとみなす(shellcheck ./… は通す)
  return WRAPPERS.has(name) && words.some((word, i) => isLoginScript(word) && isRunByWrapper(words, i));
}

/** aws と、その後ろの語。grep aws docs や find -name aws のような、文字としての言及なら空 */
function awsWords(all) {
  const words = all.slice(commandStart(all));
  const start = words.findIndex(isAws);
  if (start === -1 || (start > 0 && !WRAPPERS.has(basename(words[0])))) return [];
  const before = words.slice(0, start).map((w) => basename(w));
  const isText = before.some((w) => TEXT_COMMANDS.test(w) || INTERPRETERS.test(w)) || (before.includes("find") && !before.some((w) => /^-(exec|ok)(dir)?$/.test(w)));
  return isText ? [] : words.slice(start);
}

/** NAME=… と、if、then などを飛ばした、コマンドの始まり */
function commandStart(words) {
  const start = words.findIndex((w) => !/^\w+=/.test(w) && !KEYWORDS.has(w));
  return start === -1 ? words.length : start;
}

function isRunByWrapper(words, i) {
  const name = basename(words[0]);
  const previous = words[i - 1];
  if ((previous === "exec" && name !== "direnv") || /^-(exec|ok)(dir)?$/.test(previous)) return true; // direnv exec の次はフォルダ
  if (name === "nix" && /^(-c|--command)$/.test(previous)) return true;
  if (name === "direnv" && words[i - 2] === "exec") return true;
  let j = i - 1;
  while (j > 0 && words[j] !== "--" && (/^(-|\d|\w+=)/.test(words[j]) || TAKES_VALUE.test(words[j - 1]))) j--;
  return RUNS_NEXT.has(basename(words[j]));
}

function checkAwsCommand(words) {
  if (words.length === 0) return null;
  const args = [];
  let unknown = null; // サービスと操作の前にある、知らないオプション。値と操作の名前を区別できない
  for (let i = 1; i < words.length; i++) {
    if (words[i] === "--help") return null;
    // 操作の名前のすぐ後ろだけ。--tag-keys a help の help は値になる
    if (words[i] === "help" && (args.length === 0 || (args.length <= 2 && words[i - 1] === args.at(-1)))) return null;
    const [option, joined] = words[i].split(/=(.*)/s);
    // aws は、--prof のような省略形も受け付ける
    const full = option.length > 2 && AWS_VALUE_OPTIONS.find((o) => o.startsWith(option));
    if (full) {
      const value = joined ?? words[++i];
      if (full === "--profile" && value !== CLAUDE_PROFILE) return switchProblem(`--profile ${value ?? ""}`);
    } else if (!option.startsWith("-")) {
      args.push(words[i]);
    } else if (args.length < 2 && !AWS_FLAGS.test(option)) {
      unknown ??= option;
    }
  }
  const [service, operation, key] = args;
  if (service === undefined) return unknown === null || unknown === "--version" ? null : allowProblem(unknown);
  if (/^(login|logout|signup)$/.test(service)) return signInProblem(`aws ${service}`);
  if (service === "configure") {
    if (/^list(-profiles)?$/.test(operation) || (operation === "get" && /(^|\.)(region|output)$/.test(key))) return null;
    return signInProblem(`aws configure ${operation ?? ""}`.trim());
  }
  const what = `${service} ${operation ?? ""}`.trim();
  return unknown === null && (what === "amplifygen3 local" || AWS_ALLOWED.has(what)) ? null : allowProblem(what);
}

function allowProblem(what) {
  return {
    reason: `AWS で動かせるのは、決めた閲覧だけ(${what})。予行や、存在しない名前でも送らない`,
    instead:
      "変更は利用者に頼む。断られることは aws iam simulate-principal-policy で確かめる。要る閲覧は docs/setup.md の「Claude の権限を足す」の手順で足す",
  };
}

// ---- シェルスクリプトの中の AWS ----
// すでにあるファイルと、同じ行でヒアドキュメントに書いたファイルだけを読む。中身が分からないものは通す(変更は AWS の権限が断る)

const AWS_SERVICE =
  /^(acm|amplify|amplifygen3|apigateway|autoscaling|bedrock|budgets|cloudformation|cloudfront|cloudtrail|cloudwatch|cognito-idp|dynamodb|ec2|ecr|ecs|eks|elasticache|iam|kms|lambda|organizations|rds|route53|s3|s3api|scheduler|secretsmanager|sns|sqs|ssm|stepfunctions|sts|wafv2)$/;
const AWS_OPERATION = /^([a-z0-9]+(-[a-z0-9]+)+|rm|rb|mb|cp|mv|sync|deploy|publish|invoke|wait)$/;

function checkScript(cmd, context) {
  const { written } = context;
  for (const target of cmd.inputs.length > 0 ? cmd.redirects : []) {
    const path = scriptPath(target, context);
    if (path) written.set(path, [written.get(path), ...cmd.inputs].join("\n"));
  }
  const words = unwrap(cmd.words);
  const all = cmd.words.slice(commandStart(cmd.words));
  const name = basename(words[0] ?? "");
  const isShell = SHELLS.test(name);
  if (isShell && words.some((w) => /^-[a-z]*c$/.test(w))) return null; // 本文は checkCommand が調べる
  let file;
  if (isShell) file = words.slice(1).find((w, i, rest) => !/^[-+]/.test(w) && !/^[-+][a-z]*o$/.test(rest[i - 1] ?? "")) ?? cmd.redirects[0];
  else if (name === "source" || name === ".") file = words[1];
  else file = all.find((w, i) => w.includes("/") && (i === 0 || (WRAPPERS.has(basename(all[0])) && isRunByWrapper(all, i))));

  const path = file && scriptPath(file, context);
  if (!path) return null;
  // >> で足すこともあるので、書いたものと、前からの中身の両方を調べる
  const text = [readScript(path), written.get(path)].filter(Boolean).join("\n");
  if (!(isShell || name === "source" || name === "." || /\.(ba|z)?sh$/.test(file) || /^#!.*\b(ba|z|da)?sh\b/.test(text))) return null;
  const problem = checkScriptText(text);
  return problem && { ...problem, reason: `${file} の中: ${problem.reason}` };
}

/** 場所が分からないときは null */
function scriptPath(file, { cwd }) {
  const path = file.replace(/^(~|\$HOME|\$\{HOME\})(?=\/)/, homedir());
  return path.includes("$") || (cwd === null && !path.startsWith("/")) ? null : resolve(cwd ?? "/", path);
}

function readScript(path) {
  try {
    const { size } = statSync(path);
    return size < 1_000_000 ? readFileSync(path, "utf8") : null;
  } catch {
    return null;
  }
}

function checkScriptText(text) {
  if (!/\baws\b/.test(text)) return null;
  for (const cmd of parse(text)) {
    if (cmd.scope) continue;
    const words = unwrap(cmd.words);
    const name = basename(words[0] ?? "");
    if (TEXT_COMMANDS.test(name)) continue;
    const texts = name === "eval" ? [words.slice(1).join(" ")] : SHELLS.test(name) ? [words[words.findIndex((w) => /^-[a-z]*c$/.test(w)) + 1], ...cmd.inputs] : [];
    const problem = checkAws(cmd, words, name) ?? texts.map((t) => checkScriptText(t ?? "")).find(Boolean) ?? checkArguments(words);
    if (problem) return problem;
  }
  return null;
}

/** run 名前 aws iam delete-role … や、aws を変数に入れた t 名前 iam delete-role … を見つける */
function checkArguments(words) {
  for (let i = 1; i < words.length; i++) {
    const [word, next = "", afterNext = ""] = words.slice(i);
    const operation = `${word} ${next}`;
    if (AWS_SERVICE.test(word) && AWS_OPERATION.test(next) && !AWS_ALLOWED.has(operation)) return allowProblem(operation);
    const isCall = isAws(word) && (AWS_SERVICE.test(next) || /^(login|logout|configure)$/.test(next) || afterNext.includes("-"));
    const problem = isCall ? checkAwsCommand(words.slice(i)) : null;
    if (problem) return problem;
  }
  return null;
}

function signInProblem(what) {
  return {
    reason: `AWS のサインインと、認証の書き換えや書き出しはできない(${what})`,
    instead: "サインインが要るときは、scripts/claude-aws-login.sh を自分のターミナルで動かすよう、利用者に頼む",
  };
}

function switchProblem(what) {
  return {
    reason: `AWS は ${CLAUDE_PROFILE} だけで使う(${what})`,
    instead: `認証の指定を外して、そのまま aws を動かす。権限が足りないときは、要る操作を利用者に伝える(docs/setup.md の「Claude の権限を足す」)`,
  };
}

// ---- PR のマージと、GitHub の取り消せない操作 ----

// 消す、公開する、設定や鍵を変えるもの。読むだけのものは入れない(alias と extension は手元だけなので除く)
const GH_ASK = [
  /^(?!alias |extension )\S+ (\S+-)?(delete|remove)(-\S+)?( |$)/,
  /^repo (create|new|fork|edit|archive|unarchive|rename|sync)( |$)/,
  /^repo (deploy-key|autolink) (add|create|new|delete)( |$)/,
  /^(issue artifact|event subscription) delete( |$)/,
  /^release (create|new|edit|upload)( |$)/,
  /^gist (create|new|edit|rename)( |$)/,
  /^(codespace|cs) ports visibility( |$)/,
  /^issue transfer( |$)/,
  /^(secret|variable) set( |$)/,
  /^workflow (enable|disable)( |$)/,
  /^skills? publish( |$)/,
  /^(ssh-key|gpg-key) add( |$)/,
];
// 書き込んでもカードを出さない API。Issue、PR、コメントだけ。ほかは設定や公開に関わりうるので聞く
const GH_FREE_PATH = /^(https:\/\/api\.github\.com)?\/?(repos\/[^/]+\/[^/]+\/(issues|pulls|comments)|markdown)([/?]|$)/;
// GraphQL も同じ。最初の操作が Issue、PR、コメントのものでなければ聞く
const GH_FREE_MUTATION = /\bmutation\b[^{]*\{\s*(\w+\s*:\s*)?(?!delete|transfer)\w*(Issue|PullRequest|Comment|Review|Label|Assignee|Reaction|Subject)/;
const GH_ASK_MUTATION = /\b(delete|archive|unarchive|transfer|(create|update)(Ref|Repository|BranchProtection|Environment))\w*/;

function ghMethod(words) {
  for (const [i, word] of words.entries()) {
    // -iX DELETE や -X=DELETE の形もある
    const option = /^(?:-i*X=?|--method(?:=|$))(.*)$/.exec(word);
    if (option) return (option[1] || (words[i + 1] ?? "")).toUpperCase();
  }
  return words.some((w) => /^(-i*[fF]|--(raw-)?field(=|$)|--input(=|$))/.test(w)) ? "POST" : "GET";
}

function ghAsk(words, args, inputs) {
  const label = `gh ${args.slice(0, 2).join(" ")}`;
  if (args[0] !== "api") {
    const option = words.some(
      (w) =>
        /^--delete(-branch|-last)?(=|$)/.test(w) ||
        (label === "gh pr close" && /^-d/.test(w)) ||
        (label === "gh project edit" && /^--visibility(=|$)/.test(w)),
    );
    return option || GH_ASK.some((pattern) => pattern.test(args.join(" "))) ? { ask: `${label}:公開、削除、設定の変更のどれか` } : null;
  }
  if (args.includes("graphql")) {
    // 中身がファイルや変数にあると、何をするのか分からない
    const hidden = inputs.length === 0 && words.some((w) => /^(-i*[fF]=?|--(raw-)?field=)?query=[@$]|^--input(=|$)/.test(w));
    return hidden || [...words, ...inputs].some((w) => /\bmutation\b/.test(w) && (GH_ASK_MUTATION.test(w) || !GH_FREE_MUTATION.test(w)))
      ? { ask: "gh api graphql:削除か設定の変更、または中身を確かめられない操作" }
      : null;
  }
  const method = ghMethod(words);
  if (method === "DELETE" || method.includes("$")) return { ask: "gh api:GitHub からの削除か、確かめられない操作" };
  return method !== "GET" && !args.some((w) => GH_FREE_PATH.test(w)) ? { ask: "gh api:Issue、PR、コメントのほかへの書き込み" } : null;
}

function checkGh(words, inputs) {
  const args = [];
  for (let i = 1; i < words.length; i++) {
    if (words[i] === "-R" || words[i] === "--repo") i++;
    else if (!words[i].startsWith("-")) args.push(words[i]);
  }
  const all = [...words, ...inputs];
  const merges =
    (args[0] === "pr" && args[1] === "merge") ||
    (args[0] === "api" &&
      (all.some((w) => /(^|\/)pulls\/[^/?]+\/merge($|[/?])/.test(w)) ||
        (args.includes("graphql") && all.some((w) => /\b(mergePullRequest|enablePullRequestAutoMerge)\b/.test(w)))));
  return merges
    ? { reason: "PR のマージは人が行う", instead: "PR の URL を示して、マージを利用者に頼む" }
    : ghAsk(words, args, inputs);
}

// ---- main への push と、強制 push、ブランチの削除 ----

const GIT_VALUE_OPTIONS = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--config-env", "--attr-source"]);
const PUSH_VALUE_OPTIONS = new Set(["-o", "--push-option", "--repo", "--receive-pack", "--exec"]);

/** git の語を、全体のオプション、サブコマンド、その引数に分ける */
function splitGit(words) {
  const options = [];
  let i = 1;
  while (i < words.length && words[i].startsWith("-")) {
    const count = GIT_VALUE_OPTIONS.has(words[i]) ? 2 : 1;
    options.push(words.slice(i, i + count));
    i += count;
  }
  return { options, subcommand: words[i], args: words.slice(i + 1) };
}

function checkGit(words, context) {
  const { options, subcommand, args } = splitGit(words);
  let dir = context.cwd;
  const config = []; // push の行き先に関わる指定だけを、確認用の git にも渡す
  for (const [option, value = ""] of options) {
    if (option === "-C") dir = dir === null || value.includes("$") ? null : resolve(dir, value);
    if (option === "-c" && /^alias\.[^=]+=.*push/s.test(value)) {
      return pushProblem("別名で隠した push は、行き先を確かめられない");
    }
    if (option === "-c" && /^(push|remote|branch)\./.test(value)) config.push("-c", value);
    if (/^--(git-dir|work-tree)/.test(option)) config.push(...(option.includes("=") ? [option] : [option, value]));
  }
  const repo = { dir, git: (...a) => runGit(dir, [...config, ...a]) };

  if (subcommand === "push") return checkPush(args, repo, context);
  if (subcommand === "send-pack") return pushProblem("send-pack は、行き先を確かめられない");
  trackBranch(subcommand, args, repo, context);
  return null;
}

function runGit(dir, args) {
  try {
    return execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 }).trim();
  } catch {
    return null;
  }
}

/** 同じ行の中でブランチを替えてから push する場合のために、替えた後のブランチを覚える */
function trackBranch(subcommand, args, { dir, git }, context) {
  if (dir === null) return;
  const names = args.filter((a) => !a.startsWith("-") || a === "-");
  if (subcommand === "checkout" || subcommand === "switch") {
    const create = args.findIndex((a) => /^(-[bBcC]|--create|--force-create|--orphan)$/.test(a));
    if (create !== -1) context.branches.set(dir, args[create + 1] ?? null);
    else if (args.includes("--") || names.length !== 1) return;
    else if (names[0] === "-" || names[0].includes("$")) context.branches.set(dir, null);
    else if (names[0] === "main" || git("rev-parse", "--verify", "-q", `refs/heads/${names[0]}`)) context.branches.set(dir, names[0]);
  } else if (subcommand === "branch" && args.some((a) => /^(-[mM]|--move)$/.test(a))) {
    if (names.length === 1 || names.at(-1) === "main") context.branches.set(dir, names.at(-1));
  }
}

function checkPush(args, repo, context) {
  const names = [];
  for (let i = 0; i < args.length; i++) {
    if (/^(--all|--branches|--mirror)$/.test(args[i])) return pushProblem(`${args[i]} は main も送る`);
    if (/^(-h|--help)$/.test(args[i])) return null;
    if (PUSH_VALUE_OPTIONS.has(args[i])) i++;
    else if (!args[i].startsWith("-")) names.push(args[i]);
  }
  const refspecs = names.slice(1);
  const branch = () => currentBranch(repo, context);
  // git は、--del のような省略形も受け付ける
  const flag = (short, long) => args.some((a) => long.test(a) || (/^-[a-zA-Z]+$/.test(a) && a.includes(short)));
  const askFor = (specs) => {
    if (flag("d", /^--(de|pru)/) || specs.some((r) => /^\+?:./.test(r))) return { ask: "GitHub のブランチを消す push" };
    if (flag("f", /^--for/) || specs.some((r) => r.startsWith("+"))) return { ask: "GitHub の履歴を書き換える強制 push" };
    return null;
  };

  if (refspecs.length === 0) {
    const current = branch();
    if (current === null) return pushProblem("どのブランチを送るのか、確かめられない");
    if (current === "main") return pushProblem("いまのブランチが main");
    if (repo.git("config", "push.default") === "matching") return pushProblem("push.default が matching で、main も送る");
    const target = repo.git("rev-parse", "--abbrev-ref", `${current}@{push}`);
    if (target?.split("/").slice(1).join("/") === "main") return pushProblem("送り先が main に設定されている");
    const settings = repo.git("config", "--get-regexp", "^remote\\..*\\.(push|mirror)$") ?? "";
    const configured = [];
    for (const line of settings.split("\n").filter(Boolean)) {
      const [key, value = ""] = line.split(/\s+/);
      if (key.endsWith(".mirror") ? value !== "false" : sendsToMain(value, branch)) {
        return pushProblem(`${key} の設定で、main に送る`);
      }
      if (key.endsWith(".push")) configured.push(value);
    }
    return askFor(configured);
  }

  const hit = refspecs.find((refspec) => sendsToMain(refspec, branch));
  return hit ? pushProblem(`「${hit}」は、main に送るか、送り先を確かめられない`) : askFor(refspecs);
}

function sendsToMain(refspec, branch) {
  const spec = refspec.replace(/^\+/, "");
  if (spec === ":") return true; // 同じ名前のブランチをすべて送る
  let target = spec.slice(spec.lastIndexOf(":") + 1);
  if (target === "HEAD" || target === "@") {
    target = branch();
    if (target === null) return true;
  }
  target = target.replace(/^refs\//, "").replace(/^heads\//, "");
  // 変数や * は、main になりうるかで決める(feat/$NAME は通る)
  const parts = target.split(/\$\{[^}]*\}|\$\(\)|\$\w+|\*/).map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`^${parts.join(".*")}$`).test("main");
}

/** 分からないときは null。ブランチにいない(push しても git が断る)ときは空文字 */
function currentBranch({ dir, git }, context) {
  if (dir === null || !existsSync(dir)) return null;
  if (context.branches.has(dir)) return context.branches.get(dir);
  return git("symbolic-ref", "--short", "HEAD") ?? "";
}

function pushProblem(reason) {
  return {
    reason: `main への push はできない(${reason})`,
    instead: "作業ブランチを作り、git push -u origin feat/empty-app のようにブランチ名を書いて送り、PR にする",
  };
}
