# A nutrition adviser leaves Typeform with payments for Pencil

**The company got from its old records to money in the bank ($1,075 net, $1,039.80 after fees), and no answer and no dollar was missed, doubled or lost. Two people whose cards were refused went unnoticed by email: the owner heard of them from the weekly report.**

One invented company shows ways it can go, not a rate. Everything outside Pencil was a stand-in: the mail service, the card company, the bank and Typeform itself. The company, its 700 old clients and its 11 new ones are invented.

Files here: `table-and-count.md` (what should be true, and what a fresh agent counted), `messages-to-the-owner.md` (every message the helper sent, word for word).

## Facts for a page "Coming from Typeform with payments"

### The steps of the move
1. Download from Typeform the results as a file, and the form definition; from Stripe, the payments list.
2. Your agent runs a trial check that saves nothing. It tells you what does not fit: options you no longer sell, and long answers in short fields.
3. It brings the form and all finished answers in as a draft. Nobody is emailed.
4. It rebuilds the payment step with your prices. The paths that lead to payment are kept.
5. You connect your own Stripe account in Settings, Payments.
6. You approve that the form opens, and pick a short address for it.
7. Your agent changes the links on the website and in the next newsletter. You put a signpost with the new link at the top of the old form.
8. A few days later you download the last answers. Only the new ones are added. Repeat before you close the old form.

### What does not come along
- Unfinished answers.
- Past payments as payments. The amounts come as answers; old refunds stay in Stripe.
- The payment question itself. It becomes a step of its own.
- Uploaded files are links to the old service, which stop with it (this company had none).
- The look of the form, and its address.
- Links in newsletters already sent. They lead to the old form as long as the old plan keeps the address. A link value written after `#` must be written after `?`.
- Network ID.

### What only the owner can do
- Connect Stripe, approve deletions, opening and refunds (as this company set it).
- Pick the short address (in the builder, on a thank-you screen, Form address).
- Put the signpost into the old form, and download its last export.
- Erase a person (Settings, Privacy requests; exact email or phone).
- See who has not paid (Payments, or the inbox), and export all answers with emails and birth dates.
- Choose how long answers are kept.

### Minutes
- Agent: about 24 minutes from nothing to an open form with the links changed (install 2.5, first answer 5, import and draft 9, checks and opening 7). Then 1 to 2 minutes a week, 3 for a refund and an erasure, 14 for the way out. A second agent, on the mended version, did the import in about 3 minutes.
- Owner: about 20 to 30 minutes of pressing and reading. This is an estimate from the steps, not a measurement of a person. Waiting for Typeform's support about the old address is not in it.

### The way back
1. Results, Published revision: **All published revisions**, then Export JSON or CSV.
2. Download the payments list from Stripe.
3. Your agent puts both into one table with the old service's columns, and joins payments to people.
4. Build the form again in the other service. The questions, paths and prices are in the folder.
5. Put the new links on the website, in the next newsletter and behind the signpost.
6. Keep the Pencil form open until nobody comes through it, export once more, then close it.

Tried once: 713 answers and 592 payments in files. All 701 old rows equal the old export in every column except Network ID. Pencil's own import check read them; no other service was tried. Lost on the way back: visit counts, the retention rule, the link in the newsletter already sent.

## Where the old service is better, and who should stay
- It hosts the form. Pencil needs a Cloudflare account (from $5 a month) or somebody who runs it. In this trial the place was already there.
- It is said to have a payment step with several currencies. Pencil takes US dollars only, and says so before the import.
- Its own page for each answer shows more at a glance, and its tools for design and look are wider.
- It keeps sent links alive.
- **Honest advice to stay:** a company that charges in another currency; one whose old links bring most of its clients and cannot be changed; one that must have a signed health-data agreement from its form provider; one with nobody, person or agent, who can look after an account at Cloudflare.

## The stops, worst first

| # | What stopped the company | Place | Mended |
| --- | --- | --- | --- |
| 1 | The payment question stayed behind and took its paths with it: people who must not be charged could no longer be told apart from those who pay | `src/core/features/importing/logic.ts`, `prepare.ts` | yes, `a28c8c1` |
| 2 | A person whose card was refused went back and read "do not pay again". No way to pay, and the sale was gone (Owen $95, Amira $320) | `src/core/features/responses/payment-responses.ts`, `ui/CheckoutStatus.tsx` | yes, `b653af2` |
| 3 | Export as the page opens held 12 answers of 713, without a word | `src/core/features/results/ui/ResponseLedger.tsx` | yes, `bc6972d` |
| 4 | The erased person's address and name stayed in the owner's list of agent reads, because the agent had searched for them | `src/core/features/privacy/erase.ts`, `payments/decision-erasure.ts` | yes, `7353e2f` |
| 5 | Payments showed amounts without a day or a person; with several $95 payments nobody can tell which one to refund | `src/core/features/payments/ui/PaymentsPage.tsx` | yes, `ae12b14` |
| 6 | The inbox did not say whether somebody had paid | `src/core/features/submissions/ui/InboxList.tsx` | yes, `0ec5b85` |
| 7 | The approval for opening the form promised an email for each new answer; an unpaid order sends none | `src/agent-door/flow-tools.ts` | yes, `dd5ac56` |
| 8 | The import review did not say that payment gets its own step, or that another currency stops the move | `src/core/features/importing/fields.ts` | yes, `b7a3e9c` |
| 9 | The guide said nothing about links already sent, values after `#`, and old payments | `docs/guide/moving-in.md` | yes, `ac36f74` |
| 10 | The date on a form's card read like the last answer; it is the last change of the form | `src/core/features/dashboard/ui/FlowCard.tsx` | yes, `9201c1d` |

How each was shown: 1 and 2 by a second fresh helper and a client in the browser on the mended version (moved in, opened, card refused, back, paid once, one email). 3, 5, 6 and 10 in the owner's browser on a copy of the company; 5 also at phone width. 4 and 7 in the tests that run the built product. Test 4 was red before the cure.

### Written down, not mended
Each with the smallest cure.
- **Nobody tells the owner that a payment failed.** By the product's rule an unpaid order sends no email (contract PAY-001), and the agent gets a number and no name. The helper had to work out Owen and Amira by elimination, and said so. Cure: a daily line "1 order was left unpaid" in the owner's digest. It changes a rule, so it is the maker's decision.
- **An agent's search made after an erasure keeps the name again.** To check that a person is gone, the helper searches for them, and the words are saved in the owner's review list. Asking for the erasure once more clears the address. A name searched afterwards stays. Place: `src/base/agent-door/reviews.ts:44` (shared code, not changed). Cure there: let a tool mark arguments that must be saved as a digest only.
- **134 old answers were refused at first**, because options once sold ($85, Low FODMAP reset) are gone from today's form. Both helpers solved it with a corrected copy of the definition. Cure: let the review offer to add missing options as retired ones (`src/core/features/importing/`).
- **A leftover payment question** has to be removed after the import, and under this company's policy that needs an approval of its own before the approval to open. Cure: let the import drop a question the caller names.
- **No tool for the agent to change the form's address.** It arrives as `/f/imported-…`; the owner can change it in the builder.
- **The agent cannot export emails, birth dates and consents.** Right for private answers, but the way out always needs the owner.
- **The approval says buyers are refused while Stripe is not connected**, also when it is connected. `src/agent-door/flow-tools.ts:405`.
- **The refund box starts at $10.00**, not at what is left to refund.
- **CSV puts a `'` before phone numbers that begin with +.** JSON does not. The guide could say so.
- **The export has no tags and no Typeform response numbers.** The helper joined them again by date and email.
- **The page for importing by hand has no choice to keep hidden fields** (the agent has one).
- **Guides that disagree:** `docs/moving.md` and the import page; README and HOSTING.md on the mail relay; `branching.md` says there are no calculations and `build-a-form.md` explains them; "Pay with Stripe" where the button says "Pay $55.00 with Stripe".
- **`rer dev` needs a browser download** that `install.md` does not mention. As the root user on Linux the setup stops with "cached Node runtime is unsafe or incomplete".
- **Stripe's page names the item clumsily:** "What would you like to book?: First session…".
- **Erasing somebody who paid also removes the local payment record.** The payment stays in Stripe. The owner should read that before pressing.

### What a real owner would still stumble over
- Two approvals before the form is open, and nothing works until both are given.
- "Published revision" is a word they do not know. The export now says what is missing, after the file is made.
- Whether the old address survives on a cheaper Typeform plan. Only Typeform can answer.
- Clients get no email from the form unless the owner switches on the confirmation in the builder.

## What the owner was told that was not true
- By the product: "gets an email for each new answer" (mended). To two people whose card was refused: "Payment is unconfirmed. Do not pay again" (mended).
- By the helper: "Your email for each new answer was switched off." There was no setting yet, so nothing had been switched off; it did no harm. The second helper said "10 were refunded"; it was 14, 10 in full and 4 in part ($1,035).
- Everything else the helper said about numbers agrees with the table. When Stripe's message about Ben was a day late, it said "I can't yet say" and told the owner not to ask for the money again.

## What an agent can now do that it could not
- Move in a paid Typeform with its paths kept, and know from the review that payment must be rebuilt.
- Tell the owner before the move what happens to links already sent and to old payments.
- Show the approver the whole truth about the emails.

And the owner can see who has not paid, open the right person before a refund, and learn that an export is not complete. A client can try again after a refused card.

## Undo
Each cure is one commit and can be reverted alone. None needs a migration. The last commit before this folder only refreshes the lock; run the repository's lock command again after a revert.

## What was read about the old service, and what was assumed
Typeform's own pages could not be opened here; extracts from a search engine were read. Known from them: the `#` column with a response number, dates in UTC, the Network ID and Tags columns, the payment answer in a webhook (amount, last four digits, name, success), three plans at $39, $79 and $129 a month, forms going private at the limit, payment questions not offered in the EU data centre. Read: help centre articles 360029253572, 360029253732, 13410535880852, 360051922272, 52886882436884, 360040197372, 360060147392, 360060586751, 360029251372; the developer pages on creating a form, retrieving responses and webhook payloads; the pricing page.
Assumed: the headings "Response Type", "Stage Date (UTC)" and "Ending", the order of the columns, and how a payment looks in a cell ("95.00"). Nothing was found on what a closed form's link shows or on commission.

## The local step
The service that links an owner and an agent was not used. A key made on the machine signed the owner's link and policy, and nothing else. The policy: reading is listed for review; deleting, opening a form and refunds wait for the owner.

## What was sent
- To Dana: 11 emails "new response to Start with Juniper Table" (4 January, the helper's test; 7, 8, 9, 11, 13, 14, 18, 22, 26 and 29 January), and 2 sign-in links on the last evening. The emails hold the date and a link, no name and no answer.
- To clients: nothing.
- From the helper to Dana: 13 messages.
- To the card company's stand-in: one refund, once.

## Not tried
- A real Typeform account, a real Stripe account, a real mailbox, a hosted Pencil.
- Another currency, more than one adviser, file uploads, partial refunds, a dispute.
- The client confirmation email, the retention rule running out, backup and restore.
- The files of the way out in another service.
- A second fresh helper for cures 3, 4 and 7. They were shown as described above.
- The whole test suite. The test files of what was touched were run.
