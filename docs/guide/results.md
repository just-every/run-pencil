# Results, review and exports

Every published flow has a results page. It shows what people answered, how many started and finished, every individual response, and the downloads. None of it needs AI. This page also covers the review queue for suspicious submissions, erasing a response, and the email you can get for each new response.

To open it, choose **Results** on a flow's card, or **Results** in the builder once the flow is published.

## Read the answers

Results open on **Answers**, with one block for each question in the order of your flow. What a block shows depends on the question type:

- Every question shows how many answers it got.
- Choice questions show how many people picked each option as a count and a percentage of the answers to that question. A multiple-choice question can add up to more than 100%, because people can pick several, and it says so.
- Ratings show the **Average rating**. NPS shows the **NPS** score with **Promoters**, **Passives** and **Detractors**. Numbers show the minimum, median and maximum. Dates show the earliest and the latest. Priority questions show each option's average position.
- Text answers are listed newest first. Use **Search answers** to find a word, and **Show more answers** to keep reading.

Under each question, **How we count** explains the numbers. Every percentage names the numbers behind it, and it only counts people who answered that question. A question with no answers yet says so instead of showing a blank.

To act on what a question shows, choose **Turn this into an action** under it, or **Turn these results into an action** for the whole revision. The action keeps a copy of these counts. See [Actions and follow-up](actions.md).

Use **Published revision** at the top to look at the current revision, an older revision or **All published revisions**. This selector combines with the response filters below and applies to the summary cards, answer summaries, device split, ledger and exports. Each published question version keeps its own answers and labels. When a flow has more than one revision, **Compare revisions** shows each question side by side. It never treats a question added later as unanswered by people who answered an earlier revision.

## Schedule a saved report

In **Saved views and dashboards**, open a saved view and expand **Schedule report email**. Choose weekly on Mondays or monthly on the first, select the active operators who should receive it, then choose **Save email schedule**. The first email is due on the next Monday or the next first of the month. Pencil uses the workspace time zone and waits for the sending window to open.

Each email applies the shared report's disclosure rules to the saved evidence cutoff. It includes protected counts and a link that requires operator sign-in. Use **Pause schedule** to stop future sends. Restored schedules start paused and can be saved again to resume.

If this installation uses an owner-only Business mail relay, the schedule can send only to the configured owner. Scheduling is unavailable when installation email is turned off.

## Quiz results

Select a published quiz revision to see its score distribution. Graded quizzes show the pass rate among scored responses and how many answers to each question were correct. Skipped questions are outside that question's correctness count. Personality quizzes show how many responses received each outcome.

In **Crosstab**, choose **Quiz score** or **Quiz outcome** as a row or column. The table applies the same shares, small-cell suppression and chi-square rules as other crosstabs. A graded quiz groups outcomes by completion screen. A personality quiz groups them by the top outcome.

## Starts, completion and drop-off

Below the answers are four cards:

| Card | What it counts |
|---|---|
| **Responses** | Completed responses that have been released into results, split into live and imported. |
| **Starts** | Recorded first interactions with the form in the revision and date selection; just opening the page is not a start. With a response-only filter, this counts matching native responses, including retained quarantine, instead. |
| **Completion rate** | Native completed responses divided by views in the revision and date selection. With a response-only filter, this becomes started-to-completed among matching native responses, including retained quarantine in the denominator. Both counts are shown; a zero denominator shows **No rate**. |
| **Average time** | How long live responses took to complete. |

Imported responses (see [Moving in](moving-in.md)) count in the answers and the ledger. They do not count towards starts, completion rate or average time.

**Starts by device class** splits starts into mobile, tablet and desktop. Under each question, a line such as **3 distinct sessions reached · 1 expired sessions ended here** shows drop-off: how many sessions got that far and how many stopped there.

Pencil counts that a session started and how far it got.

## See partial responses

In the builder, open **Publication options** and then **Partial responses**, tick **Keep partial responses**, save the setting and publish. The setting starts off. When it is enabled, the published form tells people before they answer that Pencil saves each finished step.

Choose **Partial** in Results for an opted-in revision. Open a row to see the answers and the last step reached. **Export partial response JSON** downloads the open record. **Delete partial response** permanently removes that copy and stops further partial capture for the session. Partial responses stay out of completion counts, answer summaries, analysis and the usual response exports. Final submission removes the partial record. Otherwise the answers expire 30 days from session start, subject to the form's retention schedule and legal hold.

## Views and start rate

**Views to submissions** shows views, starts and accepted submissions by published revision, source and day. Its source and date filters change each numerator and denominator together. A named collector lets you distinguish a QR poster, campaign link or an embed in your website's popup. Start rate is starts divided by views; completion rate is accepted submissions divided by starts.

Views are anonymous aggregate counts, recorded separately from starts and accepted submissions. Reloads and open saved-resume documents count as views; previews, unavailable forms and completed receipts do not. A resume keeps its original revision and source and does not create another start. Earlier traffic cannot be reconstructed.

Bot checks run only when a response is submitted. A signed form-load timestamp measures elapsed time without storing a visitor or view record. Quarantine, release and erasure change accepted submissions; they never revise aggregate views or starts. A newly opened resume page uses its own load time.

## The response ledger

**Response ledger** lists every completed, released response. Choose **View answers** on one to see its revision, when it started and was submitted, who it came from (an invited person or an anonymous response), and each answer beside its question. Questions that person skipped are shown as **Not answered · skipped or optional**. Answers stay linked to the question and revision that asked them, even after you edit or delete the question.

Narrow the list with these filters. They combine with **Published revision** and apply to the summary cards, answer summaries, device split, ledger and exports. Traffic, crosstabs and trends have their own controls:

- **Source**: **Direct link**, **Embed**, **Invitation** or **Imported**. Responses recorded by an earlier runtime may show **Historical source unavailable**.
- **Participant status**: **Eligible** or **Opted out**, for responses from invited people. The list also offers **Bounced**, but it always shows nothing in this release, because Pencil receives no bounce reports from your mail provider.
- **Submitted from** and **Submitted through**, as dates in your workspace time zone.
- **Structured question** with **Answer contains / equals**, to find everyone who gave a particular answer.

## Route submissions for approval

After publishing a form, open **Results → Submission inbox → Approval workflow**. Add each reviewer, select a stage, then save. Reviewers with the same stage number can decide in parallel. Later stages open after every required reviewer in the earlier stages approves. Use **Route to this reviewer** to match a question answer. For example, choose a USD amount question, **Greater than**, and `5000` for a second review on larger requests.

Open a submission in the inbox to see who can act. An assigned workspace operator can approve, reject or request changes with a comment. For a named external reviewer, choose the questions they may see and create a review link when their stage opens. Send the link to that reviewer. It expires after seven days, records one decision, and becomes invalid if replaced. Rejection or a request for changes stops the current review. When response editing is enabled, a submitted edit starts a new review and keeps earlier decisions in the submission history.

If a workspace operator leaves, assign a replacement on any outstanding review and update the workflow for future submissions. When republishing a form with changed questions, check the workflow for unavailable routing or sharing fields. A condition on a question missing from a submission's revision does not match.

If the form sends response confirmations, you can enable a final outcome email in the workflow. It goes to the delivered confirmation's eligible mailbox and includes only the outcome. Connected response webhooks receive an `approval.decided` event for each recorded step.

## Download a signed submission

Open **Submission inbox** from Results, then open the signed submission. Under **Signed PDFs**, choose the answer version to download. The PDF includes the answers and an audit page with the signature, signer details, consent wording, signing time, published revision and SHA-256 of the stored answers. When a respondent edits and signs again, both versions retain their own PDF. Use a [deployment backup](backup.md) to move the signature evidence to another Pencil installation. Response exports carry the signed answer marker.

## Export responses

Choose **Export JSON** or **Export CSV** to download the responses that match your current filters. Pencil fixes a cutoff time when you start, so the file holds exactly the matching responses committed by then. When it finishes it tells you how many were exported and how many quarantined responses were left out.

- The file is named `pencil-responses-` followed by the cutoff time, ending in `.json` or `.csv`.
- **CSV** has one row per response with these columns: `response_id`, `revision_id`, `revision_number`, `source`, `started_at`, `completed_at`, `released_at`, `participant_json`, `answers_json`, `cutoff`, `excluded_quarantined`, `omitted_questions_json`.
- **JSON** has the cutoff, the filter you used, the number of quarantined responses excluded, and a `responses` list with the same information.
- Answers are keyed by stable question IDs and include the question's label. Open-text answers are kept in full.
- Quarantined responses are never included until you release them.

Downloads stream through your browser's service worker, so they need a modern browser on HTTPS or on `localhost`. If a response changes while a download is running, the download stops with a message instead of giving you a mixed file. Refresh and start again.

A response export is a working copy of the answers, not a backup. For a product-data backup, excluding credentials, sessions and private settings, see [Backup and restore](backup.md). The rer archive commands use local state. Hosted D1 recovery uses a separate script, requires all writers stopped and a separately provisioned empty migration-only target.

## Download one submission as a PDF

From **Results**, open **Submission inbox** and select a released submission. Choose **Download PDF** for a copy of the questions and answers in form order. Question labels, choices and date formats follow the revision the respondent answered.

- Open **Custom PDF layout** to write the text you want on the page. Choose a question and use **Insert answer** wherever its answer should appear, then choose **Download custom PDF**. Unanswered questions insert blank text. Keep the expanded layout within 100,000 characters and 100 pages.
- Open **Fill a PDF template** to upload an unencrypted AcroForm PDF up to 2 MiB. Choose **Read PDF fields**, map the visible, editable text fields to questions, then choose **Download filled PDF**. Use multiline fields for answers with line breaks and larger fields if an answer cannot fit. The filled values and visible template values become part of the page. Hidden fields and interactive controls are removed.

Pencil uses the layout or template for that download. The PDF includes form answers and excludes inbox notes, tags and assignments. Pencil reports an error if the bundled DejaVu Sans font lacks a character needed for the PDF.

## Review suspicious submissions

Pencil protects public forms without a CAPTCHA and without loading anything from outside your installation. It uses a hidden field that real people never see, a minimum time between loading the form and submitting, a token tied to each session, and per-address rate limits. A person filling in a form at a normal pace stays well inside them, though many people sharing one address, such as an office network, can reach the per-address limits together.

- A submission that **fills the hidden field** is saved complete but quarantined with the hidden-field reason. The sender sees the normal completion screen. An operator can release or delete the retained answers.
- A submission that arrived **faster than a person could fill it in** (under the configured minimum time after loading the form) is saved complete but quarantined. It is kept out of accepted-response counts, results and response exports.

Quarantined responses appear in **Quarantined responses**, under **Human review**. Each shows when it arrived, the reason, and its answers. Choose **Release into results** to make it an ordinary response from that moment, with every figure updated. Choose **Delete quarantined response** and then **Confirm deletion** to remove it for good. You can release one even after the flow has closed, and releasing never reopens the flow. Nothing leaves quarantine until an operator acts on it, and Pencil never deletes one on its own.

## Erase a response

Open a response in the ledger with **View answers**, choose **Erase response**, then **Confirm erasure**. Pencil removes the response and all its answers, and updates your totals and answer reports. Anonymous start and device counts remain, because they cannot be traced to anyone. Only an anonymous record that an erasure happened is kept. To remove an invited person and everything they gave, use **Erase contact and responses** in [Invitations, reminders and consent](invitations.md#opt-outs-and-consent).

## Handle a privacy request

In **Settings**, open **Privacy requests**. An Admin or the installation owner can find linked data across forms using an exact email address or a complete phone number. Matching contacts connect their email and phone; anonymous answers are matched only when they contain that exact contact value, never a name or a substring.

Review the forms and counts, then choose **Download portable JSON** for the person's access bundle. It includes linked answers, saved responses, contact and consent records, signatures matched by signer email, and local payment references. When different people signed different versions of the same response, each signer’s bundle includes their own signature evidence. It excludes sign-in credentials, resume links, edit links and connection secrets. File-upload answers are not collected yet.

To delete the linked data, check **I confirm erasure of all linked data** and choose **Confirm privacy erasure**. Local erasure also revokes saved-response and invitation capabilities, redacts affected analysis and updates reports. Google Sheets row clears and supported response-webhook deletion notices enter the durable integration queues; check delivery status and retry failures in the integration ledger. The result lists destinations needing separate follow-up. Local erasure does not refund payments, cancel subscriptions, recall delivered messages, erase financial provider records or remove earlier downloaded copies.

## Get an email for new responses

At the bottom of the results page, **Response notifications** lets each operator choose whether to be emailed about new completed responses on that flow.

- Under **Email me about completed responses**, choose **Immediately**, **Daily** or **Off**. Your choice applies only to you and only to this flow.
- **Immediately** queues one notice after each new released response. The scheduled Worker dispatches it; it is not sent inside the respondent's request.
- **Daily** starts a new interval when you enable it, without historical mail. At the daily sending window's opening in your workspace time zone, Pencil groups the interval's new released responses into one digest. The panel shows the opening time, time zone and next cutoff. A day without new responses sends nothing.
- When you publish a flow and have not chosen yet, it is set to **Immediately** for you. It starts at **Off** for every other operator, and for flows that were published before this feature existed and have not been published again.
- The email names your business and flow and links to results, which need a sign-in. An immediate notice shows the submission time; a digest shows its day, cutoff and response count. Neither carries answers or respondent details.
- A response in quarantine sends nothing until you release it. Imported and historical responses never send email.
- **Recent notification deliveries** shows each attempt. Use **Refresh delivery status**, and **Retry** on a failed one. For one whose outcome is unknown, **Send again** asks you to confirm, because it might email you twice.
- A failed digest keeps its original day and interval when retried; it is not merged into the next day. Switching away from Daily cancels pending digests. Enabling Daily again starts from that moment, and restored digest history cannot be resent.

On Managed hosting, emails use RER's assigned verified relay sender automatically. With SendGrid or Resend, emails come from your no-reply sender address (`MAIL_FROM`): if it is not a plain `noreply@` or `no-reply@` address, collecting responses and sign-in email carry on but this page says why response notification mail is off. Analysis outcomes have their own [in-app notifications](analysis.md#analysis-notifications), separate from these email choices.

## Organise open text with codes

In Results, **Organise feedback with codes** lets you create a workspace vocabulary and assign several codes to each retained text answer or Other write-in. Remove a code with its × button. Coding history records who assigned it and whether it was manual or an accepted AI suggestion.

Validated analysis themes supply exact quoted suggestions. Choose a workspace code and **Accept**, or **Reject** to leave the answer uncoded. Manual coding needs no AI connection. Withheld or redacted findings never supply visible suggestions; erasure withdraws affected AI coding while unrelated manual assignments remain.

The distribution chart counts coded answers against all nonempty text answers in the current ledger filters, and also names the response count. One answer can have several codes, so shares can total more than 100%. Choose two codes for a crosstab of their presence or absence in each released response. The code filter applies to the ledger, downloads and coding reports together. It does not change the revision summary.

Response exports omit automated bot-check and minimum-time exclusions by default. **Include automated exclusions in exports** adds those retained answers to CSV or JSON with their quarantine state and reason. This does not release them, change results or send notifications. Any change to selected evidence during a download stops it; refresh and start again.

## Send response events to your own system

The installation owner can register HTTPS endpoints in **Settings → Response webhooks**, for one form or for every form in the workspace. Pencil sends a signed message when a response is created (a quarantined response only when you release it), when a response is edited or erased, when a respondent saves a partial response to resume later, when a payment changes state, and when a reviewer records an approval decision.

The body names the event type and ID, the form, the revision and the response. Payment events add `payment.state`, and approval events add `approval.decision` (`approved`, `rejected` or `changes_requested`). It never carries answers, approval comments, names, email addresses or other contact details. A receiver that needs the answers reads them through Pencil's signed-in results or the authenticated export.

Each delivery is one `POST` with a JSON body and these headers:

- `Pencil-Event-Id`: the event ID, the same on every retry and replay. Keep the IDs you already handled and ignore repeats.
- `Pencil-Event-Type`: `response.created`, `response.updated`, `response.deleted`, `response.partial_saved`, `payment.changed` or `approval.decided` (`webhook.test` for the **Send test event** button).
- `Pencil-Timestamp`: when this attempt was sent, in Unix seconds. The same moment is in the body as `sentAt`. Reject an attempt older than five minutes.
- `Pencil-Signature`: `sha256=` followed by the hexadecimal HMAC-SHA256 of the exact request body bytes, keyed by the endpoint's signing secret (its UTF-8 bytes). Compute it over the raw body before parsing it, and compare in constant time.

Answer with any `2xx` status to confirm the event. Any other answer, a timeout of ten seconds or a connection failure counts as a failed attempt. Pencil follows no redirects and ignores the response body. A failed event is tried again with growing waits (1, 5, 15 and 30 minutes, then 1, 2, 4, 8, 16 and 24 hours after the first attempt) with the same event ID, then marked failed. Every attempt is recorded with its reason under the endpoint's **Deliveries**, and **Replay this event** sends a delivered or failed event again.

The signing secret is generated by Pencil, shown once when you add or rotate the endpoint and never again, and is excluded from backups; a restored endpoint comes back without a secret and sends nothing until you rotate a new one. If no event is confirmed for 24 hours across at least ten failed attempts, Pencil disables the endpoint, shows an alert on every operator page and keeps queueing events until you fix the receiver and resume it. A failing endpoint never blocks or slows collecting responses. A paused endpoint receives nothing; events that happen while it is paused are not queued.


## Google Sheets

The installation owner connects Google in Settings with an OAuth client configured for the callback address shown there. Complete Google sign-in, then open a form’s builder settings. Save and publish the Google Sheets disclosure before attaching a worksheet. Enter its spreadsheet ID, find its worksheets and select an empty worksheet reserved for this form. A worksheet belongs to one form, and the current destination cannot be replaced in place.

Released responses whose published revision discloses Google Sheets are backfilled and then synced. Question columns keep their stable IDs in the header; republishing appends new question columns without moving old ones. Pencil owns the response-key column, so leave its keys and row order intact. Cells use Google’s RAW input mode. Erasure clears the corresponding row; it does not shift other rows. The current bounded sync supports 1,000 worksheet rows and 499 question columns.

Settings’ Delivery ledger shows each row’s attempts, failure reason and replay action. Collection continues while Google is unavailable. Known read failures retry within a bounded budget; an uncertain write needs reconciliation and an explicit replay using its original row key. Credentials are private and excluded from backups. Restored worksheet links remain disarmed until explicitly reattached. Respondent edits enqueue native answer updates; the same response key keeps the worksheet row in place.

## SMS invitations

The installation owner saves the Twilio connection in Settings and configures Twilio’s incoming webhook to the address shown there. The A2P registration state is owner-reported; finish carrier registration in the owner’s Twilio account before marking it approved.

In Audience, save an E.164 mobile number and record the exact SMS consent wording. The record keeps its operator, time and source. Choose SMS in the form’s invitation channel. Every selected recipient needs current SMS consent; a mixed selection with an unconsented recipient is refused. Invitations and reminders use the existing durable delivery queue and workspace quiet hours. Changing a number cancels pending SMS. A verified STOP records withdrawal and cancels the scheduled reminder; verified HELP names the inviting business for known contacts. Live delivery, automatic A2P lookup and per-contact time zones remain outside the current implementation.

## Edit after submission

In the builder, select the completion screen and open **Edit after submission**. Enable editing and choose the UTC deadline, then save and publish. Enable the existing respondent confirmation email and select its mailbox question, or use an identified invitation participant. Without a permitted confirmation recipient, Pencil sends no edit link.

The confirmation carries a single-use private link. It opens the response’s current answers on its original published form. Submitting replaces the current answers, recomputes calculated values and queues a signed `response.updated` event. A used, expired or past-deadline link, a closed form or an erased response is refused. An edit that changes a payment’s payable total is refused; payment state stays unchanged.

Expand **Response versions** in the response ledger to inspect the current and earlier answers. Erasure removes all versions and the edit capability. Installation backups retain versions, exclude edit-link rows and remove live edit URLs from retained confirmations; restored confirmations remain disarmed. The ledger shows the newest 100 retained versions. Choose **Download version history** in that panel for a JSONL file containing every retained version, with the current one marked. If the response changes or is erased during the download, start a fresh download. Backups retain all versions. Ordinary CSV, JSON, XLSX and SPSS response downloads contain current answers only.

## Answer alerts

Select the completion screen in the builder and open **Answer alerts**. Add a named rule, choose its typed conditions and named operator recipients, save and publish. A form currently supports up to 20 rules and 100 recipients per rule. Answers, declared hidden fields, numeric or text calculations and payment state use the same condition evaluator as branching. Matching released responses create one email and one in-app attention item per rule recipient. The cohort freezes at the first eligible evaluation; editing that response does not trigger another alert. Quarantined responses wait for release; pending payment responses wait for payment. Mail names the flow and rule and links to signed-in results, with no answer text.

The Results attention list lets each recipient mark an alert as read. Failed delivery keeps its attempts and original key. An uncertain delivery requires an explicit risk-confirmed retry. Backup restoration disarms retained deliveries. Mobile push, answer inclusion and derived quiz/outcome score conditions remain unavailable.

To route a rule to chat, connect Slack or Teams in Settings and save a target under the form’s **Slack and Teams notifications** settings. Turn off **Post every released response** to use the target only for matching rules. In **Answer alerts**, choose **Send to Slack** or **Send to Teams**, save and publish. Each matching released response posts once per rule and target, with the flow, rule and authenticated link. Answers are never included. Failed chat posts appear in the Delivery ledger.

## Slack and Teams

The installation owner saves Slack bot/signing credentials or a Teams incoming webhook in **Settings → Slack and Teams**. Credentials are sealed, never returned to the screen and excluded from backups. In a form’s completion settings, open **Slack and Teams notifications**, select the channel/account mapping and explicitly select any allowed closed-choice, numeric or yes/no summary fields. Choose up to 20 summary fields. Chat text is bounded at 12,000 characters. Contact details, free text and uploads cannot be selected. This type-based restriction does not replace a future sensitivity classification.

Future released responses post the flow, time, chosen summary and a signed-in response link. An explicitly authored action template enables the mapped owner’s signed Slack control to create one action. The message-created action’s Slack and Teams owner reminders run three calendar days before review, on the date and weekly while unresolved, within workspace sending hours; outside-hours work waits and the owner verdict stops it. The Delivery ledger records failed posts, and the owner-only replay route retains the original key and an explicit reason. The replay interface remains unavailable. Uncertain posts do not automatically resend. Changing form settings invalidates earlier controls; replacing a connection or restoring a backup disarms form links until explicitly saved again.

Loopback receivers prove delivery, guarded owner replay and reminders for app-created actions. Live signed Slack interactions, live Teams posting, Teams message actions and Nook remain unproved or unavailable.
