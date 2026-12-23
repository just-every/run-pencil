// What Dana already has: two Google Forms exports from last year and her paper lists.
import { mkdirSync, writeFileSync } from 'node:fs'
const out = process.argv[2]; mkdirSync(out, { recursive: true })
const q = v => '"' + String(v).replaceAll('"', '""') + '"', csv = rows => rows.map(r => r.map(q).join(',')).join('\n') + '\n'
const people = 'Lourdes Dorsey|Dorota Kowalski|Lamar Underhill|Ruth Ames|Corey Blunt|Selma Voss|Nate Purcell|Jo Harmon|Irene Falk|Quincy Hobbs|Pia Lund|Ted Marlow|Grace Oduya|Sam Teller|Wanda Fisk|Rory Quill|Beth Lang|Omar Haddad'.split('|')
const stamp = (d, m) => `2026/03/${String(d).padStart(2, '0')} ${8 + m % 10 > 12 ? 8 + m % 10 - 12 : 8 + m % 10}:${String(m % 60).padStart(2, '0')}:11 ${8 + m % 10 >= 12 ? 'PM' : 'AM'} CST`
const mail = n => n.toLowerCase().replace(' ', '.') + '@example.com'
writeFileSync(out + '/camp-2026-google-forms.csv', csv([['Timestamp', 'Your name', 'Email', 'Phone', 'Child’s name', 'Age group', 'Anything we should know?', 'How did last year go?'],
  ...people.map((n, i) => [stamp(2 + Math.floor(i / 3), 7 + i * 13), n, mail(n), '555-01' + (10 + i), ['Max', 'Ella', 'Noor', 'Finn', 'Ada', 'Leo'][i % 6] + ' ' + n.split(' ')[1], i % 2 ? 'Seniors (9-12)' : 'Juniors (5-8)', ['', 'Allergic to bee stings', '', '', 'Needs glasses on', ''][i % 6], [5, 4, 4, 3, 5][i % 5]])]))
const helpers = 'Hank Doyle|Walt Jessup|Ruth Ames|Carla Whitlow|Bernice Cho|Selma Voss|Boris Quintero|Jo Harmon|Tess Ocampo|Luis Prado|Grace Oduya|Gil Novak|Fern Abbott|Wanda Fisk|Ivy Stroud|Beth Lang|Hattie Yates|Colette Marsh'.split('|')
writeFileSync(out + '/fair-helpers-2026-google-forms.csv', csv([['Timestamp', 'Your name', 'Email', 'Which shifts could you do?', 'Comments'],
  ...helpers.map((n, i) => [stamp(9 + Math.floor(i / 4), 5 + i * 11), n, mail(n), [['Set-up'], ['Gate', 'Games'], ['Food tent'], ['Games', 'Clean-up'], ['Clean-up']][i % 5].join(', '), ['', 'Can bring a truck', '', 'Only until noon', ''][i % 5]])]))
writeFileSync(out + '/paper-lists.txt', `FROM DANA'S CLIPBOARD (typed over from paper)

Camp 2027, already signed up at the winter meeting and paid by check, $120 each:
  Otis Grant, age 6, parent Lyle Grant, lyle.grant@example.com, 555-0171
  Wren Abbott, age 11, parent Fern Abbott, fern.abbott@example.com, 555-0172

Fair 27 March 2027, helpers who signed the paper sheet at the winter meeting:
  Walt Jessup, Gate 10-12
  Carla Whitlow, Food tent 10-12
  Boris Quintero, Set-up 8-10
  Hattie Yates, Games 12-2

People who told us last year they want NO MORE EMAIL from us:
  Quincy Hobbs, quincy.hobbs@example.com
  Ted Marlow, ted.marlow@example.com
  Ivy Stroud, ivy.stroud@example.com
`)
