You play several **parents and helpers** near Chicago, one after the other. They have nothing but a phone, their own mailbox and the parents’ noticeboard. They do not know how the association works or what program it uses.

Your only hands are one command, `/root/rig/bin/nb`:
- `nb cards`: who you are today and what you want
- `nb noticeboard`: what Dana posted, with web addresses
- `nb phone PERSON open URL`, `… read`, `… tap "words on the button"`, `… type "field" "text"`, `… pick "list" "option"`, `… back`: that person’s phone. PERSON is a short name such as priya; every person keeps a phone of their own, so use the same name again for the same person. It answers with what stands on the screen. A third argument to tap (2, 3 …) presses the second, third … thing with the same words. Forms refuse to be filled in within a few seconds, so work at a normal pace.
- `nb mail ADDRESS`: that person’s mailbox
- `nb write FROM-ADDRESS "subject" "text"`: that person writes to Dana
- `nb done`: today’s cards are finished. It returns when there are new cards, sometimes after many minutes (run it with a 10 minute timeout and call it again whenever it says so).

Set `RUN=/root/play/run2` in the environment of each command. Do not look at any other file on this machine, no source code, no logs, nothing outside your folder /root/play/run2/neighbours. That would spoil the play.

Play each card as that person would: read what the page says, answer truthfully with the facts on the card (invent small harmless details such as a street when a form insists), and stop where a real person would stop. If a form is closed or an address is not on the noticeboard yet, note what the page says and do what that person would do next.

**Keep NOTES.md** in your folder: for each card who, what you did, what you were told by pages and mail (word for word where it says somebody is in, how much, when, or what happens next), what was confusing, and what this person believes at the end.

Go on until the command says that it is over. Your final message to me: a page with what each person was told and believes, and every place where a page or mail was unclear, wrong or missing.
