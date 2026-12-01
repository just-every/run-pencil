import { globSync, readFileSync } from 'node:fs'
import ts from 'typescript'
import { literalContractLoop } from './contract-title.mjs'

const budget = JSON.parse(readFileSync('test-budget.json', 'utf8'))
const files = globSync(['*.{test,spec}.*', 'tests/**/*', 'src/**/*', 'scripts/**/*'], { exclude: ['src/base/**'] })
  .filter(file => /\.(test|spec)\.[cm]?[jt]sx?$|^scripts\/[^/]+\.check\.mjs$/.test(file))
const browserFile = /^tests\/(e2e|admission|local|release-browser)\//
const registrationNames = new Set(['test', 'it', 'contract'])
const modifiers = new Set(['concurrent', 'fails', 'only', 'skip', 'todo'])
const conditions = new Set(['runIf', 'skipIf'])

function countFile(file) {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
  const registrars = new Set(registrationNames)
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement)) continue
    const imports = statement.importClause?.namedBindings
    if (imports && ts.isNamedImports(imports)) {
      for (const { propertyName, name } of imports.elements) {
        if (propertyName && registrationNames.has(propertyName.text)) registrars.add(name.text)
      }
    }
  }
  let count = 0
  function visit(node, bindings = new Map(), unknownLoop = false) {
    if (ts.isForOfStatement(node)) {
      const loop = literalContractLoop(node, bindings)
      if (loop) {
        for (const value of loop.values) visit(node.statement, new Map([...bindings, [loop.name, value]]), unknownLoop)
        return
      }
      unknownLoop = true
    } else if (ts.isForStatement(node) || ts.isForInStatement(node) || ts.isWhileStatement(node) || ts.isDoStatement(node)) {
      unknownLoop = true
    }

    if (ts.isCallExpression(node)) {
      const factory = ts.isCallExpression(node.expression)
      const call = factory ? node.expression.expression : node.expression
      const direct = !factory && ts.isIdentifier(call) && registrars.has(call.text)
      const member = ts.isPropertyAccessExpression(call) && ts.isIdentifier(call.expression) &&
        (registrars.has(call.expression.text) || call.expression.text === 'describe')
      if (member && ['each', 'for', 'extend'].includes(call.name.text)) {
        throw new Error(`${file}: use a literal registration loop or teach the budget check this registration API.`)
      }
      if (direct || (member && registrars.has(call.expression.text) && (factory ? conditions : modifiers).has(call.name.text))) {
        if (unknownLoop) throw new Error(`${file}: test registration loop must use a literal list.`)
        count++
        // A registration counts once. Calls inside its body are scenario steps.
        return
      }
    }
    ts.forEachChild(node, child => visit(child, bindings, unknownLoop))
  }
  visit(source)
  return count
}

let registrations = 0
let expanded = 0
for (const file of files) {
  const count = countFile(file)
  registrations += count
  expanded += count * (browserFile.test(file) ? 2 : 1)
}

console.log(`Pencil test budget: ${registrations} registrations, ${expanded} project cases across runner projects, cap ${budget.maxTests}.`)
if (!process.argv.includes('--count')) {
  if (!Number.isSafeInteger(budget.maxTests) || budget.maxTests < 1 || budget.cap !== budget.maxTests || registrations > budget.maxTests) {
    throw new Error('Test registrations must fit the shared cap recorded in test-budget.json.')
  }
  if (budget.currentRegistrations !== registrations || budget.currentProjectExpandedCases !== expanded) {
    throw new Error('Update the measured counts in test-budget.json to match the budget check.')
  }
}
