import { Hono } from 'hono'
import { STUDY_LEVEL } from '../../util/config/constants'
import { awardSolveExp } from '../../util/db/exp'
import { languageLevels } from '../../util/db/language-levels'
import { submissions } from '../../util/db/submissions'
import { users } from '../../util/db/users'
import { type AuthEnv, requireAuth } from '../../util/http/auth'
import { readJsonBody } from '../../util/http/body'
import { pickProblemId } from '../../util/learning'
import { LOCKED_MESSAGE, lessonGate } from '../../util/lesson-lock'
import {
  excludeSolved,
  filterByLanguage,
  filterByLevel,
  isStudyLevel,
  levelOf,
  loadProblems,
  matchesAnswer,
  type StudyLevel,
} from '../../util/problems'

type BlankProblem = {
  id: string
  type: 'blank'
  title: string
  reward: number
  difficulty?: number
  level?: StudyLevel
  lessonId?: string
  description?: string
  language?: string
  caseSensitive?: boolean
  explanation?: string
  content: {
    template: string
    blanks: { no: number; answer: string[]; hint?: string }[]
  }
}

export const blankProblems = await loadProblems<BlankProblem>('blank')

// 조회할 때 빈칸 답안은 빼고 내려준다
export function toQuestion(p: BlankProblem) {
  const blanks = p.content.blanks.map(({ answer, ...blank }) => blank)
  return {
    id: p.id,
    type: p.type,
    title: p.title,
    description: p.description,
    reward: p.reward,
    language: p.language,
    level: levelOf(p),
    difficulty: p.difficulty,
    lessonId: p.lessonId,
    content: { ...p.content, blanks },
  }
}

// 해설이 없는 문제는 빈칸 정답으로 대신한다
const explanationOf = (p: BlankProblem) =>
  p.explanation ??
  `빈칸에 들어갈 답은 ${p.content.blanks.map((b) => `"${b.answer[0]}"`).join(', ')}예요.`

export const blank = new Hono<AuthEnv>()

// id 를 주면 그 문제, 안 주면 language 로 거른 문제 중 커리큘럼·수준에 맞는 하나
blank.get('', requireAuth, async (c) => {
  const requestedId = c.req.query('id')
  if (requestedId) {
    const found = blankProblems.find((problem) => problem.id === requestedId)
    if (!found) return c.json({ message: '문제를 찾을 수 없습니다' }, 404)
    const isOpen = await lessonGate(c.get('userId'))
    if (!isOpen(found.lessonId)) return c.json({ message: LOCKED_MESSAGE }, 403)
    return c.json({ problem: toQuestion(found) }, 200)
  }

  const language = c.req.query('language')
  const level = c.req.query('level')
  if (level !== undefined && !isStudyLevel(level)) {
    return c.json({ message: `level 은 ${STUDY_LEVEL.join(', ')} 중 하나` }, 400)
  }
  // 잠긴 레슨 문제는 내지 않는다
  const isOpen = await lessonGate(c.get('userId'))
  const pool = filterByLevel(filterByLanguage(blankProblems, language), level).filter((p) =>
    isOpen(p.lessonId),
  )
  if (pool.length === 0) {
    const label = [language, level].filter(Boolean).join(' ')
    const message = label ? `${label} 문제가 아직 없습니다` : '문제 풀이 비어있습니다'
    return c.json({ message }, 404)
  }

  const userId = c.get('userId')
  const { unsolved, solved } = await excludeSolved(pool, userId)
  if (unsolved.length === 0) {
    const message = language ? `${language} 문제를 모두 풀었습니다` : '문제를 모두 풀었습니다'
    return c.json({ message }, 404)
  }

  // 언어를 정해 요청하면 그 언어의 수준, 아니면 온보딩 때 고른 수준으로 고른다
  const studyLevel = language
    ? await languageLevels.get(userId, language)
    : (await users.findById(userId))?.studyLevel
  const id = pickProblemId({ type: 'blank', language, level: studyLevel, solved })
  const problem = toQuestion(unsolved.find((p) => p.id === id) ?? unsolved[0])
  return c.json({ problem }, 200)
})

function submittedByNo(answer: unknown, blanks: { no: number }[]): Record<number, string> {
  const map = Object.fromEntries(blanks.map((blank) => [blank.no, ''])) as Record<number, string>

  // 프론트는 빈칸 답을 문자열 하나로 보낸다. 빈칸이 여러 개면 쉼표로 나눠서 순서대로 넣는다
  if (typeof answer === 'string') {
    const parts = blanks.length === 1 ? [answer] : answer.split(',')
    blanks.forEach((blank, i) => {
      if (parts[i] !== undefined) map[blank.no] = parts[i]
    })
  } else if (Array.isArray(answer)) {
    blanks.forEach((blank, i) => {
      if (typeof answer[i] === 'string' || typeof answer[i] === 'number') {
        map[blank.no] = String(answer[i])
      }
    })
  } else if (answer && typeof answer === 'object') {
    blanks.forEach((blank) => {
      const value = (answer as Record<string, unknown>)[String(blank.no)]
      if (typeof value === 'string' || typeof value === 'number') map[blank.no] = String(value)
    })
  }

  return map
}

blank.post('', requireAuth, async (c) => {
  const body = await readJsonBody(c)
  const { id, answer } = body

  const problem = blankProblems.find((problem) => problem.id === id)

  if (!problem) {
    return c.json({ message: '문제를 찾을 수 없습니다' }, 404)
  }
  const isOpen = await lessonGate(c.get('userId'))
  if (!isOpen(problem.lessonId)) return c.json({ message: LOCKED_MESSAGE }, 403)

  const submitted = submittedByNo(answer, problem.content.blanks)
  const isAnswer = problem.content.blanks.every((blank) =>
    matchesAnswer(submitted[blank.no], blank.answer, problem.caseSensitive),
  )
  await submissions.create({
    userId: c.get('userId'),
    problemId: problem.id,
    isCorrect: isAnswer,
    answer: submitted,
  })

  if (isAnswer) {
    const exp = await awardSolveExp(c.get('userId'), problem.id, problem.reward)
    return c.json({ isAnswer, ...exp, explanation: explanationOf(problem) }, 200)
  } else {
    // 프론트는 정답을 answers 로 읽어서 같은 값을 answers 로도 준다
    const answer = problem.content.blanks.map((blank) => ({ ...blank, answers: blank.answer }))
    return c.json({ isAnswer, answer, explanation: explanationOf(problem) }, 200)
  }
})
