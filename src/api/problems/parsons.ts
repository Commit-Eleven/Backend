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
  type StudyLevel,
} from '../../util/problems'

type ParsonsProblem = {
  id: string
  type: 'parsons'
  title: string
  reward: number
  difficulty?: number
  level?: StudyLevel
  lessonId?: string
  description?: string
  language?: string
  explanation?: string
  content: {
    fragments: string[]
    answer_order: number[]
  }
}

export const parsonsProblems = await loadProblems<ParsonsProblem>('parsons')

// 조회할 때 정답 순서(answer_order)는 빼고 내려준다
export function toQuestion(p: ParsonsProblem) {
  const { answer_order, ...content } = p.content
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
    content,
  }
}

// 해설이 없는 문제는 올바른 순서로 대신한다
const explanationOf = (p: ParsonsProblem) =>
  p.explanation ??
  `올바른 순서:\n${p.content.answer_order.map((i, n) => `${n + 1}) ${p.content.fragments[i]}`).join('\n')}`

export const parsons = new Hono<AuthEnv>()

// id 를 주면 그 문제, 안 주면 language 로 거른 문제 중 커리큘럼·수준에 맞는 하나
parsons.get('', requireAuth, async (c) => {
  const requestedId = c.req.query('id')
  if (requestedId) {
    const found = parsonsProblems.find((problem) => problem.id === requestedId)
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
  const pool = filterByLevel(filterByLanguage(parsonsProblems, language), level).filter((p) =>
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
  const id = pickProblemId({ type: 'parsons', language, level: studyLevel, solved })
  const problem = toQuestion(unsolved.find((p) => p.id === id) ?? unsolved[0])
  return c.json({ problem }, 200)
})

parsons.post('', requireAuth, async (c) => {
  const body = await readJsonBody(c)
  const { id, answer } = body

  const problem = parsonsProblems.find((problem) => problem.id === id)

  if (!problem) {
    return c.json({ message: '문제를 찾을 수 없습니다' }, 404)
  }
  const isOpen = await lessonGate(c.get('userId'))
  if (!isOpen(problem.lessonId)) return c.json({ message: LOCKED_MESSAGE }, 403)

  const { fragments, answer_order: answerOrder } = problem.content

  let isAnswer = false
  if (Array.isArray(answer) && answer.length === answerOrder.length) {
    if (answer.every((item) => typeof item === 'number')) {
      isAnswer = answer.every((index, i) => index === answerOrder[i])
    } else if (answer.every((item) => typeof item === 'string')) {
      isAnswer = answer.every((fragment, i) => fragment === fragments[answerOrder[i]])
    }
  }

  await submissions.create({
    userId: c.get('userId'),
    problemId: problem.id,
    isCorrect: isAnswer,
    answer,
  })

  if (isAnswer) {
    const exp = await awardSolveExp(c.get('userId'), problem.id, problem.reward)
    return c.json({ isAnswer, ...exp, explanation: explanationOf(problem) }, 200)
  } else {
    return c.json({ isAnswer, answer: answerOrder, explanation: explanationOf(problem) }, 200)
  }
})
