// /api/admin 화면. 데이터는 넣지 않고 껍데기만 내려주며, 값은 화면에서 API 로 불러온다
const STYLE = `
*{box-sizing:border-box}
body{margin:0;background:#f6f8f7;color:#1d2522;font:16px/1.6 "Pretendard","Apple SD Gothic Neo","Malgun Gothic",sans-serif;word-break:keep-all}
main{max-width:640px;margin:0 auto;padding:32px 16px 64px}
h1{font-size:24px;margin:0 0 4px}h2{font-size:18px;margin:0 0 12px}p{margin:0 0 12px}
section{background:#fff;border:1px solid #dfe6e3;border-radius:12px;padding:20px;margin-top:16px}
dl{display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:12px;margin:0}
dt{color:#55625d;font-size:14px}dd{margin:0;font-size:20px;font-weight:700;font-variant-numeric:tabular-nums}
label{display:block;font-weight:700;margin-bottom:6px}
input{width:100%;font:inherit;padding:10px 12px;border:1px solid #8a9792;border-radius:8px}
button,a.button{display:inline-block;font:inherit;font-weight:700;min-height:44px;padding:8px 16px;border-radius:8px;border:1px solid #8a9792;background:#fff;color:inherit;cursor:pointer;text-decoration:none}
button.danger{width:100%;margin-top:12px;background:#c0332b;border-color:#c0332b;color:#fff}
button:disabled{opacity:.45;cursor:not-allowed}
:focus-visible{outline:3px solid #2f8f76;outline-offset:2px}
ul{list-style:none;margin:0;padding:0}li{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;padding:8px 0}
li span{overflow-wrap:anywhere;min-width:0}
li small{display:block;color:#55625d;font-size:14px}
h3{font-size:16px;margin:20px 0 4px}
.search{display:flex;gap:8px}.search input{flex:1;min-width:0}.search button{flex:none}
.muted{color:#55625d}#message:empty{display:none}#message{position:sticky;top:8px;z-index:1;margin-top:16px;padding:12px 16px;border-radius:8px;background:#e5f4ee}
#message.error{background:#fbe9e7;color:#8c1d16}[hidden]{display:none!important}
`

const SCRIPT = `
const $ = (id) => document.getElementById(id)
const LABELS = { user: '계정', total_exp: '경험치 합', submission: '제출 기록', lesson_progress: '레슨 완료', friend: '친구', study_group: '그룹', document: '문서', notification: '알림' }
const API = '/api/admin'
let token = ''

function say(text, isError) {
  $('message').textContent = text
  $('message').className = isError ? 'error' : ''
}

// 로그인할 때 받은 쿠키로 액세스 토큰을 새로 받는다. 토큰은 저장하지 않는다
async function refresh() {
  const res = await fetch('/api/social/login/refresh', { method: 'POST' })
  if (!res.ok) return false
  token = (await res.json()).data.token
  return true
}

async function call(path, options = {}) {
  const send = () => fetch(API + path, { ...options, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token } })
  let res = await send()
  if (res.status === 401 && (await refresh())) res = await send()
  if (!res.ok) {
    const body = await res.json().catch(() => null)
    const error = new Error(body?.error?.message || '요청에 실패했어요.')
    error.status = res.status
    throw error
  }
  return res
}

function renderCounts(counts) {
  $('counts').replaceChildren(...Object.entries(LABELS).map(([key, label]) => {
    const box = document.createElement('div')
    const name = document.createElement('dt')
    const value = document.createElement('dd')
    name.textContent = label
    value.textContent = Number(counts[key]).toLocaleString()
    box.append(name, value)
    return box
  }))
}

// 닉네임은 사용자가 정한 글자라 항상 textContent 로만 넣는다
function personRow(person) {
  const row = document.createElement('li')
  const name = document.createElement('span')
  const email = document.createElement('small')
  const label = person.nickname + ' #' + person.tag
  email.textContent = person.email
  name.append(label, email)
  row.append(name)
  if (person.is_owner) {
    const badge = document.createElement('span')
    badge.className = 'muted'
    badge.textContent = '주인'
    row.append(badge)
    return row
  }
  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = person.is_admin ? '관리자 빼기' : '관리자로 지정'
  button.setAttribute('aria-label', label + ' ' + button.textContent)
  button.addEventListener('click', async () => {
    button.disabled = true
    try {
      await call('/admins/' + person.id, { method: person.is_admin ? 'DELETE' : 'PUT' })
      say(label + (person.is_admin ? ' 님의 관리자 권한을 뺐어요.' : ' 님을 관리자로 지정했어요.'))
      await loadPeople()
    } catch (error) {
      say(error.message, true)
      button.disabled = false
    }
  })
  row.append(button)
  return row
}

let query = ''
let searchCount = 0

async function loadPeople() {
  const { items } = (await (await call('/admins')).json()).data
  $('admins').replaceChildren(...items.map(personRow))
  if (query) await search()
}

// 늦게 온 예전 검색 결과가 새 결과를 덮지 않게 한다
async function search() {
  const turn = ++searchCount
  const { items } = (await (await call('/users?q=' + encodeURIComponent(query))).json()).data
  if (turn !== searchCount) return
  $('results').replaceChildren(...items.map(personRow))
  $('no-result').hidden = items.length > 0
}

$('search-form').addEventListener('submit', (event) => {
  event.preventDefault()
  query = $('query').value.trim()
  if (!query) {
    searchCount++
    $('results').replaceChildren()
    $('no-result').hidden = true
    return
  }
  search().catch((error) => say(error.message, true))
})

function renderBackups(names) {
  $('backups').replaceChildren(...names.map((name) => {
    const row = document.createElement('li')
    const label = document.createElement('span')
    const button = document.createElement('button')
    label.textContent = name
    button.type = 'button'
    button.textContent = '내려받기'
    button.addEventListener('click', () => download(name).catch((error) => say(error.message, true)))
    row.append(label, button)
    return row
  }))
  $('backup-section').hidden = names.length === 0
}

async function download(name) {
  const blob = await (await call('/backups/' + encodeURIComponent(name))).blob()
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

async function load() {
  const { counts, backups, is_owner } = (await (await call('/overview')).json()).data
  renderCounts(counts)
  renderBackups(backups)
  $('people').hidden = !is_owner
  $('panel').hidden = false
}

$('confirm').addEventListener('input', () => { $('reset').disabled = $('confirm').value.trim() !== '초기화' })

// 오답노트, 쓰던 코드, 학습 수준은 브라우저에도 저장된다. 이 브라우저 것은 바로 지우고,
// 다른 브라우저는 프론트가 초기화 번호(reset_id)를 보고 지운다
function clearBrowserRecords() {
  try {
    for (const key of Object.keys(localStorage)) {
      if (/^(codegram[-.]|coddy-demo-)/.test(key)) localStorage.removeItem(key)
    }
    for (const key of Object.keys(sessionStorage)) {
      if (/^codegram-(quiz|lesson-mode)-/.test(key)) sessionStorage.removeItem(key)
    }
  } catch {}
}

$('form').addEventListener('submit', async (event) => {
  event.preventDefault()
  if ($('confirm').value.trim() !== '초기화') return
  $('reset').disabled = true
  $('confirm').disabled = true
  say('백업하고 지우는 중이에요. 창을 닫지 마세요.')
  try {
    const { backup } = (await (await call('/reset', { method: 'POST', body: JSON.stringify({ confirm: '초기화' }) })).json()).data
    clearBrowserRecords()
    $('confirm').value = ''
    await load()
    say('초기화했어요. 백업 파일은 ' + backup + ' 이에요.')
    await download(backup).catch(() => say('초기화했어요. 백업은 아래 목록에서 내려받으세요.'))
  } catch (error) {
    say('초기화 결과를 확인하지 못했어요. 새로고침해서 개수를 확인하세요. (' + error.message + ')', true)
  } finally {
    $('confirm').disabled = false
    $('reset').disabled = $('confirm').value.trim() !== '초기화'
  }
})

async function start() {
  if (!(await refresh())) {
    $('login').hidden = false
    return
  }
  await load()
  if (!$('people').hidden) await loadPeople()
}
start().catch((error) => say(error.status === 403 ? '이 계정은 관리자가 아니에요.' : error.message, true))
  .finally(() => { $('loading').hidden = true })
`

export const adminPage = (nonce: string) => `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Codegram 관리자</title>
<style nonce="${nonce}">${STYLE}</style>
</head>
<body>
<main>
<h1>Codegram 관리자</h1>
<p class="muted" id="loading">불러오는 중이에요.</p>
<p id="message" role="status"></p>
<section id="login" hidden>
<h2>로그인이 필요해요</h2>
<p>관리자 구글 계정으로 로그인한 다음, 이 주소로 다시 들어오세요.</p>
<a class="button" href="/api/social/login/google">구글로 로그인</a>
</section>
<div id="panel" hidden>
<section>
<h2>지금 상태</h2>
<dl id="counts"></dl>
</section>
<section id="people" hidden>
<h2>관리자</h2>
<p>관리자는 이 페이지에서 초기화를 하고 백업을 받을 수 있어요. 믿을 수 있는 사람만 넣으세요.</p>
<ul id="admins"></ul>
<h3>관리자 추가</h3>
<form id="search-form" role="search">
<label for="query">닉네임, 닉네임#태그, 이메일로 검색</label>
<div class="search"><input id="query" type="search" maxlength="100" autocomplete="off"><button>검색</button></div>
</form>
<ul id="results" aria-live="polite"></ul>
<p class="muted" id="no-result" hidden>찾는 사람이 없어요. Codegram에 한 번은 로그인한 사람만 나와요.</p>
</section>
<section>
<h2>전체 초기화</h2>
<p>모든 사용자의 경험치, 진행도, 제출 기록, 오답노트, 친구, 그룹, 문서, 알림, 학습 수준을 지워요. 계정, 이름, 프로필 사진은 남아요. 다음에 들어오면 배울 언어와 수준을 다시 골라요.</p>
<p>지우기 전에 서버에 백업 파일을 만들어요. 이 화면에서는 되돌릴 수 없고, 되돌리려면 서버에서 백업 파일을 넣어야 해요.</p>
<form id="form">
<label for="confirm">계속하려면 ‘초기화’를 입력하세요</label>
<input id="confirm" autocomplete="off">
<button class="danger" id="reset" disabled>전부 초기화</button>
</form>
</section>
<section id="backup-section" hidden>
<h2>백업 파일</h2>
<ul id="backups"></ul>
</section>
</div>
</main>
<script nonce="${nonce}">${SCRIPT}</script>
</body>
</html>`
