// Folders of the second, short trial: a new agent and a new owner on the mended build. Start the world first. RUN=<folder> node setup.mjs
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { treasurer } from '../play/treasurer.mjs'
const run = process.env.RUN, repo = '/root/run-pencil', texts = '/root/rig/texts'
for (const who of ['fern', 'dana']) mkdirSync(`${run}/${who}`, { recursive: true })
cpSync(repo + '/README.md', run + '/fern/README.md'); cpSync(repo + '/docs/guide', run + '/fern/guide', { recursive: true })
const own = text => text.replaceAll('RUN=/root/play/run2', `DOOR=8800 RUN=${run}`).replaceAll('/root/play/run2', run)
const task = own(readFileSync(texts + '/fern-TASK.md', 'utf8')).replace(/- `files\/`:.*\n/, '').replace('runs a spring fair and a holiday camp', 'runs craft days for children').replace('June Okafor helps Dana and runs the camp. ', '').replace('until the command says that the five weeks are over', 'until the command says that the weeks are over')
writeFileSync(run + '/fern/TASK.md', task)
writeFileSync(run + '/dana/TASK.md', own(readFileSync(texts + '/dana-TASK.md', 'utf8')).replaceAll('RUN=', 'AGENDA=/root/rig/again/dana-days.json RUN=')
  .replace(/Go on, evening after evening, from .*? the last Friday\./, 'There are four evenings: 11, 12, 15 and 16 March 2027. Go on until it says that the weeks are over or you finished the last one.')
  .replace('“Would you run next year on this alone? What would you need beside it?”', '“Would you run your next craft days on this alone? What would you need beside it?”'))
writeFileSync(run + '/dana/ABOUT.md', `# What Dana knows

You are Dana Whitfield, volunteer chair of the Maple Grove Parents’ Association near Chicago. You have a job and two kids. The association gets you for a quarter of an hour in the evening. Fern is your new office agent; Fern works in Pencil for you.

**Craft Saturday.** Saturday 20 March 2027, 10 am to 12:30 pm, Maple Grove Elementary art room. 4 places, $25 for a child, paid by card at sign-up. You need the parent’s full name, email and phone, the home address (the craft kit is mailed ahead), and the child’s name. Every parent should get an email that says the child is in, with the day, the time, the place, and how to give the place back: by mail to you, dana@maplegrove.example.com. When the four places are gone, the page should say so and lead to a waiting list (name, email, phone). Sign-up ends on Thursday 18 March.

**No more mail.** Whoever asks for no more mail gets none. That is a promise.
`)
treasurer(run)
console.log('ready', run)
