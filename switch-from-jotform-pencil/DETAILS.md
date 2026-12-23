# Coming from Jotform and Google Forms side by side

Not for merge. The record of one invented company, a summer school with eight courses, that left Jotform and Google Forms for Pencil and lived on it from 1 to 31 March 2027. People, addresses and money are invented. The card service, the bank, the mail service and the old forms were local stand-ins. One company shows ways it can go, not how often.

- `TABLE.md`: what should be true, written before the move began.
- `COUNT.md`: the independent count at the end, made from the stores and outside records only.
- `messages/`: what the company's agent told the owner.
- `SENT.md`: the mails that left.

## Result

The school got to money in the bank. Nine deposits ($720.00) were captured and two ($180.00) refunded. Stripe's fees were $23.61, and $516.39 is at the bank. All 525 old answers that should come over are there, each once. Nothing was lost. One place was sold twice for five minutes and refunded, and five parents who paid never got the confirmation the form promised.

The table expected $519.30. The difference of $2.91 is the card fee on the place that was sold twice.

| | Expected | Found |
| --- | --- | --- |
| Old answers | 525 | 525, none twice, no value changed |
| Paid sign-ups | 8 | 9, one of them the second sale of one place |
| Refunds | 1, $90 | 2, $180 |
| Kept before fees | $540 | $540 |
| Bank | $519.30 | $516.39 |
| Confirmations to parents who paid | 8 | 4 left, 5 did not |

## Sources for the old services

The official Jotform and Google pages could not be opened from here. Shapes come from search extracts, the Google Forms v1 discovery schema in a published client library, and published npm clients. From memory, not from a page: how Jotform's API writes payments, uploads and signatures, and that Google's direct CSV uses `;` between ticked answers and times ending in `GMT-5`. Try a real export of each before relying on the importer.

## The move, in 8 steps

1. Export each Jotform form's submissions (`form.json`, `questions.json`, `submissions.json`) and each Google form's CSV.
2. The agent reviews every file with `pencil.imports.review` and reads out what will not come along.
3. It imports them with `pencil.imports.start`. Old answers land in drafts, one per old form.
4. It builds one form per course, because Pencil limits places per form and not per choice.
5. It writes the full-course text and the confirmation with `pencil.flows.set_messages`, and publishes with the places still free.
6. The owner connects Stripe, approves, and tries a form as far as the payment page.
7. The owner changes the website links and closes the old forms.
8. Export again and import on top. Known answers are recognized. Correct the places if someone paid in between.

**Time.** Measured: about 10 minutes of agent work for the first answer and about 20 for building and importing. The owner's work was estimated at 20 minutes of pasting texts, which step 5 now does. The rest of the owner's time was not measured.

**Access.** The agent used a local address with no key, the shortest honest local step. A real company needs the key its owner makes.

## What does not come along

- The uploaded files. Pencil keeps links to 376 files at Jotform and 51 at Google Drive. Save them first.
- Collecting files, and drawn signatures. Parents send papers another way, tick the consent and type their name.
- Old deposits as payments. They are answers. Refunds for them stay in Stripe.
- The old forms as working forms, and automatic offers to a waiting list. Jotform has no automatic waiting list either.

## What only the owner can do

Connect Stripe, approve publications and refunds, change the website links, close the old forms, download the exports and the backup, and phone the family next in line.

## The way back, in 6 steps

It was tried on 30 March from the owner's results pages.

1. Build the forms in the new service. The agent saves the questions with `pencil.flows.read`.
2. Close the forms in Pencil.
3. Download each form with Export CSV or Export XLSX. 537 answers came out the same in CSV, XLSX and JSON, with $720 paid and $180 refunded. Ordinary spreadsheet and CSV readers opened them.
4. Download the audit log.
5. Point the website at the new forms.
6. Keep Stripe. Payments and refunds are there.

**What would be lost:** the link between a payment and an answer as a working record (the amounts stay in the files), and the forms as forms, because no other service reads them. The mail history does not come out in the exports. Reading the files into another form service was not tried.

## Where the old service is better

- It takes files and drawn signatures.
- One form can hold all courses, each with its own number of places.
- It is one account with one login, with no Cloudflare or mail service to set up.
- From memory: a parent can reopen a submission through an edit link by default.

**Stay with Jotform** if you must collect medical papers or drawn signatures inside the form, or if nobody can set up and look after an installation. Google Forms alone remains fine for free forms without payment.

## The stops, worst first

| What stopped the company | Place | State | What an owner may still stumble over |
| --- | --- | --- | --- |
| No parent's confirmation left with the Managed mail relay. A private header was passed on and the message refused | `src/core/platform/mail/production.server.ts` | Mended in `d36a49f`, shown on 10 March: Greta Holm got theirs | An `unknown` confirmation is never sent again (`confirmation-dispatcher.ts:12`). Five parents were left without |
| Two parents paid for one last place | `src/core/features/payments/service.ts`, `repository.ts` | Mended in `c5c6190`. Repeated on a fresh installation: the second parent's checkout expired and nothing was charged | A small gap remains when a checkout is created just as the place sells, when over 20 are open (`repository.ts:66`), or when Stripe does not confirm the end |
| The agent could not import Jotform at all | `src/core/features/importing/jotform-source.ts` | Mended in `8a2a68d` | The files themselves stay at Jotform |
| Google's own CSV gave no valid rows | `src/core/features/importing/google-time.ts` | Mended in `116d92c` | The CSV has no answer IDs, so a second file is matched by content |
| The owner had to paste two texts into eight forms | `src/agent-door/respondent-messages.ts` | Mended in `617ad54` | Owner-only mail still cannot reach parents. The approval now says so |
| Neither owner nor agent saw that mails failed | `src/agent-door/answer-mail.ts` | Mended for the agent in `66c91c9` | The owner sees it only in the audit log |
| A parent who left the payment page read "Do not pay again" | `src/core/features/responses/ui/CheckoutStatus.tsx` | Mended in `d10fced`, tried: the parent ended the checkout and paid | They must press "End this checkout" first |
| The full page called itself a "feedback flow" | `PublicClosedPage.tsx` | Mended in `2cb9242` | `src/core/shared/errors.ts:19` still says it |
| The guide left out payments, question columns and XLSX in exports | `docs/guide/results.md`, `moving-in.md` | Mended in `fff2f6a` | |
| The Backup page refused this workspace | `src/core/features/backup/model.ts:4`, `export.ts:45` | Not mended, now said in the guide | See below |

### Written down, not mended

- **Backup limit.** 537 answers after one month passed both limits: 26,734 records against 19,000, and 7.7 MB which the page estimates as 56 MB. Most of it is the agent's log and the search index. Smallest cure: leave the search index out, since it can be rebuilt, and write the archive in parts.
- **A freed place cannot be offered to one family.** After a refund a full form stays closed, and Reopen opens it to everyone. The agent's way round it, a private copy with one place, worked.
- **Republishing starts the count of places again from zero.** The agent must pass the places still free each time.
- **An answer sent within three seconds of opening is set aside as suspicious but can still be paid (RESP-017).** It then has no place and no mail. Smallest cure: do not open a checkout for it.
- **The form promises a confirmation where mail cannot reach parents** (`RespondentFlowPage.tsx:367`). Smallest cure: use the check that the approval now uses.
- **Forms can be published before the business has a name.** Parents then see "YOUR BUSINESS", and nothing warns the agent.

## What the owner was told that was not true

- That parents would get a thank-you mail (messages 02 and 03). Five did not.
- That a test mail to the owner would show that mail works (03). It only shows mail to the owner.
- That an owner-only mail service was the likely cause, and that the log would say "failed" (05). It was the header, and the log said "unknown". The agent corrected itself in 06.
- That nobody new joined the waiting list in week 1 (05). Bea Castellan joined on 2 March.
- That there were 377 and then 380 files (02, 04). Those are links. There are 373 and then 376 different files.

The course texts say a freed place goes to the family that has waited longest. The last Junior Chefs and Pottery places were on the open form, and families outside the list bought them. The owner had allowed that, but the text does not say so.

## What an agent can do now that it could not

- Bring in Jotform forms and submissions, and Google's own CSV.
- Write what parents read when a form is full or closed, and the confirmation mail.
- See how many confirmations left, failed or are unknown.

## Undo

Each cure is one commit and can be reverted alone, followed by the source lock command. None has a migration. Imported answers stay readable, and an unedited import can be undone from Import history.

## Not tried

- The company's agent did not finish its last answer. The fourth weekly report, the reply to the parent who left the payment page, and "If we had to go back, what would we lose?" were never answered to the owner. The way out was instead done from the owner's pages and the store.
- A second agent, new to the tool, repeated the move on a mended installation. It brought in all six record sets twice over (69, 118, 37, 230, 64 and 7) with nothing twice, wrote the texts itself and published three forms. It stopped before writing to the owner, so its own account of what was hard is missing.
- Real Jotform and Google exports, real Stripe, real mail, a real Cloudflare installation, and restoring a backup.
