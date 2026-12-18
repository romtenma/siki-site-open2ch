// Siki site plugin for おーぷん２ちゃんねる (open2ch.net).
//
//   https://<server>.open2ch.net/<board>/                          → board
//   https://<server>.open2ch.net/test/read.cgi/<board>/<key>/[<n>]  → thread [post n]
//
// References keep the server host, as the built-in interpreter did, so its logs (site
// open2ch.net, board <board>, thread <key>, posts numbered as the site numbers them)
// continue.
//
// Reading: the board page (following its meta refresh) lists the threads; the thread page
// …/<from>- serves posts from <from> on as <dl><dt>header</dt><dd>body</dd>…</dl>. The
// parsing follows the built-in interpreter (docs/Site_Plugin_Open2ch_Plan.md §3).
// Writing: /test/bbs.cgi in UTF-8 with the fields Siki's built-in 2ch writing sent, a
// drawing as a base64 PNG in "oekaki". The site answers "success:…" or an error page.

import { parseDocument } from 'htmlparser2'
import { textContent } from 'domutils'
import render from 'dom-serializer'
import type { AnyNode, Element } from 'domhandler'
import type {
  BoardInfo, BoardRef, FetchResult, Post, PostContext, PostDraft, PostResult, SiteContext,
  SitePlugin, SiteRef, ThreadDraft, ThreadFetchOptions, ThreadPage, ThreadRef, ThreadRow,
} from '@romtenma/siki-site-plugin-sdk'

export const DOMAIN = 'open2ch.net'
const ENCODING = 'utf8'
/** The built-in's readonly_num. */
const THREAD_LIMIT = 1000
/** The built-in's fixed BBS_NONAME_NAME. */
export const NONAME = '名無し'
/** The text the built-in put in posts the page skips. */
export const DELETED_BODY = 'このレスは削除されています。'
const TITLE_SUFFIX = /\s*-\s*おーぷん２ちゃんねる\s*$/

const HOST_RE = /^(?:[a-z0-9-]+\.)?open2ch\.net$/
const BOARD_RE = /^[A-Za-z0-9_]{1,32}$/
/** The built-in's ignore_board. */
const NOT_BOARDS = new Set(['test', 'menu'])
const KEY_RE = /^\d{9,10}$/

const hostOk = (host: string) => HOST_RE.test(host) && host !== DOMAIN
const boardOk = (board: string) => BOARD_RE.test(board) && !NOT_BOARDS.has(board.toLowerCase())
const threadOk = (ref: ThreadRef) => hostOk(ref.host) && boardOk(ref.board) && KEY_RE.test(ref.threadkey)

export const boardUrl = (host: string, board: string) => `https://${host}/${board}/`
export const threadUrl = (host: string, board: string, key: string, res?: number) =>
  `https://${host}/test/read.cgi/${board}/${key}/${res ? res : ''}`
/** The page of posts from `from` on (the built-in read …/1- at first and …/<n>- after). */
export const pageUrl = (ref: ThreadRef, from: number) => `${threadUrl(ref.host, ref.board, ref.threadkey)}${from}-`
export const writeUrl = (host: string) => `https://${host}/test/bbs.cgi`

const decodeEntities = (s: string) => s
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
  .replace(/&amp;/g, '&')

/** Plain text of an HTML fragment, on one line. */
export const plainText = (html: string) => decodeEntities(html.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim()

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** The board page's title, without the site's suffix. */
export function pageTitle(html: string): string | undefined {
  const m = html.match(/<title>([\s\S]*?)<\/title>/i)
  const title = m ? plainText(m[1]).replace(TITLE_SUFFIX, '').trim() : ''
  return title || undefined
}

/** The URL a <meta http-equiv="refresh"> points to, made absolute on `host`. */
export function refreshUrl(html: string, host: string): string | undefined {
  const m = html.match(/<meta\b[^>]*http-equiv=(?:"|')?refresh(?:"|')?[^>]*content=(?:"|')(?:0;URL='?)?([^"']+)(?:"|')[^>]*>/i)
  const target = m?.[1]?.trim()
  if (!target) return
  if (target.startsWith('//')) return `https:${target}`
  if (target.startsWith('/')) return `https://${host}${target}`
  if (/^https?:\/\//i.test(target)) return target
  return `https://${host}/${target.replace(/^\.?\//, '')}`
}

const LINK_LABELS = /^(全部読む|最新50|最新10|1-100)$/

/**
 * The threads of a board page: the "h<key>" spans and the links to the board's threads,
 * as the built-in read them. Rows without a post count are dropped, as the built-in did.
 */
export function parseThreadList(html: string, board: string): ThreadRow[] {
  const raw = html.replace(/[\s\S]*?<div class="thread_div">/, '')
  const found = new Map<string, { title: string, resCount: number }>()
  const take = (key: string, text: string) => {
    if (!text || LINK_LABELS.test(text)) return
    const cur = found.get(key) ?? { title: '', resCount: 0 }
    let title = text
    const m = text.match(/^(.*?)[\s　]*[（(](\d+)[）)]$/)
    if (m) {
      title = m[1].trim()
      cur.resCount = Math.max(cur.resCount, Number(m[2]))
    }
    if (!cur.title && title) cur.title = title
    found.set(key, cur)
  }
  const label = (inner: string) => plainText(inner).replace(/^\d+:/, '').trim()
  for (const m of raw.matchAll(/<span\b[^>]*class=(?:"|')h(\d{9,10})(?:\s[^"']*)?(?:"|')[^>]*>[\s\S]*?<t>([\s\S]*?)<\/a>/gi)) {
    take(m[1], label(m[2]))
  }
  for (const m of raw.matchAll(/<a\b[^>]*href=(?:"|')([^"']+)(?:"|')[^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = m[1].replace(/^https?:\/\/[^/]+/i, '').replace(/\?.*$/, '')
    const t = href.match(/\/test\/read\.cgi\/([^/]+)\/(\d{9,10})\/?/)
    if (t && t[1] === board) take(t[2], label(m[2]))
  }
  const rows: ThreadRow[] = []
  for (const [threadkey, { title, resCount }] of found) {
    if (resCount > 0) rows.push({ threadkey, title: title || threadkey, resCount, createdAt: Number(threadkey) * 1000 })
  }
  return rows
}

/** "2026/12/17(木) 00:00:00.123" (or a two-digit year) in Japan time, as milliseconds. */
export function siteTime(text: string): number | undefined {
  const m = text.match(/(\d{2,4})\/(\d{1,2})\/(\d{1,2})(?:\([^)]*\))?\s*(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?/)
  if (!m) return
  const year = m[1].length === 4 ? Number(m[1]) : 2000 + Number(m[1])
  const ms = m[7] ? Number(m[7].padEnd(3, '0')) : 0
  const t = Date.UTC(year, Number(m[2]) - 1, Number(m[3]), Number(m[4]) - 9, Number(m[5]), Number(m[6] ?? 0), ms)
  return Number.isFinite(t) ? t : undefined
}

/** The level open2ch writes after names, ■忍【LV12,…】. */
const LEVEL_RE = /\s*(■忍【LV(\d+)[^】]*】)\s*/

/** A header's name text as Post.name (HTML), with the trip marked and the level taken out. */
export function nameOf(text: string): Pick<Post, 'name' | 'level'> {
  let name = text
  let level: Post['level']
  name = name.replace(LEVEL_RE, (_all, label: string, lv: string) => {
    level = { label, value: Number(lv) }
    return ' '
  }).trim()
  const trip = name.match(/^(.*?)\s*◆(\S+)$/)
  const html = trip ? `${escapeHtml(trip[1])} </b>◆${escapeHtml(trip[2])}<b>` : escapeHtml(name)
  return level ? { name: html, level } : { name: html }
}

const isElement = (n: AnyNode): n is Element => n.type === 'tag' || n.type === 'script' || n.type === 'style'

function elementsNamed(root: AnyNode[], name: string, out: Element[] = []): Element[] {
  for (const n of root) {
    if (!isElement(n)) continue
    if (n.name === name) out.push(n)
    elementsNamed(n.children, name, out)
  }
  return out
}

/** Serializes an element's children as the built-in did (the HTML spec serializer's rules). */
const innerHtml = (e: Element) => render(e.children, { encodeEntities: 'utf8', emptyAttrs: true, selfClosingTags: false })

const absolute = (url: string) => {
  const u = url.replace(/&amp;/g, '&')
  return u.startsWith('//') ? `https:${u}` : u
}
const withBreak = (url: string) => (url ? `${absolute(url)}<br>` : '')

/** A post body as the built-in shaped it: media become their URLs, anchors plain >>n. */
export function shapeBody(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, '')
    .replace(/<a\b[^>]*href=(?:"|')((?:https?:)?\/\/(?:www\.)?(?:youtube\.com|youtu\.be)\/[^"'?]+)(?:"|')[^>]*>[\s\S]*?<\/a>/gi, (_, href) => absolute(href))
    .replace(/<a\b[^>]*href=(?:"|')([^"']+)(?:"|')[^>]*>\s*(?:<img\b[^>]*>\s*)+<\/a>/gi, (_, href) => withBreak(href))
    .replace(/<img\b[^>]*>/gi, (all) => withBreak(all.match(/\b(?:src|data-src|data-original)=(?:"|')([^"']+)(?:"|')/i)?.[1] ?? ''))
    .replace(/<a[^>]*>(?:&gt;|>){2}(\d+)<\/a>/gi, '&gt;&gt;$1')
    .replace(/\r?\n/g, '')
    .trim()
}

export type ParsedThread = { title?: string, posts: Post[] }

/**
 * The posts of a thread page from `from` on. Numbers the page skips (deleted posts) up to
 * the last one become deleted posts with the built-in's text.
 */
export function parseThread(html: string, from = 1): ParsedThread {
  const doc = parseDocument(html)
  const titleElement = elementsNamed(doc.children, 'title')[0]
  const title = titleElement ? textContent(titleElement).replace(TITLE_SUFFIX, '').trim() : ''
  const byNum = new Map<number, Post>()
  for (const dl of elementsNamed(doc.children, 'dl')) {
    let current: Post | undefined
    for (const e of dl.children) {
      if (!isElement(e)) continue
      if (e.name === 'dt') {
        current = headerPost(e)
      } else if (e.name === 'dd' && current) {
        current.body = shapeBody(innerHtml(e))
        if (!byNum.has(current.num)) byNum.set(current.num, current)
        current = undefined
      }
    }
  }
  const posts: Post[] = []
  const nums = [...byNum.keys()].filter(n => n >= from)
  if (nums.length) {
    const last = Math.max(...nums)
    for (let n = from; n <= last; n++) {
      posts.push(byNum.get(n) ?? { num: n, name: NONAME, body: DELETED_BODY, deleted: true })
    }
  }
  return { ...(title ? { title } : {}), posts }
}

function headerPost(dt: Element): Post | undefined {
  const text = textContent(dt).replace(/ /g, ' ').replace(/\s+/g, ' ').trim()
  const num = text.match(/^(\d+)\s*[：:]/)?.[1]
  if (!num) return
  let mail = innerHtml(dt).match(/mailto:([^"'>\s]+)/i)?.[1] ?? ''
  const rest = text.replace(/^\d+\s*[：:]\s*/, '')
  const datePos = rest.search(/\d{2,4}\/\d{2}\/\d{2}/)
  let nameText = (datePos >= 0 ? rest.substring(0, datePos) : rest).replace(/[：:]\s*$/, '').trim()
  const dateid = datePos >= 0 ? rest.substring(datePos).replace(/\s*：\s*/g, ' ').replace(/\s+/g, ' ').trim() : ''
  if (!mail && /^↓/.test(nameText)) {
    mail = 'sage'
    nameText = nameText.replace(/^↓\s*/, '').trim()
  }
  const idMatch = dateid.match(/^(.*?)\s*ID:([^\s　]+)/)
  const dateText = (idMatch ? idMatch[1] : dateid).trim()
  const post: Post = { num: Number(num), ...nameOf(nameText || NONAME), mail: decodeEntities(mail), body: '', dateText }
  const postedAt = siteTime(dateText)
  if (postedAt !== undefined) post.postedAt = postedAt
  if (idMatch) post.id = idMatch[2]
  return post
}

/** The fields bbs.cgi receives, in the order Siki's built-in 2ch writing sent them. */
export function postForm(draft: PostDraft, target: { board: string, threadkey?: string, subject?: string }, now = Date.now()): Record<string, string> {
  const form: Record<string, string> = {
    submit: target.threadkey ? '書き込む' : '新規スレッド作成',
    // As the built-in: a time 50 to 80 seconds back.
    time: String(Math.floor(now / 1000 - (50 + Math.random() * 30))),
    bbs: target.board,
  }
  if (target.threadkey) form.key = target.threadkey
  form.FROM = draft.name
  form.mail = draft.mail
  form.MESSAGE = draft.message
  if (target.subject !== undefined) form.subject = target.subject
  if (draft.drawing) form.oekaki = Buffer.from(draft.drawing.data).toString('base64')
  return form
}

/** The headers the built-in sent with a post. */
export const postHeaders = (referer: string): Record<string, string> => ({
  referer,
  'upgrade-insecure-requests': '1',
  accept: '*/*',
  'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
  'x-requested-with': 'XMLHttpRequest',
})

export type PostAnswer = PostResult & {
  /** Hidden fields the site's confirmation page asks to send with the next post. */
  confirmFields?: Record<string, string>
}

/** bbs.cgi's answer, read as the built-in read it (its error_capture and Siki's default). */
export function readAnswer(res: FetchResult): PostAnswer {
  const body = res.text ?? ''
  const own = body.match(/<font size="?\+1"? color="?#FF0000"?><b>([\s\S]*?)<\/b><\/font>/)
  if (own) return { status: 'error', message: plainText(own[1]) || '書き込めませんでした' }
  if (/^success:\d+:\d{10}/.test(body)) return { status: 'posted' }
  if (/<title>[^<]*書き(?:こ|込)み(?:ました。?|終了|完了)[^<]*<\/title>/i.test(body)
    || /<body>書きこみが終わりました。/i.test(body)) return { status: 'posted' }
  const bodyText = plainText(body.match(/<body[^>]*>([\s\S]*?)<\/body>/i)?.[1] ?? '')
  if (/<title>[^<]*書き込み確認[^<]*<\/title>/i.test(body)) {
    const confirmFields: Record<string, string> = {}
    if (/<!-- 2ch_X:cookie -->/.test(body)) {
      for (const m of body.matchAll(/<input type=hidden name=['"]?(\w+)['"]? value=['"]?(\w+)['"]?.*?>/g)) confirmFields[m[1]] = m[2]
    }
    return { status: 'confirm', message: bodyText || '書き込み確認', confirmFields }
  }
  const error = body.match(/<title>(ERROR[^<>]+)/i)?.[1]
    ?? body.match(/<font[^>]*><b[^>]*>(?:ＥＲＲＯＲ：|ERROR:)\s?([\s\S]+?)<\/b>/i)?.[1]
    ?? body.match(/<!--\s*2ch_X:error(.*?) -->([^<]*)/i)?.slice(1).find(s => s && s.trim())
  if (/^https?:\/\/\S+$/.test(body.trim())) {
    const url = body.trim()
    try {
      const u = new URL(url)
      if (u.protocol === 'https:' && HOST_RE.test(u.hostname)) return { status: 'browser', url }
    } catch { /* not a URL */ }
    return { status: 'error', message: url }
  }
  if (bodyText && /認証|同意/.test(bodyText)) return { status: 'confirm', message: bodyText }
  const message = bodyText || (error ? plainText(error) : '') || plainText(body.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '')
    || (body.length < 100 ? plainText(body) : '')
  return { status: 'error', message: message || `書き込めませんでした（HTTP ${res.status}）` }
}

const confirmKey = (host: string) => `confirm:${host}`

async function send(ctx: PostContext, host: string, referer: string, form: Record<string, string>, confirmed: boolean): Promise<PostResult> {
  if (confirmed) {
    const extra = await ctx.store.get<Record<string, string>>(confirmKey(host))
    if (extra) Object.assign(form, extra)
  }
  const res = await ctx.send(writeUrl(host), { method: 'POST', headers: postHeaders(referer), body: form, encoding: ENCODING })
  const { confirmFields, ...result } = readAnswer(res)
  if (result.status === 'confirm' && confirmFields && Object.keys(confirmFields).length) await ctx.store.set(confirmKey(host), confirmFields)
  else if (result.status === 'posted') await ctx.store.delete(confirmKey(host))
  if (result.status === 'error') ctx.log.info(`bbs.cgi answered HTTP ${res.status}: ${result.message}`)
  return result
}

async function fetchPage(ctx: SiteContext, url: string): Promise<FetchResult> {
  return ctx.fetch(url, { encoding: ENCODING })
}

/** The board page, after its meta refresh if it has one. */
async function boardPage(ref: BoardRef, ctx: SiteContext): Promise<string> {
  if (!hostOk(ref.host) || !boardOk(ref.board)) throw ctx.errors.notFound()
  const res = await fetchPage(ctx, boardUrl(ref.host, ref.board))
  if (res.status === 404) throw ctx.errors.notFound()
  if (res.status !== 200) throw new Error(`HTTP ${res.status}`)
  const next = refreshUrl(res.text, ref.host)
  if (!next) return res.text
  const again = await fetchPage(ctx, next)
  return again.status === 200 && again.text ? again.text : res.text
}

const plugin: SitePlugin = {
  resolveUrl(url: URL): SiteRef | null {
    const host = url.hostname.toLowerCase()
    if (!hostOk(host)) return null
    const t = url.pathname.match(/^\/test\/read\.cgi\/([A-Za-z0-9_]+)\/(\d{9,10})(?:\/(.*))?$/)
    if (t) {
      const [, board, threadkey, rest] = t
      if (!boardOk(board)) return null
      // …/5, …/5-10, …/5n name post 5; l50 and -100 name no single post.
      const n = Number(rest?.match(/^(\d+)(?:[-n,]|$)/)?.[1] ?? 0)
      return { type: 'thread', host, board, threadkey, ...(n >= 1 ? { res: n } : {}) }
    }
    const b = url.pathname.match(/^\/([A-Za-z0-9_]+)\/?(?:index\.html?|subback\.html)?$/)
    if (b && boardOk(b[1])) return { type: 'board', host, board: b[1] }
    return null
  },

  buildUrl(ref: SiteRef): string {
    return ref.type === 'board' ? boardUrl(ref.host, ref.board) : threadUrl(ref.host, ref.board, ref.threadkey, ref.res)
  },

  async getBoardInfo(ref: BoardRef, ctx: SiteContext): Promise<BoardInfo> {
    const title = pageTitle(await boardPage(ref, ctx))
    return { ...(title ? { title } : {}), noname: NONAME, threadLimit: THREAD_LIMIT }
  },

  async getThreadList(ref: BoardRef, ctx: SiteContext): Promise<ThreadRow[]> {
    return parseThreadList(await boardPage(ref, ctx), ref.board)
  },

  async getThread(ref: ThreadRef, opts: ThreadFetchOptions, ctx: SiteContext): Promise<ThreadPage> {
    if (!threadOk(ref)) throw ctx.errors.notFound()
    const from = !opts.retry && opts.knownCount > 0 ? opts.knownCount + 1 : 1
    const res = await fetchPage(ctx, pageUrl(ref, from))
    if (res.status === 404) throw opts.knownCount > 0 ? ctx.errors.gone() : ctx.errors.notFound()
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`)
    const page = parseThread(res.text, from)
    if (!page.posts.length) {
      if (from > 1) throw ctx.errors.unchanged()
      throw ctx.errors.notFound()
    }
    return page
  },

  post: {
    async reply(ref: ThreadRef, draft: PostDraft, ctx: PostContext): Promise<PostResult> {
      if (!threadOk(ref)) return { status: 'error', message: 'スレッドの URL が正しくありません' }
      const form = postForm(draft, { board: ref.board, threadkey: ref.threadkey })
      return send(ctx, ref.host, threadUrl(ref.host, ref.board, ref.threadkey), form, draft.confirmed)
    },

    async createThread(ref: BoardRef, draft: ThreadDraft, ctx: PostContext): Promise<PostResult> {
      if (!hostOk(ref.host) || !boardOk(ref.board)) return { status: 'error', message: '板の URL が正しくありません' }
      const form = postForm(draft, { board: ref.board, subject: draft.subject })
      return send(ctx, ref.host, boardUrl(ref.host, ref.board), form, draft.confirmed)
    },
  },
}

export default plugin
