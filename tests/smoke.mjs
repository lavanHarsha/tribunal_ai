// Isolated browser demo. All debate requests are replaced with synthetic NDJSON.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const origin = 'http://127.0.0.1:3137'
const demo = process.argv.includes('--demo')
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || 'chrome', headless: !demo, slowMo: demo ? 350 : 0,
})
try {
  for (const width of demo ? [1440] : [1440, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, reducedMotion: 'reduce' })
    page.setDefaultTimeout(5000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/*', route => {
      const url = new URL(route.request().url())
      if (url.origin !== origin) return route.abort()
      if (url.pathname === '/') return route.fulfill({ path: '.next/server/app/index.html' })
      if (url.pathname.startsWith('/_next/static/')) {
        return route.fulfill({ path: url.pathname.replace('/_next/', '.next/') })
      }
      return route.abort()
    })
    await page.addInitScript(() => {
      const original = window.fetch
      window.calls = []
      window.fetch = async (url, options) => {
        if (!String(url).startsWith('/api/debate')) return original(url, options)
        const response = new Response(new ReadableStream({
          start(controller) {
            window.calls.push({ controller, body: JSON.parse(options.body) })
          },
        }))
        // Deliver a whole old response after the user switches to history.
        if (window.delayNext) {
          window.delayNext = false
          await new Promise(resolve => { window.release = resolve })
        }
        return response
      }
    })
    const send = async (index, ...events) => {
      await page.waitForFunction(i => window.calls.length > i, index)
      await page.evaluate(({ index, events }) => {
        const { controller } = window.calls[index]
        for (const event of events) {
          controller.enqueue(new TextEncoder().encode(JSON.stringify(event) + '\n'))
          if (event.type === 'done') controller.close()
        }
      }, { index, events })
    }
    const history = () => page.evaluate(() => JSON.parse(localStorage.getItem('tribunal.history.v1')))
    const saved = page.locator('.history-item').first()
    const openSaved = async () => {
      if (width < 680) await page.getByLabel('Open menu').click()
      await saved.click()
    }
    const done = { type: 'done' }
    const ready = { type: 'proposition_ready', refined: 'Fixture proposition' }
    const chunk = (agent, text) => ({ type: 'agent_chunk', agent, text })
    const complete = agent => ({ type: 'agent_complete', agent })
    const failure = { type: 'agent_error', agent: 'critic', message: 'Fixture outage' }
    const verdict = { type: 'judge_complete', verdict: {
      verdict: 'Fixture verdict', winner: 'draw', confidence: 1, factualConcerns: [], keyPoints: [],
    } }
    const start = async () => {
      await page.getByLabel('Debate question').fill('Should libraries stay open late?')
      await page.getByRole('button', { name: 'Start debate', exact: true }).click()
    }
    const retry = page.locator('.role-critic button.retry')
    await page.goto(origin)
    await start()
    await send(0, ready, chunk('advocate', 'Library access ' + 'x'.repeat(900)), chunk('critic', 'Partial counterpoint'))
    await page.locator('.status-generating').first().waitFor()
    await send(0, complete('advocate'), failure, chunk('auditor', 'Old audit'), complete('auditor'), verdict, done)
    // Simulate a saved v1 debate from the previous pipeline, which judged partial work.
    await retry.waitFor()
    const [before] = await history()
    await page.evaluate(({ before, verdict }) => {
      localStorage.setItem('tribunal.history.v1', JSON.stringify([{ ...before, verdict }]))
    }, { before, verdict: verdict.verdict })
    await page.reload()
    await openSaved()
    await page.getByText('Old audit').waitFor()
    assert.equal(await page.getByText('Fixture verdict').count(), 0)
    await retry.focus()
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => window.calls.length === 1)
    const [pending] = await history()
    assert.equal(pending.verdict, null, 'retry must invalidate the stored verdict immediately')
    assert.equal(pending.contents.auditor, '')
    assert.equal(pending.id, before.id)
    assert.equal(await page.locator('.focus-layer').count(), 0)
    assert.equal(await page.evaluate(() => window.calls[0].body.proposition), ready.refined)
    assert.equal(await page.locator('.role-auditor button.retry').isDisabled(), true)
    await send(0, chunk('critic', 'Still incomplete'), failure, done)
    await retry.waitFor()
    await page.getByText('Still incomplete').waitFor()
    await retry.press('Space')
    await send(1, chunk('critic', 'Recovered argument'), complete('critic'), done)
    await page.getByText('Recovered argument').waitFor()
    await page.getByText(/Verdict out of date/).waitFor()
    assert.equal(await page.getByText('Old audit').count(), 0)
    assert.equal(await page.getByText('Fixture verdict').count(), 0)
    assert.equal(await page.evaluate(() => window.calls.length), 2)
    await page.reload()
    await openSaved()
    await page.getByText('Recovered argument').waitFor()
    await page.getByText(/Verdict out of date/).waitFor()
    assert.equal((await history()).length, 1)
    assert.equal((await history())[0].id, before.id)
    await page.locator('.role-auditor button.retry').click()
    await send(0, chunk('auditor', 'Checking sources'))
    await page.getByText('Checking sources').waitFor()
    assert.equal(await page.evaluate(() => window.calls[0].body.context.critic), 'Recovered argument')
    await page.getByRole('button', { name: 'Cancel request' }).click()
    await page.locator('.error-banner').getByText('Request cancelled.').waitFor()
    await page.locator('.role-auditor button.retry').waitFor()
    await page.evaluate(() => { window.delayNext = true })
    await page.getByRole('button', { name: 'Rerun full debate' }).click()
    await page.waitForFunction(() => !!window.release)
    await openSaved()
    await send(1, ready, chunk('advocate', 'Late event'), verdict, done)
    await page.evaluate(() => window.release())
    await page.getByText('Recovered argument').waitFor()
    assert.equal(await page.getByText(/Late event/).count(), 0)
    assert.equal(await page.locator('.error-banner').count(), 0)
    await page.getByRole('button', { name: 'Rerun full debate' }).click()
    await send(2, ready, chunk('advocate', 'x'.repeat(900)), complete('advocate'),
      chunk('critic', 'New critique'), complete('critic'), chunk('auditor', 'New audit'), complete('auditor'), verdict, done)
    await page.getByText('1%', { exact: true }).waitFor()
    assert.equal(await page.locator('.status-analyzing, .status-generating').count(), 0)
    assert.equal(await page.getByText(/Late event/).count(), 0)
    assert.equal((await history()).length, 1)
    assert.equal((await history())[0].id, before.id)
    assert.deepEqual(await page.locator('.agent-card, .card-body, .verdict, .debate-view, .topbar').evaluateAll(
      nodes => nodes.filter(n => n.scrollWidth > n.clientWidth + 1).map(n => n.className)), [])
    assert.deepEqual(errors, [])
    console.log('Fixture recovery passed at width', width)
    if (demo) await page.waitForTimeout(3000)
    await page.close()
  }
} finally {
  await browser.close()
}
