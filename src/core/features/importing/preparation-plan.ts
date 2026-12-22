import { d1RequestContext, type D1ImportContext, type ImportPlan } from '../../../base/import-kit/src/d1/index'
import { preparationState } from '../../../base/import-kit/src/d1/preparation-state'
import { preparationPages, readPreparationPlans } from '../../../base/import-kit/src/d1/preparation-reader'

/** The first stored page of a private preparation, which starts with the form. Later pages are never opened. */
export async function firstPreparationPlan(id: string, input: D1ImportContext): Promise<ImportPlan | undefined> {
  const state = await preparationState(id, d1RequestContext(input)), pages = await preparationPages(state)
  for await (const { plan } of readPreparationPlans(state, pages)) return plan
}
