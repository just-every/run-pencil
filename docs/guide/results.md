# Results, review and exports

Every published flow has a results page. It shows what people answered, how many started and finished, every individual response, and the downloads. None of it needs AI. This page also covers the review queue for suspicious submissions, erasing a response, and the email you can get for each new response.

To open it, choose **Results** on a flow's card, or **Results** in the builder once the flow is published.

## Record a test response

On the current published revision, choose **Record test response**, enter synthetic answers, and choose **Save test response**. Results labels the entry in the response ledger and under text answers. Test responses count toward answer totals and skip notifications, integrations and payments. They use no public collection slots.

## Read the answers

Results open on **Answers**, with one block for each question in the order of your flow. What a block shows depends on the question type:

- Every question shows how many answers it got.
- Choice questions show how many people picked each option as a count and a percentage of the answers to that question. A multiple-choice question can add up to more than 100%, because people can pick several, and it says so.
- Ratings show the **Average rating**. NPS shows the **NPS** score with **Promoters**, **Passives** and **Detractors**. Numbers show the minimum, median and maximum. Dates show the earliest and the latest. Priority questions show each option's average position.
- Text answers are listed newest first. Use **Search answers** to find a word, and **Show more answers** to keep reading.

**Results include released answers from unpaid and refunded orders, marked tests and imports.** On a payment form the number of responses, here and in the list of forms, is followed by how many of them are unpaid or refunded. An [agent with ordinary form read](agents.md#which-answers-can-an-agent-read) can read released open text, including personal details typed there. The sensitive view that groups selected answers by response has different eligibility. It excludes imports and marked tests and requires either no payment record or current paid status, including provider test mode. Both refund states exclude the response from that view. Never infer who paid from an answer or a difference in counts.

Counts can change while older text pages keep the cutoff from the first page. Use **Latest answers** to start again. Refresh Results and check a fresh selection before acting on totals or quotes.

On **Answers**, open **How we count** under a question to see the numbers behind each percentage. The answer distribution counts only people who answered that question. A question with no answers yet says so instead of showing a blank.

For a cancellation survey, use one response to check the reason, help request and email permission together. A [company agent](agents.md#find-requests-for-help-in-a-cancellation-survey) with separate response access can start a feedback follow-up without a score. These items appear alongside score follow-ups in the submission inbox and count toward the same deadline totals. A mail service accepting a message leaves contact unconfirmed. The assigned operator can record actual contact and the outcome.

To act on what a question shows, choose **Turn this into an action** under it, or **Turn these results into an action** for the whole revision. The action keeps a copy of these counts. See [Actions and follow-up](actions.md).

By default **Results** shows the current revision. A client who submits today may have started on an older revision. Use **Published revision → All published revisions** to find both. The selector combines with the response filters below and applies to the summary cards, answer summaries, device split, ledger and exports. Each published question version keeps its own answers and labels.

**Compare revisions** shows each question side by side. Check **Published help** under each version, even when the prompt and answer are identical. One version could offer one critique for $15 and another three for $45. A selection records a request. Check payment records separately. Its answered fraction uses all released responses from revisions that contained the question. That includes people whose path went around it. A low fraction on a required branch question need not mean anyone left it blank. A question added later contributes nothing to the earlier revision.

## Check a payment

Open the response in **Response ledger** to see its payment state, total charged, confirmed refunds and any recorded subscription status. A pending checkout has no confirmed capture. A recurring payment can have a known first charge while its subscription status is still unknown. Review the [webhook events](build-a-form.md#take-a-payment) if updates are missing.

The linked owner can separately authorize a [company agent](agents.md#check-recorded-payments) to count payment outcomes across one published revision. The report uses released responses and separates provider test mode, marked tests and imports. It omits individual records and ignores any extra filters open in your browser.

## Starts, completion and drop-off

In **Responses**, “live” means native responses excluding marked tests. This includes Stripe test mode. Check provider mode separately in the payment report.

| Card | What it counts |
|---|---|
| **Responses** | Completed responses that have been released into results, split into live, imported and test. |
| **Starts** | First interactions in the selected revisions and dates. Opening the form alone adds a view. With a response-only filter, this counts matching native submissions including retained quarantine, excluding tests. |
| **Completion rate** | Live completions divided by views in the revision and date selection. With a response-only filter, the denominator becomes matching native submissions including retained quarantine, excluding tests. **No samples** appears if the denominator is zero or fewer than the completions. |
| **Average time** | How long native responses excluding marked tests took to complete. |
| **On-time follow-up** | Confirmed contact by the deadline among qualifying responses. |

Imported responses (see [Moving in](moving-in.md)) count in the answers and the ledger. They do not count towards starts, completion rate or average time.

**Starts by device class** splits recorded starts into mobile, tablet and desktop. With a date or response filter, **Responses by device class** uses matching released responses with imports excluded. A start without a submission cannot be matched to an answer. Under each question, a line such as **3 distinct sessions reached · 1 expired sessions ended here** shows drop-off: how many sessions got that far and how many stopped there.

The line only counts a session as ended once it expires after 30 days, so a new form shows zero. An [agent report](agents.md#which-answers-can-an-agent-read) also counts the unfinished sessions that stand at each question now.

Pencil records that a session started and how far it got. Simply leaving saves no answers. An explicit [Save and finish later](publish-and-share.md#save-and-finish-later) keeps answers privately for that respondent. Neither an abandoned visit nor a private save gives the studio a partial response to read, count as complete or export.

## Views and start rate

**Views to submissions** shows views, starts and accepted submissions by published revision, source and day. Its source and date filters change each numerator and denominator together. A named collector lets you distinguish a QR poster, campaign link or an embed in your website's popup. Start rate is starts divided by views; completion rate is accepted submissions divided by starts.

Views are anonymous aggregate counts, recorded separately from starts and accepted submissions. Reloads and open saved-resume documents count as views; previews, unavailable forms and completed receipts do not. A resume keeps its original revision and source and does not create another start. Earlier traffic cannot be reconstructed.

For example, two clients start on one revision. One saves and returns once. Both submit and both responses are released. With no other traffic or filters, **Completion rate** at the top uses 2 completions / 3 views (67%). **Views to submissions** uses 2 submissions / 2 starts (100%) for its completion rate. That panel names a single revision and has its own filters, even when the ledger shows all revisions.

Bot checks run only when a response is submitted. A signed form-load timestamp measures elapsed time without storing a visitor or view record. Quarantine, release and erasure change accepted submissions; they never revise aggregate views or starts. A newly opened resume page uses its own load time.

## The response ledger

**Response ledger** lists every completed, released response. When you look across revisions, each row names its revision. Choose **View answers** for the **Response ID**, start and submission times, any linked participant and each answer beside its question. This ID lets you match a submission to a file row while keeping an anonymous respondent anonymous. If you need a project reference or contact detail, ask for it on every relevant path.

Use **View answers** to check the help text saved with that response’s revision. A person may have finished after you published a new price. The submission time alone cannot tell you which offer they answered. Results labels insertions such as an earlier answer or a hidden field in the help text. The saved wording cannot establish exactly what appeared on screen.

For responses collected in Pencil, **View answers** shows the submitted path. If someone goes Back and changes branches, the earlier follow-up drops out. An optional question left blank on the final path shows **Not answered · skipped or optional**. Imported history can include blank questions whose original path is unknown. Answers stay linked to the question and revision that asked them, even after you edit or delete the question.

For example, a guest who typed a cancellation, went Back and submitted praise on another branch made no cancellation request. The first follow-up can still count as reached. Act only on the submitted answers. Anonymous feedback alone cannot identify a guest.

Choose **Filter** to narrow the list. These filters combine with **Published revision** and apply to the summary cards, answer summaries, device split, ledger and exports. Traffic, crosstabs and trends use separate controls.

- **Source**: **Direct link**, **Embed**, **Invitation** or **Imported**. Responses recorded by an earlier runtime may show **Historical source unavailable**.
- **Participant status**: **Eligible** or **Opted out**, for responses from invited people. The list also offers **Bounced**, but it always shows nothing in this release, because Pencil receives no bounce reports from your mail provider.
- **Submitted from** and **Submitted through**, as dates in your workspace time zone.
- **Question, hidden field or calculation** with **Answer contains / equals**, to find responses with a particular answer. Selecting a question and leaving **Any value** keeps all responses, even those that skipped it.

If you rename a choice, selecting it across revisions matches the same choice under either label. For example, **Art print / Poster** includes requests made when it was called **Poster**. Select one published revision to see only that version.

## Export responses

Choose **Export JSON**, **Export CSV**, **Export XLSX** (for Excel and other spreadsheets) or **Export SPSS** to download the responses that match your current filters. Pencil fixes a cutoff time when you start, so the file holds exactly the matching responses committed by then. When it finishes it tells you how many were exported and how many quarantined responses were left out.

- The file is named `pencil-responses-` followed by the cutoff time and `.json`, `.csv`, `.xlsx` or `.sav`.
- **CSV** has one row per response. The first columns are `response_id`, `revision_id`, `revision_number`, `source`, `started_at`, `completed_at`, `released_at`, `participant_json`, `answers_json`, `cutoff`, `excluded_quarantined`, `omitted_questions_json`. Further columns include `response_state`, `exclusion_reason` and `is_test`, plus details about the link used, hidden fields, calculations and payments. Readable answer columns come last. A renamed question has separate headings for its old and new wording. Read columns by name as forms change. If a heading is already in use, a number such as `(2)` distinguishes the next one.
- **Payments** are `payment_subtotal`, `payment_discount`, `payment_tax`, `payment_total` and `payment_refunded`, in cents. They are empty when nothing was paid.
- **XLSX** has the same columns on **Responses**. Look up a question or choice on **Questions** using the revision and stable IDs together. Read `helper_text` on the row with the matching `revision_id`, `step_id` and, for a choice, `choice_id`. The same choice ID can have a different label or value in a later revision.
- **JSON** has the cutoff, the filter you used, the number of quarantined responses excluded, and a `responses` list with the same information.
- Answers are keyed by stable question IDs and include the question's label. Both `answers` and `omittedQuestions` include `helperText`, also available inside the corresponding spreadsheet JSON columns. It holds the saved template with any insertions left unexpanded. A null value means no help text was recorded. An older export without this field cannot tell you whether there was help text. Open-text answers are kept in full.
- Default exports leave out quarantined responses. **Include automated exclusions in exports** also includes retained automatic exclusions with their state and reason. They stay outside the released count.

Downloads stream through your browser's service worker, so they need a modern browser on HTTPS or on `localhost`. If a response changes while a download is running, the download stops with a message instead of giving you a mixed file. Refresh and start again.

A response export is a working copy of the answers, not a backup. For a product-data backup, excluding credentials, sessions and private settings, see [Backup and restore](backup.md). The rer archive commands use local state. Hosted D1 recovery uses a separate script, requires all writers stopped and a separately provisioned empty migration-only target.

### Check a spreadsheet against Results

1. Check the revision, filters and cutoff. Match `response_id` to **View answers → Response ID**. Count distinct IDs with `response_state` set to `released` and compare with the matching ledger total. A receipt retry repeats the same response. A person can make separate requests, so avoid grouping by name or email.
2. For the **live** number, leave out `source` = `imported` and `is_test` = `1` (in JSON, `test` is true). For example, four released rows including one marked test and no imports give three live requests. If an older spreadsheet has no `is_test` column, start a fresh export before counting live requests.
3. Check `revision_number` and `answers_json` before treating a blank as missing work. A question in `omitted_questions_json` existed on that revision but had no answer. The export includes questions on other branches here too. Check **View answers** for the submitted path. A question absent from the revision could never have been answered there.
4. When two questions share a heading, combining revisions can move an earlier answer from `Orbit note` to `Orbit note (2)`. A blank under the old heading can be misleading. Parse each row’s `answers_json`. Join each answer by the row’s `response_id` and `revision_id` plus the answer’s `stepId`. Use `completed_at` for submission time. Someone who finishes after a new publication can still belong to the earlier revision.
5. Keep the form ID and title, published revision mapping, collector names and channels, filters and UTC cutoff alongside the private file. Match sources by `collector_id`. A later rename can change the name on earlier rows in a fresh download.
6. Ordinary exports show current answers only. For corrections, also choose **Response ledger → Response versions → Download version history**. Keep the JSONL separately and match the response, revision, version number and answer `stepId`.

## Review suspicious submissions

Pencil protects public forms without a CAPTCHA and without loading anything from outside your installation. It uses a hidden field that real people never see, a minimum time between loading the form and submitting, a token tied to each session, and per-address rate limits. A person filling in a form at a normal pace stays well inside them, though many people sharing one address, such as an office network, can reach the per-address limits together.

- A submission that **fills the hidden field** is saved complete but quarantined with the hidden-field reason. The sender sees the normal completion screen. An operator can release or delete the retained answers.
- A submission that arrived **faster than a person could fill it in** (under 3 seconds after loading the form) is saved complete but quarantined. No switch in the app changes this time. It is kept out of accepted-response counts, results and default response exports.

Quarantined responses appear in **Quarantined responses**, under **Human review**. While any wait, the top of the results page says how many and leads there. Each shows when it arrived, the reason, its answers and whether the person has paid. Somebody who paid gets no confirmation until you release them. On a form with limited places one stays held for them meanwhile. Every owner therefore gets an email about a paid one at once, and then once a day for each form until you release it, delete it or refund it in full, whatever you chose under **Response notifications**. Pencil sends no email about the unpaid ones. Choose **Release into results** to make it an ordinary response from that moment, with every figure updated. Choose **Delete quarantined response** and then **Confirm deletion** to remove it for good. You can release one even after the flow has closed, and releasing never reopens the flow. Only an operator can release a response. Quarantined responses can also be deleted under the form’s [retention schedule](privacy.md#keeping-and-erasing-data), if enabled.

## Erase a response

Open a response in the ledger with **View answers**, choose **Erase response**, then **Confirm erasure**. Pencil removes the response and all its answers, and updates your totals and answer reports. Anonymous start and device counts remain, because they cannot be traced to anyone. Only an anonymous record that an erasure happened is kept.

**Erasing an order** also removes its payment record. The money leaves the payment totals of the day it came in, and the place counts as free again, so a form with a place limit can sell it once more. Nothing is refunded. If the person still comes, or your books are not closed, export the payments first and publish the form again with one place fewer. If they are still on Stripe's page, Pencil asks Stripe to end that checkout. If Stripe does not answer they can still pay, and the payment then shows only in Stripe.

To remove an invited person and everything they gave, use **Erase contact and responses** in [Invitations, reminders and consent](invitations.md#opt-outs-and-consent).

## Handle a privacy request

In **Settings**, open **Privacy requests**. An Admin or the installation owner can find linked data across forms using an exact email address or a complete phone number. Matching contacts connect their email and phone; anonymous answers are matched only when they contain that exact contact value, never a name or a substring. An answer that gives somebody else’s address, such as a friend’s, matches too, so open the forms listed when the count surprises you.

A contact whose custom field holds the address is somebody else until you say otherwise. Pencil names them under **Mentioned by other contacts** and leaves them out of the download and the erasure. If it is the same person, look up that address too. Otherwise edit the field in **Audience**.

Review the forms and counts, then choose **Download portable JSON** for the person's access bundle. It includes linked answers, saved responses, contact and consent records, and local payment references. It excludes sign-in credentials, resume links, edit links and connection secrets. File-upload answers and signatures are not collected yet.

To delete the linked data, check **I confirm erasure of all linked data** and choose **Confirm privacy erasure**. Local erasure also revokes saved-response and invitation capabilities, redacts affected analysis and updates reports. Google Sheets row clears and supported response-webhook deletion notices enter the durable integration queues; check delivery status and retry failures in the integration ledger. The result lists destinations needing separate follow-up. Orders leave your payment totals and their places count as free again, as when you [erase one response](#erase-a-response). Local erasure does not refund payments, cancel subscriptions, recall delivered messages, erase financial provider records or remove earlier downloaded copies.

## Get an email for new responses

At the bottom of the results page, **Response notifications** lets each operator choose whether to be emailed about new completed responses on that flow.

- Under **Email me about completed responses**, choose **Immediately**, **Daily** or **Off**. Your choice applies only to you and only to this flow.
- **Immediately** queues one notice after each new released response. The scheduled Worker dispatches it; it is not sent inside the respondent's request.
- **Daily** starts a new interval when you enable it, without historical mail. At the daily sending window's opening in your workspace time zone, Pencil groups the interval's new released responses into one digest. The panel shows the opening time, time zone and next cutoff. A day without new responses sends nothing.
- When you publish a flow and have not chosen yet, it is set to **Immediately** for you. A [company agent](agents.md#who-is-emailed-about-new-answers) that publishes for you can start you on **Daily** or **Off** instead, and can change your setting later if your company's policy allows it. It cannot change anyone else's, and publishing again never changes a setting you have. It starts at **Off** for every other operator, and for flows that were published before this feature existed and have not been published again.
- The email names your business and flow and links to results, which need a sign-in. An immediate notice shows the submission time; a digest shows its day, cutoff and response count. Neither carries answers or respondent details.
- A response in quarantine sends nothing until you release it. Imported and historical responses never send email.
- **Recent notification deliveries** shows each attempt. Use **Refresh delivery status**, and **Retry** on a failed one. For one whose outcome is unknown, **Send again** asks you to confirm, because it might email you twice.
- A failed digest keeps its original day and interval when retried; it is not merged into the next day. Switching away from Daily cancels pending digests. Enabling Daily again starts from that moment, and restored digest history cannot be resent.

On Managed hosting, emails use RER's assigned verified relay sender automatically. With SendGrid or Resend, emails come from your no-reply sender address (`MAIL_FROM`): if it is not a plain `noreply@` or `no-reply@` address, collecting responses and sign-in email carry on but this page says why response notification mail is off. Analysis outcomes have their own [in-app notifications](analysis.md#analysis-notifications), separate from these email choices.

## Organise open text with codes

In Results, **Organise feedback with codes** lets you create a workspace vocabulary and assign several codes to each retained text answer or Other write-in. Remove a code with its × button. Coding history records who assigned it and whether it was manual or an accepted AI suggestion.

Validated analysis themes supply exact quoted suggestions. Choose a workspace code and **Accept**, or **Reject** to leave the answer uncoded. Manual coding needs no AI connection. Withheld or redacted findings never supply visible suggestions; erasure withdraws affected AI coding while unrelated manual assignments remain.

The distribution chart counts coded answers against all nonempty text answers in the current ledger filters, and also names the response count. One answer can have several codes, so shares can total more than 100%. Choose two codes for a crosstab of their presence or absence in each released response. The code filter applies to the ledger, downloads and coding reports together. It does not change the revision summary.

Response exports omit automated bot-check and minimum-time exclusions by default. **Include automated exclusions in exports** adds those retained answers with their quarantine state and reason. This does not release them, change results or send notifications. Any change to selected evidence during a download stops it; refresh and start again.

## Send response events to your own system

The installation owner can register HTTPS endpoints in **Settings → Response webhooks**, for one form or for every form in the workspace. Pencil sends a signed message when a response is created (a quarantined response only when you release it), when a response is edited or erased, when a respondent saves a partial response to resume later, and when a payment on a response changes state. Approval decision events wait for an approval step.

**Messages carry identifiers only.** The body names the event type and ID, the form, the revision and the response, plus the payment state for payment events. It never carries answers, names, email addresses or other contact details. A receiver that needs the answers reads them through Pencil's signed-in results or the authenticated export.

Each delivery is one `POST` with a JSON body and these headers:

- `Pencil-Event-Id`: the event ID, the same on every retry and replay. Keep the IDs you already handled and ignore repeats.
- `Pencil-Event-Type`: `response.created`, `response.updated`, `response.deleted`, `response.partial_saved` or `payment.changed` (`webhook.test` for the **Send test event** button).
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
