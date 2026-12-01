import { z } from 'zod'
import { conditionShape } from './conditionValidation'
import { type Condition } from './conditions'
import { formLimits } from './formLimits'
import { quizLimits } from './quiz'

const id = z.string().min(1).max(200).regex(/^[^\p{Cc}]+$/u)
const points = z.number().int().min(0).max(quizLimits.points)
const feedback = z.string().max(quizLimits.feedback)
const rules = z.array(z.strictObject({ condition: z.custom<Condition>(conditionShape), completionStepId: id })).max(quizLimits.rules)
const maxChoices = Math.max(formLimits.questions.dropdownChoices, formLimits.steps.choiceOptionsPerStep)
const quizShape = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('graded'), passPoints: z.number().int().min(1).max(formLimits.questions.perRevision * maxChoices * quizLimits.points), rules,
    questions: z.array(z.strictObject({ stepId: id, correctFeedback: feedback, incorrectFeedback: feedback,
      choices: z.array(z.strictObject({ choiceId: id, correct: z.boolean(), points })).min(1).max(maxChoices),
    })).min(1).max(formLimits.questions.perRevision),
  }),
  z.strictObject({ mode: z.literal('personality'), outcomes: z.array(z.strictObject({ id, label: z.string().trim().min(1).max(120) })).min(2).max(quizLimits.outcomes), rules,
    questions: z.array(z.strictObject({ stepId: id, feedback,
      choices: z.array(z.strictObject({ choiceId: id, outcomeId: id.nullable(), points })).min(1).max(maxChoices),
    })).min(1).max(formLimits.questions.perRevision),
  }),
])

export function quizSettingsIssue(value: unknown) {
  if (value !== undefined && !quizShape.safeParse(value).success) return 'Choose valid quiz questions, whole-number points, feedback and outcome rules.'
}
