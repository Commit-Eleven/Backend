import { eq } from 'drizzle-orm'
import type { STUDY_LANGUAGE, STUDY_LEVEL } from '../config/constants'
import { db } from './connection'
import { userLanguageLevel } from './schema'

type Language = (typeof STUDY_LANGUAGE)[number]
type Level = (typeof STUDY_LEVEL)[number]

const normalize = (language: string) => {
  const lang = language.trim().toLowerCase()
  return lang === 'js' ? 'javascript' : lang
}

// 언어별 학습 수준
export const languageLevels = {
  // 이 사용자가 고른 언어별 수준. 아직 안 고른 언어는 없다
  async mapByUser(userId: number): Promise<Map<string, Level>> {
    const rows = await db
      .select({ language: userLanguageLevel.language, level: userLanguageLevel.level })
      .from(userLanguageLevel)
      .where(eq(userLanguageLevel.userId, userId))
    return new Map(rows.map((row) => [row.language, row.level]))
  },

  // 한 언어의 수준. 안 골랐으면 null
  async get(userId: number, language: string | undefined): Promise<Level | null> {
    if (!language) return null
    const map = await this.mapByUser(userId)
    return map.get(normalize(language)) ?? null
  },

  // 고르거나 바꾼다
  async set(userId: number, language: Language, level: Level): Promise<void> {
    await db
      .insert(userLanguageLevel)
      .values({ userId, language, level })
      .onDuplicateKeyUpdate({ set: { level } })
  },
}
