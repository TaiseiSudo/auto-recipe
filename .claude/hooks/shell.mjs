// シェルのコマンド文字列を、判定に使える形に分ける。
// 完全なシェルの解釈ではない。引用符、複合コマンド、$( )、ヒアドキュメントだけを扱う。

const CURRENT_BRANCH =
  /^git\s+(branch\s+--show-current|rev-parse\s+--abbrev-ref\s+HEAD|symbolic-ref\s+--short\s+HEAD)$/;

/**
 * 実行される順に並べた列を返す。要素は次のどれか。
 * - { words, redirects, inputs, piped } 1つのコマンド。inputs はヒアドキュメントなどの本文
 * - { scope: "enter" | "leave" } ( ) や $( ) の始まりと終わり
 *
 * 値が分からない展開は、$NAME や $() のまま words に残す。
 */
export function parse(source) {
  const out = [];
  parseUntil(source, 0, null, out);
  return out;
}

function parseUntil(src, start, closer, out) {
  let i = start;
  let depth = 0;
  let cmd = newCommand();
  let word = null;
  let redirect = null;
  let heredocs = [];

  const add = (text) => {
    word = (word ?? "") + text;
  };
  const endWord = () => {
    if (word === null) return;
    if (redirect?.kind === "heredoc") heredocs.push({ cmd, delimiter: word, strip: redirect.strip });
    else if (redirect?.kind === "text") cmd.inputs.push(word);
    else if (redirect?.kind === "file") cmd.redirects.push(word);
    else cmd.words.push(word);
    word = null;
    redirect = null;
  };
  const endCommand = (piped = false) => {
    endWord();
    if (cmd.words.length || cmd.redirects.length || cmd.inputs.length || heredocs.some((h) => h.cmd === cmd)) {
      cmd.piped = piped;
      out.push(cmd);
    }
    cmd = newCommand();
  };
  const substitute = (inner, end) => {
    add(CURRENT_BRANCH.test(inner.trim()) ? "HEAD" : "$()");
    i = end;
  };
  // $ から始まる展開を読む。i は $ の位置
  const readDollar = () => {
    if (src[i + 1] === "(") {
      out.push({ scope: "enter" });
      const end = parseUntil(src, i + 2, ")", out);
      out.push({ scope: "leave" });
      substitute(src.slice(i + 2, end - 1), end);
    } else if (src[i + 1] === "{") {
      const end = src.indexOf("}", i);
      const stop = end === -1 ? src.length : end + 1;
      add(src.slice(i, stop));
      i = stop;
    } else {
      add("$");
      i++;
    }
  };
  const readBacktick = () => {
    let end = i + 1;
    while (end < src.length && src[end] !== "`") end += src[end] === "\\" ? 2 : 1;
    const inner = src.slice(i + 1, end).replace(/\\([`\\$])/g, "$1");
    out.push({ scope: "enter" });
    parseUntil(inner, 0, null, out);
    out.push({ scope: "leave" });
    substitute(inner, end + 1);
  };

  while (i < src.length) {
    const c = src[i];

    if (c === "\\") {
      if (src[i + 1] !== "\n") add(src[i + 1] ?? "");
      i += 2;
    } else if (c === "'" || (c === "$" && src[i + 1] === "'")) {
      const open = c === "$" ? i + 2 : i + 1;
      let end = src.indexOf("'", open);
      if (end === -1) end = src.length;
      add(src.slice(open, end));
      i = end + 1;
    } else if (c === '"') {
      add("");
      i++;
      while (i < src.length && src[i] !== '"') {
        if (src[i] === "\\") {
          if (src[i + 1] !== "\n") add('$`"\\'.includes(src[i + 1]) ? src[i + 1] : src.slice(i, i + 2));
          i += 2;
        } else if (src[i] === "$") readDollar();
        else if (src[i] === "`") readBacktick();
        else add(src[i++]);
      }
      i++;
    } else if (c === "$") {
      readDollar();
    } else if (c === "`") {
      readBacktick();
    } else if (c === "#" && word === null) {
      while (i < src.length && src[i] !== "\n") i++;
    } else if (c === "<" || c === ">") {
      if (src[i + 1] === "(") {
        // <( ) と >( ) は、中のコマンドだけを見る
        endWord();
        out.push({ scope: "enter" });
        i = parseUntil(src, i + 2, ")", out);
        out.push({ scope: "leave" });
        continue;
      }
      if (word !== null && /^(\d+|&)$/.test(word)) word = null;
      endWord();
      const operator = /^(<<<|<<-|<<|<>|<&|<|>>|>&|>\||>)/.exec(src.slice(i, i + 3))[0];
      i += operator.length;
      if (operator === "<<<") redirect = { kind: "text" };
      else if (operator.startsWith("<<")) redirect = { kind: "heredoc", strip: operator === "<<-" };
      else redirect = { kind: "file" };
    } else if (c === "&" && src[i + 1] === ">") {
      endWord();
      i++;
    } else if (c === "\n") {
      endCommand();
      i++;
      for (const { cmd: target, delimiter, strip } of heredocs) {
        const lines = [];
        while (i < src.length) {
          let end = src.indexOf("\n", i);
          if (end === -1) end = src.length;
          const line = strip ? src.slice(i, end).replace(/^\t+/, "") : src.slice(i, end);
          i = end + 1;
          if (line === delimiter) break;
          lines.push(line);
        }
        target.inputs.push(lines.join("\n"));
      }
      heredocs = [];
    } else if (c === ";" || c === "&" || c === "|") {
      const piped = c === "|" && src[i + 1] !== "|";
      endCommand(piped);
      while (";&|".includes(src[i]) && i < src.length) i++;
    } else if (c === "(") {
      endCommand();
      out.push({ scope: "enter" });
      depth++;
      i++;
    } else if (c === ")") {
      endCommand();
      i++;
      if (depth > 0) {
        depth--;
        out.push({ scope: "leave" });
      } else if (closer === ")") {
        return i;
      }
    } else if (/\s/.test(c)) {
      endWord();
      i++;
    } else {
      add(c);
      i++;
    }
  }
  endCommand();
  return i;
}

function newCommand() {
  return { words: [], redirects: [], inputs: [], piped: false };
}
