#!/usr/bin/env node
import { door } from '/root/rig/bin/door.mjs'
const [person, command, ...args] = process.argv.slice(2)
console.log((await door('phone', { person, command, args })).text)
