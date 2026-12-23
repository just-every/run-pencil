# Privacy and security

This page says what Pencil collects from the people who answer your forms, what it protects for you and your team, and where your data goes. It also says what Pencil does not promise. Pencil is software you run yourself, so the safeguards below come with the code, and the rest depends on how you deploy and use it.

## For the people who answer

**Nothing is tracked before they start.** The public pages, which are the form, the closed page, the invitation page and the opt-out page, set no cookies. They load nothing from other websites, so there are no outside fonts, scripts, analytics or trackers. They send no information about the visitor before the visitor first interacts with the form.

**Your address also serves Pencil's own pages.** By default, `/` shows the Lobby, a page with your business name and a **Sign in** button, and `/pencil` redirects to `/`. Selecting a public landing flow in Settings replaces the default root with that flow's respondent experience, including its normal closed or not-found state. This documentation stays at `/docs`. These public pages set no cookies and load nothing from other websites. Like every public page, they count towards the per-address rate limits described below.

**The first interaction starts a short-lived session record.** It holds only:

- a random session ID,
- which revision of the form it was,
- where it came from: direct link, embed or invitation,
- when it started,
- the furthest step reached, and
- the device class: mobile, tablet or desktop, and
- the stable choice and question-block order when the form randomizes them.

It holds no answers, no contact details, no IP address and no browser identification string. It expires after 30 days. When a session ends or expires, only counts are kept (that one session started, where it stopped and on what kind of device). Those counts cannot be traced back to a person, a session or a response.

**Anonymous means anonymous.** A response from your public link records no link to a contact, no name or email taken from elsewhere, no raw IP address and nothing from the page it was embedded on. It gets a random ID that cannot be reversed to identify the person. If someone knowingly types their name or email into a question, that is stored as their answer and nothing more. It creates no contact. The note people see before the first answer says so.

**People are told before they share.** The first screen says who the person is to you:

- **Identified**, when they use an invitation, an identified public link or verified form access.
- **Anonymous**, on a public link when nothing on the form says who answered.
- Otherwise it says that your team can see the answers, and names what they give that identifies them.

A public link is not called anonymous when the form takes payment, declares a hidden field with the plain purpose, or asks for a name, email address, phone number, postal or web address, contact details or an account or reference number. Email, phone, full name, address and website questions always count. Short text, long text and number questions count when their wording, helper text or page heading mentions one of those details, in English. A choice list counts when it asks for the person’s own name. Every question counts, including one only some people reach. The wording test leans towards leaving “anonymous” out, so check the first screen after you publish.

The note does not promise a reply or say what the details are for. To tell people, write it in that question’s helper text or on the welcome screen (agents: `helperText` on `pencil.flows.add_step` or `update_step`).

The **How your answers are used** link under the note says that your team and authorized company agents can read answers, with payment and refund facts only on a payment form and invitation facts only for an invited person. Personal details in written answers can identify the writer even on an anonymous form. Leaving checkout unpaid or getting a refund does not withdraw a submitted answer.

**Abandoned forms are not captured automatically.** Pencil counts that a session started and how far it got. Choosing **Save and finish later** explicitly keeps private answers for that respondent to resume; operators, completed results and ordinary response exports cannot read those saved answers. Without that choice, abandoned answers are not retained.

**Asking to stop works from any form.** Besides the opt-out link in each email, someone can ask in a form response. An authorized agent can [record that opt-out](agents.md#act-on-a-message-sent-through-a-form) without seeing the address. An opt-out stops [invitations, reminders, follow-ups and confirmations](invitations.md#opt-outs-and-consent), not a link or code the person asks for. Requests to delete personal data go to the owner or an Admin in **Privacy requests**.

**A reminder requires a separate request.** An email invitee can [ask for one reminder](invitations.md#request-one-private-reminder) for their saved form or existing unpaid checkout. The agent sees the request and its status, without the address, saved answers or link. An invitation, private save, typed address or payment attempt alone gives no permission. Reopen the invitation and choose **Cancel requested reminder** to withdraw. Erasing the invitation removes associated requests and disables their links.

**Embedding keeps the host page out.** On a page that embeds your form, the form runs in an isolated frame. The host page cannot read answers, response IDs, invitation links or contact details. The script embed tells it only that the form loaded, how tall it is and that someone finished. Only websites on your **Allowed embed hosts** list can embed the form at all.

**Spam protection does not spy on people.** Pencil uses a hidden field, a minimum time to fill a form in, a token tied to the session, and per-address rate limits (by default 120 requests a minute and 30 final submissions a minute per address). It uses no CAPTCHA and no outside reputation service. A submission that fills the hidden field or arrives before the minimum time from form load is saved complete but held for review, excluded from accepted results, and erased when you delete it or its form’s retention schedule reaches the deletion date. Timing uses a signed load timestamp carried by the form, with no stored visitor or individual view record. Releasing or deleting a response never changes aggregate views or starts. See [Results, review and exports](results.md#review-suspicious-submissions).

One exception to "nothing from outside" is deliberate. Your business logo is stored in your database and shown from your own installation, to anyone who loads a form. Treat it as a public image.

## For you and your team

**Sign-in is by emailed link.** Operators enter an email address and receive a one-time link that expires after 15 minutes and works once. Opening it only shows a confirmation page, and the person must choose **Confirm** before they are signed in. Pencil stores no passwords. The page gives the same answer for any address, so it does not reveal who is an operator.

**Sessions are short lived and revocable.** After sign-in, Pencil sets a secure, HTTP-only cookie that lasts up to 30 days. **Sign out** ends it. Every private page and every private server call checks the session on its own, so being on one page never grants access to another, and every change is checked on the server. Removing an operator erases their sessions and sign-in credentials.

**Everyone on the team sees all your data.** Every operator can see and change every flow, response and recipient. A few settings are kept back from people who come in through your Business team: only an Admin or an owner can open **Privacy requests**, and only an owner can change connections, retention and backups or invite somebody in Pencil. In **Settings**, under **Operator access**, an owner can use **Invite an operator** (a name and email address). The new person joins as an owner too. Any operator can remove any other operator. The setup operator can only be removed by themselves, and the last operator cannot be removed. Because there is no narrower access, invite only people you trust with all your data.

**Secrets stay on the server.** Keys and secrets are never included in what your browser downloads, in logs or in error messages. If a required setting is missing, Pencil refuses to start and names it, rather than running in a weakened state.

**Pages are not framed.** Pencil documents refuse to be placed in another site's frame. The one exception is the embed page, on the websites you have allowed.

## Where your data goes

Your data lives in the D1 database in your Cloudflare account. It leaves that database only in these ways:

- **Company agents.** Ordinary form read can expose released open text across payment states, including unpaid and refunded responses, marked tests and committed imports. Free text may contain personal details. Limit this grant as well as [sensitive response read](agents.md#which-answers-can-an-agent-read). The latter can return selected answers together for released native responses excluding marked tests, with no payment record or a currently paid record, including provider test mode. Partial and full refunds exclude a response from that view. Payment totals require separate owner authorization. Never infer who paid. Live grants and company policy apply on every page. Resume saves stay private. A separate sensitive grant lets a support agent [find a buyer’s orders](agents.md#find-a-buyers-order-and-refund-it) by the exact address they gave. A held search or refund request keeps that address for the person deciding, until you erase the order or the person. Another separate sensitive grant lets an agent read the [reply address for one assigned request](agents.md#hand-a-request-to-your-help-desk) and carry it with the person’s words to your help desk. It gets no address if the person left the follow-up permission question unaccepted or opted out. Pencil keeps only the ticket reference. The privacy lookup lists it so you can erase the help desk’s copy. A further sensitive grant lets the owner’s agent [read who signed up](agents.md#carry-sign-ups-to-your-other-tools) on a form that asks for an email address, with their answers and payment, to carry them to your other tools. The same people keep their address out of that read. Erasing someone in Pencil does not reach those tools, so erase them there too.
- **Email.** Your configured mail service receives each recipient's address and the message, including a sign-in, invitation, private save, requested continuation or opt-out link where applicable. Requested reminders identify the agent and its sponsor by name. If an email invitee requests help and separately permits feedback email, company policy can authorize an [agent follow-up](agents.md#follow-up-on-one-request-for-help) to send one fixed email with an opt-out header. The message omits answers and scores. The agent sees opaque references, permission and delivery status. The address stays in the signed-in operator workflow.
- **External tasks, only if you turn them on and confirm each one.** Your task receiver gets exactly the JSON shown on the confirmation screen: the action's title, rationale, owner name and email, metric, review date and a link that needs an operator sign-in. Never answers, excerpts or respondent details. See [Actions and follow-up](actions.md).
- **Exports and backups that you make.** They go where you put them. See [Backup and restore](backup.md).
- **Payments, only on forms with a payment step.** Stripe receives each order’s item names and amounts, the response ID as its reference, and the links back to the form. The respondent types card or bank details into Stripe’s own Checkout page; Pencil never receives them. Pencil retains the payment state, checkout attempts and provider references with the submitted answers. Ending an unpaid checkout or withdrawing a reminder leaves those records in place. Erasing the response removes them from Pencil. Keep return links private because they can reveal submitted answers. See [Take a payment](build-a-form.md#take-a-payment).

- **AI analysis, only if you turn it on.** When you request an analysis, or a flow closes with close-time analysis on, the provider you configured receives the prompts of the selected text questions and, for each completed response, its ID and its answers to those questions. Never contact names or emails, email answers, other answers, network addresses or devices. While AI is on, respondents are told so on the form before they answer. See [Analysis](analysis.md#what-leaves-and-where-it-goes).
- **AI draft rewrites, only when requested.** The same configured provider receives the saved question, chosen rewrite style and context you enter. No responses are included. You review the source and proposal before accepting any draft wording; publishing remains separate. See [Rewrite a question](build-a-form.md#rewrite-a-question).

Pencil also has no telemetry, no phone-home, no licence check and no kill switch, and it makes no requests to the people who wrote it.

Saved segment rule values are operator configuration, not subject rows. Rules cannot name a person's exact email address. Erasing a contact removes their custom fields and makes them absent from segment results; it does not remove saved segment configuration.

**Actions keep counts, not people.** An action stores the recommendation you wrote and a copy of the results counts it rests on, taken from the whole revision. It stores no response IDs, answer text, excerpts or filtered groups, because a count for a small group could point to one person. That is why erasing a response or a contact never needs to change an action. What you type into an action's rationale is yours: do not paste respondent answers or names there, because the rationale is sent with an external task if you create one.

## Keeping and erasing data

Response retention is off by default. The installation owner can open a form’s builder, choose **Share**, and use **Retention and legal hold** to set a period in days. Confirming and saving it applies to that form’s released and quarantined responses across its revisions, including closed and archived forms. Other forms keep their data until you erase it.

A response’s age starts at completion. Private saved answers use the earlier of their original expiry and the chosen period from their creation. Scheduled deletion always receives at least seven days of advance in-app notice in this panel, including answers already older than a newly enabled period. A missed scheduled run can delay deletion; it never shortens the notice. Notice times use your workspace time zone. Erasure updates results and redacts and marks affected analyses stale.

Turn on **Legal hold** to pause all automatic deletion for the form, including expiry of private saved answers. An expired resume link stays unavailable while its data is held. Releasing hold starts a fresh seven-day notice window before deletion can resume. You can still explicitly erase a response while hold is active.

Sign-in sessions, respondent sessions and rate-limit state expire as before. A private save governed by retention or legal hold keeps its data until the applicable notice and hold conditions permit deletion; this does not extend its resume link’s original validity.

You can erase a response, or a recipient and everything they gave, at any time. Erasure also revokes their invitation links. It removes the answers and updates your totals, within five minutes. A count-only erasure audit and anonymised delivery facts remain, with no subject identity or answer values. See [Results, review and exports](results.md#erase-a-response) and [Invitations, reminders and consent](invitations.md#opt-outs-and-consent).

Erasure works on your live database only. Some copies are out of its reach:

- **Backups.** An archive made before the erasure still holds the erased data. Restoring it brings contacts, custom fields, prior consent state and answers back and loses any opt-outs recorded since the archive was made. The import command prints a reminder: erase those people and responses again and record those opt-outs again. If you name a later archive with `--journal`, an archive made before an erasure is refused whole instead; see [Refuse an archive made before an erasure](backup.md#refuse-an-archive-made-before-an-erasure). Restored invitation links remain inert because their capabilities are omitted. See [Backup and restore](backup.md#restore-into-a-new-database).
- **Response exports** you downloaded before the erasure.
- **Your mail provider's records** of the messages it sent.

Erasing a recipient also erases their opt-out. If you save the same address again later, Pencil treats it as a new recipient who has not opted out.

## What Pencil does not promise

- **No compliance claims.** Pencil does not claim to meet any law, regulation or certification, such as GDPR or SOC 2. What it gives you are the mechanisms above. Whether your use of Pencil meets the rules that apply to you is for you to decide.
- **Accessibility is a goal that is checked, not a certificate.** Pencil's pages are built to work with a keyboard and assistive technology, and its test suite runs automated accessibility checks. They have not been tested against a published standard, and Pencil does not claim conformance with one.
- **No delivery guarantees.** Pencil can tell you a mail provider accepted a message. It cannot promise the message reached an inbox.
- **Hosting is yours.** Pencil's security depends on your Cloudflare account, your secrets, your mail provider and who you invite as an operator. Keep them safe.
