import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  char,
  check,
  index,
  int,
  json,
  mediumtext,
  mysqlEnum,
  mysqlTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  varchar,
} from 'drizzle-orm/mysql-core'
import {
  AVATAR_URL_MAX_LENGTH,
  DEFAULT_GROUP_CAPACITY,
  DEFAULT_STUDY_LANGUAGE,
  DOCUMENT_KIND,
  EXP_REASON,
  FRIEND_STATUS,
  GROUP_ROLE,
  GROUP_VISIBILITY,
  NOTIFICATION_TYPE,
  PROFILE_VISIBILITY,
  REPORT_STATUS,
  REVIEW_DECISION,
  STUDY_LEVEL,
  USER_TIER,
} from '../config/constants'

const NICKNAME_TAG_LENGTH = 4

const pk = () => bigint('id', { mode: 'number' }).autoincrement().primaryKey()
const createdAt = () => timestamp('created_at').defaultNow().notNull()
const updatedAt = () => timestamp('updated_at').defaultNow().onUpdateNow().notNull()

// 구글 로그인 전용, 닉네임은 태그 조합으로만 유일
export const user = mysqlTable(
  'user',
  {
    id: pk(),
    email: varchar('email', { length: 255 }).notNull(),
    nickname: varchar('nickname', { length: 30 }).notNull(),
    avatarUrl: varchar('avatar_url', { length: AVATAR_URL_MAX_LENGTH }), // 프로필 사진 주소. null 이면 기본 사진
    tag: char('tag', { length: NICKNAME_TAG_LENGTH }).notNull(), // 랜덤 4자리, 예: "3231"
    tier: mysqlEnum('tier', USER_TIER).default('normal').notNull(),
    totalExp: int('total_exp').default(0).notNull(),
    providerId: varchar('provider_id', { length: 128 }).notNull(), // 구글 sub
    studyUnitId: varchar('study_unit_id', { length: 64 }),
    studyLanguage: varchar('study_language', { length: 20 })
      .default(DEFAULT_STUDY_LANGUAGE)
      .notNull(),
    studyLevel: mysqlEnum('study_level', STUDY_LEVEL), // 온보딩 전에는 null
    onboardedAt: timestamp('onboarded_at'), // 온보딩 끝낸 시각. null 이면 아직 안 함
    allowFriendRequests: boolean('allow_friend_requests').default(true).notNull(), // 친구 요청 받기
    profileVisibility: mysqlEnum('profile_visibility', PROFILE_VISIBILITY)
      .default('public')
      .notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => ({
    uqEmail: unique('uq_user_email').on(t.email),
    uqNicknameTag: unique('uq_user_nickname_tag').on(t.nickname, t.tag),
    uqProviderId: unique('uq_user_provider_id').on(t.providerId),
    idxExp: index('idx_user_exp').on(t.totalExp),
  }),
)

// 원문은 쿠키로만 주고 DB에는 sha256 해시만
export const refreshToken = mysqlTable(
  'refresh_token',
  {
    id: pk(),
    userId: bigint('user_id', { mode: 'number' })
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    tokenHash: char('token_hash', { length: 64 }).notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: createdAt(),
  },
  (t) => ({
    uqHash: unique('uq_refresh_hash').on(t.tokenHash),
    idxUser: index('idx_refresh_user').on(t.userId),
  }),
)

// OAuth 콜백에서 프론트로 넘기는 일회용 코드. URL 에 액세스 토큰을 싣지 않기 위해
// 짧게 살아 있는 코드만 주고, 프론트가 /exchange 로 토큰을 받아 간다.
export const loginCode = mysqlTable(
  'login_code',
  {
    id: pk(),
    userId: bigint('user_id', { mode: 'number' })
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    codeHash: char('code_hash', { length: 64 }).notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: createdAt(),
  },
  (t) => ({
    uqHash: unique('uq_login_code_hash').on(t.codeHash),
  }),
)

// 레슨 완료 기록. lessonId 는 프론트가 정한 문자열이라 서버의 문제·단원 id 와 별개
export const lessonProgress = mysqlTable(
  'lesson_progress',
  {
    userId: bigint('user_id', { mode: 'number' })
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    lessonId: varchar('lesson_id', { length: 64 }).notNull(),
    language: varchar('language', { length: 20 }).notNull(),
    completedAt: timestamp('completed_at').defaultNow().notNull(),
  },
  (t) => ({
    pk: primaryKey({ name: 'pk_lesson_progress', columns: [t.userId, t.lessonId] }),
    idxUserLanguage: index('idx_lesson_user_language').on(t.userId, t.language),
  }),
)

// problemId는 문제 파일 id (fk 아님)
export const submission = mysqlTable(
  'submission',
  {
    id: pk(),
    userId: bigint('user_id', { mode: 'number' })
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    problemId: varchar('problem_id', { length: 64 }).notNull(),
    isCorrect: boolean('is_correct').notNull(),
    answer: json('answer'),
    runOutput: text('run_output'),
    createdAt: createdAt(),
  },
  (t) => ({
    idxUserProblem: index('idx_sub_user_problem').on(t.userId, t.problemId, t.createdAt),
    idxUserCorrect: index('idx_sub_user_correct').on(t.userId, t.isCorrect),
  }),
)

export const expLog = mysqlTable(
  'exp_log',
  {
    id: pk(),
    userId: bigint('user_id', { mode: 'number' })
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    problemId: varchar('problem_id', { length: 64 }),
    amount: int('amount').notNull(),
    reason: mysqlEnum('reason', EXP_REASON).default('solve').notNull(),
    createdAt: createdAt(),
  },
  (t) => ({
    uqSolve: unique('uq_explog_solve').on(t.userId, t.problemId, t.reason), // solve 1번
    idxUser: index('idx_explog_user').on(t.userId, t.createdAt),
  }),
)

export const friend = mysqlTable(
  'friend',
  {
    id: pk(),
    requesterId: bigint('requester_id', { mode: 'number' })
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    addresseeId: bigint('addressee_id', { mode: 'number' })
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    status: mysqlEnum('status', FRIEND_STATUS).default('pending').notNull(),
    createdAt: createdAt(),
    respondedAt: timestamp('responded_at'),
  },
  (t) => ({
    uqPair: unique('uq_friend_pair').on(t.requesterId, t.addresseeId),
    idxAddressee: index('idx_friend_addressee').on(t.addresseeId, t.status),
    chkSelf: check('chk_friend_self', sql`${t.requesterId} <> ${t.addresseeId}`),
  }),
)

export const studyGroup = mysqlTable(
  'study_group',
  {
    id: pk(),
    name: varchar('name', { length: 50 }).notNull(),
    description: varchar('description', { length: 255 }),
    ownerId: bigint('owner_id', { mode: 'number' })
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    capacity: smallint('capacity').default(DEFAULT_GROUP_CAPACITY).notNull(),
    visibility: mysqlEnum('visibility', GROUP_VISIBILITY).default('public').notNull(),
    createdAt: createdAt(),
  },
  (t) => ({
    idxOwner: index('idx_group_owner').on(t.ownerId),
  }),
)

export const groupMember = mysqlTable(
  'group_member',
  {
    groupId: bigint('group_id', { mode: 'number' })
      .notNull()
      .references(() => studyGroup.id, { onDelete: 'cascade' }),
    userId: bigint('user_id', { mode: 'number' })
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    role: mysqlEnum('role', GROUP_ROLE).default('member').notNull(),
    joinedAt: timestamp('joined_at').defaultNow().notNull(),
  },
  (t) => ({
    pk: primaryKey({ name: 'pk_group_member', columns: [t.groupId, t.userId] }),
    idxUser: index('idx_gm_user').on(t.userId),
  }),
)

// 비공개 그룹에 보낸 참여 요청. 수락·거절·취소하면 지운다
export const groupJoinRequest = mysqlTable(
  'group_join_request',
  {
    groupId: bigint('group_id', { mode: 'number' })
      .notNull()
      .references(() => studyGroup.id, { onDelete: 'cascade' }),
    userId: bigint('user_id', { mode: 'number' })
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (t) => ({
    pk: primaryKey({ name: 'pk_group_join_request', columns: [t.groupId, t.userId] }),
    idxUser: index('idx_gjr_user').on(t.userId),
  }),
)

export const notification = mysqlTable(
  'notification',
  {
    id: pk(),
    userId: bigint('user_id', { mode: 'number' })
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    type: mysqlEnum('type', NOTIFICATION_TYPE).notNull(),
    payload: json('payload'),
    isRead: boolean('is_read').default(false).notNull(),
    createdAt: createdAt(),
  },
  (t) => ({
    idxUser: index('idx_noti_user').on(t.userId, t.isRead, t.createdAt),
  }),
)

export const notificationSetting = mysqlTable(
  'notification_setting',
  {
    userId: bigint('user_id', { mode: 'number' })
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    type: mysqlEnum('type', NOTIFICATION_TYPE).notNull(),
    enabled: boolean('enabled').default(true).notNull(),
  },
  (t) => ({
    pk: primaryKey({ name: 'pk_noti_setting', columns: [t.userId, t.type] }),
  }),
)

// 그룹에 붙이는 외부 연동. 지금은 디스코드 웹훅만 있다
export const groupIntegration = mysqlTable('group_integration', {
  groupId: bigint('group_id', { mode: 'number' })
    .primaryKey()
    .references(() => studyGroup.id, { onDelete: 'cascade' }),
  discordWebhookUrl: varchar('discord_webhook_url', { length: 255 }),
  updatedAt: updatedAt(),
})

// groupId 가 null 이면 개인 문서(note), 있으면 팀 문서(wiki, report). status 는 report 만 쓴다
export const document = mysqlTable(
  'document',
  {
    id: pk(),
    groupId: bigint('group_id', { mode: 'number' }).references(() => studyGroup.id, {
      onDelete: 'cascade',
    }),
    authorId: bigint('author_id', { mode: 'number' })
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    kind: mysqlEnum('kind', DOCUMENT_KIND).notNull(),
    status: mysqlEnum('status', REPORT_STATUS),
    title: varchar('title', { length: 100 }).notNull(),
    body: mediumtext('body').notNull(),
    pinned: boolean('pinned').default(false).notNull(),
    version: int('version').default(1).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => ({
    idxGroup: index('idx_doc_group').on(t.groupId, t.kind, t.updatedAt),
    idxAuthor: index('idx_doc_author').on(t.authorId, t.updatedAt),
  }),
)

// 내용을 바꾸기 직전 상태를 남긴다
export const documentRevision = mysqlTable(
  'document_revision',
  {
    id: pk(),
    documentId: bigint('document_id', { mode: 'number' })
      .notNull()
      .references(() => document.id, { onDelete: 'cascade' }),
    version: int('version').notNull(),
    editorId: bigint('editor_id', { mode: 'number' })
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    title: varchar('title', { length: 100 }).notNull(),
    body: mediumtext('body').notNull(),
    createdAt: createdAt(),
  },
  (t) => ({
    uqVersion: unique('uq_doc_revision').on(t.documentId, t.version),
  }),
)

export const documentReview = mysqlTable(
  'document_review',
  {
    id: pk(),
    documentId: bigint('document_id', { mode: 'number' })
      .notNull()
      .references(() => document.id, { onDelete: 'cascade' }),
    reviewerId: bigint('reviewer_id', { mode: 'number' })
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    decision: mysqlEnum('decision', REVIEW_DECISION).notNull(),
    comment: varchar('comment', { length: 500 }),
    createdAt: createdAt(),
  },
  (t) => ({
    idxDocument: index('idx_review_doc').on(t.documentId, t.createdAt),
  }),
)

export const documentComment = mysqlTable(
  'document_comment',
  {
    id: pk(),
    documentId: bigint('document_id', { mode: 'number' })
      .notNull()
      .references(() => document.id, { onDelete: 'cascade' }),
    authorId: bigint('author_id', { mode: 'number' })
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    body: varchar('body', { length: 1000 }).notNull(),
    createdAt: createdAt(),
  },
  (t) => ({
    idxDocument: index('idx_comment_doc').on(t.documentId, t.createdAt),
  }),
)

// 언어별 학습 수준. 언어마다 처음 들어갈 때 따로 고른다 (user.study_level 은 온보딩 때 고른 값)
export const userLanguageLevel = mysqlTable(
  'user_language_level',
  {
    userId: bigint('user_id', { mode: 'number' })
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    language: varchar('language', { length: 20 }).notNull(),
    level: mysqlEnum('level', STUDY_LEVEL).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => ({
    pk: primaryKey({ name: 'pk_user_language_level', columns: [t.userId, t.language] }),
  }),
)

// 전체 초기화 기록. 가장 큰 id 가 바뀌면 프론트가 브라우저에 남은 예전 학습 기록을 지운다
export const learningReset = mysqlTable('learning_reset', {
  id: pk(),
  createdAt: createdAt(),
})

export const documentBookmark = mysqlTable(
  'document_bookmark',
  {
    userId: bigint('user_id', { mode: 'number' })
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    documentId: bigint('document_id', { mode: 'number' })
      .notNull()
      .references(() => document.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (t) => ({
    pk: primaryKey({ name: 'pk_doc_bookmark', columns: [t.userId, t.documentId] }),
  }),
)
