// 레슨 잠금. 프론트 여정과 같은 규칙으로 서버에서도 막는다.
// 완료했거나 문제를 낸 적 있는 레슨 중 가장 뒤의 레슨까지, 그리고 그 바로 다음 레슨 하나만 열린다.
// 주소창에서 레슨 id 만 바꿔 잠긴 레슨 문제를 여는 것을 막는다.
//
// 잠그는 레슨은 문제 은행에 문제가 있는 레슨(언어별 초급 섹션)뿐이다.
// 언어별 수준을 중급·고급으로 고른 언어는 프론트가 초급 섹션을 모두 완료로 열어 두므로 서버도 막지 않는다.
import { languageLevels } from './db/language-levels'
import { lessons } from './db/lessons'
import { submissions } from './db/submissions'
import { problemMetaById, problems } from './problems'

// 레슨 id 는 <언어>-<챕터>-<레슨> 이라 챕터 번호, 레슨 번호 순으로 줄 세운다
const numbersOf = (lessonId: string) => {
  const match = /-(\d+)-(\d+)$/.exec(lessonId)
  return match ? [Number(match[1]), Number(match[2])] : [0, 0]
}

const lessonOrder = new Map<string, { language: string; index: number }>()
{
  const byLanguage = new Map<string, Set<string>>()
  for (const problem of problems) {
    if (!problem.lessonId || !problem.language) continue
    const ids = byLanguage.get(problem.language) ?? new Set<string>()
    ids.add(problem.lessonId)
    byLanguage.set(problem.language, ids)
  }
  for (const [language, ids] of byLanguage) {
    const sorted = [...ids].sort((a, b) => {
      const [ac, al] = numbersOf(a)
      const [bc, bl] = numbersOf(b)
      return ac - bc || al - bl
    })
    sorted.forEach((lessonId, index) => {
      lessonOrder.set(lessonId, { language, index })
    })
  }
}

export type LessonGate = (lessonId: string | undefined) => boolean

// 이 사용자에게 레슨이 열려 있는지 알려 주는 함수를 만든다. 요청마다 한 번 만들어 쓴다
export async function lessonGate(userId: number): Promise<LessonGate> {
  const [levels, completed, submitted] = await Promise.all([
    languageLevels.mapByUser(userId),
    lessons.listIdsByUser(userId),
    submissions.solvedMapByUser(userId),
  ])
  const reached = [
    ...completed,
    ...[...submitted.keys()].map((problemId) => problemMetaById.get(problemId)?.lessonId),
  ]

  // 언어별로 가장 뒤까지 간 레슨 위치
  const furthest = new Map<string, number>()
  for (const lessonId of reached) {
    const at = lessonId ? lessonOrder.get(lessonId) : undefined
    if (!at) continue
    furthest.set(at.language, Math.max(furthest.get(at.language) ?? -1, at.index))
  }

  return (lessonId) => {
    const at = lessonId ? lessonOrder.get(lessonId) : undefined
    if (!at) return true
    // 그 언어를 중급·고급으로 고른 사람은 그 언어의 초급 레슨을 모두 연다
    const level = levels.get(at.language)
    if (level === 'intermediate' || level === 'advanced') return true
    return at.index <= (furthest.get(at.language) ?? -1) + 1
  }
}

export const LOCKED_MESSAGE = '아직 열리지 않은 레슨입니다. 앞 레슨을 먼저 완료해 주세요'
