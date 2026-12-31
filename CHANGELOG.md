# Release notes

## 0.7.52 — 2026-12-31

A guest types “Cancel the terrace booking”, goes Back, chooses Positive and submits “Keep the rolls”. The discarded cancellation never became a request. Earlier versions could still show the abandoned follow-up as unanswered.

In **Results → Response ledger → View answers** and the submission inbox, Pencil now uses the path submitted on each response’s published revision. An optional follow-up left blank on that path still appears as unanswered. Imported records can lack path information. A reach count alone cannot establish a request.

**Checking a CSV.** Combining revisions can move an answer under a heading ending in `(2)`. Match `response_id` and `revision_id` with each answer’s `stepId` in `answers_json`. Check `omitted_questions_json` against View answers because exports still include omissions on other branches. Download version history separately for corrections. Export formats are unchanged.

**Update from v0.7.51 with an operator present.** No migration. Follow OPERATIONS.md to isolate delivery, drain work, check approvals and back up. Switch Worker and client together. To undo, restore the signed v0.7.51 pair on the current stores. The earlier ledger can again show unasked questions as unanswered. Keep later work and never replay uncertain deliveries.

## 0.7.51 — 2026-12-29

Two people chose **Studio review**. One started when the offer was one critique for $15 and finished after it changed to three for $45. Which did each request?

In **Results**, choose **All published revisions**, then **View answers**. Read **Published help** beside the answer, or use **Compare revisions**. In the XLSX **Questions** sheet, match `revision_id` and `step_id`, plus `choice_id` for a choice, and read `helper_text`. Use the recorded revision even if someone finished much later. A request alone proves neither payment nor permission to contact anyone.

**Compare links.** An agent can create named links with `pencil.flows.create_collector` and count views, starts and accepted submissions with `pencil.flows.traffic`. Match by source within a publication. Links follow later publications. A later untagged answer under Direct gives no credit to an earlier campaign. Check coverage before interpreting zero. Creating a link sends nothing.

**Changed answers.** Results and exports use each response’s retained answers for labels. Shared headings use neutral names for insertions. A conditional question can count as reached even if someone changes paths and leaves no answer. Missing progress events can still undercount reach. Reopening a completed save keeps separate static instructions and acknowledges receipt without replaying personal answers.

**On the form.** Continue and Submit have a raised edge and clearer pressed and busy states. New workspaces start with teal. Saved business and form colours stay in place. A short screen such as 320 × 640 can still require scrolling to reach Continue.

**Limits.** Saved help is a template. It cannot prove the personalized text someone saw. Existing access rules and shared report limits apply. Traffic excludes tests, imports and unreleased submissions. It cannot identify unique visitors or buyers.

**Update from v0.7.50 with an operator present.** No migration. Review existing form read and write grants for the new tools. Isolate delivery, drain work, reconcile approvals and notifications, back up and switch Worker and client together. Start fresh downloads and check any automation that reads headers. See OPERATIONS.md before reopening delivery.

**Undo.** Restore the signed v0.7.50 Worker and client together on the current stores. Keep later responses, links, decisions and delivery history. The new agent tools and published help disappear from reports. Never rewind the database or replay uncertain work.

## 0.7.50 — 2026-12-27

You can now try a template that branches before you create a draft from it. Pick answers, see which question each one leads to, go back and take the other path, then close it.

**Try a path.** In **New flow**, choose **Preview** beside a template, or **Try a path** once you have selected it. **Back** returns to the question before, **Start over** clears the trial, and **Close preview** or Escape brings you back to the same search, selection, flow name and public link. The 29 branching templates have this. The others ask everyone the same questions, so they have no **Preview** button.

**Nothing is kept.** A trial creates no draft and records no response. Closing it or reloading the page discards the answers. Your other drafts stay as they are.

**The paths are the real ones.** The trial uses the same questions and rules as the draft you would get. The summary beside a selected template now names each answer and its question. It used to say “Positive → What to keep · Needs attention → What to improve” for all of them. The same number can lead to different questions: a 4 in **Training satisfaction** asks what worked well, and a 4 in **Booking effort** asks what was difficult. The [guide](docs/guide/build-a-form.md#templates) has an example.

Enter in **Search templates** no longer creates a draft.

Limits: all of this was tested with invented answers in a desktop and a phone-sized browser. Templates your team saved have no preview of this kind.

Update: switch the Worker and client together on the same stores. There is no migration, no new setting and no new permission. Forms, drafts and responses are not touched.

Undo: restore the v0.7.49 Worker and client on the same stores. Everything stays, also drafts you made from a template on v0.7.50. Only the preview goes away. See [the steps](OPERATIONS.md#undo-to-v0749).

## 0.7.49 — 2026-12-27

Somebody who chooses **Save and finish later** now comes back to the right questions, and you can check a spreadsheet against Results when a form has changed between publications.

**Saving and returning.** On a screen with several questions in shuffled order, saving with a required question still open could fail with “Answer the required questions before this screen before saving.” It now saves. The private link opens the same group, in the same order, on the publication the person started on, even if you have published again since. If saving is interrupted, the answers stay on the page and the person can try again. After a later change the page says that the change is not saved yet, instead of still showing the old confirmation. Enter in the email field no longer moves the form on.

**Results.** Choosing a question and leaving **Any value** no longer changes the completion rate. It keeps every response, so the rate stays the same as without the filter. Choosing an actual answer still narrows the list and its rate. Across all publications each row names its revision, and **View answers** shows the **Response ID**. A renamed choice shows all its names in the filter.

**CSV and XLSX.** A question whose wording changed now has one column for each wording, and each answer stands under the question that person read. The **Questions** sheet shows the choice names and values of each revision. A new column `is_test` marks test responses. Match rows to Results by `response_id` and `revision_number`; the [guide](docs/guide/results.md#check-a-spreadsheet-against-results) has the steps.

**Look again at older files and figures.** Spreadsheets made with v0.7.48 or earlier put every answer under the latest wording and do not mark tests in a column. Completion rates read with a question chosen and **Any value** left could be too high. Export again and read the rate again before you rely on them. The answers themselves were always stored correctly.

**If another tool reads your files**, let it find columns by name. `is_test` comes after the payment columns, and a renamed question now has more than one column.

Limits: Pencil offers **Save and finish later** only where it can email respondents. All of this was tested with invented people and captured mail, not with real delivery.

Update: switch the Worker and client together on the same stores. There is no migration, no new setting and no new permission. Saves made before the update still open. A spreadsheet download that is already running finishes in the old layout.

Undo: restore the v0.7.48 Worker and client on the same stores. Every form, response and private save stays. **Start any CSV or XLSX download again** that was running on v0.7.49: v0.7.48 stops it with “Invalid export cursor. Start again.” The older columns, rates and saving faults come back. See [the steps](OPERATIONS.md#undo-to-v0748).

## 0.7.48 — 2026-12-26

If you sell a few places through a form, Pencil now tells you in time about every paid order that waits for you. Sometimes it holds an order back as suspicious although the person has paid. That buyer saw the ordinary last page, got no confirmation, and nobody told you.

**You get an email at once**, and then once a day for each form until you release the order, delete it or refund it in full. The same now goes for an order whose payment Stripe does not confirm: until now one email came, and if you missed it, none followed. These emails go to every owner. They name the form and the time, and carry no answer and no address of the buyer. The place stays held meanwhile. The results page says at the top how many responses wait and leads to them, and each shows whether the person has paid.

**Payments shows the money of a whole form.** Choose the form and a UTC day or month, and read what came in and went back over all its versions together, instead of one version at a time. Live and test money are never added up. If a paid order still waits for your review, the page says how much is therefore missing from the total. **Payments** opens from the first page and from Settings.

**Whoever approves a refund reads it in dollars and cents.** Until now the page said “25 (USD, unit unknown)”. Company limits count whole dollars, and where that makes a difference the page says so.

The first page says how many places are taken and held over all versions of a form, and whether a form closed by itself. A form that you publish with a closing time in the past closes at once, not a minute later.

Agents: `sign_ups` lists the paid orders that wait, with time, amount and reason, but not who it is. `outside.list` tells about such a payment at once. `payment_period` has `underReview`. Answers with times name the zone in `timeZone`. `add_step` warns when a question stands behind the payment step, where nobody who pays would see it. There is no new tool and no new grant.

Limits: an order that you refund in part still waits for your decision. If Stripe’s records about an order stay contradictory, the daily email goes on until you offer the place again or delete the order. All of this is tested with a stand-in for Stripe and for the mail service, not with real payments or mail.

Update: switch the Worker and client together on the same stores. There is no migration. **The first email also comes for paid orders that already waited**, within a minute or two. **Three kinds of request that wait for a yes during the update have to be asked for again**: a refund with cents in its amount, a decision about the place of an order with cents, and a publication that keeps its closing time. Pencil refuses the old request when somebody approves it, and moves no money.

Undo: restore the v0.7.47 Worker and client on the same stores. Every form, closing time, answer, order and refund stays. v0.7.47 sends no email about paid orders under review, so look at the results pages yourself. See [the steps](OPERATIONS.md#undo-to-v0747).

## 0.7.47 — 2026-12-25

When you pause agents on `/agents`, or pause or stop Pencil in your Business, Pencil’s own AI now stops too. Until now it did not: with agents paused, Pencil still analysed a flow when it closed, repeated an analysis that was waiting, and wrote rewrites and drafts when somebody pressed the button. Answers of your respondents went to your AI provider, and you paid for the calls.

Who had this: every Pencil with an AI provider connected, from v0.7.1, the first version with Pause on `/agents`, up to v0.7.46.

While agents are paused or stopped, nothing is sent to the provider. If it was already working on something, that result is dropped, and its usage stays in your cost table. The Analysis page, a waiting analysis and `/agents` say why AI stands still and what starts it again. Whoever presses a button for AI help reads the reason in one sentence.

Nothing is lost. An analysis that waits keeps its place and its attempts. Flows that close meanwhile are listed and analysed once after Resume, also after weeks, if your settings still ask for it. An analysis whose answer was dropped is asked for once more, which is a second paid call.

A Stop that also disconnects your Business cannot be resumed from there. The owner then opens **Analysis** in Pencil and chooses **Use AI again**.

What needs no model goes on: collecting answers, results, reminders, emails, webhooks and exports. **Test saved provider** also works during a hold.

Limits: a call that the provider received before the Stop cannot be taken back, and its data was sent. If a call ended without an answer, Pencil repeats it after Resume, within the same four attempts as before. All of this is tested with a stand-in for the model, not with a real provider.

Update: switch the Worker and client together on the same stores. There is no migration. Then open **Analysis** once. **If agents are paused, or your Business was stopped or disconnected at some time in the past, AI is on hold from the update on**, and the page says what to do.

Undo: **v0.7.46 calls your provider again while agents are paused or stopped.** Turn off analysis at closing first if that must not happen, then restore the v0.7.46 Worker and client on the same stores. Every form, answer and analysis stays. See [the steps](OPERATIONS.md#undo-to-v0746).

## 0.7.46 — 2026-12-24

On a payment form with limited places, a held place is no longer sold again because time has passed. Until now, when Stripe said nothing for three days, Pencil gave the last place to somebody else. If the first buyer had paid, two people were charged for one place, and both were told that they had it.

The place now stays held until Stripe says how the payment ended, or until the owner offers it again. Pencil keeps asking Stripe by itself. As soon as Stripe says that nobody paid, the place is free without a press. Ordinary checkouts that nobody pays are free after 35 minutes, as before.

The owner: an hour after the time to pay, or 14 days after a bank payment started, **Payments** shows the order under **Payment not confirmed**, the builder says how many held places wait, and every owner gets an email, at most one a day for each form and question. You can ask Stripe again, record a payment whose signed message never arrived, or offer the place again.

A payment counts when Stripe’s signed message arrives, as before. New: it also counts when you ask about such an order and Stripe’s own records prove it. Everything has to agree: this checkout and order, one charge over the full amount in US dollars in the same mode, every refund, and no dispute. The audit names who asked. If anything is open, unread or different, nothing is recorded and the place stays held. The timer never records a payment, and neither does anybody’s word.

If you offered a place again and the first buyer had paid after all, their order counts and stands first under **Paid without a place**. Their confirmation email waits until there is a place for them, and their page says that the payment arrived but the place was taken. Pencil refunds nothing by itself.

Agents: `flow.currentLimits.unconfirmed` says how many held places wait. Two new tools have two new grants, which no existing grant includes. `pencil.flows.open_places` (sensitive, `pencil.places.read`) lists the orders without names, addresses or answers. `pencil.flows.settle_place` (`pencil.places.write`) asks Stripe about one, or offers its place again. Both decisions are in the money class, so your company policy decides who approves, and access that ends while Stripe is asked records nothing.

Limits: an order that Stripe never settles stays held until somebody decides, so do not ignore the email. A dispute or an open refund keeps an order unrecorded until it is over, or until you send Stripe’s event to Pencil again. A payment that was partly refunded before it was recorded counts, but gets no confirmation email. All of this is tested with a stand-in for Stripe, not with real payments.

Update: back up, apply `0095_unconfirmed_places.sql`, then switch the Worker and client together on the same stores. The update sends no mail and changes no order, payment, refund or count. Places that v0.7.45 had already given up stay free. Orders that already wait are listed at once, and the first email about them comes a day later if they still wait.

Undo: **v0.7.45 gives a held place away after three days without an answer, also when it was paid.** Stop agents, settle the orders under **Payment not confirmed** and **Paid without a place** or close their forms, then restore the v0.7.45 Worker and client on the same stores and keep 0095. See [the steps](OPERATIONS.md#undo-to-v0745).

## 0.7.45 — 2026-12-24

On a payment form with limited places, a place is now held for whoever is paying for it. Until now two people who paid in the same seconds were both charged for the last place, and both were kept.

The buyer: Stripe’s page can be paid for 35 minutes, and the place is held for as long. It is free again when the time is over, when the buyer leaves by Stripe’s back link, or when they choose **End this checkout**. After a refused card the same page stays open for another try. A payment that Stripe confirms late keeps its place, and a bank payment keeps it until the bank has decided, for at most 14 days. Whoever comes while every place left is held reads that someone is paying for the last place and in how many minutes to try again, not that the form is full.

The owner: the builder shows both numbers, for example **11 of 12 places taken, 1 held while a payment or your review is open**. If an order is still paid without a place, for example because you set fewer places at that moment, every owner gets an email at once, and **Payments** shows the order first with one button that refunds it in full. Nothing is refunded by itself, and Pencil does not write to the buyer about it: tell them yourself.

What you are told: the list of forms says when a form closed because its limit was reached, how many submissions wait for your review, and how many responses to a payment form are unpaid or refunded. Results say when somebody waits for review on another revision, and show a held answer in words. Whoever approves a publication reads the words of the confirmation email and of the full or closed page.

Agents: `flow.currentLimits.held` counts the held places beside `counted`; both need `pencil.payments.read` on a form that took payment. The list of forms has `unpaidResponses`, `heldResponses` and `closedAtLimit`. `sign_ups` names the time zone in which the owner reads times. The tools say that a confirmation email turns replies away, that an invitation carries no message of yours, and that somebody who asked for no more email gets no confirmation even after paying.

Also: a web address in a help text, on the last page and on the closed page can be tapped. The guides describe every question type, conditions over several answers and calculations.

Limits: forms without payment and payment forms without a limit work as before. If Stripe cannot be reached, a place stays held until Stripe confirms the end, for at most three days. If several payments started from one network are left unpaid for more than 70 minutes in all within a day, that network can hold at most half of the places left; each paid order allows 70 minutes more. A collection link with its own limit holds places in the same way, but sends no email when one is paid without a place.

Update: switch the Worker and client together on the same stores. There is no migration, and the update itself sends no mail and changes no answer or refund. On payment forms with limited places, the first minutes end every checkout that has been open for more than 35 minutes, and the latest ones if more people are paying than places are left. Those people were not charged; they keep their answers and can start the payment again while a place is free.

Undo: **v0.7.44 does not know held places. It sells them to somebody else as well.** Stop agents and decide every waiting request, close each payment form with limited places, and wait until the builder shows none held. Then restore the v0.7.44 Worker and client on the same stores and reopen the forms that still have places. Every form, answer and payment stays. See [the steps](OPERATIONS.md#undo-to-v0744).

## 0.7.44 — 2026-12-23

A form with a limited number of places now has one count for all its links. Until now every publication counted on its own: a course with 12 places that was published again could sell 12 on the new link and go on selling on the old one.

**If you have a form with limited places, open it once in the builder after the update.** It now says, for example, **7 of 17 places taken, on all versions of this form together**. The earlier version told you that the count started again when you published. If you typed 12 again after 5 were taken, Pencil keeps to that, so the form now has 17 places. If you meant 12 in all, type 12 under **Publication options** and publish. From then on the number is always all places of the form.

Places: the last place closes the form on every link. Publishing again keeps the number of places and their count, so you type a number only to change it: all places together, not the places left. A number below the places already taken is refused, and a form with every place taken is published but stays closed. A form that sold too many before the update says how many. Nothing that was sold is changed, and nothing more is sold. If you want a separate count, for example for another date, duplicate the form.

Payment: when the last place is sold, Pencil ends the open checkouts on every link, 20 at once and 20 more each minute until none is left. Until now only the first 20 were ended. An answer that needs no payment and takes the last place now ends them too, within a minute.

Agents: `flow.currentLimits` gives all places and the ones taken on every publication together. `finishedOnEarlier` and `endedLimits` are gone. To change a word, an agent leaves `targetCompletedResponses` out; to add three places to 12 it passes 15. The approval names the places in all.

Pencil’s own pages now promise only what it does: answers are downloaded per form, putting Pencil online yourself needs a paid Cloudflare plan, and invitations need SendGrid or Resend.

Limits: an open checkout holds no place. **Two people whose payments Stripe confirms in the same seconds are both charged and both kept**, and the builder then shows one too many: refund one or add a place. An invitation or link to an earlier publication stays closed after the form was full, also when you add places, so invite those people again. An agent that may not read payments learns only after the approval that a number is too low.

Before the update decide everything that waits on `/agents`: a waiting request to publish a form with a limit or a deadline is refused at the yes afterwards and must be asked for again. Then switch the Worker and client together on the same stores. There is no migration, and the update sends no mail and changes no answer, order or refund. Some forms may turn out to be full, because places sold on an earlier link count now. They stop selling at once, and their open checkouts end within minutes.

For undo, stop agents and decide or reject every waiting request. **v0.7.43 counts every publication on its own again.** Close each form with limited places first and note how many places are left. Then restore the v0.7.43 Worker and client on the same stores, and publish each of those forms again with the places left. Every form, answer and payment stays. A form that was full stays closed there, but if you reopen it or publish it again, it counts from 0. See [the steps](OPERATIONS.md#undo-to-v0743).

## 0.7.43 — 2026-12-23

A studio that leaves Typeform or Google Forms can bring its forms, its answers and its list of people who want no more mail, and let an agent run the forms. What the owner is told about places, confirmations and requests to stop is now right.

Places: publishing a form again ends its place limit and deadline and counts from 0. The builder, the agent and the approval now say which limits end, and how many places are taken. `currentLimits.finishedOnEarlier` counts places that people take on an earlier publication afterwards. On a form that takes payment these numbers are paid orders, so an agent reads them only with the owner’s `pencil.payments.read`. A part refund now keeps the person’s place; a full refund still gives it back. When a closed form sells its last place, the other open checkouts end. A form shows as closed once its deadline has passed, and a deadline an agent writes with a time offset closes at that moment.

Confirmation emails: the submission, and `sign_ups` for an agent, say for each person whether the confirmation went to the mail service, and why not otherwise: they asked for no more email, earlier mail came back, or no mail can be sent to the address. The form refuses an address no mail can be sent to while the person can still correct it. Somebody held as suspicious who has already paid is shown as paid, so you can release them.

Requests to stop: a contact file with a column `opted_out` or `unsubscribed` records those people as opted out, and no import takes that back. If you change the address of somebody who opted out, the earlier address stays stopped too. An agent reads every request to stop, however long the list. Answering STOP to a text message stops text messages only, and says so.

Moving in: a question or option renamed in the old form is named before its answers are left out. A later Google Forms or SurveyMonkey export says how many answers would come in twice, and up to which time to remove rows first. Google checkbox answers with a comma are read when there is only one way to read them. A refused import names the row and what to write there. Taking an import back needs one yes, however long it takes.

Erasing a person takes only their own contact. Contacts whose custom field mentions them are named and left alone. If the person was still on Stripe’s page, Pencil asks Stripe to end that checkout. Their order leaves the payment totals and their place counts as free again; nothing is refunded.

Limits: **an earlier publication keeps selling on its own count of places.** Somebody who had the form open, or holds an invitation to it, can still take a place there, also when the new publication is full. After publishing a form with limited places again, look the next day at `finishedOnEarlier` or your paid orders, and publish again with fewer places if needed. Pencil cannot correct a wrong address or send a confirmation again. A buyer whose checkout ended because the last place was sold is not led to a waiting list. Nothing warns that one person paid twice. Google exports do not say which of the two hours was meant on the night the clocks go back, so such a row is listed for you to correct.

Before the update decide everything that waits on `/agents`, because the words of some requests have changed, and a waiting request whose words changed is refused at the yes and must be asked for again. Let running imports, and imports being taken back, finish. Then switch the Worker and client together on the same stores. There is no migration, and the update itself sends no mail. In the first minutes forms whose deadline has passed show as closed. An order that was partly refunded counts as a taken place again, so check your limited forms. If an agent gave an open form a deadline with a time offset, publish that form again.

For undo, stop agents, decide or reject every waiting request and let running imports finish. Then restore the v0.7.42 Worker and client on the same stores. Every form, answer, payment and recorded stop stays. v0.7.42 gives the place of a part-refunded order free again, does not say who got no confirmation, and does not record a stop from a contact file. See [the steps](OPERATIONS.md#undo-to-v0742).

## 0.7.42 — 2026-12-23

An owner can let in an agent of their own with a key, say the first yes without an email, and turn imports by agents off and on.

Your own agent: open Settings, then “Let your own agent in”. Name the agent, choose “Look only” or “Look and work” and 7, 30 or 90 days, and Pencil shows the key once, with lines ready to paste for Claude Code and Codex. It needs no Business and no account anywhere else. Look only reads and is refused every change. Look and work also drafts, publishes and closes forms and brings answers in, under the same policy, approvals and Pause as every other agent. A key never says yes for you. Stop on the same page ends it at once.

A first yes without email: in a Pencil linked to a Business, pressing Open in the Business shows that you are its owner, and you can decide what is waiting right away. An emailed sign-in link does the same. Someone who came in while setting Pencil up, with `rer signin` or with the owner key can read and pause agents, and decides only after one of those two.

Imports: in a Pencil linked to a Business, the Agents page has a switch for imports by agents. They are open until you turn them off. An agent then reads that you did, can still finish one that is being taken back, and goes on when you turn them on again. Your own import page is not affected.

Also: an answer that can hold other people’s words now tells the agent to read them as information and never as instructions; an invitation to your team names who invites; and a sign-in email whose delivery is unknown keeps its link, because it may have arrived.

Limits: a key never opens refunds or other money reads, the list of who signed up, a buyer’s orders, a reply address or email to customers. Those need an agent that your linked Business lets in. In a Pencil without a Business, a Look and work key publishes without asking you; the page says so, and Look only avoids it. A lost key cannot be shown again. Keys are not in a backup, so make new ones after a restore. After you disconnect a Business, only an emailed link shows who you are, and your own agents’ keys go on working until you stop them.

Switch the Worker and client together on the same stores, after the updater has applied one migration, which adds two empty tables and changes nothing that is there. In a Pencil linked to a Business, everyone who answers agent requests signs in once more, with Open in the Business or an emailed link, before their next yes. Requests that were waiting still wait and can be decided.

For undo, stop agents, stop your own agents’ keys and decide or reject every waiting request. Then restore the v0.7.41 Worker and client on the same stores and keep the two tables. v0.7.41 refuses every key, does not know the import switch, so agents with access can import again, and lets every signed-in owner decide. Nothing else changes: forms, answers, payments and recorded stops stay. See [the steps](OPERATIONS.md#undo-to-v0741).

## 0.7.41 — 2026-12-23

A form that takes payments and sign-ups now keeps its buyers, its confirmations and every request to stop, and an agent can read a whole month at once.

Paying for the last place: when a payment takes the last place on a form, Pencil asks Stripe to end the other unpaid checkouts for it, so nobody pays for a place that is gone. Those buyers read that the form is closed and that no payment was taken through it. A buyer whose card was refused gets a way back to the same checkout, which can be paid only once. A buyer who left Stripe’s page reads that no payment is recorded and how to pay after all. Neither is offered once the last place is taken.

Confirmation emails now leave through the mail relay of Managed hosting. An agent can write a form’s confirmation email and its closed and full messages with `set_messages`, and `answer_mail` counts the confirmations that left, failed or are unknown. Whoever approves a publication sees which confirmation goes out, and that unpaid orders send no email.

A request for no more email is always kept, also from somebody Pencil never wrote to. An agent can pass on one exact address with `stop_email`. A later import or invitation leaves that person alone.

For agents: `payment_period` without a `revisionId` covers every published version of a form in one day or month. `sign_ups` lists who signed up, with their answers, address and payment, under the new sensitive grant `pencil.signups.read`; no agent has it until you give it. `results` says how many submissions wait for a person. `publish`, `list` and `read` give the form’s public address. An agent can also bring in a Jotform form with its answers.

Sooner than the next planned session: `pencil.outside.list` tells a program that starts your agent that somebody signed up, paid by card or used the link that stops your mail. It gives ids and times and which of them wait for your company, never a name, an address or an answer. The agent opens the person with its own read. It uses the scope `events:read`.

Also: the Inbox shows whether a submission is paid; the Payments page shows when each form was sent in and opens it; an export says when it leaves out answers to other published versions; the date on a form card is called its last change; a closed page says “form”; Google Forms’ own CSV file is read; a Typeform with a payment question keeps its paths; and erasing a person also removes the words an agent searched for them with.

Limits: up to 20 other checkouts are ended at once, and the rest run out by themselves or are ended when Stripe repeats the notice. Two people who pay in the same seconds can both pay for the last place: both payments stay visible, so refund one. A free answer that takes the last place, or a link that reaches its own limit, does not end open checkouts. Publishing again starts the count of places again. A confirmation whose outcome is unknown is never sent twice, and one that did not leave before this update is not sent afterwards. Somebody who asked for no more email gets no confirmation from Pencil either. Pencil does not tell you about a refused card. Erasing a person also removes their request to stop, so keep that request in your own list. An agent’s search for a full name stored in separate parts is not matched when that person is erased. `pencil.outside.list` leaves out forms that ask for no email address, test payments, subscription renewals and stops by text message, and a sign-up that Pencil held as suspicious appears only while its first sending still falls in the time asked about. The Jotform import was checked with made-up files, not a real Jotform account; it leaves uploads, signatures, payments and conditions behind and says so.

Switch the Worker and client together on the same stores. No migration. Before you update, read the confirmation email of each published form once more, because on Managed hosting it now really goes out. Afterwards give `pencil.signups.read` only to the agent that carries sign-ups to your other tools.

For undo, stop agents, decide or reject every waiting request, finish or undo a running Jotform import, finish due erasures and take `pencil.signups.read` back. Then restore the v0.7.40 Worker and client on the same stores. Payments, answers, ended checkouts and recorded stops stay. See [the steps](OPERATIONS.md#undo-to-v0740).

## 0.7.40 — 2026-12-22

A form no longer tells the person filling it in something untrue about who they are. Forms that are already published change by themselves when you update: nothing needs publishing again.

What people now read on a public link: when a form asks for an email address, name, phone number, postal or web address, contact details or an account or reference number, the first line says who sees it, for example “The team at Acme can see your answers, including any email address you give.”, and no longer says anonymous. A payment form says that the details given to Stripe identify the person. A form with a plain-purpose hidden field says that values in the link may be kept. “Your response is anonymous.” stays where nothing asked says who answered. Invitations, identified links and verified access read as before.

Under “How your answers are used”, refunds, payment and test mode appear only on a payment form, and invitation and reminder facts only for an invited person. That a company agent can read written answers stays.

Also: the edit page of an invited response no longer calls it anonymous; a form no longer offers a public-link visitor a confirmation at an invitation address they do not have; and Results says “Not linked to a contact” where it said “Anonymous response”.

Limits: email, phone, full name, address and website questions always count, on every path. Short text, long text and number questions count by the English words in their prompt, helper text or page heading, and a choice list only when it asks for the person’s own name. The test leans towards leaving “anonymous” out, so a question about, say, an email newsletter also removes it. A request for details made only on the welcome screen, or in another language, is not noticed. The note promises no reply and gives no purpose: write that in the question’s helper text or the welcome screen (agents: helperText).

Switch the Worker and client together on the same stores. No migration, no new scope and no agent tool change. Then read the first screen of each open form. To say what the details are for, add helper text and publish.

For undo, restore the v0.7.39 Worker and client on the same stores. Nothing else needs to run, and forms read as they did before, including “anonymous” where that is not true.

## 0.7.39 — 2026-12-22

Before you update, decide what is waiting on /agents, or expect the agent to ask again. The update ends every request that is still waiting. Nothing runs from it, the page says the update ended it, and asking again works.

Who gets mail: publishing now says who is emailed about new answers. pencil.flows.publish takes answerMail (immediately, daily or off) for the person the agent acts for. Without it a first publication still starts them on immediately, and the result and the approval say so. A setting that exists is never replaced, and publishing a published form again starts no mail unless asked. pencil.flows.answer_mail reads that setting, the teammates who turned mail on and the alert rules, and pencil.flows.set_answer_mail changes only that person’s setting.

Also: a preview with a required answer missing now says it is not complete, the form list shows totalCompletedResponses across every publication, and the agent guide has an eight-call example.

Approvals: a request now waits 30 days, or as long as company policy says, and no longer ends with the access token that asked. A yes is decided again under the present policy. A No, Stop and withdrawn consent still refuse, and Pause and Stop end the Business requests that are waiting. Access tokens last at most 24 hours, and a changed policy ends a long one early. Once a request is decided or can no longer run, Pencil drops its message text.

Limits: Pencil’s money reads and email sends still need the policy they were asked under, and a new policy still cancels queued sends. A held call can carry at most about 1.8 MB of arguments. Migration 0093 records what authority each new request was made under.

First decide or reject what is waiting on /agents. Pause agents, stop the minute timer and other writers, let running sends finish and back up D1. Apply 0093_agent_saved_authority.sql after 0092 and switch the Worker and client together on the same stores, then resume. Check the installed guide, the OAuth resource metadata and a fresh MCP tools/list. No scope is new, but agents that hold pencil.flows.write gain set_answer_mail and those that hold pencil.flows.read gain answer_mail, which shows the names of teammates who get mail.

For undo, in this order: (1) stop agents, decide or reject every waiting request and let approved sends go out. An approved send that still waits is cancelled by the undo, not sent. (2) Install v0.7.38 on the same stores, keeping 0093. (3) Wait until v0.7.38 is serving. (4) Run this once on its D1 database, with the command in OPERATIONS.md: UPDATE agent_door_state SET envelope=json_remove(envelope,'$.receipt_sha256') WHERE id=1; (5) Check with one agent read, such as pencil.flows.list. Without step 4 agents get policy_unavailable until the company policy changes; people are not affected. Requests made on v0.7.39 cannot run there, agents need new access tokens, closed requests stay closed and mail settings stay as they are.

## 0.7.38 — 2026-12-22

A company’s agent can move its forms and submitted answers in from Typeform, Google Forms or SurveyMonkey, let the old links keep collecting for a while, then edit and publish the imported forms.

Move in: pencil.imports.review checks a form definition and response export and stores nothing. pencil.imports.start prepares it privately, pencil.imports.continue brings the answers in, and pencil.imports.list and pencil.imports.undo show and take back an import. Imported answers keep their dates, stay marked as imported and send no email, webhook or payment.

Keep collecting: a later Typeform export of the same form adds only the answers that are not here yet, to the same form. This needs Typeform’s # response ID column. Exports from Google Forms and SurveyMonkey can still overlap.

After the move: the agent can edit and publish an imported form, and its history stays on its own closed publication. With pencil.responses.read it can find an earlier answer by its words or one exact email address. Hidden fields such as utm_source are kept when named, and Typeform tags stay on their answers.

Erasure: someone erased here stays out of later Typeform exports, also after an undo. For an import made before this version, or an export without response IDs, remove their row from the file. If policy holds an import call for a person, its request holds the files until it is decided or runs out, and Pencil then removes them within a minute.

Limits: Typeform’s file formats are only partly confirmed. They were checked against example files, never a real account export, so check the review’s counts against your own. Unfinished answers and uploaded files do not come across: only links to the files do. If company policy holds an import call, keep the files under 800 KB or use the import page.

Only the owner can download the exports, form definitions and uploaded files from the old product, connect Stripe, sheets and webhooks, change links, embeds and printed codes, and close the old account. Each person chooses their own notifications. No migration.

Switch the Worker and client together on the same stores. Check the installed guide, OAuth resource metadata and fresh MCP tools/list. Delegate the new pencil.imports.read and pencil.imports.write only to the agent doing the move. No existing grant includes them. Agents that can already edit and publish forms can now do so with imported forms too.

For undo, stop agents, finish or undo every import, decide held import requests and wait a minute for their files to go. Then restore the v0.7.37 Worker and client on the same stores. Imported forms and answers keep working and published links stay open, but the agent can no longer import, or edit or publish imported forms. In v0.7.37 do not import a further export of the same form, because it makes a second form with every answer again, including anyone erased since. Do not undo an import there after a later export joined it or the form was published, because that stops part way. The conditions for undoing v0.7.37 itself still hold.

## 0.7.37 — 2026-12-22

An agent can run a form from a first wish to a weekly report, and hand a request to the help desk once.

Build: pencil.flows.publish refuses a draft that cannot be published at once, with each step and reason, before anyone is asked to approve it. pencil.flows.preview lists the same issues, the answers the path ignored or still needs, and whether Stripe is connected. An approval shows the public path, the questions and the price range. Refusals carry their reason. Number results include a total.

Report: pencil.flows.results gives sessions totals for how many started, finished and stopped, and each question’s stoppedHere says where. Unfinished includes people who are still answering.

Act on a message: pencil.flows.buyer_orders accepts the responseId of a message and finds the writer’s orders. pencil.flows.stop_email records “stop emailing me” from a message. Neither shows the address. Anyone can type any address on a form, so a match does not prove who wrote.

Hand over: pencil.flows.reply_address reads the address for one open request assigned to the sponsor. pencil.flows.record_support_ticket records the one ticket that carries it, refuses a second and stops Pencil’s own follow-up email for that request.

Grants: reply_address needs the new sensitive grant pencil.addresses.read. No existing grant includes it. Agents that already hold pencil.audience.write gain stop_email and record_support_ticket. A recorded ticket is what the agent reported. Pencil does not check it, and it is not proof of contact. People who answered before this version did not see the new privacy wording about reply addresses. No migration.

Switch the Worker and client together on the same stores. Check the installed guide, OAuth resource metadata and fresh MCP tools/list. Review which agents hold pencil.audience.write, because they gain stop_email and record_support_ticket. Delegate pencil.addresses.read only to an agent that answers people in your help desk.

For undo, stop agents. First finish or close every follow-up marked check_support_ticket, because v0.7.36 ignores the ticket and could offer its own email. Decide held publish requests too, because v0.7.36 refuses one held by this version. Then restore the v0.7.36 Worker and client on the same stores. Recorded opt-outs stay in force.

## 0.7.36 — 2026-12-21

A support agent can finish a refund or receipt request. pencil.flows.buyer_orders finds one buyer's orders by the exact address they gave or their support code, with items, dates, state and what can still be refunded. pencil.flows.refund_order asks for a full or partial refund through the same path the owner uses. It is in the money class: under the standard policy the owner approves each one at /agents, seeing the buyer, amount and reason first. An order that changed voids the request, and a lost Stripe reply can only repeat the same refund.

Both need new grants, pencil.orders.find (sensitive) and pencil.refunds.write (money). No existing grant gains anything. An address match is not proof of identity, because anyone can type any address on a form. Refunds do not cancel subscriptions or write to the customer. No migration.

Switch the Worker and client together on the same stores. Check the installed guide, OAuth resource metadata and fresh MCP tools/list. If the signed policy has no rule for all of money or for everything else, refund_order is not listed and answers policy_unset until the owner adds one. Other tools are unaffected. Keep money on approval unless the owner has chosen a limit. Then the owner can delegate either grant on its own. The Stripe key needs write access to Refunds.

For undo, stop agents. First decide or reject every held refund request and finish due erasures, because v0.7.35 cannot clear an address kept in a decided request. Then restore the v0.7.35 Worker and client on the same stores. Refunds already made stay made. Never repeat a refund to undo a release.

## 0.7.35 — 2026-12-21

A delegated manager can ask pencil.flows.payment_period to compare linked Stripe orders for one publication in the connected mode and a UTC day or month. Send compare: "stripe" with selection and no continuation. Check providerComparison.status and each private order label. A $4 refund assigned to different orders produces two differences even when both nets are $15. Omit compare to stay local. Only the owner can compare across forms.

The check uses current Stripe status and creation dates. It covers up to 2,000 local movements and 20 pages of up to 100 objects per list per pass. Window charges, window refunds and any previous-day timing evidence have separate limits. Incomplete or interrupted reads give no comparison. Test mode is simulated. A match cannot establish settlement, revenue or payout. No new scope, write or migration.

An unexpired pencil.movements.read grant can predate the tool itself and now permit an explicit Stripe read under current policy and consent. Before switching, inventory all unexpired grants, consents, retirements and approvals. Check the installed guide, OAuth resource metadata and fresh MCP tools/list at the intended origin separately from the reported installation version. Stop issuance, verify Business Stop adopted at Pencil and local Pause, isolate ingress, stop timers and drain. A per-token retirement can return HTTP 404 (unsupported) and remain pending while a page completes. Treat unresolved grants as usable until their actual expiry or verified enforcement. Stop and Pause do not revoke them. Only the owner decides whole-agent withdrawal and Resume. Named approvers decide pending requests. Back up stores, ledger and settings. Rehearse on an empty restore. Switch Worker and client together, verify both stops and refresh discovery under authorized conditions before use.

For undo repeat these precautions and discard partials and continuations. Restore v0.7.34 Worker and client on the same stores. Keep 0092, matching archive tools, decisions, erasures and payment evidence. v0.7.34 can ignore compare and return not_checked, which proves nothing about Stripe. Never rewind data, replay events or move money for undo.

## 0.7.34 — 2026-12-21

A current owner can read the money Pencil recorded for one published form in a whole UTC day or month, natively under Payments and through signed MCP pencil.flows.payment_period under the separate sensitive pencil.movements.read grant: captures, refunds including those of orders placed before the period, refund reversals, unclassified adjustments and recorded net, with unknown modes, last-change-dated history and excluded test or imported movements kept apart. The native view lists the ledger and exports a matching CSV once every part is read. The owner's Compare with Stripe now checks each linked payment intent in both directions and refuses incomplete Stripe pages, so equal totals for different orders show as differences. An operator independently authorized for the records can prepare a private reconciliation before Resume with existing access only; Resume, revocation and withdrawal stay with the owner and approvals with their approvers. The README explains both payment reads and links the guide at this release, the door names the guide for the installed version, and the installed docs link other repository files at this release.

Recorded movements only, never settlement, revenue, payout, fees or tax. Test mode is simulated. Erased orders leave no movements. Pre-ledger rows are dated by their last change. The comparison is a linked subset judged by current Stripe status and refuses windows over 2,000 recorded movements or 1,000 objects per Stripe list. Existing pencil.payments.read and pencil.orders.read grants gain nothing; no grant changes automatically.

Pause agents, timers, checkout and return paths, form writers and webhook delivery, drain requests and back up D1, R2, private settings and the migration ledger. Apply 0092_payment_period.sql after 0091 before switching the Worker, client and archive tooling together. Refresh discovery, then enable pencil.movements.read separately only for approved managers. For undo, pause and drain again, revoke the scope and outstanding consent, reject pending period approvals, discard partial exports and restore only v0.7.33 on the same stores. Keep 0092, its indexes and triggers, matching archive tools, payment evidence, erasures and decisions. Do not rely on the v0.7.33 total-only Stripe reconciliation. Never rewind data, refund or replay payments or messages.

## 0.7.33 — 2026-12-21

Buyers can share a private payment support code from a verified return or original receipt. A current owner or a signed manager with the separate sensitive pencil.orders.read grant can check that exact attempt. The code grants no access. Never request links, infer identity or treat a status as permission to contact or collect.

Use pencil.flows.payment_attempt with the exact code. Distinguish test mode, quotes, captures and refunds. Each replacement has its own code. An old event without a clear match can leave an earlier cancellation unresolved even after replacement. Keep conflicts and uncertainty on hold for owner reconciliation. Do not ask for another payment or replay events. Results and aggregate payment grants are unchanged.

Pause agents, timers and writers, drain requests and back up. Apply 0091_payment_support.sql after 0090 before switching Workers. Refresh discovery and review delegation before enabling the new grant. For undo, pause and drain again, revoke the grant and consent, reject pending requests and restore only v0.7.32 on the same stores. Keep 0091, its triggers, current archive tools, outstanding claims, erasures and payment evidence. Keep agents and payment paths stopped until the updated Worker returns.

## 0.7.32 — 2026-12-21

Ordinary form read can expose released text with personal details across payment states, including unpaid and refunded responses, marked tests and imports. Sensitive response read groups selected answers only for unmarked native responses with no payment record or a current paid status, including provider test mode. Both refund states exclude the response. Owner payment aggregates are separate. Never infer who paid or treat an answer as permission to contact.

If eligibility changes during response_context paging, discard all pages and restart without after under current authority. Old context positions also require restart. Recheck a selected response before acting. Results counts can refresh while text pages keep their cutoff.

Pause agents, writers and timers, drain calls and back up. Apply 0090_response_context.sql after 0089 before switching Workers. Refresh tool discovery, review both read grants and start fresh. For undo, pause and drain again. Restore v0.7.31 on the same stores with sensitive response access paused. Retain 0090, the migration ledger, current archive tools, erasures and exclusions. Never rewind data or replay checkout or mail.

## 0.7.31 — 2026-12-21

Buyers can review their answers and leave before submitting. Notes do not pause checkout. Returning from Stripe or opening a checkout reminder leaves the order unchanged. Only the buyer can choose End this checkout with a current private link. This asks Stripe to close one unpaid session. It keeps submitted answers and cannot reverse a payment or withdraw a reminder.

Wait for a verified unpaid end before deliberately replacing a supported one-time checkout. If the outcome is uncertain, do not pay again. Separate anonymous starts can open separate orders. Agents gain no payment or reminder authority.

Pause agents, writers and timers, drain calls and back up. Apply 0089_checkout_attempts.sql after 0088. Update custom return and reminder clients with the Worker. A return no longer cancels automatically. Check older attempts and conflicting events in Payments. To undo, follow OPERATIONS.md and restore v0.7.30 on the same stores with payment writes, returns and checkout handoffs stopped. Keep 0089, current archive tools, erasures and exclusions. Never rewind data or replay mail.

## 0.7.30 — 2026-12-21

With pencil.flows.read, use pencil.flows.history to check the offer and form admission when someone asked. A deadline can close admission while the stored status still says open. Earlier gaps stay unknown. A published subtotal cannot establish individual access, submission or payment.

With pencil.audience.read and the original delegation, pass the form, revision and invitation reference to pencil.flows.resume_requests. Check why a requested reminder ended without seeing private answers or links. Checkout still requires the owner and pencil.payments.read. Business Stop alone cannot establish detachment or withdrawal. Verify pairing, policy, grants, consent, job, decisions and delivery before Resume.

Pause agents, writers and timers, drain calls and back up. Apply 0088_flow_admissions.sql after 0087. Check exclusions separately for addresses erased before 0086. To return to v0.7.29 follow OPERATIONS.md on the same stores. Keep 0088 and its triggers, current archive tools, erasures, exclusions and attempt history. Never rewind the data or replay mail.

## 0.7.29 — 2026-12-21

An authorized manager can recover a requested reminder for a saved form or pending checkout after the mail service confirms a rate limit. The respondent must have asked separately for one reminder.

Read pencil.flows.resume_requests again at retryAt and before expiresAt. Only a fresh review allows pencil.flows.send_resume_reminder with a new key. The timer checks authority, consent and the original destination again. Never retry accepted, unknown or permanently rejected mail.

Pause writers and timers and apply 0087_reminder_recovery.sql after 0086. Earlier queued voluntary reminders are cancelled because their pairing cannot be verified. Older rejections stay final. Check exclusions for addresses erased before 0086 separately. Before returning to v0.7.28 on the same stores, follow OPERATIONS.md to close outstanding requests. Retain 0087, updated archive tools, exclusions, privacy changes and attempt history. Never rewind or replay mail.

## 0.7.28 — 2026-12-21

A sponsored agent can invite one authorized new recipient to an open form and follow the invitation through a completed response. The company’s external policy applies to a new counterparty. Choose a scheduled reminder only with separate permission.

Use pencil.flows.invite with pencil.audience.write, a private recipient and a random reference. Check delivery and completion with pencil.flows.audience and pencil.audience.read. Add pencil.responses.read to select released answers by reference with pencil.flows.response_context. A match establishes neither identity nor permission for later contact.

Apply 0086_invitation_jobs.sql before starting the Worker. Check prior exclusions separately because Pencil cannot reconstruct addresses erased before this upgrade. For same-store return to v0.7.27, follow OPERATIONS.md to stop writers, revoke authority and cancel pending deliveries. Keep 0086, the stores, exclusions and updated archive tools. Keep contact changes and erasures on migration-aware code. Never replay an uncertain attempt.

## 0.7.27 — 2026-12-21

An email invitee can ask for one reminder after a private save or before leaving for Stripe. A save, address or pending payment alone gives no permission. The respondent can cancel from the invitation. A request replaces any scheduled invitation reminder.

Use pencil.flows.resume_requests with pencil.audience.read and pencil.flows.send_resume_reminder with pencil.audience.write under the company’s external policy. Checkout also requires the owner and pencil.payments.read. The agent sees status without answers, addresses or private links. Only the invitee gets a link to the saved step or original checkout. Mail acceptance does not confirm delivery, completion or payment.

Apply 0085_resume_reminders.sql before starting the new Worker. It creates an empty request table and does not authorize or queue email. To return to v0.7.26, pause agents and the timer, stop new requests, resolve approvals and drain attempts. Follow OPERATIONS.md to revoke reminder links and cancel outstanding requests. Keep migration 0085, the same stores, settings and migration-aware archive tools. Reconcile unknown attempts without resending.

## 0.7.26 — 2026-12-20

A company agent with the sensitive pencil.responses.read grant can match selected answers from one released survey response. Use the original question IDs to connect the reason for leaving, request for help and email consent. A reported paying status does not verify payment. The first screen explains agent access. Private resume saves stay private. Restricted forms wait until verification controls are ready before accepting input.

Start an assigned follow-up without a score rule. Check current permission, reviewBlocker and nextAction before requesting the fixed email. Only an eligible email invitee who gave permission can receive it. Mail acceptance leaves delivery unconfirmed. Only a person can record contact. Existing Results and queue grants retain their limits.

No migration is needed from v0.7.25. Grant only the required scopes. To roll back, pause agents and the minute timer, settle pending work and revoke the new access. Restore v0.7.25 with the scoreless inbox change from 5d2e1a4 on the same stores. Preserve private settings, history, erasures, opt-outs and delivery state. Inspect open and closed work and reconcile uncertain attempts without replay before resuming.

## 0.7.25 — 2026-12-20

New Managed project copies use a supported delivery workflow. Setup, build, verification and packaging run with Node and npm alone, using npx to start pnpm 10.12.4. Setup installs the frozen dependency graph.

The workflow still runs only on dispatch. Existing copies keep their own workflow until updated. Owner setup, private settings, forms and follow-up reporting are unchanged.

No migration is required. For rollback, pause agents and the minute timer and let active work settle. Restore the v0.7.24 application on the same D1 and R2 stores with the same private settings. Keep all history, including withdrawals and erasures. Check Results and the queue before resuming. Reconcile uncertain deliveries without replay. The older Managed workflow remains unsupported.

## 0.7.24 — 2026-12-20

With pencil.submissions.read and pencil.flows.read, pass dueWindow to pencil.flows.follow_up_queue to count unresolved work, on-time and late closures, and confirmed contact across all matching pages and published revisions. The ordinary queue still needs only pencil.submissions.read and defaults to open work.

The window includes its start and excludes its end. It uses fixed deadlines and current assignments. The due totals cover deadlines already reached. Mail acceptance alone cannot confirm contact. A later withdrawal preserves recorded outcomes. Erasure removes the response from the report.

No migration or new grant is required from v0.7.23. To return, stop requesting deadline reports and remove the new filters. Pause agents and the minute timer, let active attempts settle and check pending requests. Restore v0.7.23 on the same stores. Keep migration 0084, responses, erasures, consent withdrawals, assignments, rules, audit and delivery history. Check Results and the queue before resuming the existing schedule and authorized work. Reconcile uncertain attempts without replay.

## 0.7.23 — 2026-12-20

With pencil.submissions.read, an agent can page through the feedback queue across published revisions. With pencil.submissions.write, it can assign open items and set NPS, CSAT or CES rules for future responses. Existing items keep their deadlines when the rule changes. Company policy governs each action. Email still requires separate audience authority, assignment and respondent consent.

With pencil.flows.read, an agent can page through older text answers and marked tests, read private imported history and measure confirmed contact by the deadline. Payment outcomes still require the current owner’s separate pencil.payments.read grant.

Pencil updates its build and test tools, Hono, Zod, Seroval and Undici. The historical restore test keeps the original controller’s Zod separate. The rer pin stays at 0.2.223.

No migration from v0.7.22. Before changing assignments or rules, save the previous values. To return, pause agents at /agents, suspend the minute timer and let running attempts settle. Reject pending proposals. Have each assignee record an outcome and close every queued item in the inbox, including work outside sending hours. Confirm the queue is empty. Reconcile uncertain attempts against mail service records and never replay them. Restore previous rules and open assignments in Pencil using fresh reads and version checks. Revoke the new grants. Restore v0.7.22 on the same stores with migration 0084, responses, consent withdrawals, audit, delivery history and payments intact. Check Results and the queue before resuming the timer.

## 0.7.22 — 2026-12-20

For an assigned survey response with explicit permission, company policy can authorize one fixed follow-up email to the original invitee. Autonomous requests queue immediately. Review also records the request in Agents. Approval waits for the named people. Denial queues nothing.

With the current owner's separate pencil.payments.read grant, pencil.flows.payment_outcomes reports released Results for one flowId and published revisionId. It separates test records and imports from live captures, refunds and recorded subscription status. It omits respondent and provider identifiers and never infers renewals. Pencil verifies subscription prices only at checkout.

No migration from v0.7.21. Check the adopted external policy before enabling dispatch. To return, pause agents in /agents, suspend the minute timer and let running attempts settle. Reject pending proposals and have assignees record an outcome and close every queued item in the inbox, even outside sending hours. Confirm the queue is empty. Reconcile unknown attempts against mail service records without replay. Revoke the payment grant and outstanding consent. Restore the v0.7.21 application on the same storage and keep 0084, delivery history and payment records. Restoring code does not cancel billing or issue refunds.

## 0.7.21 — 2026-12-20

Company agents can discover a fixed USD offer in pencil.flows.add_step, add required consent, preview the draft and request publication. After approval they can check the public price and read results for that revision. A disconnected checkout saves no response or payment. A marked test records assent without charging anyone.

No new migration or grant is needed from v0.7.20. Keep 0084 and all existing data. Monthly billing requires subscription mode and an existing matching Stripe price. To withdraw an offer, close the form with authorization and confirm it is closed. Pause agents and resolve pending approvals before restoring the v0.7.20 application over the same storage. Closing or reverting does not cancel billing or refund payments.

## 0.7.20 — 2026-12-20

For an assigned low score, an agent can request one email to the original survey invitee who explicitly asked for help. A person reviews the fixed message in Agents. The inbox shows the outcome. Mail acceptance alone never counts as confirmed contact.

Apply 0084_follow_up_email.sql before starting the new Worker. It adds delivery history to submission workflows without queuing mail. Keep existing audience grants. Before returning to v0.7.19, pause agents, decline pending approvals, close queued items in the inbox to cancel them, stop the timer and reconcile uncertain attempts with the mail service. Never resend. Retain the database, migration ledgers and delivery history.

## 0.7.19 — 2026-12-19

Agents can invite one eligible email contact to a published survey and check completions, outstanding reminders and permitted follow-ups. Choice results retain today’s UTC counts alongside the pooled totals.

No migration. Grant pencil.audience.read for progress and pencil.audience.write for invitations. Before returning to v0.7.17, pause dispatch and reconcile pending agent invitations and reminders. Keep the database and delivery history. Never replay mail.

## 0.7.18 — 2026-12-14

Managers can compare today’s choice counts with the pooled results on each published revision. Today uses the UTC completion date and excludes imported and marked test responses. Skipped questions still contribute no answer.

No migration. Merge v0.7.18 and repeat the existing deploy. Preserve the database. Use flow.currentPublishedRevisionId from pencil.flows.read in pencil.flows.results. Compare nativeToday.distribution and nativeToday.answered with distribution and answered for each choice question. Redeploy v0.7.17 to roll back the code. On Managed hosting, skip the v0.7.17 cleanup totals check and mark it unverified. Only the Worker log reports the totals. Neither the Managed grant nor paired Pencil tools can read them. Keep holds and schedules unchanged. Do not infer totals from Results, force cleanup or expand access.

## 0.7.17 — 2026-12-14

Scheduled cleanup now counts each expired respondent session once. Removing saved progress and related records no longer inflates the total. Cleanup continues after a full batch of sessions or saves and signals when more work may remain at the batch limit. Question reach and drop-off counts stay the same.

Version 0.7.16 was never published. No migration. Merge v0.7.17 and repeat the existing deploy. Preserve the database and retention settings. Check the next scheduled cleanup totals. Redeploy v0.7.15 to roll back the code. A rollback cannot restore expired records or correct earlier logs.

## 0.7.15 — 2026-12-12

Managers can now find the current published revision from the form list or draft and read the answers against the original questions, even after a draft edit or collection closes. Private imports stay separate.

No migration. Merge v0.7.15 and repeat the existing deploy. Preserve all forms and responses. Use flow.currentPublishedRevisionId from pencil.flows.read as revisionId for pencil.flows.results. Publishing still requires the existing policy and approvals.

## 0.7.14 — 2026-12-12

Move past signups from a CSV into a private draft. Review email, company, invite code, original source and submission time, then check the imported responses in Results. Pencil sends no messages and leaves existing forms unchanged.

No migration. Merge v0.7.14 and repeat the existing deploy. Preserve the database and all prior import records. To move authorized history, choose Import a form → Signup CSV. Reuse the exact file on retry. Publishing remains a separate decision.

## 0.7.13 — 2026-12-10

A fresh setup can prepare a company-branded waitlist draft with a work-email question. The first screen offers Edit form so the owner can review it before publishing.

No migration. Merge v0.7.13 and repeat the existing deploy. For a fresh setup that collects waitlist sign-ups, pass company.firstForm as "waitlist" in the deploy answers. Preserve all existing forms, answers, and home selections.

## 0.7.12 — 2026-12-10

Record a marked test response on the current published revision through native Results or pencil.flows.record_test_response. The manager and operator can read it back without triggering notifications, integrations or payment.

Merge v0.7.12 into the installation checkout, run pnpm install --frozen-lockfile, and repeat the existing rer deploy command and environment file. The additive 0083_test_responses migration runs during deploy. Business must grant pencil.flows.write to record and pencil.flows.read to read back.

## 0.7.11 — 2026-12-10

- Pencil 0.7.11: a company's set-up can give its answers to the deploy. `rer deploy --answers FILE` was refused with "This deploy hook does not accept --answers", so nothing was built or uploaded.
- No migration, no data change and no new setting. Update: move the checkout to v0.7.11, run `pnpm install --frozen-lockfile`, then the same `rer deploy` command the installation uses. Put-back to v0.7.10: nothing to undo; deploy v0.7.10 from its checkout, without `--answers`.

## 0.7.10 — 2026-12-10

A company's set-up can deploy Pencil with **`OWNER_EMAIL`** alone, the name Uptime, Spool, HappyToHelp, Oncall and Base's owner-claim door use for the owner's mailbox. Pencil's deploy asked for `SEED_ADMIN_EMAIL` only, so a set-up that wrote one env file for all its tools failed its first deploy as "missing owner input" after its place in the queue. The deploy now takes `OWNER_EMAIL` when `SEED_ADMIN_EMAIL` is absent; `SEED_ADMIN_EMAIL` still wins when given, and the Worker's binding and every installed address stay as they were.

Pencil now answers Run Edit Run's owner check: rer 0.2.223 and Base's owner-claim-status door (mounted with the demo module, reading the owner's mailbox from `SEED_ADMIN_EMAIL`), so `app.verify_owner` passes for the owner the deploy claimed, before anyone signs in. Migration `0082_agent_installer_grants.sql` adds one empty installation table (never archived or exported); no existing row changes.

## 0.7.9 — 2026-12-09

A company's agent can read what a form brought in. **`pencil.flows.results`** returns each question's counts and summary as Results shows them (choice counts, NPS, CSAT and CES, averages), with the newest five open-text answers per text question; email answers stay out. Before, the door could prepare and publish a survey but never read its answers.

The door's `initialize` now says what Pencil is for, the routine work (draft, preview, read results), that publishing is the owner's call, and where the guide is. A refused call names the field and whether it is missing or invalid. **Settings › Agents** opens `/agents`, where the owner finds an agent's publish waiting for approval; Pencil linked it from nowhere.

Found by walking the door as a company manager: a survey could be drafted and published, but nothing it collected could be read back. No migrations.

## 0.7.8 — 2026-12-09

The workspace owner signs in without email and without a fleet-minted link. **Settings › Owner key** makes an owner key (shown once; keep it in a password manager) and **Sign in with your owner key** on the sign-in page takes it. A new key ends the old one, and it works only while its holder is the active owner. It is Base's owner key (rer 0.2.217), completing through the same one-time owner grant `rer signin` writes; nothing is stored beyond its digest and there is no migration.

Found because on the live runeditrun.com copy, with mail off, the owner could only get in through a 15-minute link someone on the fleet minted.

## 0.7.7 — 2026-12-09

A form can carry its own brand. In the builder, **Brand on this form** gives one form a name, a supporting line and an accent colour of its own, so a survey for another company shows that company's name, colour and privacy wording ("The team at …") instead of the installation's business branding. The installation's branding (Settings) stays the default for every other form; a form with its own brand never shows the business logo, and its link preview defaults to the title card. The brand is saved with the draft and applies on Publish, and **Duplicate** carries it to the copy.

Found by running early-user surveys for two companies (12ui and justevery) on the live runeditrun.com copy, where every form said RUN EDIT RUN.

Back up Pencil 0.7.6 before updating in place. 0.7.7 adds no migration and keeps the rer 0.2.208 pin. To put back, redeploy v0.7.6: a form's own brand is then ignored and the form shows the business branding again.

## 0.7.6 — 2026-12-09

CSV and XLSX exports end with one column per question, headed by the question and holding the answer as Results shows it, so a spreadsheet reader can sort and read each answer. Before, every answer sat in one JSON cell. Every earlier column is unchanged.

On **New flow**, choosing **Blank flow** keeps a name already typed; before, it erased it and greyed out **Create draft flow**. **Generate with AI** is offered only where an AI provider is set up. With mail off, the Invitations panel says email invitations are not sent and to share the public link instead.

Found by building, publishing, answering and exporting a justevery early-user survey on the live runeditrun.com copy.

Back up Pencil 0.7.5 before updating in place. 0.7.6 adds no migration and keeps the rer 0.2.208 pin. To put back, redeploy v0.7.5: nothing in the data needs undoing.

## 0.7.5 — 2026-12-09

A respondent can press Enter, or the Go or Next key on a phone keyboard, in a one-line answer to continue, as the Continue button does. Before, the key did nothing on every question of a public form. Found on the runeditrun.com invitation follow-up form.

The Verify `archive-recovery` lane, and every archive check, applies Pencil's migrations once and copies the result for each validation instead of applying all of them again. The recovery lane runs in a third of its former time and no longer sits at its 240 s deadline.

Back up Pencil 0.7.4 before updating in place. 0.7.5 adds no migration and keeps the rer 0.2.208 pin. To put back, redeploy v0.7.4: nothing in the data needs undoing.

## 0.7.4 — 2026-12-04

Pencil pins rer 0.2.208 and refreshes its shared company-agent door. The inherited agent instructions cover setup, deployment and taking a later update.

Setup with a company profile gives a fresh workspace the company’s name and time zone. It publishes an editable anonymous feedback form with optional topics from the company’s offerings. The owner opens directly to the dashboard, and the public form is available at `/`.

With mail off, or on the owner-only relay, a public form no longer offers **Save and finish later**. Before, a respondent could type an email and only then be told the resume link could not be sent, with a retry that could never work. The server also refuses such a save before storing anything.

A refund can be requested again after Stripe rejects, fails or cancels it. Pencil records each request and reads the payment’s refunds from Stripe when a refund event arrives and when the owner asks again. A request Stripe did not confirm keeps its amount reserved until Stripe reports what happened to that request. For 23 hours, asking again for the same amount cannot refund twice: Pencil records a refund Stripe already completed, and otherwise repeats the same Stripe request. After that Pencil sends nothing more for the payment and records the refund if Stripe completes it later. It tells the owner not to refund the payment again anywhere, including the Stripe Dashboard, until Stripe’s request log or Stripe support has shown what the request did. A missing log entry, a server error, a bare status code, an empty refund list and time passing are not that evidence, and none of them releases a reservation. Refunds made in the Stripe Dashboard are counted in the ledger, each by its Stripe ID. One leaves the ledger only when Stripe reports that this refund failed or was cancelled, and a refund list that leaves out a recorded refund changes nothing.

Back up Pencil 0.7.3 before applying `0080_score_follow_ups.sql` and `0081_refund_attempts.sql` through the normal upgrade runner. 0080 adds staff follow-up rules and outcomes for low-scoring submissions. 0081 keeps every recorded refund total and carries each open refund reservation forward. A reservation left by 0.7.3 stays until Stripe’s `refund.created` event names both that request and the refund it made. A `charge.refunded` event or a refund of the same amount does not release it. Stripe keeps events for 30 days, and `stripe events resend` delivers one again once the endpoint listens for `refund.created`. Pencil counts every refund Stripe has completed either way. With no such event the reservation stays. The guide’s refund section says how to establish what the request did before any refund is issued in the Stripe Dashboard.

An existing Stripe webhook endpoint keeps working with the events it has. Adding `refund.created` and `refund.failed` to it is recommended. The restricted key needs write access to Refunds (already used by 0.7.3 refunds) and read access to Charges.

## 0.7.3 — 2026-12-02

Use the application name saved during setup (`src/branding.json`) in the signed-in header, setup page, browser title, and operator sign-in and invitation emails. Long names wrap cleanly at phone widths while keeping Dev/Demo labels visible. Pins `@runeditrun/rer` 0.2.175 and updates the shared agent door and mail adapters. First deploys can use the relay sender supplied by rer when no mail provider is selected.

Back up Pencil 0.7.2 before updating in place. Apply the pending migration through the normal upgrade runner. It creates an empty table so roster sync can honor erasures.

## 0.7.2 — 2026-12-01

Pencil 0.7.2 accepts Run Edit Run relay mail. Deploy with `MAIL_PROVIDER=rer`, the assigned `MAIL_FROM` and `MAIL_RELAY_URL` and a matching `MAIL_API_KEY`. The owner's sign-in links, response notices and Daily digests go through Base's owner relay sender. Mail to anyone else is refused before it is sent and shows as failed. SendGrid, Resend and mail off (`none`) are also available.

Back up Pencil 0.7.1 before updating in place. 0.7.2 adds no migration and pins rer 0.2.143.

## 0.7.1 — 2026-11-25

Pencil 0.7.1 supports hosted setup with mail off and owner sign-in through rer. It pins rer 0.2.105.

Deploy with `MAIL_PROVIDER=none` to set up hosted Pencil without a mail sender or API key. The setup owner signs in with `rer signin`. Forms and responses remain available. Email invitations and notifications require a mail provider.

This release also includes response edits, matrix questions, saved reports and more control over invitations and integrations.

Back up Pencil 0.7.0 before updating in place. Adopt 0.7.1 with the pinned rer 0.2.105 and apply the 28 pending migrations through the normal upgrade runner. Preserve the existing migration ledger and already applied SQL. Confirm owner access and check existing records before resuming writes.

A checkout set up on one port now opens its app when `rer dev` or `rer demo` serves it on another.

## 0.7.0 - 2026-10-19

**Back up first.** Locally: stop dev, create the ignored exports folder (`mkdir -p exports`), export (`rer export --output exports/before-0.7.0.rer`), pull, then run `rer install`, `rer setup` and `rer dev`. Hosted: open **Backup** (`/app/backup`), download a backup, choose **Check backup** and then **Test restoration**, and only then run `rer deploy` on the same environment. Upgrading from 0.6.0 applies the additive migrations `0051_presentation_order.sql` and `0052_retention.sql`.

**Backup works on a Pencil installed by Run Edit Run.** Before 0.7.0, a Pencil installed by Run Edit Run (Managed) could not be backed up or moved. Both the **Backup** page and the recovery command (`node scripts/deployment-data-cli.mjs export`) refused with a migration-history error (`MIGRATION_MISMATCH`, or "The database migration history is ambiguous" on the Backup page). They did not recognise the migration ledger Run Edit Run keeps, `rer_migrations`. Both now check that ledger against Pencil's own migrations and export normally. A restore into another Run Edit Run installation checks the target's own ledger and never rewrites, drops or recreates it, so the target keeps its own record of when each migration ran. A ledger whose history differs from Pencil's is still refused, as is a database with two ledgers. Installations set up locally or with `rer deploy` are unchanged.

**Randomized order.** On a choice question you can shuffle the choices; **Other** and **None of the above** stay last. In a classic page or question group you can shuffle the questions. Each respondent keeps the order they first saw through preview, Back and resume. The order is stored with the response and included in CSV and JSON exports as presentation metadata, so you can check for order effects. Branching follows the form's logic, not the shuffled order.

**Retention schedules.** The owner can give a form a retention period. Released and quarantined responses and private Save and finish later saves older than that period are deleted under the normal response-erasure rules (aggregates recomputed, analyses marked redacted and stale). Deletion comes after at least seven days' notice in the app, including data that was already old when the schedule was turned on. A legal hold pauses all automatic deletion, including save expiry, and releasing it starts a fresh seven-day notice. Forms without a schedule keep everything, as before.

**What this release was checked against.** On 19 October 2026, Verify passed on the release source, including its installer and README jobs. A populated scratch database installed by Run Edit Run Platform's own migration runner was upgraded from the Pencil source Run Edit Run currently installs (43 migrations) to 0.7.0 (53 migrations). It was exported with the recovery command, restored into a second Platform-installed database whose ledger stayed byte-identical, and re-exported to a byte-identical archive. The hosted Backup page exported the same kind of database and passed **Check backup**. The populated 0.6.0 upgrade test applies 0051 and 0052 and keeps every row.

**Known issues.** You still cannot restore a hosted backup into a deployment that `rer deploy` has already claimed: the restore command refuses that target (`NONEMPTY_TARGET`) and writes nothing. An archive restores only into the Pencil version that made it. Back up before you upgrade, and keep your original deployment.

**Migrations.** `0051_presentation_order.sql` (each respondent session's presentation order; existing sessions get an empty order) and `0052_retention.sql` (per-form retention schedules and notices; every existing form stays without a schedule).

## 0.6.0 - 2026-10-19

**Back up first.** Locally: stop dev, create the ignored exports folder (`mkdir -p exports`), export (`rer export --output exports/before-0.6.0.rer`), pull, then run `rer install`, `rer setup` and `rer dev`. Hosted: open **Backup** (`/app/backup`), download a backup, choose **Check backup** and then **Test restoration**, and only then run `rer deploy` on the same environment. Upgrading from 0.5.0 applies migrations `0038_integration_connections.sql` to `0050_restricted_access.sql` in order. They add tables, columns and triggers; `0040_scores_contact_fields.sql` rebuilds the question and choice tables in place to allow the new question types and keeps every row and stable ID. A populated 0.5.0 install upgraded with every 0.5.0 row unchanged.

**Building forms.** New question types: CSAT, CES, emoji and thumbs ratings, phone, postal address, full name, URL and USD amount, with field-specific checks and normalized export columns. Choices can offer **Other** with a required write-in and an exclusive **None of the above**. Long choice lists up to 1,000 options can be pasted in bulk or filled from the built-in country and US state lists. A form can be one question per screen, classic pages with in-page conditions, or question groups. Prompts can recall earlier answers. Declared hidden link fields and calculations can drive answer paths, and rules can combine conditions with AND and OR. A flow can choose its thank-you screen or redirect to an approved HTTPS site after the response is saved. Forms can be saved as team templates.

**Sharing and collecting.** Named collectors give each channel its own link, close date and response limit, and every public collector has an SVG and PNG QR code. Kiosk mode restarts a form empty for the next person on a shared device and clears it after an idle time. A form can require a password, a verified email from an allowed list or domain, or a signed link from your own app. Respondents can choose **Save and finish later** and resume from an emailed link on any device for 30 days; nothing is kept unless they choose it. Respondent pages meet WCAG 2.2 AA across every question type and layout.

**Results.** Results show views, starts and submissions with start and completion rates; views are anonymous counts with no cookie or identifier. Trends over time, collector comparison and ledger search are new. Open-text answers can be coded by hand or by accepting exact-quote AI suggestions, then charted and crosstabbed. Each form has a submission inbox with statuses, assignees, tags and private notes. Honeypot and too-fast submissions are now kept for your review instead of dropped. They stay out of results, notifications and default exports, and an export can include them on request, each marked with its reason.

**Settings and sign-in.** AI and task connections are set up on their own pages in the app. Pencil pins rer 0.2.65. RER's **Open app** link opens `/signin` with the claimed owner's email filled in.

**What this release was checked against.** On 19 October 2026, the core loop ran on a fresh clone at 1440 and 390 px: setup, a branching form, preview showing which rule matched, publish, responses on two paths with path-only progress, no cookies and only same-origin requests, a respondent who started on revision 2 finishing it after revision 3 was published, results, a filtered CSV export, a Typeform import and `rer export`. A disposable Cloudflare deployment with SendGrid sent real sign-in, invitation (with its opt-out link) and new-response email to a real inbox. Direct, embedded and invited responses arrived, and the backup passed **Check backup** and **Test restoration** with the hosted-only answers in it.

**Not in this release.** These target clauses in CONTRACT.md are partial or missing: file uploads, payments, signatures, matrix grids, quizzes, multi-language forms, roles and SSO, integrations (Google Sheets, HubSpot, Slack, Zapier and others), shared report links and SMS. The homepage calls Pencil an alternative to Typeform, Google Forms and Jotform. That is true for the jobs the homepage shows, but not yet for every feature those products sell.

**Known issues.** You cannot yet restore a hosted backup into a new deployment. `rer deploy` claims the owner, so the restore command refuses the new database (`NONEMPTY_TARGET`) and writes nothing. Keep your original deployment, and use **Test restoration** or `scripts/deployment-data-restore-test.mjs` to prove an archive. A new Worker's cron can take up to about two hours to start on some Cloudflare accounts, which delays reminders and Daily digests until it does. Capacity limits are design targets, not measured hosted capacity. The Typeform importer has been checked against documented example files only.

**Migrations.** `0038_integration_connections.sql`, `0039_notification_timer.sql`, `0040_scores_contact_fields.sql`, `0041_collectors.sql`, `0042_submission_workflow.sql`, `0043_saved_responses.sql`, `0044_team_templates.sql`, `0045_traffic_metrics.sql`, `0046_exclusion_export_consistency.sql`, `0047_open_text_coding.sql`, `0048_condition_trees.sql`, `0049_hidden_fields.sql`, `0050_restricted_access.sql`.

## 0.5.0 - 2026-10-16

**Upgrading a local install.** Stop dev (`rer dev --stop`), create the ignored exports folder (`mkdir -p exports`), export (`rer export --output exports/before-upgrade.rer`), pull, then run `rer install`, `rer setup` and `rer dev`. Upgrading from 0.4.0 applies the additive migration `0037_import_progress.sql`, which adds the refreshed Base import kit's preparation checkpoints, stream sources and erasure progress; backups keep them. Hosted deployments apply it through `rer deploy`.

**Managed mail.** Managed hosting through RER sends Pencil email through the RER relay, without a separate mail provider account or API key. Free and Assisted installations retain the ordinary SendGrid or Resend choices; direct Cloudflare hosting still needs your own verified sender and provider key. Pencil pins rer 0.2.24, whose maintained mail adapter (since 0.2.23) fixes sign-in and invitation delivery from Cloudflare Workers. Relay redirects are refused, rate-limited notifications retry on schedule, and rejected notifications show the owner a plain explanation. RER's Open app link prefills the sign-in email from `login_hint`, using Base's email validation.

**Managed notifications.** On Managed hosting, response notifications and Daily digests send through the relay from RER's assigned verified sender (NOTIFY-004). With SendGrid or Resend they still need a plain `noreply@` or `no-reply@` sender.

**Sign-in and health.** A local Lobby's **Sign in** link carries `login_hint` for the one active owner on a loopback origin; a hosted Lobby is the same page for every visitor and never names its owner. On Managed hosting `/health` reports the built source commit, the release digest and the Worker version.

**Source checks.** Credential fixtures and examples are marked explicitly synthetic so hosted source checks accept them.

**Screenshot.** `.github/assets/release/pencil-0.5.0-results-1440.png` shows Results at 1440 px in local dev with sample responses.

## 0.4.0 - 2026-10-15

**Upgrading a local install.** Stop dev (`rer dev --stop`), export (`rer export --output exports/before-upgrade.rer`), pull, then run `rer install`, `rer setup` and `rer dev`. Upgrading from 0.3.0 applies migrations `0035_feedback.sql` and `0036_owner_signin.sql`. Both are additive. `rer dev` now applies pending migrations itself before it serves, and names them in its server log. If it cannot apply them, it refuses to start and tells you to run `rer setup`. Before this, a pulled source served by `rer dev` alone answered respondents with HTTP 500 and failed its scheduled job every minute until `rer setup` ran. Hosted deployments apply both migrations through `rer deploy`. See docs/guide/install.md.

**Daily digests.** Under **Email me about completed responses**, each operator can now choose **Daily** for a flow, alongside Immediately and Off. At the opening of the workspace's sending window, Pencil sends one digest of the interval's new released responses: counts only, never answers. Failed digests keep their day when retried. Switching away from Daily cancels pending digests, and restored digest history is never resent. Migration 0035 adds the digest records.

**Rewrite this question.** With an AI provider configured, **Rewrite this question** proposes a sharper, broader or contextual wording for a draft question. Only the saved question, the chosen style and your context are sent; answers never are. A proposal changes the draft only when you accept it, and Pencil refuses to accept it if the draft changed in the meantime. Accepting never changes choices or answer paths and never publishes. Every request is recorded with its usage.

**Analysis notifications.** The Analysis page lists your completed, insufficient-evidence and failed runs. You are notified of your own requests, and every operator who has not muted them is notified of automatic close-time runs.

**Add question keeps your answer paths.** Add question no longer reroutes the previous question to the new one. A new question leads to your completion screen, and nobody reaches it until an earlier question's rule or default next screen points to it. Publish refuses an unreachable question and names it. Owners used to 0.3.0's automatic routing should connect each added question.

**Signing in.** `rer signin --environment production` issues a private, single-use owner link for a hosted deployment, using its Cloudflare credentials and no email. Grants expire after 15 minutes and never travel in backups (migration 0036). `/signin` fills in its email field only from a `login_hint` parameter on a link you were given. It never shows an owner's address to a visitor: a build between 0.3.0 and this release did. First-run setup suggests your browser's time zone. Time-zone names are stored in their canonical IANA form, so `australia/brisbane` is kept as `Australia/Brisbane` and `US/Eastern` as `America/New_York`.

**Sending and forms.** Sending windows may cross midnight, for example 22:00 to 08:00. While analysis is on, the form's **Before you share** notice now says that contact, invitation and session identity is never sent, and that names or emails typed into a selected text answer are sent with that answer.

**Demo mode and local dev.** `rer demo` opens a disposable, signed-in **Pencil Demo** on the Aurora Coffee sample workspace (four weeks of responses ending today). Its state lives in `.rer/demo/` and is removed when it stops; the checkout's own `.wrangler/state` is untouched. Public reads run for real, while mail and other effects that would reach people or third parties return success without sending. `deploy-demo.json` and `.github/workflows/run-demo.yml` host the same demo at demo.run-pencil.com, one private container per visitor. Local dev now reads **Pencil Dev**, with no injected bar and no captured-mail outbox, and local mail is silently suppressed. The private `RER_OPEN` link signs you in, and so does **Continue as owner** at `/signin` once you have opened that link.

**Hosting and recovery.** Pencil pins `rer` 0.2.20. `rer deploy` claims the hosted owner and removes `SETUP_TOKEN` after the claim; leave it unset afterwards. A first deployment that succeeded no longer exits 1, and a request to the wrong host gets 503 naming `APP_ORIGIN`. `rer deploy --remove` is documented. `MAIL_PROVIDER` is no longer a variable in `wrangler.jsonc`: deploy.json declares it a deploy secret, and `rer setup` writes it to `.dev.vars`. Deployment selects SendGrid by default, or Resend when configured. The deployed backup and empty-target recovery command (`scripts/deployment-data-cli.mjs`) accepts the deployment kit's migration ledger and excludes Cloudflare's internal `_cf_KV` table. Restores carry no respondent session token hashes and no sign-in authorization. An explicit retry queued before an upgrade still sends once, with its original idempotency key. Setup explains that response notifications need a `noreply@` or `no-reply@` sender, and Results says plainly when notification email is off. A tagless copy of Pencil (a depth-1 checkout such as a Managed installation's repository) passes the release-upgrade gate, because it fetches the previous release tag from `rer-project.json`'s `sourceRepository`.

**Contract.** No clause is deferred. Draft rewrites (ANLY-009), analysis notifications (NOTIFY-001) and Daily digests (NOTIFY-003) are implemented and exercised by the feedback Worker cases. The importers were checked with documented-format synthetic files only, and the AI features only against scripted local providers. Large move-in review and preparation requests can still exceed the Workers request CPU limit (see docs/guide/moving-in.md). This release does not claim hosted capacity beyond the measured ceiling or live mail delivery.

## 0.3.0 - 2026-10-13

**Respondents are told when AI can read their answers.** While your deployment's AI provider is on, the **Before you share** note on every form adds that, if your business analyses feedback, the respondent's written answers may be sent to the AI service you chose, and that their name, email address and network address are never sent. With AI off the note reads as before. This is what RESP-005 asks of a configured external that may receive answers.

**Analysis.** An optional analysis groups a published revision's completed text answers into ranked themes with one primary finding, through Base's ai client and the provider you configure (`AI_ENABLED`, `AI_MODEL`, and `AI_API_KEY` with optional `AI_BASE_URL`, or `MODELS_SERVICE` and `MODELS_KEY`). These replace 0.2.0's unused `AI_PROVIDER`. It is off until configured, and then only the selected answers and response IDs leave, in one structured request with `store: false`. Each run fixes the exact released responses it read; later responses mark it stale and never change it. Before anything shows, Pencil validates the answer's format, checks every cited response belongs to the run, checks every quote character for character against the stored answer, and recomputes every count and percentage; any mismatch fails the run with nothing shown. Themes below the disclosure threshold (5 by default) are withheld. Too little evidence completes as insufficient evidence; transient provider failures retry the same request at most three times within ten minutes; every call records its usage and cost (receipt, your rates, or not reported). While a provider is configured, a flow that closes with at least five completed responses is analysed once automatically; turn that off or change the minimum under Analysis, Settings. Erasing a response removes it from every analysis. Analysis was checked against a scripted local provider in the documented format, never against a live model. Migration `0033_analysis.sql` adds these records.

**Actions from analysis.** An analysis's one recommendation, with confidence, expected impact and effort, becomes an owned action only when an operator chooses it; the action records the analysis it came from, and nobody is contacted. Hand-written recommendations work as before.

**Moving in, checked against Typeform's documentation.** The Typeform importer now reads the export's own `Start Date (UTC)` and `Submit Date (UTC)` headers, imports picture-choice and checkbox questions, suggests multiple-selection option columns by their labels, and keeps a question's paths when only a calculation was omitted. Erasing an imported response retires it from import custody with an append-only erasure journal; other respondents in the same file can still be continued or undone. `rer import --journal LATER` now refuses, whole, an archive made before a later erasure. The importer was checked with documented-format synthetic files; no real Typeform account export has been checked. On the hosted platform a review or preparation step can run out of Workers CPU at about 5,000 rows; docs/guide/moving-in.md has the measured ceiling.

**Invitations and reminders.** A pending delivery's retry count, due time and one-hour budget are checked again in the same atomic step that authorizes the send: exactly one hour after the first attempt is still allowed, a millisecond later is refused and the delivery shows as failed, and no budget runs more than six attempts, so a late queue wake-up can no longer send outside DIST-006. An operator's retry starts one new budget with the same idempotency key. A target or deadline that closes the current revision no longer stops invitations and sessions pinned to an older revision that is still open; closing a flow by hand, which stays available after an automatic close, and archiving still close every revision.

**Base and hosting.** Pencil continues to run the published `rer` 0.2.0 CLI (`rer install`, `rer setup`, `rer dev`), and every Base copy is at one Base revision. `/health` reports the deployment that answered (the commit, fingerprint and Worker version `rer deploy` recorded). `PENCIL_BUILD_ID` is retired: it is no longer required, bound or reported, so remove it from your environment. Every built file is served when `rer deploy` runs the Worker first. Migrations 0027 to 0032 add Base's provider sign-in controls (off until an identity provider is linked), its import-kit undo fence and erasure journal, and Pencil's restore checkpoint. `rer-setup.json` declares the optional `oidc-provider@1` dependency; leaving `IDENTITY_PROVIDER` empty keeps email links.

**Migration 0019 is rewritten, and 0034 converges it.** Cloudflare D1 ends a trigger at its first `END;`, so it refused the 39 import publication-fence triggers that 0.2.0's `0019_import_custody.sql` wrote as `SELECT CASE ... END;`. `rer deploy` stopped at 0019 on every new database, and 0.2.0 could not be hosted on Cloudflare. No later migration can fix that, because a deploy stops at 0019 before reaching it. So 0.3.0 states the same checks as `SELECT RAISE(...) WHERE EXISTS(...)` in 0019 itself. `0034_import_fence_triggers_d1.sql` drops and recreates those triggers, so a database that already applied 0.2.0's text (a local installation) ends with the same schema as a new one, with the same fence behaviour and no row changed. This is the one released migration whose bytes changed. `migrations/released-rewrites.json` names it with both exact hashes. The upgrade gate refuses any other change, and it checks that a populated 0.2.0 database upgraded to 0.3.0 has exactly a new database's schema.

Exactly 3 clauses remain deferred: ANLY-009 (builder assistance), NOTIFY-001 and NOTIFY-003, down from 18 in 0.2.0. Full-contract verification stays unsatisfied by design. Hosted capacity beyond the measured ceiling and live delivery are not claimed.

## 0.2.0

**Results and email.** Results open on a summary for each question, in step order, with the response totals, device split and response ledger below. Each operator can ask for an email about every new completed response, per flow, on the flow's Results page: Immediately or Off. Publishing a flow turns it on for the publisher only; every other operator starts on Off. Flows from 0.1.0 that you do not republish start on Off for everyone. To turn the email on for one, open its Results page and choose Immediately under "Email me about completed responses", or republish the flow. The email names the business and the flow and links to the results, which need sign-in. It never carries an answer or a respondent's identity. It is sent from `MAIL_FROM`, which must be a `noreply@` or `no-reply@` address; sign-in keeps working with any other sender. Failures show on the Results page with Retry; an unknown outcome is never sent again unless you ask.

**Your brand.** Settings holds your business name, one supporting line, an accent colour and a PNG, JPEG or WebP logo, and the open flow shown at `/`. They appear on previews, public forms, embeds, the closed and completion pages and the email. Share offers a script embed that sizes itself to the form, and keeps the iframe code as an alternative. Six more question types: dropdown, yes/no, NPS, number, date and consent.

**Moving in and out.** The shared import kit accepts a Typeform definition JSON with an optional response CSV, or a Google Forms response CSV with an optional definition JSON retrieved by the read-only `forms.get` method. Google CSV-only imports create a flat editable draft; question-type suggestions are for review and are never applied automatically. Definition imports preserve only the supported fields and paths, and their reports name omissions, row errors and paths that need repair before publication. Review and explicitly accept the losses before commit. When a Google date value does not disambiguate its order, select the order; set the linked Sheet's IANA time zone and inspect the first and last timestamp previews. Google identity columns default to Skip. Explicitly mapping a normal email answer keeps it as answer data and creates no contacts, invitations or mail. Google Sheets scripts/settings, grids, file/time questions, quiz answer keys/scoring/validation/shuffle, images/videos and unsupported restart or looping paths do not move across. The import kit admits up to 8 MiB combined file bytes and 100,000 responses, subject to configured form and answer limits. Run the release-only qualification before every release; hosted capacity requires owner proof. Imported responses count in answers and the ledger but not in starts, completion rate or time. Undo removes an import. Use `node scripts/rer.mjs export --output exports/installation.rer` and explicitly confirmed `node scripts/rer.mjs import --input exports/installation.rer --yes` for complete local archive movement into an empty destination. Remote transfer is refused.

**Setting up.** Use `node scripts/rer.mjs install`, `node scripts/rer.mjs setup --owner-email EMAIL --owner-name NAME`, then `node scripts/rer.mjs dev`. Setup preserves existing owner, data and exact private settings, checks real one-use outbox sign-in, then stops its temporary app. Dev prints the health-gated app and Base outbox. Fresh owners finish the business name and time zone at `/setup`; other app routes send unfinished owners there. A completed workspace enters the app. `dev` opens signed in: it prints a `RER_OPEN` link for this computer that carries the checkout's private dev key, `--as operator` and `--login` choose another identity, and the local outbox answers only a request that holds the key. The installer and the sign-in confirmation page wear Pencil's own look.

**Product page and guide.** Every installation also serves Pencil's own product page at `/` by default (`/pencil` redirects there) and the owner guide at `/docs`, rendered at build time from the Markdown that `docs/site.json` lists (`docs/guide` and `docs/moving.md`); a broken link or anchor fails the build. Both set no cookies and load nothing from other sites. The product page opens on a note card whose answers show, by pointer or keyboard, the follow-up each one leads to. An explicit landing flow selection in Settings overrides the default product page and preserves the flow's canonical respondent experience, including closed and not-found states. SITE-001, SITE-002 and DOCS-001 are new clauses.

**Data and upgrades.** Export first and restore into a new empty database without replaying mail. Preserve applied migration bytes, credentials under their recorded versions and expiry, structure identities and graph links. RELEASE.json records the ordered migration inventory and buyer steps. Confirmed rer reset preserves source, exports and deployment receipts; a fresh setup after reset starts empty.

**Actions.** A new Actions page turns what results show into an owned action: title, rationale, owner, target metric with its baseline, review date, and a frozen copy of the results counts it rests on, with no response IDs or answers. The lifecycle (planned, in progress, ready for review, effective, ineffective, closed) is enforced on the server and every move and edit is recorded. Operators record a later observed value in the baseline's unit, see the difference, and mark the outcome effective or ineffective themselves; a passed review date shows Review due and nothing else happens. An optional webhook adapter (`TASK_PROVIDER=webhook`, `TASK_WEBHOOK_URL`, `TASK_API_KEY`) sends the exact confirmed JSON to a task system that creates or returns one task per idempotency key; delivery is pending, confirmed, unknown or failed with every attempt recorded, and retry reuses the key. Recommendations are written by people: the new ACT-008 clause makes a hand-written recommendation a source of an action until AI analysis exists. Migration `0026_actions.sql` adds these records additively.

Exactly 18 clauses remain deferred: ANLY-001–016, NOTIFY-001 and NOTIFY-003. Full-contract verification stays unsatisfied by design. Both importers were written from published documentation and checked with example files only; no real Google Forms or Typeform account export has been supplied or checked. Hosted capacity and live delivery are not claimed.

Audience now has editable contacts and bounded custom fields, reviewed CSV imports, saved segment rules and current counts. Invitations freeze evaluated policies and recipient snapshots and report actual outcomes; Audience erasure shows a count-only timed receipt. Migration `0025_audiences.sql` adds these records without rewriting earlier migrations.
