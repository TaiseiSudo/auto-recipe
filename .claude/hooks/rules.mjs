// ツールの呼び出しを止めるかを決める。止めるときは { reason, instead } を、通すときは null を返す。
// うっかりを止めるためのもので、抜け道をすべてふさぐものではない。

import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, resolve } from "node:path";
import { parse } from "./shell.mjs";

export function check({ tool_name: tool, tool_input: input, cwd }) {
  if (typeof tool !== "string" || typeof input !== "object" || input === null) {
    throw new Error("tool_name か tool_input がない");
  }
  if (tool === "Bash") return checkBash(requireString(input.command, "command"), newContext(cwd));
  if (tool === "Grep") return keyProblem(input.path && filePaths(input.path, cwd)) ?? keyProblem(globWords(input.glob));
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
  ".secrets", "amplify.local.json",
];

/** パスが鍵のファイルを指すか。* などを含むときは、鍵のファイルに当たりうるか */
function isKeyPath(path) {
  const segments = path.split("/").filter(Boolean);
  if (segments.includes(".secrets")) return true;
  const name = segments.at(-1) ?? "";
  if (name === ".env.example") return false;
  const fixed = /^[^*?]*/.exec(name)[0];
  // 「*」や「*.json」は普段の操作で使うので、書き出しの文字があるときだけ調べる
  if (fixed && fixed !== name) {
    const pattern = new RegExp(`^${name.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`);
    if (KEY_FILES.some((file) => pattern.test(file))) return true;
  }
  return name === ".env" || /^\.env\.[\w.-]+$/.test(name) || name === "amplify.local.json" || /.\.(pem|key)$/.test(name);
}

/** 文字列の中から、鍵のファイルの名前を探す */
function findKeyName(text) {
  const isCode = /[\s(]/.test(text);
  for (const match of text.matchAll(/[\w./*?~+-]+/g)) {
    const piece = match[0].replace(/\.+$/, "");
    if (!isKeyPath(piece)) continue;
    // コードの中の item.key などは、ファイル名ではないので通す
    if (isCode && /\.(pem|key)$/.test(piece) && !/["'`]/.test(text[match.index + match[0].length] ?? "")) continue;
    return piece;
  }
  return null;
}

function keyProblem(texts) {
  for (const text of texts || []) {
    const name = findKeyName(text);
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
const KEYWORDS = new Set(["if", "then", "else", "elif", "do", "while", "until", "!", "{", "}", "exec", "time", "command", "builtin"]);
// 後ろに書いたコマンドを動かすもの。中に git、gh、シェルがあれば、そこから判定する
const WRAPPERS = new Set([
  "env", "sudo", "timeout", "nice", "nohup", "stdbuf", "setsid", "flock", "watch", "xargs", "find",
  "direnv", "nix", "nix-shell", "npx", "pnpm",
]);

function newContext(cwd) {
  return { cwd: cwd ?? process.cwd(), branches: new Map() };
}

function checkBash(command, context) {
  let current = context;
  const outer = [];
  for (const item of parse(command)) {
    if (item.scope === "enter") {
      outer.push(current);
      current = { cwd: current.cwd, branches: new Map(current.branches) };
    } else if (item.scope === "leave") {
      current = outer.pop();
    } else {
      const problem = checkCommand(item, current);
      if (problem) return problem;
    }
  }
  return null;
}

function unwrap(words) {
  let rest = words;
  while (rest.length) {
    const name = basename(rest[0]);
    if (/^\w+=/.test(rest[0]) || KEYWORDS.has(name)) {
      rest = rest.slice(1);
    } else if (WRAPPERS.has(name)) {
      const inner = rest.findIndex((w, i) => i > 0 && (/^(git|gh|eval)$/.test(basename(w)) || SHELLS.test(basename(w))));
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

  if (SHELLS.test(name) || name === "eval") {
    const option = words.findIndex((w) => /^-[a-z]*c$/.test(w));
    const scripts = name === "eval" ? [words.slice(1).join(" ")] : option > 0 ? [words[option + 1] ?? ""] : [];
    for (const script of [...scripts, ...cmd.inputs]) {
      const problem = checkBash(script, context);
      if (problem) return problem;
    }
    return scripts.length ? keyProblem(cmd.redirects) : keyProblem(fileWords(cmd, words));
  }

  const keys = keyProblem(fileWords(cmd, words)) ?? (INTERPRETERS.test(name) ? keyProblem(cmd.inputs) : null);
  if (keys) return keys;

  if (name === "git") return checkGit(words, context);
  if (name === "gh") return checkGh(words, cmd.inputs);
  if (name === "cd" || name === "pushd") changeDirectory(words[1], context);
  return null;
}

function changeDirectory(target, context) {
  if (target === undefined) context.cwd = homedir();
  else if (context.cwd === null || target === "-" || target.includes("$")) context.cwd = null;
  else context.cwd = resolve(context.cwd, target.replace(/^~(?=\/|$)/, homedir()));
}

// ---- PR のマージ ----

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
    : null;
}

// ---- main への push ----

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

  if (refspecs.length === 0) {
    const current = branch();
    if (current === null) return pushProblem("どのブランチを送るのか、確かめられない");
    if (current === "main") return pushProblem("いまのブランチが main");
    if (repo.git("config", "push.default") === "matching") return pushProblem("push.default が matching で、main も送る");
    const target = repo.git("rev-parse", "--abbrev-ref", `${current}@{push}`);
    if (target?.split("/").slice(1).join("/") === "main") return pushProblem("送り先が main に設定されている");
    const settings = repo.git("config", "--get-regexp", "^remote\\..*\\.(push|mirror)$") ?? "";
    for (const line of settings.split("\n").filter(Boolean)) {
      const [key, value = ""] = line.split(/\s+/);
      if (key.endsWith(".mirror") ? value !== "false" : sendsToMain(value, branch)) {
        return pushProblem(`${key} の設定で、main に送る`);
      }
    }
    return null;
  }

  const hit = refspecs.find((refspec) => sendsToMain(refspec, branch));
  return hit ? pushProblem(`「${hit}」は、main に送るか、送り先を確かめられない`) : null;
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
