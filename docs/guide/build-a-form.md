# Build a form

In Pencil a form is called a flow. A flow is a short run of screens that people move through one at a time. This page covers creating a flow, adding questions, choosing question types and checking your work in a preview. To send people down different routes, see [Answer paths](branching.md).

## Start a new flow

1. Sign in and open **Flows**. The page is titled **Your flows**.
2. Choose **New flow**. On a fresh install the form is already open under **Create your first flow**.
3. The first time, enter your **Business name**. Pencil asks for it once, because your name appears on every public form. You can change it later in **Settings**.
4. Compare templates with **Preview** where available. Choose a template by its name, or pick **Blank flow**.
5. Enter a **Flow name** (for example "Post-visit feedback") and a **Public link**. The public link is the last part of the form's web address, `/f/` followed by the link, written in lowercase letters, numbers and hyphens. When you type a name, Pencil suggests a link made from it. Picking a template fills in the template's name and a link that ends in eight random letters and numbers, such as `customer-feedback-25e5a2da`. Edit the link to something short and readable before you create the draft, because it is the address people see.
6. Choose **Create draft flow**. The builder opens.

### Templates

The gallery starts with three templates. Use **Search templates** or **Template category** to find more. Choose **Preview** beside a branching template to try it without replacing your selection, flow name or public link. Choosing the template's name selects it and fills in those fields. **Create draft flow** makes an editable draft.

For example, try **Prototype feedback** for a poster design.

1. Choose **Preview**, then **Needs attention** and **Continue**. You’ll see “What should we improve?” Try writing “Make the lettering larger.”
2. Choose **Back**, then **Positive** and **Continue**. Now you’ll see “What should we keep doing?” Switching paths clears the answer to the question you left behind.
3. Leave the optional follow-up blank or try an answer. **Preview ending** shows the message a visitor would see. **Start over** clears the trial.
4. Choose **Close preview** or press Escape to return to the same gallery results. Preview answers are never saved. After a reload, find the template again to start fresh.

The same number can lead to different questions. Try **4** in **Training satisfaction** for “What worked well for you?” and in **Booking effort** for “What made this difficult or disappointing?”

The three starter templates follow a fixed order.

| Template | What it asks |
|---|---|
| **Customer feedback** | "How was your visit?" (single choice: Great, Good, Could be better), then "What could we do better?" (long text). |
| **NPS** | "How likely are you to recommend us to a friend?" (a 0 to 10 scale), then "What is the main reason for your score?" (long text). |
| **Contact/lead** | "What is your name?", "What is your email address?" and "How can we help?". |

Each template ends with the completion screen "Thank you. Your response has been received."

## The builder

The builder has three parts side by side:

- **Steps** on the left lists every screen in order.
- The middle shows the **Current draft step** as a respondent will see it, using the same controls.
- The panel on the right holds the settings for the selected step.

A flow is made of three kinds of step:

- A **Welcome** screen. It is optional and can only come first. **Add welcome screen** appears until you have one.
- **Questions**. A flow needs at least one.
- **Completion** screens. A flow needs at least one, and you can have several. Each has its own wording, so different answer paths can end in different messages.

Use **Add question**, **Add completion screen** and **Add welcome screen** to add steps. A new question goes in just before your completion screen, and it leads on to that screen. Earlier questions keep their answer paths, so nobody reaches the new question until you connect it: set an earlier question's **Default next screen**, or one of its rules, to the new question. **Publish** refuses a question that no path reaches. To rearrange, select a step and use **Move up** or **Move down**. **Duplicate** copies a step, and **Delete** removes it.

Deleting a question from a draft never removes answers you have already collected. Those answers stay in your results, ledger and exports with the question that asked them.

## Edit a step

Select a step, then change it in the right-hand panel:

- **Prompt** is the question or message people read.
- **Extra wording**, then **Why ask this?**, adds a line of explanation under the prompt. It is a good place to say how you will use the answer.
- **Question type** sets what people can answer (see below).
- **Required response** makes the question mandatory. A required question only blocks people who actually reach it. If an answer sends someone around it, it is never asked and never counted as missing.
- **Default next screen** says where people go after this step when no answer path applies. Every step except a completion screen needs one before you can publish.

When you are done, choose **Save**. One **Save** stores everything on that step together: its wording, choices, settings and answer paths. If anything is invalid, nothing is saved. Once Pencil says **Saved.**, the edit is kept even if you reload.

While a step has unsaved changes you cannot switch steps, add or move steps, preview or publish. Save, or choose **Discard changes**.

If two operators edit the same flow, the first to save wins. The second sees **Another operator saved first. The latest draft has been reloaded.** and nothing is overwritten.

## Rewrite a question

With an [AI provider configured](analysis.md#turn-analysis-on), open **Rewrite this question** on a question step:

1. Save current edits first.
2. Choose **Sharper**, **Broader** or **Contextual**, and optionally enter **Context**.
3. Choose **Request rewrite**. The saved question, style and context go to your configured provider; respondent answers are not included. While agents are paused or stopped, [no rewrite or draft is made](analysis.md#when-agents-are-paused-or-stopped).
4. Compare **Source** with **Proposal**. Choose **Accept and save wording** to save only the proposed question wording to the current draft, or **Reject** to leave it alone.

Accepting does not change choices or answer paths and never publishes. If the draft changed while you reviewed the proposal, Pencil refuses to overwrite it; reload and request a new rewrite. An unavailable provider or failed request shows an error and leaves the saved question unchanged. **Retry rewrite** makes a new request.

## Question types

Pick the type that matches how people should answer. The types are:

| Type | People answer with | Settings |
|---|---|---|
| **Short text** | A line of text, up to 200 characters. | None. |
| **Long text** | A longer comment, up to 5,000 characters. | None. |
| **Email** | An email address. One that no mail can be sent to, such as `jo..x@example.com`, is refused while the person can still correct it. A misspelt one that looks right is not noticed. | None. |
| **Single choice** | One option from a list. | **Choices** |
| **Multiple choice** | Any number of options. | **Choices**, **Minimum selections**, **Maximum selections** |
| **Rating** | A number on a scale. | **Lowest rating** and **Highest rating**, anywhere from 0 to 10. |
| **Priority** | Every option, put in order of preference. | **Choices** |
| **Dropdown** | One option picked from a searchable list. | **Choices** |
| **Yes / No** | Yes or No. | None. |
| **NPS** | A whole number from 0 to 10. | **Zero label** and **Ten label**, the words at each end. |
| **Number** | A number. | **Minimum**, **Maximum**, **Decimal places**. |
| **Date** | A calendar date, with no time zone. | **Earliest date**, **Latest date**. |
| **Consent** | A tick box next to a statement you write. | **Consent statement** |
| **CSAT**, **Emoji rating** | A step from 1 to 5. | None. |
| **CES** | A step from 1 to 7. | None. |
| **Thumbs rating** | Thumbs up or thumbs down. | None. |
| **Full name** | A given name and a family name, in two fields. | None. |
| **Phone** | A US number with its area code, or a number from elsewhere that begins with + and the country code. A local number without the area code is refused. | None. |
| **Postal address** | Street, city, state, postal code and country, each in its own field. | None. |
| **URL** | A web address that begins with `http://` or `https://`. | None. |
| **USD amount** | An amount of money in US dollars. It charges nobody. | None. |
| **Matrix grid** | One or more choices for each row of a table. | The rows, the shared scale. |

Nobody starts with an answer picked. A **No**, a **0** or a rating only counts once the person has chosen it. A required **Consent** question can only be answered by accepting.

### Choices

For choice types, use **Choice** to add options and **Remove** to take one away. Type each option's label into its own field, which is numbered **Choice 1**, **Choice 2** and so on.

Behind each label sits an **Answer value** that Pencil makes from the label. CSV and JSON exports use this value from the published revision the respondent answered, with the label alongside it. Multiple-choice and priority answers export a list of these values; priority keeps the respondent’s order. Rename a label later and the value stays the same, so your exports stay consistent. If you need to change it, open **Advanced** on that choice.

## Calculations

Open **Publication options**, then **Calculations** in the builder and choose **Add numeric calculation** for a total or **Add text calculation** for a text value. Give it a name, then build its **Expression** from literal values, question answers, hidden fields or other calculated variables. Choose **Add**, **Subtract**, **Multiply**, **Divide**, **Round** or **Date difference** for numbers, or **Conditional** to choose between two values using answer conditions. For example, multiply a quantity answer by a literal price, or return different text for different choices. Choose **Save calculations** when finished.

Missing inputs produce a blank calculated value. Pencil refuses invalid types, missing or deleted references and cycles between variables. Division must have a denominator whose bounds prove it cannot reach zero; unknown or unbounded denominators are refused too. These checks apply before publication, including both arms of a conditional.

Try the values in **Preview draft**. Use a calculation in an answer-path condition, or insert it into a prompt or completion with **Insert an earlier answer**. Recalled values use the answers available at that point, so an unavailable input stays blank. Results show the response's calculated values, and CSV and JSON exports include them. Publishing snapshots the calculation definitions with the revision; later draft edits do not change the calculations for earlier responses.

Calculated answer paths require Pencil to prove the possible routes. Numeric question inputs to that proof need explicit **Minimum** and **Maximum** values that are safe whole numbers, **Decimal places** set to `0`, and no more than 1,000 possible values. The proof also supports rating scales, boolean answers, single-choice and dropdown answers, and text equality, inequality and blank/answered checks. Unsupported input domains, including unbounded hidden numbers, text masks or patterns and possible Other answers, refuse publication when needed for a calculated path. These restrictions apply to calculated answer paths; general calculated values can use unbounded inputs, subject to the division check above.

Calculated values are not yet available to alerts. A payment step can charge a numeric calculation; see [Take a payment](#take-a-payment).

## Take a payment

A payment step collects money through Stripe Checkout, Stripe’s own page. Your form never loads a card field, and Pencil never receives card or bank numbers.

**Connect Stripe first.** The installation owner opens **Settings** and fills in **Payments**:

1. In the Stripe Dashboard, create a restricted key with write access to Checkout Sessions and Refunds, and read access to Charges and Invoices. Subscriptions need Prices read access; custom donations also need Prices and Products write access. A key that starts `rk_test_` works in test mode; `rk_live_` takes real money.
2. Add a webhook endpoint at `https://YOUR-PENCIL/api/public/payments/stripe` for the events `checkout.session.completed`, `checkout.session.expired`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `payment_intent.payment_failed`, `charge.succeeded`, `charge.refunded`, `refund.created`, `refund.updated`, `refund.failed`, `customer.subscription.created`, `customer.subscription.updated` and `customer.subscription.deleted`.
3. Paste the restricted key and the endpoint’s signing secret (`whsec_…`) and choose **Save Stripe connection**, then **Test connection**.

Both values are encrypted, never shown again and excluded from backups. Only the owner can save, test or remove them.

An endpoint created for Pencil 0.7.3 or earlier keeps working with the events it already has. Adding `refund.created` and `refund.failed` to it is recommended: Pencil then records a refund’s outcome as soon as Stripe reports it. Without them, Pencil reads the payment’s refunds from Stripe when `charge.refunded` or `refund.updated` arrives, and when the owner next requests a refund on that payment.

**Add the step.** Choose **Add payment step** in the builder. Price the order one of two ways, always in US dollars:

- **Products and option prices**: fixed products with a price and either a fixed quantity or the answer to an earlier whole-number question, plus prices on the choices of earlier single-choice, multiple-choice or dropdown questions. A blank quantity or option adds nothing.
- **Calculated amount**: a numeric calculation, read as dollars and rounded to the cent. Every question it reads must be required and asked on every path to the payment step, and it cannot read a hidden field, because a link value is something the respondent could change.

Set a **Minimum charge** and **Maximum charge**. Publishing refuses a payment step, naming it, when it comes after a completion screen, when it does not lead straight to a completion screen, when a question that sets its amount comes after it, or when any possible total falls outside its limits. A path can reach only one payment step, so give each branch its own step if branches charge differently.

**Before paying.** Check the answers and the order total on the payment step. Pencil computes the total from the published form. **Leave without submitting** sends no answers. Writing a note does not pause or cancel checkout. **Pay with Stripe** submits the answers and opens Stripe Checkout. After confirmed payment the respondent returns to the completion screen their path reached.

**Stopping one checkout.** Use Stripe’s return link to check status. Browser Back or closing a tab can leave the hosted checkout open. If Stripe has reported a refused payment, the return link offers **Return to Stripe Checkout**. It opens the same checkout, which can be paid only once. A buyer who left Stripe’s page without paying reads how to get back to the saved answers and pay from there. On a form with limited places the return link ends that checkout and shows the saved answers right away. The buyer can choose **End this checkout** there or from a current checkout reminder. This asks Stripe to close just that unpaid checkout. It cannot reverse payment, stop a subscription or withdraw a reminder. Keep your return link private. Anyone with it may be able to see your submitted answers. Ending checkout keeps those answers on file. Once Pencil verifies that this session expired unpaid, the buyer can review the answers and explicitly start a new one-time checkout on the same response, as long as the form still takes answers. If it does not, the buyer reads that the form is closed and that the checkout ended unpaid. A reminder never shows answers or starts a replacement.

**If anything is uncertain, do not pay again.** Save the payment support code shown by Pencil on the original submission receipt or private return. A safely identified checkout can show a code even when the handoff could not be confirmed. Share only that code with the business, never your private links. Each checkout has its own code. The code cannot open a response or authorize a payment.

**For the business.** Use **Payments → Check one checkout by support code** at `/app/payment-support` or [ask an authorized manager](agents.md#check-one-payment-attempt) to check this attempt. Keep missing, disputed or uncertain evidence on hold. Do not suggest trying again. Starting a new anonymous response can open another payable checkout. Pencil cannot link it to the first one. If Payments shows an unconfirmed end or conflicting Stripe evidence, leave collection on hold for the owner to reconcile against the original session and any event reference.

**Payment states.** A response is **Paid** only after Stripe’s signed webhook says so for that checkout, or after you ask Stripe about an unconfirmed one and Stripe’s records prove the payment. **Payment failed**, **Checkout expired** and **Refunded** also come from Stripe’s events. For new orders, **Checkout cancelled** records an unpaid end confirmed by Stripe. The buyer asked for it or left, the time to pay was over, or the last place was taken. Earlier cancelled or expired records can lack this confirmation. Check **Payments** before relying on them. To see whose order it is, choose **Open the submission** on its row. With the ordinary payment read an agent sees unpaid orders as counts, without names. It can look one up by the buyer’s exact address or support code. Only an agent you also let [read sign-ups](agents.md#carry-sign-ups-to-your-other-tools) sees who has not paid yet. Each event is applied once. For responses with a payment step, only paid responses count toward a completion target, a collector’s response limit or an invitation’s one completion, and only paid responses send response emails and join daily digests. A partial refund keeps the person's place. A full refund gives it back. A form that already closed stays closed until you reopen it.

**The last place.** On a form with limited places, whoever is on Stripe’s page holds a place. It is one place for all revisions and links of the form together, so nobody else can start paying for it. The page can be paid for 35 minutes. The place is free again when the page ends: after that time, when the buyer leaves by Stripe’s back link, or when they choose **End this checkout**. After a refused card the page stays open for another try, and the place stays held. A payment that Stripe confirms late keeps its place, and a bank payment keeps it until the bank has decided.

Somebody who comes while every place left is held reads that someone is paying for the last place, and in how many minutes to try again. They do not read that the form is full. The builder shows both numbers, for example **11 of 12 places taken, 1 held while a payment or your review is open**. Somebody who starts again in a second tab of the same browser keeps one place: the first checkout ends. If several payments started from one network were left unpaid for more than 70 minutes in all within a day, that network can hold at most half of the places left. Each order it pays allows 70 minutes more.

If you close the form yourself or its deadline passes, whoever is already on Stripe's page can still pay, and that order counts like any other. If you set fewer places than people are paying for, Pencil asks Stripe to end the checkouts that started last.

**Payment not confirmed.** Sometimes Stripe does not say how a checkout ended. Pencil then keeps the place held, however long it takes, and asks Stripe every ten minutes. As soon as Stripe answers, the order counts or the place is free. If there is no answer an hour after the time to pay, or 14 days after a bank payment started, the order stands under **Payment not confirmed** on **Payments**, the builder says how many held places wait, and every owner gets an email. It comes once a day for each form, until Stripe answers or you decide. While Stripe says that an order was paid but its signed message is missing, a different email says so once a day. Each names the time of the order that has waited longest, and **Payments** lists them all. You can:

- **Ask Stripe again.** If Stripe’s records prove that the order was paid, Pencil records the payment and the order counts. If nobody paid, the place is free.
- **Record the payment**, when Stripe already says that it was paid but its signed message never reached Pencil. Check in Stripe that the webhook still works.

  Pencil records it only when everything agrees: this checkout and order, one charge over the full amount in US dollars, every refund, and no dispute. The audit names you. Otherwise nothing is recorded and the place stays held. Look at the payment in Stripe. If it is right, open its `checkout.session.completed` event there and send it to Pencil again. If not, refund it in full there.
- **Offer the place again…**, once you have looked in Stripe and nobody paid. Pencil asks Stripe once more. It refuses if Stripe says that the order was paid, unless you refunded it in full in Stripe. If a payment turns up later, the order counts, and it stands under **Paid without a place** if the place was sold meanwhile.

Pencil never decides this for you, and nothing is charged or refunded.

**Paid without a place.** This can happen when you offered a place again and the first buyer had paid after all, or when you set fewer places and somebody pays before Stripe has ended their checkout. Every owner then gets an email at once, and **Payments** shows the order first, with one button that refunds it in full. The form’s confirmation email waits until the order has a place, and after a full refund it does not go out. The buyer’s return page says that the payment arrived, but the last place was taken. Nothing is refunded by itself, and Pencil does not write to the buyer about a refund: tell them yourself. A named collection link holds places for its own limit in the same way. You are told when a payment there is not confirmed, but not when an order is paid beyond the link’s limit.

An embedded payment form asks your page to open Checkout in the whole window; the respondent returns to the form’s own page.

## Preview your flow

Choose **Preview draft** to try the draft as a respondent. You answer with test data, and Pencil shows the route it would take. A preview never creates a response, sends nothing and does not change any counts.

- **Continue preview** and **Back in preview** move through the screens.
- **Inspect answer path** opens **Evaluated path**, which lists each rule on each screen as matching or not matching and shows which one was chosen.

The preview uses the same rules as the live form, so what you see is what people will get. Preview is unavailable while a step has unsaved changes.

## Copy, edit and archive

- **Duplicate flow** on a flow's card makes an independent draft with the same questions and paths. Give it a **Copy name** and **Copy public link**, then choose **Create independent copy**. The copy has no responses, invitations or history. The original keeps all of its responses.
- Editing a flow that is already published changes only a new draft. The live form does not change until you publish again. The dashboard shows **Unpublished changes** on any flow whose draft differs from what is live.
- An archived flow cannot be published or reopened, and Pencil refuses to save, add or duplicate its steps. Deleting or moving a step is not refused yet, and either one changes the draft that **Duplicate flow** copies, so leave an archived flow's steps as they are. To work on it again, duplicate it and edit the copy.

Next: [Answer paths](branching.md), or go straight to [Publish and share](publish-and-share.md).

## Hidden fields from a link

Open **Publication options**, then **Hidden fields and identity** in the builder. Add a parameter name, its type and purpose, then choose **Save hidden fields**. For example, declare `utm_campaign` as campaign text and use `/f/your-form?utm_campaign=spring`. Only declared, valid values are retained; missing fields stay blank. Parameters are unverified input from whoever holds the link.

Use **Add condition rule** to choose a hidden field for an answer path, or **Insert an earlier answer** to insert a declared hidden field into a prompt or completion. Preview offers separate test link values. Results show the retained values with each response, offer hidden-field filtering and search, and include them in CSV and JSON exports.

A field containing a name, email or other identity must have the identifying purpose and the form must use **Identified** public links. Before answering, people see the supplied identity and can choose **This isn’t me** to clear it. An unexpanded mail merge tag is discarded. Anonymous forms discard click IDs until conversion delivery is available. Script-embed forwarding and fixed hidden attributes are not available yet; direct links accept query parameters. Publishing snapshots these settings; editing the draft leaves the live version unchanged.

To draft from a goal or document, choose **Generate with AI** in **New flow**. Text, Markdown, CSV and HTML are supported; PDF and Word are not available yet. The generation button names the provider that receives your goal, source text and prompts from prior forms you explicitly select. Pencil does not retain the original goal or source document. Review the generated questions, edit them in the builder and publish only when ready. **A study** also drafts a decision, hypotheses, audience, channel and analysis plan, with a conservative finite-population sample at 95% confidence. Save your plan before leaving; reopen it through **Continue generated draft** in the same Studio entry. Wording checks and provider suggestions are advisory and never rewrite or block questions. Generation supports up to 30 steps and simple forward choice, score and Yes/No branches; generated markers are currently shown in Studio review, not in the builder.

Payment step Settings can enable Stripe Tax, allow promotion codes or apply a Stripe coupon ID. Checkout collects the billing address for tax; Pencil stores no address. Enabling receipt email collection creates a Checkout customer; Stripe sends receipts only when receipt emails are enabled in the Stripe account. Pencil forwards no respondent answer as an email address. The response payment record and CSV/JSON exports show the signed subtotal, discount, tax and total.

**Payments** beside a payment form on the first page lists the orders of all your forms. **View payments and refunds** in Settings and on a response’s payment record leads there too. Use it to filter by payment status and export the payment ledger. The installation owner can confirm a full or partial refund, [let an agent request one](agents.md#find-a-buyers-order-and-refund-it) and compare a UTC day or month with Stripe; other operators can read the ledger.

**Recorded money by period** at the top of Payments answers how much came in for one form in a UTC day or month, over all its publications together. Choose the form, the day (`2026-02-01`) or month (`2026-02`) and live or test mode, then **Read recorded period**. For one publication only, give its ID as well. Pencil lists every recorded movement in the window and totals captures, refunds, refunds of orders placed before the period, refund reversals and unclassified adjustments into a recorded net. Test mode is simulated. Upgraded rows use the last change date. Movements without a provable mode, marked tests and imports stay outside the net. So does the money of a paid order that waits for your review: Pencil names the amount below the totals, and it counts once you release the order. A long period is read in parts; totals and **Export recorded period** appear only after every part was read without a change in between, otherwise nothing is shown and you read again. The export holds just the UTC date, mode, currency, category, signed cents, timing basis and whether a refund's order predates the period, with a final status row. A period over 32,768 recorded movements is refused whole: choose a day. This is Pencil's record, not settlement, revenue or payout, and pending or unresolved checkouts stay in **Orders by current state** below.

**Compare with Stripe** checks all forms in the connected mode for the installation owner. A delegated manager can separately [compare linked orders](agents.md#compare-linked-orders-with-stripe) for one publication with the sensitive movement grant.

Pencil reads the Stripe charges and refunds created in the window and compares them with its recorded movements one payment at a time, in both directions, so equal totals for different orders still show differences. A charge Stripe dated just before the window is shown as a timing difference. Uncaptured, partially captured or non-USD charges are flagged. Stripe activity that no Pencil order holds is only counted. Window charges, refunds and previous-day timing evidence each have a separate limit of 20 pages of up to 100 objects. Pencil checks paged results again for changes. Missing, repeated, malformed, changed, wrong-mode or over-limit evidence stops the comparison. For a busy month choose a day. If one day exceeds the limit, inspect the records in Stripe. **No differences** covers only linked activity, and is not settlement or payout. The balance changes when Stripe confirms the refund in its response, in a signed webhook or in its own list of the payment’s refunds. Refunds made in the Stripe Dashboard are counted the same way, each by its Stripe ID. A refund Pencil has counted leaves the balance only when Stripe reports that this refund failed or was cancelled. When Stripe’s list leaves out a refund Pencil has already recorded, Pencil changes nothing and reads the list again later. If Stripe rejects, fails or cancels a refund, you can request it again.

When Stripe does not confirm a refund request, Pencil keeps the amount reserved and tells you. Wait a minute, then request the same amount again. Pencil first reads the payment’s refunds from Stripe. If Stripe already completed the refund, Pencil records it and issues nothing new. If Stripe shows no refund for the request, Pencil repeats the same Stripe request, which cannot refund twice. A different amount waits until Stripe confirms the outcome.

Pencil can repeat a request for 23 hours, the time Stripe is sure to remember it. After that Pencil sends nothing more for that payment, because Stripe could still complete the first request and a new one would refund twice. The amount stays reserved however long Stripe is silent, and an empty refund list does not release it. If Stripe completes the refund later, Pencil records it and the payment can be refunded again.

Until Stripe has shown what that request did, do not refund the payment again anywhere, including the Stripe Dashboard. A refund made there while the first request is unresolved returns the money twice if Stripe then completes the first one. Stripe gives the same rule: establish the outcome of the original request first, and contact Stripe support if you cannot. Pencil’s message gives the amount, the date and the request’s idempotency key.

1. In the Stripe Dashboard, open the request logs in Workbench. Filter to `POST` requests to `/v1/refunds` around the date in the message, and open each entry whose idempotency key is the one in the message. Pencil may have sent the request more than once, so read them all.
2. If an entry’s response is a refund, Stripe made it. Pencil records it from Stripe, and nothing more is owed for that request.
3. If every entry’s response is Stripe’s own error refusing the request and saying why, such as a key without permission or an amount above what remains, the request made no refund. A refund still owed can then be issued in the Stripe Dashboard, and Pencil records it from Stripe.
4. Anything else leaves the outcome unknown: no entry, a server error, a `409` or `429`, a status code without Stripe’s reason, or a log you cannot read. So do an empty refund list and time passing. Ask Stripe support what happened to the request with that key, and refund again only after they confirm that it made no refund and will not make one.

Pencil has no switch that clears a reservation. After step 3 or 4 the amount stays reserved in Pencil, and any further refund on that payment is made in the Stripe Dashboard.

A reservation left open by Pencil 0.7.3 works the same way, with three differences. Pencil never repeats that request. The message gives the date of the upgrade, because 0.7.3 did not record when the request left: look in the logs between the payment and that date. And Stripe’s refunds do not say which request made them, so Pencil ties a refund to that request only on Stripe’s `refund.created` event for it, which names both the refund and the request’s key. A `charge.refunded` event, or a refund of the same amount made at the same time, is not enough: Pencil counts the refund in the balance and keeps the reservation.

To release a 0.7.3 reservation whose refund step 2 found, add `refund.created` to the webhook endpoint’s events. In Workbench, open **Events**, filter by the refund’s ID and find its `refund.created` event, whose request shows the same idempotency key. Send it again with `stripe events resend EVENT_ID --webhook-endpoint=ENDPOINT_ID`. Stripe can resend an event for 30 days. After that the reservation stays, and the balance is right either way.

The order list covers up to 1,000 payments. A Stripe comparison reads up to 2,000 recorded movements in its window; choose a day for a busier month. Historical payments from before the ledger upgrade retain their recorded last-change date and are shown as differences against Stripe's own dates, so verify those periods in Stripe reporting. Pencil stores only the method type and last four digits received in signed events.

Payment mode Settings also supports monthly or yearly subscriptions with an active Stripe USD price ID matching the fixed amount, and donations. Suggested donations use the same server-priced products or choice prices; a custom donation uses one fixed preset and lets the donor choose an amount only on Stripe within the charge limits. Custom donations are one-time; recurring donations use a fixed amount. Pencil checks a saved subscription price only when the respondent submits for checkout. The price must be active, in USD, match the exact fixed amount and recur once per selected month or year. Publishing and previewing do not check Stripe. A mismatch or failed lookup stops the submission before Pencil saves the order or opens Checkout. Signed subscription events update the status on the response independently of the first payment. Without those events, recurring status is unknown. The `charge.succeeded` event supplies payment method details. Manage ongoing billing in Stripe’s customer portal.

Enable **Offer ACH bank payments** in payment step Settings to add US bank accounts to Checkout. Apple Pay and Google Pay use Checkout’s card wallets on supported devices and Stripe accounts. ACH responses show **Payment processing** until a signed success or failure event arrives; only **Paid** consumes an admission place. The return page says Stripe is confirming while settlement is pending. PayPal and Square are not connected, and failed ACH retries require checking the payment in Stripe.

A cancelled or expired subscription, donation or ACH checkout keeps its saved answers but cannot replace that checkout yet. Ask the business to check the payment in Stripe before starting a new response; the app refuses replacement instead of reusing stale billing settings. An ordinary one-time checkout can be replaced after a verified unpaid end.


### Script embed modes

On an approved host, add attributes to the copied script snippet: `data-pencil-mode="full-page"`, `"popup"`, `"popover"`, `"slider"` or `"side-tab"`. Omit it for inline embedding. Each floating mode includes Open form and Close form controls. `data-pencil-label` names the opener; `data-pencil-target="#contact-button"` also opens from an existing host control.

Choose `data-pencil-trigger="click"`, `"delay"`, `"scroll"` or `"exit"`. Delay uses `data-pencil-delay` milliseconds (default 1000, at most one hour); scroll uses `data-pencil-scroll` percent (default 50). Exit intent uses a pointer leaving the top of the document. Click remains available on touch devices. `data-pencil-cap` limits openings per browser and form/mode (default one, at most 100); unavailable browser storage keeps the mode closed. Campaign parameters named `utm_*` are forwarded to the form, where declared hidden-field and identity rules apply. Respondent answers stay inside the opaque frame; the host receives only the existing layout/completion events, with the existing payment navigation behavior unchanged.

WordPress shortcodes/plugins and DIST-021 integrations remain unavailable.
