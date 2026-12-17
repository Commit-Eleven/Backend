import { Hono } from 'hono'
import { createMiddleware } from 'hono/factory'
import { ADMIN_OWNER_HASH } from '../util/config/constants'
import { env } from '../util/config/env'
import { reset } from '../util/db/reset'
import { type UserRow, users } from '../util/db/users'
import { type AuthEnv, requireAuth } from '../util/http/auth'
import { readJsonBody } from '../util/http/body'
import { parseId } from '../util/http/params'
import { Errors, fail, ok } from '../util/http/response'
import { adminPage } from './admin-page'

// 임시 관리자 페이지. ADMIN_OWNER_HASH 와 ADMIN_EMAILS 를 둘 다 비우면 통째로 꺼진다
export const admin = new Hono<AuthEnv>()

const CONFIRM_TEXT = '초기화'
const MAX_QUERY_LENGTH = 100
const ADMIN_ID = '/admins/:id{[1-9][0-9]*}'

// 해시 비교는 일부러 느려서, 같은 계정은 한 번만 계산한다. 주인을 찾은 뒤에는 계산하지 않는다
const ownerChecks = new Map<string, Promise<boolean>>()
let hashOwner: string | undefined

async function matchesOwnerHash(email: string): Promise<boolean> {
  if (!ADMIN_OWNER_HASH) return false
  if (hashOwner) return email === hashOwner
  let check = ownerChecks.get(email)
  if (!check) {
    check = Bun.password.verify(email, ADMIN_OWNER_HASH)
    ownerChecks.set(email, check)
  }
  if (!(await check)) return false
  hashOwner = email
  return true
}

// 주인은 ADMIN_OWNER_HASH 나 ADMIN_EMAILS 에 적은 사람. 관리자를 넣고 빼는 건 주인만 한다
async function isOwner(user: Pick<UserRow, 'email'>): Promise<boolean> {
  const email = user.email.toLowerCase()
  return env.adminEmails.includes(email) || (await matchesOwnerHash(email))
}

admin.use('*', async (c, next) => {
  if (!ADMIN_OWNER_HASH && env.adminEmails.length === 0)
    return fail(c, 'NotFound', '존재하지 않는 경로', 404)
  c.header('Cache-Control', 'no-store')
  await next()
})

// 토큰에 적힌 등급은 믿지 않고 매번 DB 에서 확인한다. 권한을 빼면 바로 막힌다
const requireAdmin = createMiddleware<AuthEnv>(async (c, next) => {
  const user = await users.findById(c.get('userId'))
  if (!user || !(user.tier === 'admin' || (await isOwner(user)))) {
    return fail(c, 'FORBIDDEN', '관리자만 볼 수 있습니다', 403)
  }
  await next()
})

const requireOwner = createMiddleware<AuthEnv>(async (c, next) => {
  const user = await users.findById(c.get('userId'))
  if (!user || !(await isOwner(user))) {
    return fail(c, 'FORBIDDEN', '관리자를 넣고 빼는 건 주인만 할 수 있습니다', 403)
  }
  await next()
})

const toPerson = async ({
  tier,
  ...user
}: Awaited<ReturnType<typeof users.findForAdmin>>[number]) => {
  const owner = await isOwner(user)
  return { ...user, isOwner: owner, isAdmin: owner || tier === 'admin' }
}

// 화면 자체에는 정보가 없고, 데이터는 아래 API 에서 관리자에게만 준다
admin.get('/', (c) => {
  const nonce = crypto.randomUUID()
  c.header(
    'Content-Security-Policy',
    `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
  )
  c.header('X-Robots-Tag', 'noindex')
  return c.html(adminPage(nonce))
})

admin.get('/overview', requireAuth, requireAdmin, async (c) => {
  const [counts, backups, user] = await Promise.all([
    reset.counts(),
    reset.backups(),
    users.findById(c.get('userId')),
  ])
  return ok(c, { counts, backups, isOwner: user !== undefined && (await isOwner(user)) })
})

admin.get('/admins', requireAuth, requireOwner, async (c) => {
  const items = await users.listAdmins(
    hashOwner ? [...env.adminEmails, hashOwner] : env.adminEmails,
  )
  return ok(c, { items: await Promise.all(items.map(toPerson)) })
})

admin.get('/users', requireAuth, requireOwner, async (c) => {
  const query = (c.req.query('q') ?? '').trim()
  if (!query) throw Errors.invalidInput('q 파라미터 필요')
  if (query.length > MAX_QUERY_LENGTH) {
    throw Errors.invalidInput(`검색어는 ${MAX_QUERY_LENGTH}자 이하`)
  }
  const items = await users.searchForAdmin(query)
  return ok(c, { items: await Promise.all(items.map(toPerson)) })
})

// 주인은 코드나 서버 설정으로만 정하므로 여기서 바꾸지 않는다
async function findEditable(id: number): Promise<UserRow> {
  const user = await users.findById(id)
  if (!user) throw Errors.notFound('없는 사용자')
  if (await isOwner(user)) throw Errors.forbidden('주인의 권한은 바꿀 수 없습니다')
  return user
}

admin.put(ADMIN_ID, requireAuth, requireOwner, async (c) => {
  const user = await findEditable(parseId(c.req.param('id'), 'id'))
  if (user.tier !== 'admin') await users.updateTier(user.id, 'admin')
  console.warn(`[admin] user ${c.get('userId')} 가 user ${user.id} 를 관리자로 지정함`)
  return ok(c, { id: user.id, isAdmin: true })
})

admin.delete(ADMIN_ID, requireAuth, requireOwner, async (c) => {
  const user = await findEditable(parseId(c.req.param('id'), 'id'))
  if (user.tier === 'admin') await users.updateTier(user.id, 'normal')
  console.warn(`[admin] user ${c.get('userId')} 가 user ${user.id} 의 관리자 권한을 뺌`)
  return ok(c, { id: user.id, isAdmin: false })
})

// 계정만 남기고 전부 비운다
admin.post('/reset', requireAuth, requireAdmin, async (c) => {
  const body = await readJsonBody(c)
  if (body.confirm !== CONFIRM_TEXT) {
    throw Errors.invalidInput(`confirm 에 '${CONFIRM_TEXT}' 를 보내야 합니다`)
  }
  const backup = await reset.run()
  console.warn(`[admin] user ${c.get('userId')} 가 초기화함. 백업: ${backup}`)
  return ok(c, { backup, counts: await reset.counts() })
})

admin.get('/backups/:name', requireAuth, requireAdmin, async (c) => {
  const name = c.req.param('name')
  const path = reset.backupPath(name)
  if (!path || !(await Bun.file(path).exists())) throw Errors.notFound('없는 백업')
  return c.body(Bun.file(path).stream(), 200, {
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename="${name}"`,
  })
})
