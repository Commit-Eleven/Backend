import { Hono } from 'hono'
import { memberRole } from '../util/db/documents'
import { joinRequests } from '../util/db/join-requests'
import { type AuthEnv, requireAuth } from '../util/http/auth'
import { parseId } from '../util/http/params'
import { Errors, ok } from '../util/http/response'

const ID = '/:id{[1-9][0-9]*}'
const REQUEST = `${ID}/join-requests/:userId{[1-9][0-9]*}`

export const groupJoinRequests = new Hono<AuthEnv>()

// 수락·거절이 안 됐을 때 이유별 에러
const DECISION_ERRORS = {
  no_group: () => Errors.notFound('없는 그룹'),
  not_owner: () => Errors.forbidden('방장만 할 수 있습니다'),
  no_request: () => Errors.notFound('없는 참여 요청'),
  full: () => Errors.duplicate('그룹 정원이 가득 참'),
}

// 받은 참여 요청 목록. 방장만 볼 수 있다
groupJoinRequests.get(`${ID}/join-requests`, requireAuth, async (c) => {
  const groupId = parseId(c.req.param('id'), 'id')
  const role = await memberRole(groupId, c.get('userId'))
  if (role === null) throw Errors.notFound('없는 그룹')
  if (role !== 'owner') throw Errors.forbidden('방장만 할 수 있습니다')
  return ok(c, { items: await joinRequests.list(groupId) })
})

// 내가 보낸 참여 요청 취소
groupJoinRequests.delete(`${ID}/join-requests/me`, requireAuth, async (c) => {
  const groupId = parseId(c.req.param('id'), 'id')
  if (!(await joinRequests.cancel(groupId, c.get('userId')))) {
    throw Errors.notFound('없는 참여 요청')
  }
  return ok(c, { groupId, status: 'cancelled' })
})

groupJoinRequests.post(`${REQUEST}/accept`, requireAuth, async (c) => {
  const groupId = parseId(c.req.param('id'), 'id')
  const userId = parseId(c.req.param('userId'), 'user_id')
  const result = await joinRequests.accept(groupId, c.get('userId'), userId)
  if (result !== 'accepted') throw DECISION_ERRORS[result]()
  return ok(c, { groupId, userId, status: result })
})

groupJoinRequests.post(`${REQUEST}/reject`, requireAuth, async (c) => {
  const groupId = parseId(c.req.param('id'), 'id')
  const userId = parseId(c.req.param('userId'), 'user_id')
  const result = await joinRequests.reject(groupId, c.get('userId'), userId)
  if (result !== 'rejected') throw DECISION_ERRORS[result]()
  return ok(c, { groupId, userId, status: result })
})

// 그룹 나가기. 방장은 먼저 방장을 넘기거나 그룹을 삭제해야 한다
groupJoinRequests.post(`${ID}/leave`, requireAuth, async (c) => {
  const groupId = parseId(c.req.param('id'), 'id')
  const result = await joinRequests.leave(groupId, c.get('userId'))
  if (result === 'not_member') throw Errors.notFound('참여 중인 그룹이 아닙니다')
  if (result === 'owner') {
    throw Errors.duplicate('방장은 나갈 수 없습니다. 방장을 넘기거나 그룹을 삭제해 주세요')
  }
  return ok(c, { groupId, status: result })
})
