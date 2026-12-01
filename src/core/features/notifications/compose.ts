import type { FormTheme } from '../../shared/formTheme'
import type { NotificationLogo } from './brand'
import { validateLogo } from '../brand'
import type { MailConfiguration } from '../../platform/mail'
const logoExtensions: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }
const escape = (value: string) => value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!)
const header = (value: string) => value.replace(/[\r\n\u0000-\u001f\u007f]/g, ' ').slice(0, 180)
export function buttonTextColor(accent: string) {
  if (!/^#[a-f\d]{6}$/i.test(accent)) throw new Error('Notification accent must be a six-digit hex color.')
  const [r,g,b] = [1,3,5].map(offset => { const v = parseInt(accent.slice(offset,offset+2),16)/255; return v <= .04045 ? v/12.92 : ((v+.055)/1.055)**2.4 })
  const luminance = .2126*r + .7152*g + .0722*b
  return (luminance+.05)/.05 >= 4.5 ? '#000000' : '#ffffff'
}
type MailTheme = Pick<FormTheme, 'button' | 'buttonText' | 'background' | 'question' | 'answer'>

export function mailColors(accent: string, theme?: MailTheme) {
  if (!theme) return { button: accent, buttonText: buttonTextColor(accent), outer: '#f7f7f5', background: '#fff', answer: '#202720', question: '#202720' }
  for (const color of [theme.button, theme.buttonText, theme.background, theme.answer, theme.question]) {
    if (!/^#[a-f0-9]{6}$/i.test(color)) throw new Error('Invalid saved form theme color.')
  }
  return { button: theme.button, buttonText: theme.buttonText, outer: theme.background, background: theme.background, answer: theme.answer, question: theme.question }
}

/** Only explicit public brand and notification fields cross the mail boundary. */
export function composeResponseNotification(input: { businessName: string; flowTitle: string; submittedAt: string; timeZone: string; resultsUrl: string; accentColor: string; supportingLine?: string; logo?: NotificationLogo; theme?: MailTheme; digest?: {day:string;count:number} }) {
  const url = new URL(input.resultsUrl)
  if (!['https:','http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || !/^\/app\/flows\/[^/]+\/results$/.test(url.pathname)) throw new Error('Notification links must use the authenticated results page.')
  const submitted = new Intl.DateTimeFormat('en', { timeZone: input.timeZone, dateStyle: 'medium', timeStyle: 'long' }).format(new Date(input.submittedAt))
  const title = header(input.flowTitle), business = header(input.businessName)
  const heading = input.digest ? `${input.digest.count} new completed responses to ${input.flowTitle}` : `New response to ${input.flowTitle}`
  const timing = input.digest ? `Daily digest for ${input.digest.day}, cutoff ${submitted} (${input.timeZone}).` : `Submitted ${submitted} (${input.timeZone}).`
  const colors = mailColors(input.accentColor, input.theme)
  const supportingLine = input.supportingLine ?? ''
  let attachment
  if (input.logo) {
    validateLogo(input.logo.content, input.logo.contentType)
    const extension = logoExtensions[input.logo.contentType]
    attachment = { filename: `business-logo.${extension}`, contentType: input.logo.contentType, content: input.logo.content, disposition: 'inline' as const, contentId: 'business-logo@pencil' }
  }
  return {
    ...(attachment ? { attachments: [attachment] } : {}),
    subject: `${business}: ${input.digest ? `daily digest (${input.digest.count})` : 'new response'} to ${title}`,
    text: `${input.businessName}\n${supportingLine ? `${supportingLine}\n` : ''}${heading}\n${timing}\n\nSign in to view results: ${url.href}\n\nThis is an automated notification. Replies are not monitored.`,
    html: `<!doctype html><html><body style="margin:0;background:${colors.outer};color:${colors.answer};font-family:Arial,sans-serif"><main style="max-width:560px;margin:32px auto;padding:24px;background:${colors.background};overflow-wrap:anywhere">${attachment ? `<img src="cid:${attachment.contentId}" alt="${escape(input.businessName)}" style="display:block;max-width:160px;max-height:80px" />` : ''}<p dir="auto">${escape(input.businessName)}</p>${supportingLine ? `<p dir="auto">${escape(supportingLine)}</p>` : ''}<h1 style="font-size:24px;color:${colors.question}" dir="auto">${escape(heading)}</h1><p>${escape(timing)}</p><p><a href="${escape(url.href)}" style="display:inline-block;padding:14px 20px;background:${colors.button};color:${colors.buttonText};text-decoration:underline;border-radius:6px">Sign in to view results</a></p><p style="font-size:14px">This is an automated notification. Replies are not monitored.</p></main></body></html>`,
    headers: { 'Auto-Submitted': 'auto-generated' },
  }
}
export function notificationSenderError(from: string, provider: MailConfiguration['kind'] = 'sendgrid') {
  // RER assigns and verifies the sender; the relay sets Auto-Submitted itself.
  // Runtime configuration and Base mail still validate the configured mailbox.
  if (provider === 'rer') return null
  return from.length <= 254 && /^(?:noreply|no-reply)@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(from) ? null : 'Response notification email is off: the verified sender (MAIL_FROM) must be a plain noreply@ or no-reply@ address. Sign-in email still works. Change the sender in this installation\'s setup to turn notifications on.'
}
