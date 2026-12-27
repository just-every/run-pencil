# Answer paths

An answer path sends people to a different next screen depending on what they answered. Use it to ask a follow-up only to people who need one, to skip questions that do not apply, or to end different groups on different completion screens. This page explains how paths work and how to set them up.

## How a path is chosen

Every question has two things that decide where a respondent goes next:

1. **Rules**, which you add in the **Answer paths** section of the question's settings. They are checked in the order shown, and the first rule that matches wins.
2. A **Default next screen**, used when no rule matches. It is always required.

If an answer matches no rule, the person goes to the default. A flow with no rules at all is simply a straight line of default screens.

A rule belongs to one question and by itself looks only at that question's own answer. To look at several answers at once, choose **Match several conditions** on the rule and join earlier answers with **All conditions (AND)** or any of them. Totals and other values worked out from answers, and earlier answers repeated in later wording, are described under [Calculations](build-a-form.md#calculations).

## Add a rule

1. Select a question in the builder.
2. In **Answer paths**, choose **Add rule**. It appears as **Rule 1**.
3. Choose what to match (see the table below).
4. Under **Then go to**, choose any other question or any completion screen. Welcome screens cannot be a destination.
5. Choose **Save**.

Rules run top to bottom. Use the arrows next to a rule to move it earlier or later, and **Remove rule** to delete it. The panel reminds you: first matching rule wins, in this order, otherwise the default next screen.

Changing a question's type clears its rules, because a rule written for one type makes no sense for another.

## What you can match

A rule on one of these question types compares the answer directly. On every other type, such as short text, long text and email, **Add rule** starts with conditions, for example whether the question **is answered** or **is blank**.

| Question type | What a rule can ask |
|---|---|
| **Single choice**, **Dropdown** | Is the answer a particular choice? You pick it under **Answer**. |
| **Yes / No** | Is the answer **Yes** or **No**? |
| **Consent** | Was it **Accepted** or **Declined**? |
| **Multiple choice** | Does the answer **contains any of** the ticked choices, or **contains all of** them? |
| **Rating**, **NPS**, **Number** | Compare the number with a value you enter: **is**, **is greater than**, **is at least**, **is less than**, **is at most**. |
| **Date** | The same five comparisons, against a date. |
| **Priority** | Either **is** an exact complete ordering that you build, or compare one option's position, using **Option** and **Rank**, with the same five comparisons. |

For a rating, NPS or number rule, the number box under the comparison is labelled **Rating**.

## An example

This is an illustration, not something Pencil adds for you. Say your flow has an NPS question, then "What went wrong?", then "What did we get right?", then a completion screen.

On the NPS question:

- **Rule 1**: **Match** is at most, the number **6**, **Then go to** "What went wrong?".
- **Rule 2**: **Match** is at least, the number **9**, **Then go to** "What did we get right?".
- **Default next screen**: the completion screen.

A person who scores 4 is asked what went wrong. A person who scores 10 is asked what went right. A person who scores 8 matches nothing and goes straight to the completion screen. Each of the two follow-up questions needs its own **Default next screen** too, normally the completion screen.

## Required questions and skipped questions

A required question only blocks people who reach it. A person routed around it can finish without seeing or answering it. Their response contributes nothing to that question’s answer distribution. [Compare revisions](results.md#read-the-answers) separately shows how many of all responses on each revision answered it.

The progress line respondents see (for example **Question 2 of 3** and **1 remaining**) counts only the questions they can still reach given their answers so far. If someone goes back and changes an answer, Pencil works out their path again and drops any answers they gave on screens that are no longer on it.

For example, a studio could ask **Project type** with **Poster** and **Website** as single choices. Make that question required. Set its default to **Print size** and add one rule for **Website** that goes to **Page count**. Make both details required. Set the default on **each** detail to **Project reference**, then send that question to the completion screen. Otherwise a poster request could continue into the website questions.

## Test the paths

Choose **Preview draft** and answer as different kinds of respondent. After each screen, choose **Inspect answer path**. **Evaluated path** lists every rule on every screen visited, for example "Rule 1: matches" or "Rule 2: does not match", marks the one that was **chosen**, and says whether the next screen came from the first matching rule or the default path. Nothing you do in a preview is recorded. See [Build a form](build-a-form.md#preview-your-flow).

Try both routes, then change your mind. Enter a print size, go **Back** to **Project type** and choose **Website**. Check that **Page count** is required and **Print size** has disappeared. Switching back to **Poster** should ask for the size again. Before sharing, decide whether clients need to [review their answers or finish later](publish-and-share.md#what-respondents-see).

## What publishing checks

When you choose **Publish**, Pencil checks the whole flow before it makes a revision:

- Every rule points at a question and choice that exist, and every destination is a real question or completion screen.
- The first step is the welcome screen, or the first question if there is none.
- Every step can be reached from the start by at least one path. A question you have just added is not connected yet: point an earlier question's rule or **Default next screen** at it first, or Publish refuses it as unreachable.
- Every possible path ends at a completion screen, and none loops back on itself.
- Every question has a prompt, every choice question has valid and distinct options, and there is at least one question.

If anything fails, Pencil lists every step involved with the reason. It creates no revision and your draft stays editable, so you can fix all the problems at once and publish again. Continue with [Publish and share](publish-and-share.md).
