import type { ImportReview } from '../model'

export function SignupPreview({ review }: { review: ImportReview }) {
  return <section className="signup-preview" aria-label="Signup preview">
    <p>Each email stays in the answers. Pencil records the original source as text and labels the response as imported. This creates no contacts, invitations, notifications or consent.</p>
    {!!review.signupPreview?.length && <>
      <h3>First valid rows in this file</h3>
      <div>{review.signupPreview.map(row => <article className="quiet-panel" key={row.row}>
        <strong>Row {row.row}</strong>
        <dl>
          {review.questions.map(question => <div key={question.id}>
            <dt>{question.prompt}</dt><dd>{String(row.answers[question.id] ?? '—')}</dd>
          </div>)}
          <div><dt>Submitted (UTC)</dt><dd>{row.submittedAt}</dd></div>
        </dl>
      </article>)}</div>
    </>}
  </section>
}
