import { themeScreens, type FormTheme } from '../../shared/formTheme'
import { contrastRatio } from './brand'

export function themePublicationIssues(theme: FormTheme, steps: readonly { id: string; kind: string }[]) {
  const pairs = [
    ['Question text and background', theme.question, theme.background],
    ['Answer text and background', theme.answer, theme.background],
    ['Button text and button', theme.buttonText, theme.button],
  ] as const
  const failures = pairs.filter(([, first, second]) => contrastRatio(first, second) < 4.5)
  if (!failures.length) return []
  return themeScreens.flatMap(screen => {
    const step = steps.find(step => step.kind === screen)
    return step ? failures.map(([label, first, second]) => ({
      stepId: step.id,
      reason: `${screen[0].toUpperCase() + screen.slice(1)} screen: ${label} has ${contrastRatio(first, second).toFixed(2)}:1 contrast. Use at least 4.5:1.`,
    })) : []
  })
}
