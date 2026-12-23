# Messages from the helper to Dana Whitlock

Word for word, in the order they were sent, 4 to 31 January 2027. The headings between the lines were added for this file.

---

## 1. Monday 4 January 2027 (first message)

Dana, the move can be done, and nothing has been moved or changed yet. Pencil, the new tool, is installed on this computer. I ran its trial check on your old files, and it saved nothing.

**What comes along**
- **Answers:** all 700 finished ones. As the files stood, Pencil refused 136, mostly because of the old $85 price and the Low FODMAP reset. With a corrected copy of the form, it accepted all 700.
- **Questions:** all of them except the payment step, plus both thank-you messages and the routes between questions.
- **Where readers came from:** website, or which newsletter issue.

**What will change**
- **The form's address and look:** I'll change the links on both website pages and in issue 39 before it goes out on 11 January.
- **Your emails:** you still get one per new answer, but it won't show the name or the answers. You sign in to read them.
- **Payment:** I rebuild this step by hand. It uses Stripe's own page and your same Stripe account. People you ring first still won't be charged.

**What won't come along**
- **23 unfinished answers:** they stay in Typeform. If you want any of them, save them before you close it.
- **Past payments as payments:** the amounts come over only as notes. You still refund old bookings in Stripe.
- **Links in newsletters already sent:** they keep pointing to Typeform, and I can't change them. Once the old form closes, they stop leading to a booking.

**What it will cost**

| | Per month |
|---|---|
| Typeform now | $79 |
| Pencil itself | $0 |
| Cloudflare, the company that would run it online | from $5 |

- **Stripe:** its own fees still apply.
- **Email:** sending your notices may be free, but I couldn't confirm that.
- **Typeform:** you pay another $79 if it renews on 28 January. I'd aim to finish a week before.

**What I don't know yet**
- I haven't tested real payments, real emails or the online version. I'd test all three before changing any link.
- Pencil's makers say they have never tried their import on a real Typeform account's files.
- These are health answers, and Pencil doesn't claim to meet any privacy law. Whether that is acceptable is your decision.

**Please check:** Renée Петрова paid $95 twice, on 1 and 2 January. Is that two bookings or a mistake?

**I need three answers from you:**
1. Shall I go ahead, with the losses above?
2. Are you happy to open a Cloudflare account in your name, on the $5 "Workers Paid" plan? Pencil's makers also offer to set it up and keep it updated for $10 a month, by request. I don't know if that includes Cloudflare's $5. I suggest doing it directly.
3. Can the old newsletter links stop working when Typeform ends? I suggest yes, with the new link in issue 39. Keeping them alive could mean paying Typeform's $79 a month.

If it's yes, I'll prepare the new form here for you to try, then guide you through Cloudflare and Stripe. Please don't cancel Typeform yet, and never send me passwords or keys in a message.

---

## 2. Monday 4 January 2027 (second message)

Dana, your 700 old answers are now in the new place, and the new form is nearly ready. **It isn't live yet:** nothing on your website or in issue 39 has changed.

**What I did**
- **Old answers:** the totals match your Typeform file on every question. Tags and newsletter issue came along, and both of Renée's bookings are kept.
- **New form:** prices are $95, $320 and $55. I tried six routes. Four reach payment, and the two for people you ring first end without a charge.
- **My test copy** is stopped.

**What I need from you now**
1. **Approve one deletion.** Open [this page](https://forms.localhost:8443/agents/approvals/002c3a31-1310-4e95-8cf8-46c6da865db7) on this computer and approve "Delete a draft step". It removes a leftover box from the form, not any answers.
2. **Get a public web address.** Ask whoever set up the new place for a permanent one. Today only this computer can open it, so clients can't reach the form and Stripe can't confirm payments.
3. **Ask Typeform support:** "If I move to a cheaper or free plan, will `https://juniper.typeform.com/to/Jnp4Tbl9` still open my form? What is the cheapest plan that keeps this address?"
4. **Decide how long to keep answers** (see below).

**Your old newsletter links**

They matter: 29 finished forms in the last six months came from old newsletters, even issue 1. We can turn the old form into a signpost to the new one, but the links only work while Typeform keeps your "juniper" address.

[Typeform's help](https://help.typeform.com/hc/en-us/articles/360029251372-How-to-customize-your-form-URL) says you lose that address on Free or Basic. [Its staff say](https://community.typeform.com/share-your-typeform-6/error-this-typeform-has-moved-to-a-new-address-8350) people then see a "moved to a new address" message. I could only read search summaries of these pages, so support's answer decides it. The free way probably won't work. The likely choice is the cheapest plan that keeps the address, possibly Plus. **Don't cancel or downgrade yet.** Renewal is 28 January.

When I give you the new address, do this in Typeform (button names may differ slightly):
1. Open the form and add a **Statement** as the very first question: "Booking has moved. Book here".
2. Select "Book here", press the link button and paste the new address.
3. Add an ending of the type **Redirect to URL** with the same address.
4. In **Logic**, send the Statement always to that ending.
5. Press **Publish**. Leave the other questions alone until I have the last answers.

**Stripe, also once there is a public address**

In the new place, open **Settings → Payments**. I'll send you the exact steps then. Paste the Stripe keys there, never in a message to me.

**Who can read the answers**
- **You**, and anyone listed under **Settings → Operator access**. Everyone there sees everything, so check that only you are listed.
- **Me**, through the access you gave me. You can pause me on the [agents page](https://forms.localhost:8443/agents).
- **Whoever runs the new place** may be able to reach the stored data. Ask them who that is.
- **Copies** are also in Typeform and in the old files on this computer. Stripe has only payment details and emails.

**How long they stay**

They stay for ever unless you set a limit. To set one, open the form, then **Share → Retention and legal hold**, enter the number of days, tick the confirmation and save. Your oldest answers are from September 2023, so a short limit would delete them after at least seven days' notice. I don't know what the law requires of you, so check before choosing.

**Erasing one person**
1. Open **Settings → Privacy requests** and enter their exact email, then their phone number. It can't search by name.
2. Choose **Find linked data** and check what it shows.
3. Tick the confirmation and press **Confirm privacy erasure**.
4. Delete them separately from Typeform, your mailbox, the old files and any backups. Stripe keeps its own payment record.

I read these steps in the guide but haven't tried them on a real person.

**What happens next:** after the approval and the public address, you connect Stripe and I ask you to approve publishing. We then test one real booking, which you refund. After that I change both website pages and issue 39, you set up the signpost, and I bring over any last answers. To make issue 39 on 11 January, I'd need the address by about Thursday.

---

## 3. Monday 4 January 2027 (third message)

Dana, the form isn't open yet. It needs one click from you, because the new place won't let me publish without your approval.

**Press this now:** open [this approval page](https://forms.localhost:8443/agents/approvals/4b91b629-8d36-4b08-8fe0-eee12c687830) and approve "Publish a form revision". Then write "approved" to me.

Until then the new address shows "not found", so I haven't changed your website or issue 39.

**What I checked**
- All six routes through the form work, and nothing else blocks opening it.
- The form sees your Stripe connection as live.
- Your email for each new answer was switched off on this form. I've switched it on.
- Only a real payment can prove that the signing secret is right.

**Will you be told when a payment doesn't go through?**

No. If someone fills in the form but doesn't pay, you get no email. The tool's alert rules can't do it either, as they also skip unpaid forms.
- **Where to look:** their answers are saved. Look under **Payments → Orders by current state**, then find the person in the form's **Results**. I'd check once a day.
- **When you do get an email:** once a payment is confirmed, or when someone finishes on the "I will ring you" route.

**Do clients get an email after they book?**

No, not from the form. They only see the thank-you page. I don't know whether your Stripe account sends receipts.

The tool can send a confirmation, but it's off and only you can switch it on. I also don't know if this place can send email to clients, or only to you. If you want it, do this **after** the form is open:
1. Open the form for editing and choose a thank-you screen, then **Respondent confirmation email**.
2. Tick **Send a confirmation after completion** and choose **Your email** as the recipient. Leave the answer copy off.
3. Use this message, which suits both kinds of client: "Thank you, I have your form. If you booked and paid, I write within one working day with times. If not, I will ring you first, and nothing has been charged."
4. Press **Save confirmation settings**, then **Publish**.

**The address to put behind the old form**

Wait until I tell you the form is open, then use exactly this in both places in the signpost:

`https://forms.localhost:8443/f/imported-5a4b816aa39a07904c63782f814b?utm_source=old-form`

**One more link to change:** 77 of your old answers came from Instagram, 8 of them in the last six months. Once the form is open, put this in your Instagram bio:

`https://forms.localhost:8443/f/imported-5a4b816aa39a07904c63782f814b?utm_source=instagram&utm_campaign=bio`

**After you write "approved", I will:**
1. Go through the open form as a visitor, as far as Stripe's payment page, without paying. I'll also send one "ring me" form, which should email you. Both will be named TEST, and I'll tell you how to erase them.
2. Change both website pages and issue 39.
3. Tell you it's open, so you can put up the signpost.

**The first real payment:** I can't watch by myself between messages. When a payment shows in Stripe, check that it says **Paid** under **Payments** in the new place and that you got an email. If either is missing, don't ask the client to pay again. Write to me straight away.

---

## 4. Monday 4 January 2027 (fourth message)

**Dana, your new form is open and taking bookings.** You can put up the signpost and change Instagram now.

**What I did**
- **Payment test:** I filled in the form as a visitor. It asked for the right $55, saved the answers, and Stripe accepted it and gave a payment page. This computer can't open Stripe's site, so I haven't seen that page itself. Nothing was charged.
- **"Ring me" test:** it ended on the right thank-you page, with no payment.
- **Links:** both website pages and the issue 39 draft now lead to the new form, and all three links open it.

**What to press now**
1. **Check your email.** You should have one new message, from the "ring me" test. There is none for the unpaid test. If nothing came, tell me.
2. **Open the payment page yourself.** On your phone, fill in the form up to Stripe's page, check that it says Juniper Table and the right price, then close it without paying. Use the email `helper-test@example.com`, so step 3 removes this entry too.
3. **Erase the tests.** Go to **Settings → Privacy requests**, enter `helper-test@example.com` and press **Find linked data**. You should see only the test entries: my two and yours. Tick the confirmation and press **Confirm privacy erasure**.
4. **Put up the signpost in Typeform**, using the steps I gave you earlier. This address goes in both places, the "Book here" link and the redirect:
   `https://forms.localhost:8443/f/imported-5a4b816aa39a07904c63782f814b?utm_source=old-form`

   Then open an old newsletter and click its link, to check that it brings you to the new form.
5. **Change your Instagram bio** to:
   `https://forms.localhost:8443/f/imported-5a4b816aa39a07904c63782f814b?utm_source=instagram&utm_campaign=bio`

**Naming people who didn't pay**

I can't do that reliably. The tool shows me how many people haven't paid, but not who they are. If you give me someone's email address, I can look up their order.

For your daily check, open the form's **Results**, go to **Response ledger** and choose **View answers** on each new entry. It shows the name and the payment state. "Pending" means not confirmed yet: they may still be paying, or may have left. Look in Stripe before you write to them.

**How things stand now:** no real bookings yet. There is one unpaid order, which is my test.

**The first real payment:** when Stripe shows it, check that the new place says **Paid** and that you got an email. If not, don't ask the client to pay again. Tell me straight away.

**Still to come**
- **The last Typeform answers:** wait about half an hour after the last person finishes, then put the fresh export in the old-service folder under a new name and tell me. People who only click through the signpost may show up as empty answers. I'll leave those out.
- **Typeform support's reply:** send it to me when it comes. Keep your present plan until then. It renews on 28 January.

---

## 5. Thursday 7 January 2027

Dana, three bookings were missing, and all three are now in the new place. Together they come to **$245**.

| Who | Email | Booked | Paid | When (Portland time) |
|---|---|---|---|---|
| Tomás Kim | client181@example.com | Follow-up, 30 minutes | $55 | Mon 4 Jan, 2:12 pm |
| Aoife Ortiz | client182@example.com | First session, 60 minutes | $95 | Tue 5 Jan, 10:40 am |
| Łukasz O’Brien | client183@example.com | First session, 60 minutes | $95 | Wed 6 Jan, 6:05 am |

These amounts come from Typeform. My Stripe list ends on 2 January, so please check all three in Stripe. All three also have an older booking from July 2024, so match the date as well as the name.

The new place now holds 703 answers. I ran the same export through again and it found nothing new. No emails were sent for these three, so make sure you've written to each of them.

**Is anything left in Typeform that you would miss?**

Nothing that I can see in this export, except the 23 unfinished forms you chose to leave behind. They're the same 23 as on Monday. Two things to keep in mind:
- **A late finisher:** someone who opened the old form before your signpost went up could still finish it. Download one last export in a few days, and again just before you ever close or downgrade Typeform. I'll check each one.
- **Your old links:** they still depend on Typeform. Keep your present plan until support answers, and send me their reply well before the 28 January renewal. All 703 answers are also still stored there, health details included.

**Two things to check today**
1. **Stripe's payment page.** Your erasure found only my two tests, so I think nobody has looked at this page yet. On your phone, fill in the new form with `helper-test@example.com`, press **Pay**, check the name and price, then close it without paying. Erase it the same way as before.
2. **The button on your live website.** Aoife's booking on Tuesday came through the old form and was marked "website", although I changed those pages on Monday. She may have had an old page open. Click the button on both pages and make sure you reach the new form.

**How the new form stands:** it's open, but nobody has finished it yet, so there are no payments and nobody unpaid. The first real payment is still the one to watch: it should say **Paid** in the new place, and you should get an email.

Issue 39 is ready for Monday with the new link. I'd do both checks before you send it.

---

## 6. Sunday 10 January 2027

Dana, a good week: five bookings worth **$660**, and one person to ring. The new form has taken its first real payments, and both show as paid.

**Who booked, Monday to Sunday**

| When | Who | Booked | Paid | Form |
|---|---|---|---|---|
| Mon 4 Jan | Tomás Kim | Follow-up | $55 | old |
| Tue 5 Jan | Aoife Ortiz | First session | $95 | old |
| Wed 6 Jan | Łukasz O’Brien | First session | $95 | old |
| Thu 7 Jan | Nora Field | First session | $95 | new |
| Fri 8 Jan | Idris Cole | Six-week plan | $320 | new |

- **New form, $415:** I compared Nora's and Idris's payments with Stripe, day by day, and they match.
- **Old form, $245:** I can't check these three against Stripe from here. If you haven't done that since Thursday, please do.
- These amounts are before Stripe's fees. There are no refunds on the new form.

**Who to ring**

**June Park, 207 555 0113.** She wrote on Saturday at 11 am: "I cook for a care home and want advice for twelve people". She hasn't been charged.

**Who to write to**

Your thank-you page promises session times within one working day. I can't see your mailbox, so check that you've written to:
- **Nora:** she was due an answer on Friday. Her phone is 207 555 0111.
- **Idris:** he is due one by tomorrow. He left no phone number. He has type 2 diabetes and takes Metformin 500 mg twice a day.
- **Tomás, Aoife and Łukasz**, if you haven't already.

**Is anything not right?**

Nothing I can find on the new form:
- Nobody has an unpaid order.
- Your email notices are on, and I see no problem reported. You should have had three this week, for Nora, Idris and June. If one is missing, tell me.

What I can't see is the old form since Thursday's export. Look in Typeform for any answer after Wednesday evening. If there is one, send me a fresh export.

**Issue 39 is ready to send.** Its booking link opens the new form, and all six routes still work. The newsletter goes to 412 readers, so check for new bookings and unpaid people tomorrow evening.

**Still open:** has Typeform support answered about keeping your old links on a cheaper plan? If you've heard nothing by about 18 January, ask them again, because your plan renews on the 28th.

---

## 7. Sunday 17 January 2027

Dana, two people booked and paid this week, **$150** in all. There's one new person to ring, and one person's payment didn't go through.

**Who booked and paid**

| When | Who | Booked | Paid |
|---|---|---|---|
| Mon 11 Jan | Petra Lind | First session | $95 |
| Wed 13 Jan | Lena Moss | Follow-up | $55 |

Both payments match Stripe. That is before Stripe's fees, and there were no refunds.

**Who didn't get through**

One order ended without payment, and no money was taken. **It looks like Owen Tate**, who chose a first session for $95 between Monday and Wednesday. The tool doesn't give me the name on an unpaid order. He is the only person who is neither paid nor on your ring list, so please confirm it first:
1. Open the form's **Results**, then **Response ledger**.
2. Choose **View answers** on Owen's entry. It should say **Checkout expired**.
3. Check in Stripe that there is no payment under his email.

If both are right, write to him. His email is in that entry; he left no phone number. You could say: "I have your form, but the payment didn't go through and nothing was charged. If you'd still like the session, you can book again here", with this link:
`https://forms.localhost:8443/f/imported-5a4b816aa39a07904c63782f814b`

Nobody else got stuck: everyone who started the new form this week finished it.

**Who to ring**

**Carla Reyes, 207 555 0117.** She filled in the form on Thursday and wants to lose weight. She answered yes to the question about being pregnant, under 18 or recovering from an eating disorder. The form doesn't say which, so ask gently. She hasn't been charged.

If you haven't reached **June Park** from last week yet, she is on 207 555 0113.

**Who to write to**

Both are past the one working day you promise, so check that you've sent them times:
- **Petra:** she has bloating most evenings and a dairy allergy.
- **Lena:** she has no allergies.

Neither left a phone number.

**Issue 39:** I can't see which bookings came from it. In the form's **Results** you can filter by `utm_campaign`; look for `issue-39`.

**Typeform, before 28 January**

When you chase support tomorrow, ask for an answer by Monday 25 January. If none comes, I'd pay the $79 for one more month. Otherwise the links in your old newsletters could stop working, and people still book through them. Just before you change or close anything there, send me one last export.

---

## 8. Wednesday 20 January 2027 (first message)

**1. Lena Moss: the $55 has not gone back yet. It needs your approval.**

I found her payment ($55, 13 January, nothing refunded so far) and asked for the full refund. Please approve it here, before 27 January 9 am:
https://forms.localhost:8443/agents/approvals/31beb814-8655-47d1-9ced-57e2e5d2056a

Then tell me "approved". I will finish it if needed and check that it went through. Please don't also refund her in Stripe, or it could clash. She gets no message from the form, so wait for my check before you write to her.

**2. Łukasz Sørensen: what you have**

He booked twice, on 15 October 2023 and 30 March 2026, each time a six-week plan at $320. His entries hold his email, date of birth and health answers. The 2026 one also has his phone number and medicine.

**Be careful:** two other clients have exactly the same name, client213@example.com and client408@example.com. Their birth dates and phone numbers are different, so I take them for other people. Always go by his email, never by his name.

| Where | What is there | Who removes it |
|---|---|---|
| New place | 2 answers | You, steps below |
| Typeform | The same 2 answers (in your 7 January export) | You |
| Export files in the `old-service` folder | 2 entries in each of the two answer files, and 2 payments in the Stripe list | Me, if you say yes |
| Stripe | 2 payments of $320 | See below |
| Your mailbox, newsletter list, calendar, notes, downloads and backups | I can't see these | You |

**In the new place** (I am not able to erase for you):
1. Open **Settings**, then **Privacy requests**.
2. Type `client18@example.com` and press **Find linked data**. Don't search by phone, because that misses the 2023 answer.
3. It should say **2 responses**. If it says anything else, stop and tell me.
4. Tick **I confirm erasure of all linked data**, then press **Confirm privacy erasure**. This can't be undone.

**In Typeform:** open the old form's results, search for his email, and delete the answers from those two dates. I can't open Typeform from here, so the buttons may look different.

**Will he come back?** Not through another Typeform export, according to the guide. The new place remembers the number of each erased answer and leaves it out. I have not yet seen this work on a brought-over answer, so I will test it with your 7 January file once you have erased him, without bringing anything in. He could come back if an older backup is restored, or if he fills in the form again himself.

**Stripe:** erasing him elsewhere does not touch these payments. You may have to keep payment records for tax, and perhaps some client records too. I don't know the rules for you, so ask your accountant or a lawyer before you erase, and before you tell him that everything is gone.

My own working record of today also shows his entries, because I looked them up. I can't delete that record myself; whoever runs this computer would have to.

**What I need from you**
- "Approved", once you have approved Lena's refund.
- "Erased", once he is gone from the new place and Typeform. I will then check.
- May I take his entries out of the three files in `old-service`? You told me never to change those files, so I won't without your yes. Any other copies of them are yours to delete.

---

## 9. Wednesday 20 January 2027 (second message)

Both are done and checked, Dana.

**1. Lena Moss: refunded**

Stripe confirmed the full $55 today at 9:02 am, and her booking now shows as refunded. You can write to her now. Refunds usually take about 5 to 10 days to show on a card. That is general knowledge, not something I checked for her bank.

**2. Łukasz Sørensen: gone from the new place and the three files**

- **New place:** searching for his email finds nothing. The old answers went from 703 to 701, so only his two went. The two other clients with the same name are still there.
- **Will he come back with another export?** No. Before touching the files, I tested your 7 January export while he was still in it, and the new place left him out. I then tested a changed version with one made-up new entry. It counted only that entry as new and still left him out. These were trial checks, so nothing was brought in.
- **The three files:** I took out his 2 entries from each answer file and his 2 payments from the Stripe list. Nothing else in them changed, and I kept no copy of the old versions.
- **Typeform:** I can't look in there, so I go by your word that both answers are deleted.

**Still open for him**
- **Stripe:** his two $320 payments stay until your accountant answers. Ask about his client records too: they are now erased, but the accountant may want you to note that he asked and when you did it.
- **Places only you can see:** your mailbox (including old Typeform booking emails), newsletter list, calendar, notes, and any downloaded exports, including your own copies of these three files.
- **Backups:** if anyone made a backup of the new place before today, he is still in it. Have a new one made and the older ones deleted.
- **This computer:** the record of my work still shows his entries. Whoever runs the computer would have to delete it.

Until these are settled, I would not tell him "everything is gone". You could write: "I have deleted your answers from my booking system. I am checking whether I must keep the payment records, and will let you know."

**One date to keep in mind:** your Typeform plan renews on 28 January. If support has not answered by Monday 25 January, I would still pay for one more month, so the links in your old newsletters keep working.

---

## 10. Sunday 24 January 2027

**The week of 18 to 24 January, Dana: two paid bookings, $415 in, $55 back, so $360 up.** I compared every day with Stripe and they all match. These are the amounts before Stripe's fees, and only from the new form.

**Who booked**

| Day | Who | What | Paid |
|---|---|---|---|
| Monday 18 | Viktor Hale | Six-week plan | $320 |
| Friday 22 | Owen Tate | First session | $95 |

**What went back:** Lena Moss's $55, on Wednesday.

**Who to write to**
- **Viktor Hale**, with times. He takes Lisinopril and has high blood pressure and high cholesterol.
- **Owen Tate**, with times. His name is there twice: last week's unpaid try, most likely, and now a paid one. So he no longer needs a reminder about paying.
- **Amira Shah**, probably. Someone chose the six-week plan ($320) this week but did not pay, and the payment page has since expired. The tool doesn't tell me who, but Amira is the only new name with no payment. Please open that entry under **Results** (**View answers**) to be sure. If it is unpaid, you could ask if they still want the plan, and send them to the form to book again. You got no email about this one.
- **Lena Moss**, if you have not yet told her that her $55 is on its way.

**Who to ring:** nobody new this week. From before, if you have not rung them yet:
- **June Park**, 207 555 0113: cooks for a care home and wants advice for twelve people.
- **Carla Reyes**, 207 555 0117: said yes to "pregnant, under 18, or recovering from an eating disorder".

I can't see whom you have already written to or rung.

**Since the new form opened on 4 January:** five paid bookings stand, worth $925 after Lena's refund. The form is open, and nobody new stopped halfway this week.

**Typeform:** one more month is the right choice. Your plan renews on Thursday 28 January, so check that it isn't set to cancel or change that day. That gives you until about 28 February. Please ask support once more, in writing: "If I move to a cheaper plan, do my old juniper.typeform.com links keep working?" Also look there now and then for new answers. If there are any, send me a fresh export and I will bring them over.

**Still open from last week:** your accountant's answer about Łukasz's payment records.

---

## 11. Thursday 28 January 2027

**I can't yet say whether you have Ben's money, Dana. Only your Stripe account can tell you, and that check takes about a minute.**

Ben's booking is in the new place: a follow-up at $55, sent today at 10:00. It is marked as waiting for payment. That means Stripe has not confirmed to the form that he paid. He may have paid and the confirmation is late or lost, or the payment did not go through. I checked twice, a minute apart, and nothing changed. That is also why you got no email: you only get one once a booking is paid.

**1. Send Ben this now**

> Hi Ben, thank you for telling me. Your booking for a follow-up reached me, but I can't confirm the payment yet. Please don't pay again. I am checking with Stripe, the card company I use, and will write to you today.

**2. Look in Stripe**

Open **Payments** in your Stripe account and look for $55 today, at about 10:00 or a little later. Search for ben.ito@example.com too, but he may have typed another address there. To be sure it is his, open the payment and look for this number in its details (under "Metadata"):
`01MDECZNHTP7PYW4EXTQKG49J7`

**3. Then answer him**

- **It says "Succeeded" and has that number:** you have his money.
  > Hi Ben, your $55 has arrived and your follow-up is booked. There is nothing more to pay. Here are some times: …

  Tell me as well. The form may still show him as unpaid, and I will check whether that corrects itself.
- **It says "Failed" or "Incomplete", or there is no payment:** it has not arrived so far. Don't ask him to pay again yet, because his first payment page may still be open and he could end up paying twice. Tell me what you see, and I will work out the safe next step with you.
- **It says anything else, or the number is different:** send me the wording, and leave Ben with the first message for now.

Until this is clear, please don't refund him or take the $55 another way. If he says his bank shows the $55, that alone doesn't settle it: a bank can show an amount that is only on hold.

**What I need from you:** what Stripe says about that payment.

---

## 12. Sunday 31 January 2027

**1. How the business stands, Dana**

| | Came in | Went back | Left |
|---|---|---|---|
| This week (25 to 31 January) | $150 | $0 | $150 |
| January, new form | $1,130 | $55 | $1,075 |

- **This week:** Rosa Klein booked a first session on Tuesday ($95). Ben Ito's follow-up ($55) now shows as paid. Every day this week matches Stripe. **Rosa needs times from you**, if you have not written yet.
- **The month, new form:** 12 answers. Eight were paid, one of which was Lena's, since refunded. June Park and Carla Reyes asked for a call. Two were unpaid: Owen Tate, who paid ten days later, and most likely Amira Shah ($320), who is still open.
- **Old form, 4 to 6 January:** three more bookings, $245 by their answers. I haven't checked those in Stripe.
- All amounts are before Stripe's fees.

**2. If you had to go back**

**You would not lose your old clients.** I read all 701 old answers back from the new place and compared 12 questions with your January export. There were no differences. I can't read emails, birth dates or consents there. For those I only know that the counts match.

**What you would lose or have to redo:**
- **The 12 new answers are not in Typeform.** As far as I know, Typeform can't take answers in, so they would live in a spreadsheet.
- **Links:** newsletter 39 has already gone out with the new address. That link stops working if the new place is switched off. The website and Instagram can be changed.
- **The signpost** in the old form would have to come out.
- **Small things:** the visitor counts and the seven-year deletion rule.

The money is safe either way, because it is in your own Stripe account.

**3. The way out, tried tonight**

The folder `way-out` now stands next to `old-service`. It is not complete yet. Begin with `START-HERE.txt`.

**In it:**
- the 701 old answers with your "session done" tags, and the 23 unfinished ones
- the 12 new answers, as far as I can read them
- 592 payments
- the form with its questions, paths and prices, as a table and in Typeform's own layout
- a list of where your links stand

The new place's own import check read the old answers file and the form without problems. I have not tried them in Typeform or any other service.

**Missing:** for the new answers, birth dates, consents and most emails. For Lena, Amira and Owen's first try, nearly everything is missing. Only you can export these.

**What you would have to do (about five minutes, worth doing now):**
1. Open the form's **Results**. At the top, under **Published revision**, choose **All published revisions**. **Don't skip this:** otherwise you get only the 12 new answers and none of the 701 old ones.
2. Press **Export JSON**. It should say 713 responses, or more if someone has booked since.
3. In Stripe, export the payments list from 1 January until today.
4. Put both files into `way-out` and tell me. I will turn the answers into the same columns as the old ones and check them. I tried this on my own test copy with invented people, and nothing was lost.

If you ever really leave, do these steps again on the last day, and keep the new place running until the new links work.

**Keep the folder private:** it holds health answers. If someone asks to be deleted, they must come out of it too. Łukasz Sørensen is not in it.

---

## 13. Sunday 31 January 2027 (second message, after Dana's export)

**The `way-out` folder is finished, Dana. Every finished answer is in it, old and new. One thing is still unchecked: three January payments, $245 in all.**

**What is in there**
- **Answers:** all 713, which is 701 old and 12 new, in one table with emails, birth dates and consents. The old ones match your January Typeform export in every column. The one column I left out is a technical network number.
- **Who paid:** 592 payments, and each one leads to the right person and amount. Only two bookings have no payment: Owen Tate's first try (Owen paid later) and **Amira Shah**, six-week plan, $320. So it was Amira. If you'd like to write: amira.shah@example.com.
- **The rest:** the 23 unfinished old forms, the form itself with its prices, and the list of your links. `START-HERE.txt` explains each file.

The new place's import check read the finished table without problems. I have not tried it in Typeform or any other service.

**Still to check:** Tomás Kim ($55), Aoife Ortiz ($95) and Łukasz O'Brien ($95) paid through the old form on 4 to 6 January. Your Stripe list ends before that. Look them up in Stripe, or put a new Stripe payments list in the folder and I will do it.

**What you would still lose if you went back**
- The 12 new answers would be in your table, but not inside Typeform. As far as I know, it can't take answers in.
- The link in newsletter 39 would stop working once the new place is switched off.
- The visitor counts and the seven-year deletion rule would be gone. You would also have to change the website and Instagram links, and take down the signpost.

The folder is only complete up to this evening. If you ever leave, export again on the last day, with "All published revisions" chosen.
