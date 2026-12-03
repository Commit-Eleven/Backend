// 코드 문제 채점 도우미. 사용자 코드는 서버에서 절대 실행하지 않는다.
// 1) 문법 검사로 틀린 코드를 걸러내고
// 2) 주석은 지우고, 문자열 안의 글자는 비운 코드에 정규식을 대 본다
//    그래서 print("if") 처럼 문자열 안에만 키워드가 있으면 통과하지 못한다
// 3) source 에서 찾을 때도 문자열 안에서 시작하는 일치는 세지 않는다
//    `console.log(5 === "5")` 처럼 정답 코드를 통째로 문자열에 넣어도 통과하지 못한다

export type CodeCheck = {
  pattern: string
  flags?: string
  message: string
  // code: 주석을 지우고 문자열 안을 비운 코드에서 찾는다 (기본값)
  // source: 주석만 지운 코드에서 찾는다. 출력할 문자열("Hello")을 확인할 때 쓴다
  // comment: 주석 내용만 모은 글에서 찾는다. 주석을 쓰는 문제에서 쓴다
  // style: HTML 의 <style> 안과 style="" 속성에 쓴 CSS 만 모아서 찾는다 (CSS 주석은 /**/ 만 남긴다)
  // script: HTML 의 <script> 안에 쓴 JS 만 모아서 찾는다. source 처럼 문자열 안에서 시작하는 일치는 세지 않는다
  in?: 'code' | 'source' | 'comment' | 'style' | 'script'
}

type Views = { code: string; source: string; comment: string; style: string; script: string }
type Ranges = [number, number][]
// strings: 그 뷰 안에서 문자열 내용이 차지하는 [시작, 끝) 위치. source, script 에만 있다
type Prepared =
  | { ok: true; views: Views; strings: Partial<Record<keyof Views, Ranges>> }
  | { ok: false; error: string }

const lineOf = (text: string, index: number) => text.slice(0, index).split('\n').length
const blank = (text: string) => text.replace(/[^\n]/g, '') // 줄 번호가 안 밀리게 줄바꿈만 남긴다

// ---------- JavaScript / Java / Python ----------

type ScriptLanguage = 'javascript' | 'java' | 'python'

const QUOTES: Record<ScriptLanguage, string[]> = {
  javascript: ['`', '"', "'"],
  java: ['"""', '"', "'"],
  python: ['"""', "'''", '"', "'"],
}

// 문자열 안에 코드를 넣는 표시: JS 템플릿 문자열은 ${, 파이썬 f-string 은 {
function interpolationOpener(src: string, i: number, quote: string, language: ScriptLanguage) {
  if (language === 'javascript') return quote === '`' ? '${' : null
  if (language !== 'python') return null
  // 따옴표 바로 앞이 f, rf, fr (대소문자 무관) 이면 f-string
  return /(^|\W)(f|rf|fr)$/i.test(src.slice(Math.max(0, i - 3), i)) ? '{' : null
}

// from 부터 짝이 맞는 } 의 위치. 안에 든 문자열은 건너뛴다. 없으면 -1
function findClosingBrace(src: string, from: number, language: ScriptLanguage): number {
  let depth = 0
  for (let j = from; j < src.length; j++) {
    const quote = QUOTES[language].find((q) => src.startsWith(q, j))
    if (quote) {
      j += quote.length
      while (j < src.length && !src.startsWith(quote, j)) j += src[j] === '\\' ? 2 : 1
      j += quote.length - 1
      continue
    }
    if (src[j] === '{') depth++
    else if (src[j] === '}') {
      if (depth === 0) return j
      depth--
    }
  }
  return -1
}

// 주석을 지우고, 문자열은 source 에는 그대로, code 에는 따옴표만 남기고 비운다
// 템플릿 문자열·f-string 의 중괄호 안은 코드로 다룬다
function scan(src: string, language: ScriptLanguage): Prepared {
  const lineComment = language === 'python' ? '#' : '//'
  let code = ''
  let source = ''
  let comment = ''
  const strings: [number, number][] = []
  let i = 0

  while (i < src.length) {
    if (src.startsWith(lineComment, i)) {
      const end = src.indexOf('\n', i)
      comment += `${src.slice(i + lineComment.length, end === -1 ? src.length : end)}\n`
      i = end === -1 ? src.length : end
      continue
    }

    if (language !== 'python' && src.startsWith('/*', i)) {
      const end = src.indexOf('*/', i + 2)
      if (end === -1)
        return { ok: false, error: `${lineOf(src, i)}번째 줄: 주석 /* 이 닫히지 않았어요` }
      const kept = blank(src.slice(i, end + 2))
      comment += `${src.slice(i + 2, end)}\n`
      code += kept
      source += kept
      i = end + 2
      continue
    }

    const quote = QUOTES[language].find((q) => src.startsWith(q, i))
    if (quote) {
      const multiline = quote.length === 3 || quote === '`'
      // 템플릿 문자열 `${x}` 와 파이썬 f"{x}" 의 중괄호 안은 문자열이 아니라 코드다
      const opener = interpolationOpener(src, i, quote, language)
      code += quote
      source += quote
      let j = i + quote.length
      let start = j
      let closed = false
      const flush = (end: number) => {
        const text = src.slice(start, end)
        code += blank(text)
        strings.push([source.length, source.length + text.length])
        source += text
      }
      while (j < src.length) {
        if (src[j] === '\\') {
          j += 2
          continue
        }
        if (src.startsWith(quote, j)) {
          closed = true
          break
        }
        if (src[j] === '\n' && !multiline) break
        if (opener === '{' && src.startsWith('{{', j)) {
          j += 2 // f-string 의 {{ 는 글자 { 이다
          continue
        }
        if (opener && src.startsWith(opener, j)) {
          const from = j + opener.length
          const to = findClosingBrace(src, from, language)
          if (to === -1) break
          const inner = scan(src.slice(from, to), language)
          if (!inner.ok) return inner
          flush(j)
          code += `${opener}${inner.views.code}}`
          const offset = source.length + opener.length
          for (const [a, b] of inner.strings.source ?? []) strings.push([a + offset, b + offset])
          source += `${opener}${inner.views.source}}`
          comment += inner.views.comment
          j = to + 1
          start = j
          continue
        }
        j++
      }
      if (!closed) {
        return { ok: false, error: `${lineOf(src, i)}번째 줄: 문자열 ${quote} 이 닫히지 않았어요` }
      }
      flush(j)
      code += quote
      source += quote
      i = j + quote.length
      continue
    }

    code += src[i]
    source += src[i]
    i++
  }

  return {
    ok: true,
    views: { code, source, comment, style: '', script: '' },
    strings: { source: strings },
  }
}

const CLOSE_TO_OPEN: Record<string, string> = { ')': '(', ']': '[', '}': '{' }

// 괄호 짝 검사. 문자열 안을 비운 코드로 해야 "(" 같은 글자에 속지 않는다
function checkBrackets(code: string): string | null {
  const stack: { ch: string; line: number }[] = []
  let line = 1
  for (const ch of code) {
    if (ch === '\n') line++
    else if (ch === '(' || ch === '[' || ch === '{') stack.push({ ch, line })
    else if (ch in CLOSE_TO_OPEN) {
      const top = stack.pop()
      if (!top || top.ch !== CLOSE_TO_OPEN[ch])
        return `${line}번째 줄: 괄호 ${ch} 의 짝이 맞지 않아요`
    }
  }
  const left = stack.pop()
  return left ? `${left.line}번째 줄: 괄호 ${left.ch} 이 닫히지 않았어요` : null
}

const PYTHON_BLOCK = /^(if|elif|else|for|while|def|class|try|except|finally|with)\b/
const indentOf = (line: string) => line.length - line.trimStart().length

// 파이썬은 블록 줄 끝의 콜론(:)과 그 다음 줄 들여쓰기를 본다
function checkPythonBlocks(code: string): string | null {
  const lines = code.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i].trim()
    if (!PYTHON_BLOCK.test(text)) continue
    // if (a and\n b): 처럼 괄호가 다음 줄로 이어지면 건너뛴다
    const opens = (text.match(/[([{]/g) ?? []).length
    const closes = (text.match(/[)\]}]/g) ?? []).length
    if (opens !== closes) continue

    if (!text.includes(':')) return `${i + 1}번째 줄: 끝에 콜론(:)이 빠졌어요`
    if (!text.endsWith(':')) continue // if x: print(x) 처럼 한 줄로 쓴 경우

    const next = lines.slice(i + 1).findIndex((line) => line.trim() !== '')
    if (next === -1 || indentOf(lines[i + 1 + next]) <= indentOf(lines[i])) {
      return `${i + 2 + Math.max(next, 0)}번째 줄: 콜론(:) 다음 줄은 들여쓰기를 해야 해요`
    }
  }
  return null
}

function checkJavaScriptSyntax(src: string): string | null {
  try {
    // 코드를 실행하지 않고 문법만 읽어 본다
    // TypeScript 레슨도 javascript 로 채점하므로 ts 로 읽는다. JS 는 그대로 통과한다
    new Bun.Transpiler({ loader: 'ts' }).transformSync(src)
    return null
  } catch (error) {
    const reason = error instanceof Error && error.message ? error.message : '알 수 없는 오류'
    return `문법 오류: ${reason}`
  }
}

function prepareScript(src: string, language: ScriptLanguage): Prepared {
  if (language === 'javascript') {
    const syntaxError = checkJavaScriptSyntax(src)
    if (syntaxError) return { ok: false, error: syntaxError }
  }
  const scanned = scan(src, language)
  if (!scanned.ok) return scanned

  const error =
    checkBrackets(scanned.views.code) ??
    (language === 'python' ? checkPythonBlocks(scanned.views.code) : null)
  return error ? { ok: false, error } : scanned
}

// ---------- HTML ----------

const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
])

// 주석은 지우고, 여는 태그와 닫는 태그가 순서대로 짝이 맞는지 본다
function prepareHtml(src: string): Prepared {
  const unclosedComment = src.replace(/<!--[\s\S]*?-->/g, '').indexOf('<!--')
  if (unclosedComment !== -1) return { ok: false, error: '주석 <!-- 이 --> 로 닫히지 않았어요' }

  const styles: string[] = []
  const scripts: string[] = []
  const source = src
    .replace(/<!--[\s\S]*?-->/g, blank)
    .replace(/(<(script|style)\b[^>]*>)([\s\S]*?)(<\/\2\s*>)/gi, (_, open, name, body, close) => {
      ;(name.toLowerCase() === 'style' ? styles : scripts).push(body)
      return open + blank(body) + close
    })

  // <h1>제목</h1 처럼 > 가 빠진 태그
  const broken = /<\/?[a-zA-Z][^<>]*(?=<|$)/.exec(source)
  if (broken) {
    return {
      ok: false,
      error: `${lineOf(source, broken.index)}번째 줄: ${broken[0].trim()} 태그가 > 로 닫히지 않았어요`,
    }
  }

  const stack: { name: string; line: number }[] = []
  for (const match of source.matchAll(/<(\/?)([a-zA-Z][\w-]*)\b[^<>]*?(\/?)>/g)) {
    const [, closing, rawName, selfClosing] = match
    const name = rawName.toLowerCase()
    const line = lineOf(source, match.index ?? 0)
    if (VOID_TAGS.has(name)) continue
    if (!closing) {
      if (!selfClosing) stack.push({ name, line })
      continue
    }
    const top = stack.pop()
    if (!top) return { ok: false, error: `${line}번째 줄: <${name}> 없이 </${name}> 만 있어요` }
    if (top.name !== name) {
      return { ok: false, error: `${top.line}번째 줄: <${top.name}> 태그가 닫히지 않았어요` }
    }
  }
  const left = stack.pop()
  if (left)
    return { ok: false, error: `${left.line}번째 줄: <${left.name}> 태그가 닫히지 않았어요` }

  const comments = [...src.matchAll(/<!--([\s\S]*?)-->/g)].map((m) => m[1])

  // CSS: <style> 안 + style="" 속성. /* */ 주석은 comment 로 옮긴다
  for (const match of source.matchAll(/\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    styles.push(match[1] ?? match[2] ?? '')
  }
  const css = styles.join('\n')
  if (css.replace(/\/\*[\s\S]*?\*\//g, '').includes('/*')) {
    return { ok: false, error: 'CSS 주석 /* 이 */ 로 닫히지 않았어요' }
  }
  for (const match of css.matchAll(/\/\*([\s\S]*?)\*\//g)) comments.push(match[1])
  // 주석 안 글자는 지우고 /**/ 표시만 남긴다. CSS 주석을 썼는지는 style 에서 /\*\s*\*\/ 로 본다
  const style = css.replace(/\/\*([\s\S]*?)\*\//g, (_, inner) => `/*${blank(inner)}*/`)

  // JS: <script> 안. 문법 검사와 문자열 위치는 JS 와 똑같이 본다
  let script = ''
  let scriptStrings: Ranges = []
  if (scripts.length > 0) {
    const js = prepareScript(scripts.join('\n'), 'javascript')
    if (!js.ok) return { ok: false, error: `<script> 안 ${js.error}` }
    script = js.views.source
    scriptStrings = js.strings.source ?? []
    comments.push(js.views.comment)
  }

  return {
    ok: true,
    views: { code: source, source, comment: comments.join('\n'), style, script },
    strings: { script: scriptStrings },
  }
}

// ---------- 채점 ----------

// all: 일치하는 곳을 모두 훑을 때 쓰는 g 버전
export type CompiledCheck = CodeCheck & { regex: RegExp; all: RegExp }

export const compileChecks = (checks: CodeCheck[]): CompiledCheck[] =>
  checks.map((check) => {
    const flags = (check.flags ?? '').replace('g', '')
    return {
      ...check,
      regex: new RegExp(check.pattern, flags),
      all: new RegExp(check.pattern, `${flags}g`),
    }
  })

export type GradeResult = {
  isAnswer: boolean
  passed: number
  total: number
  failed: string[]
  syntaxError?: string
}

export function gradeCode(
  submitted: string,
  language: string | undefined,
  checks: CompiledCheck[],
): GradeResult {
  const total = checks.length
  const prepared: Prepared =
    language === 'html'
      ? prepareHtml(submitted)
      : language === 'javascript' || language === 'java' || language === 'python'
        ? prepareScript(submitted, language)
        : {
            ok: true,
            views: { code: submitted, source: submitted, comment: '', style: '', script: '' },
            strings: {},
          }

  if (!prepared.ok) {
    return {
      isAnswer: false,
      passed: 0,
      total,
      failed: [prepared.error],
      syntaxError: prepared.error,
    }
  }

  const { views, strings } = prepared
  const passes = (check: CompiledCheck) => {
    const where = check.in ?? 'code'
    const ranges = strings[where] ?? []
    if (ranges.length === 0) return check.regex.test(views[where])
    // 문자열 안에서 시작하는 일치는 세지 않는다
    const insideString = (index: number) =>
      ranges.some(([start, end]) => start <= index && index < end)
    for (const match of views[where].matchAll(check.all)) {
      if (!insideString(match.index ?? 0)) return true
    }
    return false
  }

  const failed = checks.filter((check) => !passes(check)).map((check) => check.message)
  return { isAnswer: failed.length === 0, passed: total - failed.length, total, failed }
}
