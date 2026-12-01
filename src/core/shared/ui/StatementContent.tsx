import Markdown from 'react-markdown'
import { useState } from 'react'
import type { FlowStep } from '../../app/api'
import { statementImage, statementUrl } from '../statement'
import './statement.css'

type TextNode = { type: string; value?: string; children?: TextNode[] }

export function StatementContent({ step, origins, recall, headingLevel = 3 }: { headingLevel?: 2 | 3; step: FlowStep; origins: readonly string[]; recall: (text: string) => string }) {
  const image = statementImage(step, origins)
  // Substitute only parsed text nodes so answers cannot introduce formatting, links or markup.
  const references = new Set(step.helperText?.match(/\{\{[^{}]*\}\}/g) ?? [])
  function recallText() {
    const visit = (node: TextNode) => {
      if (node.type === 'text' && typeof node.value === 'string') node.value = node.value.replace(/\{\{[^{}]*\}\}/g, token => references.has(token) ? recall(token) : token)
      node.children?.forEach(visit)
    }
    return visit
  }
  return <div className="statement-content">
    {step.helperText ? <Markdown skipHtml unwrapDisallowed remarkPlugins={[recallText]}
      allowedElements={['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'strong', 'em', 'ul', 'ol', 'li', 'a', 'br']}
      components={{
        h1: headingLevel === 2 ? 'h2' : 'h3', h2: headingLevel === 2 ? 'h3' : 'h4',
        h3: headingLevel === 2 ? 'h4' : 'h5', h4: headingLevel === 2 ? 'h5' : 'h6', h5: 'h6', h6: 'h6',
        a: ({ href, children }) => {
          const url = href && statementUrl(href, origins)
          return url ? <a href={url} rel="noreferrer">{children}</a> : <>{children}</>
        },
      }}>{step.helperText}</Markdown> : null}
    {image ? <StatementImage key={`${step.id}:${image.src}`} {...image} /> : null}
  </div>
}

function StatementImage({ src, alt }: { src: string; alt: string }) {
  const [visible, setVisible] = useState(false)
  return visible
    ? <img src={src} alt={alt} referrerPolicy="no-referrer" />
    : <button className="secondary-button focus-ring" type="button" onClick={() => setVisible(true)}>Load image: {alt}</button>
}
