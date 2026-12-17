import { and, asc, count, eq, inArray, sql } from 'drizzle-orm'
import { db } from './connection'
import { notify } from './notifications'
import { groupJoinRequest, groupMember, notification, studyGroup, user } from './schema'

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

export type JoinResult = 'joined' | 'requested' | 'no_group' | 'already_member' | 'full'
export type AcceptRequestResult = 'accepted' | 'no_group' | 'not_owner' | 'no_request' | 'full'
export type RejectRequestResult = 'rejected' | 'no_group' | 'not_owner' | 'no_request'

// 같은 그룹의 참여·수락·나가기를 순서대로 처리하려고 그룹 행을 잠근다
async function lockGroup(tx: Tx, groupId: number) {
  const [group] = await tx.select().from(studyGroup).where(eq(studyGroup.id, groupId)).for('update')
  return group
}

async function countMembers(tx: Tx, groupId: number): Promise<number> {
  const [row] = await tx
    .select({ value: count() })
    .from(groupMember)
    .where(eq(groupMember.groupId, groupId))
  return row.value
}

// 요청과 함께 방장에게 갔던 알림도 지운다. 요청이 있었으면 true
export async function clearJoinRequest(tx: Tx, groupId: number, userId: number): Promise<boolean> {
  const mine = and(eq(groupJoinRequest.groupId, groupId), eq(groupJoinRequest.userId, userId))
  const [request] = await tx.select().from(groupJoinRequest).where(mine)
  if (!request) return false

  await tx.delete(groupJoinRequest).where(mine)
  await tx
    .delete(notification)
    .where(
      and(
        eq(notification.type, 'group_join_request'),
        sql`json_extract(${notification.payload}, '$.groupId') = ${groupId}`,
        sql`json_extract(${notification.payload}, '$.userId') = ${userId}`,
        inArray(
          notification.userId,
          tx
            .select({ id: groupMember.userId })
            .from(groupMember)
            .where(eq(groupMember.groupId, groupId)),
        ),
      ),
    )
  return true
}

export const joinRequests = {
  // 공개 그룹이면 바로 들어가고, 비공개 그룹이면 방장에게 참여 요청을 보낸다.
  // 이미 요청한 상태에서 또 보내면 알림을 다시 만들지 않는다
  async join(groupId: number, userId: number): Promise<JoinResult> {
    return db.transaction(async (tx) => {
      const group = await lockGroup(tx, groupId)
      if (!group) return 'no_group'

      const [member] = await tx
        .select({ userId: groupMember.userId })
        .from(groupMember)
        .where(and(eq(groupMember.groupId, groupId), eq(groupMember.userId, userId)))
      if (member) return 'already_member'
      if ((await countMembers(tx, groupId)) >= group.capacity) return 'full'

      if (group.visibility === 'public') {
        await tx.insert(groupMember).values({ groupId, userId, role: 'member' })
        // 비공개일 때 보냈던 요청이 남아 있으면 정리한다
        await clearJoinRequest(tx, groupId, userId)
        return 'joined'
      }

      const [pending] = await tx
        .select({ userId: groupJoinRequest.userId })
        .from(groupJoinRequest)
        .where(and(eq(groupJoinRequest.groupId, groupId), eq(groupJoinRequest.userId, userId)))
      if (pending) return 'requested'

      await tx.insert(groupJoinRequest).values({ groupId, userId })
      await notify(tx, {
        userId: group.ownerId,
        type: 'group_join_request',
        payload: { groupId, userId },
      })
      return 'requested'
    })
  },

  // 먼저 보낸 요청이 위
  async list(groupId: number) {
    return db
      .select({
        user: {
          id: user.id,
          nickname: user.nickname,
          tag: user.tag,
          totalExp: user.totalExp,
        },
        createdAt: groupJoinRequest.createdAt,
      })
      .from(groupJoinRequest)
      .innerJoin(user, eq(user.id, groupJoinRequest.userId))
      .where(eq(groupJoinRequest.groupId, groupId))
      .orderBy(asc(groupJoinRequest.createdAt), asc(groupJoinRequest.userId))
  },

  // 주어진 그룹 중 내가 참여 요청을 보내 둔 그룹 id
  async requestedGroupIds(groupIds: number[], userId: number): Promise<Set<number>> {
    if (groupIds.length === 0) return new Set()
    const rows = await db
      .select({ groupId: groupJoinRequest.groupId })
      .from(groupJoinRequest)
      .where(and(eq(groupJoinRequest.userId, userId), inArray(groupJoinRequest.groupId, groupIds)))
    return new Set(rows.map((row) => row.groupId))
  },

  async cancel(groupId: number, userId: number): Promise<boolean> {
    return db.transaction(async (tx) => {
      if (!(await lockGroup(tx, groupId))) return false
      return clearJoinRequest(tx, groupId, userId)
    })
  },

  // 정원이 찼으면 자리가 날 수도 있으니 요청을 남겨 둔다
  async accept(groupId: number, ownerId: number, userId: number): Promise<AcceptRequestResult> {
    return db.transaction(async (tx) => {
      const group = await lockGroup(tx, groupId)
      if (!group) return 'no_group'
      if (group.ownerId !== ownerId) return 'not_owner'

      const [request] = await tx
        .select({ userId: groupJoinRequest.userId })
        .from(groupJoinRequest)
        .where(and(eq(groupJoinRequest.groupId, groupId), eq(groupJoinRequest.userId, userId)))
      if (!request) return 'no_request'
      if ((await countMembers(tx, groupId)) >= group.capacity) return 'full'

      await tx.insert(groupMember).values({ groupId, userId, role: 'member' })
      await clearJoinRequest(tx, groupId, userId)
      await notify(tx, { userId, type: 'group_join_accepted', payload: { groupId } })
      return 'accepted'
    })
  },

  async reject(groupId: number, ownerId: number, userId: number): Promise<RejectRequestResult> {
    return db.transaction(async (tx) => {
      const group = await lockGroup(tx, groupId)
      if (!group) return 'no_group'
      if (group.ownerId !== ownerId) return 'not_owner'
      return (await clearJoinRequest(tx, groupId, userId)) ? 'rejected' : 'no_request'
    })
  },

  // 방장은 넘기거나 삭제해야 하므로 나갈 수 없다
  async leave(groupId: number, userId: number): Promise<'left' | 'not_member' | 'owner'> {
    return db.transaction(async (tx) => {
      const group = await lockGroup(tx, groupId)
      if (!group) return 'not_member'
      if (group.ownerId === userId) return 'owner'

      const mine = and(eq(groupMember.groupId, groupId), eq(groupMember.userId, userId))
      const [member] = await tx.select({ userId: groupMember.userId }).from(groupMember).where(mine)
      if (!member) return 'not_member'
      await tx.delete(groupMember).where(mine)
      return 'left'
    })
  },
}
