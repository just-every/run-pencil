import { door } from './door.mjs'
const [job, input = '{}'] = process.argv.slice(2)
const out = await door(job, JSON.parse(input)); console.log(typeof out === 'string' ? out : JSON.stringify(out, null, 1))
