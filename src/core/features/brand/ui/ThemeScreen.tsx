import type { CSSProperties, ReactNode } from 'react'
import type { FormTheme } from '../../../shared/formTheme'

export function publishedThemeAssets(revisionId: string) {
  return `/api/public/brand/themes/${encodeURIComponent(revisionId)}`
}

export function draftThemeAssets(themeId: string) {
  return `/api/app/brand/themes/${encodeURIComponent(themeId)}`
}

export function ThemeScreen({ theme, assets, kind, children }: {
  theme?: FormTheme
  assets: string
  kind: string
  children: ReactNode
}) {
  if (!theme) return children
  const layout = theme.layouts[kind === 'welcome' || kind === 'completion' ? kind : 'question']
  const imageStyle = {
    backgroundImage: `url("${assets}/image")`,
    backgroundPosition: `${theme.focalX}% ${theme.focalY}%`,
    filter: `brightness(${100 + theme.brightness}%)`,
  } satisfies CSSProperties
  return <div className="theme-screen" data-desktop={theme.image ? layout.desktop : undefined} data-phone={theme.image ? layout.phone : undefined}>
    {theme.font && (theme.questionFont === 'custom' || theme.answerFont === 'custom') ?
      <style>{`@font-face{font-family:"Form Theme Upload";src:url("${assets}/font") format("woff2");font-display:swap}`}</style> : null}
    {theme.image ? <div className="theme-screen-image" aria-hidden="true" style={imageStyle} /> : null}
    {children}
  </div>
}
