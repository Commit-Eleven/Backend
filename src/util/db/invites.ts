import { and, count, desc, eq, inArray, sql } from 'drizzle-orm'
import { db } from './connection'
import { clearJoinRequest } from './join-requests'
import { notify } from './notifications'
import { groupMember, notification, studyGroup, user } from './schema'

// 그룹 초대는 따로 테이블 없이 notification(type=group_invite) 한 줄로 저장한다.
// payload 에 groupId, inviterId 가 들어 있고, 초대 id 는 그 알림 id 다
export type GroupInvite = {
  id: number
  userId: number
  groupId: number
  inviterId: number | null
}

export type AcceptResult = 'joined' | 'no_group' | 'already_member' | 'full'

export type InviteResult =
  | { status: 'invited'; inviteId: number }
  | {
      status:
        | 'no_group'
        | 'not_member'
        | 'already_member'
        | 'already_invited'
        | 'owner_only'
        | 'full'
        | 'invite_blocked'
    }

export const invites = {
  // 내가 받은 초대 목록. 그룹이 없어진 초대는 뺀다
  async listForUser(userId: number) {
    const rows = await db
      .select()
      .from(notification)
      .where(and(eq(notification.userId, userId), eq(notification.type, 'group_invite')))
      .orderBy(desc(notification.id))
    if (rows.length === 0) return []

    const parsed = rows.map((row) => {
      const payload = (row.payload ?? {}) as { groupId?: unknown; inviterId?: unknown }
      return {
        id: row.id,
        groupId: Number(payload.groupId),
        inviterId: Number(payload.inviterId),
        createdAt: row.createdAt,
      }
    })
    const groupIds = [...new Set(parsed.map((p) => p.groupId).filter(Number.isSafeInteger))]
    const inviterIds = [...new Set(parsed.map((p) => p.inviterId).filter(Number.isSafeInteger))]

    const groupRows = groupIds.length
      ? await db
          .select({ id: studyGroup.id, name: studyGroup.name })
          .from(studyGroup)
          .where(inArray(studyGroup.id, groupIds))
      : []
    const inviterRows = inviterIds.length
      ? await db
          .select({
            id: user.id,
            nickname: user.nickname,
            tag: user.tag,
            avatarUrl: user.avatarUrl,
          })
          .from(user)
          .where(inArray(user.id, inviterIds))
      : []
    const groupById = new Map(groupRows.map((g) => [g.id, g]))
    const inviterById = new Map(inviterRows.map((u) => [u.id, u]))

    return parsed
      .filter((p) => groupById.has(p.groupId))
      .map((p) => ({
        id: p.id,
        group: groupById.get(p.groupId),
        inviter: inviterById.get(p.inviterId) ?? null,
        createdAt: p.createdAt,
      }))
  },

  async findInvite(id: number): Promise<GroupInvite | undefined> {
    const [row] = await db
      .select()
      .from(notification)
      .where(and(eq(notification.id, id), eq(notification.type, 'group_invite')))
    if (!row) return undefined

    const payload = (row.payload ?? {}) as { groupId?: unknown; inviterId?: unknown }
    const inviterId = Number(payload.inviterId)
    return {
      id: row.id,
      userId: row.userId,
      groupId: Number(payload.groupId),
      inviterId: Number.isSafeInteger(inviterId) ? inviterId : null,
    }
  },

  async deleteInvite(id: number): Promise<void> {
    await db.delete(notification).where(eq(notification.id, id))
  },

  // 그룹 행을 잠가서 여러 명이 동시에 수락해도 정원을 넘지 않게 한다
  async acceptInvite(invite: GroupInvite): Promise<AcceptResult> {
    return db.transaction(async (tx) => {
      const [group] = await tx
        .select()
        .from(studyGroup)
        .where(eq(studyGroup.id, invite.groupId))
        .for('update')
      // 그룹이 없어졌거나 이미 들어가 있으면 초대는 의미가 없으니 지운다
      if (!group) {
        await tx.delete(notification).where(eq(notification.id, invite.id))
        return 'no_group'
      }

      const [member] = await tx
        .select()
        .from(groupMember)
        .where(and(eq(groupMember.groupId, group.id), eq(groupMember.userId, invite.userId)))
      if (member) {
        await tx.delete(notification).where(eq(notification.id, invite.id))
        return 'already_member'
      }

      // 정원이 찬 경우는 자리가 날 수도 있으니 초대를 남겨 둔다
      const [{ n }] = await tx
        .select({ n: count() })
        .from(groupMember)
        .where(eq(groupMember.groupId, group.id))
      if (n >= group.capacity) return 'full'

      await tx.insert(groupMember).values({ groupId: group.id, userId: invite.userId })
      await clearJoinRequest(tx, group.id, invite.userId)
      await tx.delete(notification).where(eq(notification.id, invite.id))
      // 방장에게 가입 알림. 방장이 직접 들어온 경우는 알리지 않는다
      if (group.ownerId !== invite.userId) {
        await notify(tx, {
          userId: group.ownerId,
          type: 'group_joined',
          payload: { groupId: group.id, userId: invite.userId },
        })
      }
      return 'joined'
    })
  },

  // 그룹 초대하기. 초대받은 사람에게 group_invite 알림을 하나 만든다(이게 곧 초대).
  // 그룹 행을 잠가서 같은 사람에게 동시에 두 번 초대가 가지 않게 한다
  async invite(groupId: number, inviterId: number, targetId: number): Promise<InviteResult> {
    return db.transaction(async (tx) => {
      const [group] = await tx
        .select()
        .from(studyGroup)
        .where(eq(studyGroup.id, groupId))
        .for('update')
      if (!group) return { status: 'no_group' }

      const members = await tx
        .select({ userId: groupMember.userId })
        .from(groupMember)
        .where(eq(groupMember.groupId, groupId))
      if (!members.some((m) => m.userId === inviterId)) return { status: 'not_member' }
      // 방장이 허락하지 않은 사람이 초대로 들어오지 않게 한다
      if (group.visibility === 'private' && group.ownerId !== inviterId) {
        return { status: 'owner_only' }
      }
      if (members.some((m) => m.userId === targetId)) return { status: 'already_member' }
      if (members.length >= group.capacity) return { status: 'full' }

      const [pending] = await tx
        .select({ id: notification.id })
        .from(notification)
        .where(
          and(
            eq(notification.userId, targetId),
            eq(notification.type, 'group_invite'),
            sql`json_extract(${notification.payload}, '$.groupId') = ${groupId}`,
          ),
        )
        .limit(1)
      if (pending) return { status: 'already_invited' }

      // 초대는 알림으로 전달되므로, 초대 알림을 꺼 둔 사람에게는 초대를 만들지 않는다
      const inviteId = await notify(tx, {
        userId: targetId,
        type: 'group_invite',
        payload: { groupId, inviterId },
      })
      if (inviteId === undefined) return { status: 'invite_blocked' }
      return { status: 'invited', inviteId }
    })
  },
}
