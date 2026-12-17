import { Hono } from 'hono'
import { createMiddleware } from 'hono/factory'
import { env } from '../util/config/env'
import { reset } from '../util/db/reset'
import { users } from '../util/db/users'
import { type AuthEnv, requireAuth } from '../util/http/auth'
import { readJsonBody } from '../util/http/body'
import { Errors, fail, ok } from '../util/http/response'
import { adminPage } from './admin-page'

// 임시 관리자 페이지. ADMIN_EMAILS 를 비우면 통째로 꺼진다
export const admin = new Hono<AuthEnv>()

const CONFIRM_TEXT = '초기화'

admin.use('*', async (c, next) => {
  if (env.adminEmails.length === 0) return fail(c, 'NotFound', '존재하지 않는 경로', 404)
  c.header('Cache-Control', 'no-store')
  await next()
})

// 토큰만 믿지 않고 매번 DB 의 이메일로 확인한다. 이메일은 구글이 인증한 값이다
const requireAdmin = createMiddleware<AuthEnv>(async (c, next) => {
  const user = await users.findById(c.get('userId'))
  if (!user || !env.adminEmails.includes(user.email.toLowerCase())) {
    return fail(c, 'FORBIDDEN', '관리자만 볼 수 있습니다', 403)
  }
  await next()
})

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
  const [counts, backups] = await Promise.all([reset.counts(), reset.backups()])
  return ok(c, { counts, backups })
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
