import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'

import { createTestContext, readManifest, runCreateThread, runReply, runResolveUrl, runThread, runThreadList } from '@romtenma/siki-site-plugin-sdk/testing'
import plugin, { DELETED_BODY, nameOf, pageUrl, parseThread, postForm, readAnswer, siteTime, writeUrl } from '../src/index'

// Pages are built here in the form the built-in interpreter read (its tests recorded the
// form, December 2026) rather than copied, so the tests hold no one's posts.

const { manifest, errors } = readManifest(join(__dirname, '..'))
const domains = manifest?.domains ?? []
const HOST = 'hayabusa.open2ch.net'
const KEY = '1797000000'
const board = { type: 'board', host: HOST, board: 'livejupiter' } as const
const thread = { type: 'thread', host: HOST, board: 'livejupiter', threadkey: KEY } as const
const THREAD_URL = `https://${HOST}/test/read.cgi/livejupiter/${KEY}/`

const header = (n: number, name: string, mail = '', date = '2026/12/17(木) 00:00:00 ID:abcD') =>
  `<dt res="${n}" class="mesg hd"><a class=num href="#${n}">${n}</a> ：${mail ? `<a href="mailto:${mail}">` : ''}<font color=green><b>${name}</b></font>${mail ? '</a>' : ''}：${date}</dt>`
const page = (rows: string[], title = 'テストスレ &amp; 実況 - おーぷん２ちゃんねる') =>
  `<!DOCTYPE html>\n<html lang="ja"><head><meta charset="utf-8"><title>${title}</title><script>var x = "<dl>";</script></head>\n` +
  `<body><div class=thread><dl>\n${rows.join('\n')}\n</dl></div></body></html>`

test('the manifest is valid and declares markup, replies, threads and drawing', () => {
  assert.deepEqual(errors, [])
  assert.equal(manifest?.id, 'open2ch')
  assert.deepEqual(manifest?.domains, ['open2ch.net'])
  assert.deepEqual(manifest?.thread, { markup: 'discord' })
  assert.deepEqual(manifest?.post, { reply: true, createThread: true, drawing: { width: 490, height: 200 } })
})

test('URLs resolve with the server host and the built-in interpreter\'s keys', async () => {
  const ctx = createTestContext()
  const resolve = async (url: string) => (await runResolveUrl(plugin, url, ctx, domains))
  assert.deepEqual((await resolve(`https://${HOST}/livejupiter/`)).ref, board)
  assert.deepEqual((await resolve(`http://${HOST}/livejupiter`)).ref, board)
  assert.deepEqual((await resolve(`https://${HOST}/livejupiter/subback.html`)).ref, board)
  assert.deepEqual((await resolve(THREAD_URL)).ref, thread)
  assert.deepEqual((await resolve(`${THREAD_URL}5`)).ref, { ...thread, res: 5 })
  assert.deepEqual((await resolve(`${THREAD_URL}10-20`)).ref, { ...thread, res: 10 })
  assert.deepEqual((await resolve(`${THREAD_URL}l50`)).ref, thread)
  assert.deepEqual((await resolve(`${THREAD_URL}-100`)).ref, thread)
  assert.deepEqual((await resolve(`https://uni.open2ch.net/test/read.cgi/news4vip/${KEY}`)).ref, { ...thread, host: 'uni.open2ch.net', board: 'news4vip' })
  for (const url of ['https://open2ch.net/', 'https://open2ch.net/livejupiter/', `https://${HOST}/`, `https://${HOST}/test/`, `https://${HOST}/menu/`,
    `https://${HOST}/test/read.cgi/livejupiter/12345/`, 'https://open2ch.example/livejupiter/', `https://${HOST}/livejupiter/dat/${KEY}.dat`]) {
    assert.equal((await resolve(url)).ref, null, url)
  }
  assert.equal((await resolve(THREAD_URL)).error, undefined)

  assert.equal(plugin.buildUrl(board), `https://${HOST}/livejupiter/`)
  assert.equal(plugin.buildUrl(thread), THREAD_URL)
  assert.equal(plugin.buildUrl({ ...thread, res: 5 }), `${THREAD_URL}5`)
})

const boardPage = [
  '<html><head><title>なんでも実況J - おーぷん２ちゃんねる</title></head><body>',
  `<a href="/test/read.cgi/livejupiter/1111111111/">前のリンクは読まない (9)</a>`,
  '<div class="thread_div">',
  `<span class="h${KEY} x"><a href="/test/read.cgi/livejupiter/${KEY}/l50"><t>1: 【朗報】テスト &amp; 実況 (123)</a></span>`,
  `<a href="https://${HOST}/test/read.cgi/livejupiter/${KEY}/">全部読む</a>`,
  `<a href="/test/read.cgi/livejupiter/1797000001/?v=1">2: 二つ目　（45）</a>`,
  `<a href="/test/read.cgi/news4vip/1797000002/">他の板 (3)</a>`,
  `<a href="/test/read.cgi/livejupiter/1797000003/">レス数なし</a>`,
  '</body></html>',
].join('\n')

test('board settings and the thread list come from the board page, after its meta refresh', async () => {
  const ctx = createTestContext({ routes: {
    [`https://${HOST}/livejupiter/`]: `<html><head><meta http-equiv="refresh" content="0;URL='/livejupiter/index.html'"></head></html>`,
    [`https://${HOST}/livejupiter/index.html`]: boardPage,
  } })
  assert.deepEqual(await plugin.getBoardInfo!(board, ctx), { title: 'なんでも実況J', noname: '名無し', threadLimit: 1000 })
  const { rows, warnings } = await runThreadList(plugin, board, ctx)
  assert.deepEqual(warnings, [])
  assert.deepEqual(rows, [
    { threadkey: KEY, title: '【朗報】テスト & 実況', resCount: 123, createdAt: Number(KEY) * 1000 },
    { threadkey: '1797000001', title: '二つ目', resCount: 45, createdAt: 1797000001000 },
  ])

  const direct = createTestContext({ routes: { [`https://${HOST}/livejupiter/`]: boardPage } })
  assert.equal((await runThreadList(plugin, board, direct)).rows.length, 2)
  await assert.rejects(plugin.getThreadList({ ...board, board: 'nosuch' }, direct), { code: 'not_found' })
})

// The built-in's tests (tests/open2ch_datify.test.js), with the bodies it recorded from
// its earlier cheerio (parse5) implementation.
const BODIES: [string, string][] = [
  ['ふつうの本文<br>二行目<br/>三行目', 'ふつうの本文<br>二行目<br>三行目'],
  ['テスト&amp;test &lt;b&gt; &nbsp;x &copy; &#9829; &#x1F600; &quot;引用&quot; &apos;a&apos;', 'テスト&amp;test &lt;b&gt; &nbsp;x © ♥ 😀 "引用" \'a\''],
  ['<a href="/test/read.cgi/news/1/1" class=ank>&gt;&gt;1</a> レス', '&gt;&gt;1 レス'],
  ['<a href=//youtu.be/abcDEF target=_blank>youtu.be/abcDEF</a> 動画', 'https://youtu.be/abcDEF 動画'],
  ['<a href="https://www.youtube.com/watch?v=abc&amp;t=1">yt</a>', '<a href="https://www.youtube.com/watch?v=abc&amp;t=1">yt</a>'],
  ['<a href="//image.open2ch.net/image/a.jpg"><img src="//image.open2ch.net/thumb/a.jpg" class=lazy></a> 画像', 'https://image.open2ch.net/image/a.jpg<br> 画像'],
  ['<img data-src="https://img.example/b.png" alt=\'a"b\' width=100>', 'https://img.example/b.png<br>'],
  ['<a href=http://example.com/?a=1&b=2>http://example.com/?a=1&amp;b=2</a>', '<a href="http://example.com/?a=1&amp;b=2">http://example.com/?a=1&amp;b=2</a>'],
  ['<script>alert("<b>")</script>残る<style>.a{}</style>', '残る'],
  ['<table><tr><td>表</td></tr></table>後ろ', '後ろ'],
  ['<p>段落<div>div</div></p>', '<p>段落</p><div>div</div><p></p>'],
  ['<font color="red" size=5>赤</font><span style="color:#f00" data-x="&amp;">x</span>', '<font color="red" size="5">赤</font><span style="color:#f00" data-x="&amp;">x</span>'],
  ['<video controls src="v.mp4"></video><input disabled value="">', '<video controls="" src="v.mp4"></video><input disabled="" value="">'],
  ['AA<br>　　∧＿∧<br>&lt;&gt; ←記号 <>', 'AA<br>　　∧＿∧<br>&lt;&gt; ←記号 &lt;&gt;'],
  ['<BR><A HREF="https://example.com/UP">大文字</A><Img SRC="https://e/x.gif">', '<br><a href="https://example.com/UP">大文字</a>https://e/x.gif<br>'],
  ['line1\nline2\r\nline3', 'line1line2line3'],
  ['<svg viewBox="0 0 1 1"><path d="M0"/></svg><math><mi>x</mi></math>', '<svg viewBox="0 0 1 1"><path d="M0"></path></svg><math><mi>x</mi></math>'],
  ['<span title="a&nbsp;b" class="  x  ">nbsp属性</span>', '<span title="a&nbsp;b" class="  x  ">nbsp属性</span>'],
  ['', ''],
]

test('a thread page becomes posts with the bodies the built-in interpreter produced', () => {
  const html = page(BODIES.map(([body], i) => `${header(i + 1, i % 2 ? '名無し' : '↓ 名無しさん', i === 1 ? 'sage' : '')}<dd class="mesg body">${body}</dd>`))
  const { title, posts } = parseThread(html)
  assert.equal(title, 'テストスレ & 実況')
  assert.equal(posts.length, BODIES.length)
  BODIES.forEach(([, expected], i) => {
    const p = posts[i]
    assert.equal(p.num, i + 1)
    // The dat converter writes <> as &lt;&gt;, as the built-in did.
    assert.equal(p.body.replace(/<>/g, '&lt;&gt;'), expected, `post ${i + 1}`)
    assert.equal(p.name, i % 2 ? '名無し' : '名無しさん')
    assert.equal(p.mail, i % 2 && i !== 1 ? '' : 'sage', `post ${i + 1} mail`)
    assert.equal(p.dateText, '2026/12/17(木) 00:00:00')
    assert.equal(p.id, 'abcD')
    assert.equal(p.postedAt, Date.UTC(2026, 11, 16, 15, 0, 0))
  })
})

test('missing posts, unclosed elements and headers without numbers, as the built-in read them', () => {
  const from11 = parseThread(page([header(11, '名無し'), '<dd>x</dd>', header(14, '名無し'), '<dd>y</dd>']), 11)
  assert.deepEqual(from11.posts.map(p => [p.num, p.body, !!p.deleted]), [[11, 'x', false], [12, DELETED_BODY, true], [13, DELETED_BODY, true], [14, 'y', false]])
  assert.equal(from11.posts[1].name, '名無し')

  const unclosed = parseThread(page([header(1, '名無し'), '<dd>閉じない', header(2, '名無し&amp;さん'), '<dd>二つ目</dl>']))
  assert.deepEqual(unclosed.posts.map(p => [p.name, p.body]), [['名無し', '閉じない'], ['名無し&amp;さん', '二つ目']])

  const odd = parseThread(page(['<dt>1 ：名無し：日付なし</dt><dd>a</dd>', '<dt>ヘッダ</dt><dd>無視</dd>', '<dt>3：名無し：2026/12/17</dt><dd>c</dd>']))
  assert.deepEqual(odd.posts.map(p => [p.num, p.name, p.dateText ?? '', p.body]), [[1, '名無し：日付なし', '', 'a'], [2, '名無し', '', DELETED_BODY], [3, '名無し', '2026/12/17', 'c']])

  assert.equal(parseThread(page([header(1, '名無し'), '<dd>a</dd>'], 'タイトル')).title, 'タイトル')
  assert.deepEqual(parseThread(page([])).posts, [])
  assert.equal(parseThread('<html><body><dl><dt>1 ：名無し：2026/1/1</dt><dd>min</dd></dl>').posts[0].body, 'min')
})

test('names: trips are marked, the level goes to Post.level, ↓ means sage', () => {
  assert.deepEqual(nameOf('名無し ◆abcDEF123'), { name: '名無し </b>◆abcDEF123<b>' })
  assert.deepEqual(nameOf('名無し ■忍【LV12,ﾏﾋｬﾘ,ﾅﾄ】'), { name: '名無し', level: { label: '■忍【LV12,ﾏﾋｬﾘ,ﾅﾄ】', value: 12 } })
  assert.deepEqual(nameOf('<script>'), { name: '&lt;script&gt;' })
  const [post] = parseThread(page([header(1, '↓ 名無し ■忍【LV3】'), '<dd>x</dd>'])).posts
  assert.equal(post.mail, 'sage')
  assert.equal(post.name, '名無し')
  assert.deepEqual(post.level, { label: '■忍【LV3】', value: 3 })
})

test('siteTime reads the site\'s Japan time, with milliseconds and two-digit years', () => {
  assert.equal(siteTime('2026/12/17(木) 00:00:00'), Date.UTC(2026, 11, 16, 15, 0, 0))
  assert.equal(siteTime('2026/12/17(木) 00:00:00.12'), Date.UTC(2026, 11, 16, 15, 0, 0, 120))
  assert.equal(siteTime('26/12/17(木) 09:30:01.5'), Date.UTC(2026, 11, 17, 0, 30, 1, 500))
  assert.equal(siteTime('日付なし'), undefined)
})

test('getThread reads …/1- first and …/<stored + 1>- after, as the built-in did', async () => {
  const first = page([header(1, '名無し'), '<dd>一</dd>', header(2, '名無し'), '<dd>二</dd>'])
  const later = page([header(1, '名無し'), '<dd>一</dd>', header(3, '名無し'), '<dd>三</dd>'])
  const ctx = createTestContext({ routes: { [pageUrl(thread, 1)]: first, [pageUrl(thread, 3)]: later, [pageUrl(thread, 4)]: page([header(1, '名無し'), '<dd>一</dd>']) } })
  const all = await runThread(plugin, thread, ctx)
  assert.deepEqual(all.warnings, [])
  assert.equal(all.text.split('\n')[0], '1<>名無し<><>2026/12/17(木) 00:00:00 ID:abcD<>一<>テストスレ & 実況<>1797433200000')
  assert.equal(ctx.requests[0].url, `${THREAD_URL}1-`)
  assert.equal(ctx.requests[0].init.encoding, 'utf8')

  const more = await runThread(plugin, thread, ctx, { knownCount: 2 })
  assert.deepEqual(more.page.posts.map(p => p.num), [3], 'post 1 at the top of the page is not stored again')
  assert.match(more.text, /^%%IDX_OFFSET=2%%3<>/)
  await assert.rejects(plugin.getThread(thread, { knownCount: 3, retry: false }, ctx), { code: 'unchanged' })
  assert.equal((await runThread(plugin, thread, ctx, { knownCount: 2, retry: true })).page.posts.length, 2, 'a retry reads from 1')
  await assert.rejects(plugin.getThread({ ...thread, threadkey: '1797000009' }, { knownCount: 0, retry: false }, ctx), { code: 'not_found' })
  await assert.rejects(plugin.getThread({ ...thread, threadkey: '1797000009' }, { knownCount: 5, retry: false }, ctx), { code: 'gone' })
})

test('a reply goes to bbs.cgi in UTF-8 with the fields and headers of Siki\'s built-in 2ch writing', async () => {
  const ctx = createTestContext({ domains, routes: { [`POST ${writeUrl(HOST)}`]: 'success:12:1797000000' } })
  const png = { name: 'oekaki.png', type: 'image/png', data: Uint8Array.from([0x89, 0x50, 0x4e, 0x47]) }
  const result = await runReply(plugin, thread, ctx, { name: '名無し', mail: 'sage', message: '一行目\n🍣 &<>', drawing: png }, domains)
  assert.deepEqual(result.warnings, [])
  assert.deepEqual(result.result, { status: 'posted' })
  const [send] = ctx.sends
  assert.equal(send.url, `https://${HOST}/test/bbs.cgi`)
  assert.equal(send.init.method, 'POST')
  assert.equal(send.init.encoding, 'utf8')
  assert.deepEqual(send.init.headers, {
    referer: THREAD_URL, 'upgrade-insecure-requests': '1', accept: '*/*',
    'content-type': 'application/x-www-form-urlencoded; charset=UTF-8', 'x-requested-with': 'XMLHttpRequest',
  })
  const body = send.init.body as Record<string, string>
  assert.deepEqual(Object.keys(body), ['submit', 'time', 'bbs', 'key', 'FROM', 'mail', 'MESSAGE', 'oekaki'])
  assert.deepEqual({ ...body, time: '' }, { submit: '書き込む', time: '', bbs: 'livejupiter', key: KEY, FROM: '名無し', mail: 'sage', MESSAGE: '一行目\n🍣 &<>', oekaki: 'iVBORw==' })
  const age = Date.now() / 1000 - Number(body.time)
  assert.ok(age >= 49 && age <= 81, `time is 50 to 80 seconds back (${age})`)
})

test('a new thread sends the subject with 新規スレッド作成 and no key', async () => {
  const ctx = createTestContext({ domains, routes: { [`POST ${writeUrl(HOST)}`]: 'success:1:1797000123' } })
  const result = await runCreateThread(plugin, board, ctx, { name: '', mail: '', message: '本文', subject: 'スレタイ' }, domains)
  assert.deepEqual(result.result, { status: 'posted' })
  const body = ctx.sends[0].init.body as Record<string, string>
  assert.deepEqual(Object.keys(body), ['submit', 'time', 'bbs', 'FROM', 'mail', 'MESSAGE', 'subject'])
  assert.equal(body.submit, '新規スレッド作成')
  assert.equal(body.subject, 'スレタイ')
  assert.equal(ctx.sends[0].init.headers?.referer, `https://${HOST}/livejupiter/`)
  assert.equal(postForm({ name: '', mail: '', message: '', confirmed: false }, { board: 'b' }).submit, '新規スレッド作成')
})

const answer = (text: string, status = 200) => readAnswer({ status, url: writeUrl(HOST), headers: {}, text })

test('bbs.cgi answers are read as the built-in read them', () => {
  assert.deepEqual(answer('success:12:1797000000'), { status: 'posted' })
  assert.deepEqual(answer('<html><body><font size=+1 color=#FF0000><b>ERROR: 本文がありません。</b></font></body></html>'), { status: 'error', message: 'ERROR: 本文がありません。' })
  assert.deepEqual(answer('<html><head><title>書きこみました。</title></head><body>ok</body></html>'), { status: 'posted' })
  assert.deepEqual(answer('<html><head><title>ＥＲＲＯＲ！</title></head><body><b>ＥＲＲＯＲ：連投規制中です</b></body></html>'), { status: 'error', message: 'ＥＲＲＯＲ：連投規制中です' })
  assert.deepEqual(answer('<html><head><title>ERROR - 規制</title></head></html>'), { status: 'error', message: 'ERROR - 規制' })
  assert.deepEqual(answer('<html><body>利用規約に同意してください</body></html>'), { status: 'confirm', message: '利用規約に同意してください' })
  assert.deepEqual(answer(`https://${HOST}/auth/?x=1`), { status: 'browser', url: `https://${HOST}/auth/?x=1` })
  assert.deepEqual(answer('https://elsewhere.example/auth'), { status: 'error', message: 'https://elsewhere.example/auth' })
  assert.deepEqual(answer('', 500), { status: 'error', message: '書き込めませんでした（HTTP 500）' })
  assert.deepEqual(answer('short'), { status: 'error', message: 'short' })
})

test('a 書き込み確認 page asks to confirm; its cookie fields go with the confirmed post', async () => {
  const confirmPage = '<html><head><title>■ 書き込み確認 ■</title></head><!-- 2ch_X:cookie -->\n<body>投稿確認<input type=hidden name="yuki" value="akari"></body></html>'
  let n = 0
  const ctx = createTestContext({ domains, routes: { [`POST ${writeUrl(HOST)}`]: () => (n++ ? 'success:5:1797000000' : confirmPage) } })
  const first = await runReply(plugin, thread, ctx, { message: 'x' }, domains)
  assert.deepEqual(first.result, { status: 'confirm', message: '投稿確認' })
  assert.deepEqual(ctx.storeData(), { [`confirm:${HOST}`]: { yuki: 'akari' } })
  const second = await runReply(plugin, thread, ctx, { message: 'x', confirmed: true }, domains)
  assert.deepEqual(second.result, { status: 'posted' })
  assert.equal((ctx.sends[1].init.body as Record<string, string>).yuki, 'akari')
  assert.equal((ctx.sends[0].init.body as Record<string, string>).yuki, undefined)
  assert.deepEqual(ctx.storeData(), {}, 'a post that went through forgets the fields')
})
