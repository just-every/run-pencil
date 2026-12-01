import { createFileRoute, notFound } from '@tanstack/react-router'
import { editorLeaf } from '../editor/leaf'
import { loadPublicConfig, loadPublicFlow } from '../core/app/loaders'
import { surveyGrantParameter } from '../core/features/embedding/survey-model'
import { PublicDocument } from '../core/features/responses/ui/PublicDocument'
export const Route = createFileRoute('/embed/$slug')({
  validateSearch: (search: Record<string, unknown>): { collector?: string; [surveyGrantParameter]?: string } => {
    const { collector, [surveyGrantParameter]: survey } = search
    if (typeof collector !== 'undefined' && (typeof collector !== 'string' || !/^[a-f0-9]{32}$/.test(collector))) throw notFound()
    if (typeof survey !== 'undefined' && (typeof survey !== 'string' || survey.length > 14000 || !/^survey1\.[\w-]+\.[\w-]+$/.test(survey) || collector !== undefined)) throw notFound()
    return { ...(collector === undefined ? {} : { collector }), ...(survey === undefined ? {} : { [surveyGrantParameter]: survey }) }
  },
  loaderDeps: ({ search }) => ({ collector: search.collector, survey: search[surveyGrantParameter] }),
  loader: async ({ params, deps }) => ({
    config: await loadPublicConfig(),
    data: await loadPublicFlow({ data: { slug: params.slug, source: 'embed', collectorKey: deps.collector, survey: deps.survey } }),
  }),
  component: editorLeaf(Page),
})
function Page(){const {config,data}=Route.useLoaderData();return <PublicDocument config={config} data={data} slug={Route.useParams().slug} embedded/>}
