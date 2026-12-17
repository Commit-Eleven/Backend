import { Hono } from 'hono'
import { STUDY_LANGUAGE, STUDY_LEVEL } from '../../util/config/constants'
import { languageLevels } from '../../util/db/language-levels'
import { type AuthEnv, requireAuth } from '../../util/http/auth'
import { readJsonBody } from '../../util/http/body'
import { toCamelCase } from '../../util/http/case'
import { Errors, ok } from '../../util/http/response'

// 언어별 학습 수준. 학습 페이지에서 언어를 처음 고르면 그 언어의 수준을 다시 묻는다
export const languageLevelsApi = new Hono<AuthEnv>()

type Language = (typeof STUDY_LANGUAGE)[number]
type Level = (typeof STUDY_LEVEL)[number]

const isLanguage = (v: unknown): v is Language => STUDY_LANGUAGE.includes(v as Language)
const isLevel = (v: unknown): v is Level => STUDY_LEVEL.includes(v as Level)
const normalize = (v: string) => (v.toLowerCase() === 'js' ? 'javascript' : v.toLowerCase())

// 모든 언어의 수준. 아직 안 고른 언어는 level: null, required: true
languageLevelsApi.get('/', requireAuth, async (c) => {
  const map = await languageLevels.mapByUser(c.get('userId'))
  return ok(c, {
    levels: STUDY_LANGUAGE.map((language) => {
      const level = map.get(language) ?? null
      return { language, level, required: level === null }
    }),
  })
})

// 한 언어의 수준. required 가 true 면 프론트가 수준 선택 창을 띄운다
languageLevelsApi.get('/:language', requireAuth, async (c) => {
  const language = normalize(c.req.param('language'))
  if (!isLanguage(language)) throw Errors.invalidInput('language 값이 잘못됨')
  const level = await languageLevels.get(c.get('userId'), language)
  return ok(c, { language, level, required: level === null })
})

// 그 언어의 수준을 고르거나 바꾼다
languageLevelsApi.put('/:language', requireAuth, async (c) => {
  const language = normalize(c.req.param('language'))
  if (!isLanguage(language)) throw Errors.invalidInput('language 값이 잘못됨')
  const body = toCamelCase(await readJsonBody(c)) as { level?: unknown }
  if (!isLevel(body.level)) throw Errors.invalidInput(`level 은 ${STUDY_LEVEL.join(', ')} 중 하나`)

  await languageLevels.set(c.get('userId'), language, body.level)
  return ok(c, { language, level: body.level, required: false })
})
