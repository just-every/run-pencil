import { z } from 'zod'
import { answerValue, resourceId } from '../../shared/validation'
import { formLimits } from '../../shared/formLimits'

export const testResponseAnswers = z.array(z.object({ stepId: resourceId, value: answerValue }).strict()).max(formLimits.questions.perRevision)
