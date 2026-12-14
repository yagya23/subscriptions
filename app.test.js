import { Duplex } from 'node:stream'
import test from 'node:test'
import assert from 'node:assert/strict'
import { app } from './server.js'
import { unlinkSync } from 'node:fs'

async function open(t, file = ':memory:') {
  const server = app(file)
  if (process.env.LIVE)
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  let closed = false
  t.after(() => (closed ? undefined : close()))
  function close() {
    closed = true
    return new Promise((resolve) => server.close(resolve))
  }
  const url = 'http://127.0.0.1:' + (server.address()?.port || 80)
  async function request(target, options = {}) {
    if (process.env.LIVE) return fetch(target, options)
    const body = options.body || ''
    const headers = Object.entries(options.headers || {}).map(
      ([k, v]) => k + ': ' + v,
    )
    const raw = [
      (options.method || 'GET') + ' ' + new URL(target).pathname + ' HTTP/1.0',
      'Host: 127.0.0.1',
      'Connection: close',
      'Content-Length: ' + Buffer.byteLength(body),
      ...headers,
      '',
      body,
    ]
    return new Promise((resolve, reject) => {
      const chunks = []
      const socket = new Duplex({
        read() {},
        write(chunk, encoding, done) {
          chunks.push(Buffer.from(chunk))
          done()
        },
      })
      socket.once('error', reject)
      socket.once('finish', () => {
        const result = Buffer.concat(chunks).toString()
        resolve(
          new Response(result.slice(result.indexOf('\r\n\r\n') + 4), {
            status: Number(result.split(' ')[1]),
          }),
        )
        socket.destroy()
      })
      server.emit('connection', socket)
      socket.push(Buffer.from(raw.join('\r\n')))
    })
  }
  async function api(data, status = 200) {
    const res = await request(
      url + '/api',
      data
        ? {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data),
          }
        : {},
    )
    assert.equal(res.status, status)
    return res.json()
  }
  return { api, url, close, request }
}
test('serves a parsable client and rejects foreign origins', async (t) => {
  const { url, request } = await open(t)
  const html = await (await request(url)).text()
  new Function(html.split('<script>')[1].split('</script>')[0])
  assert.equal(
    (
      await request(url + '/api', {
        headers: { Origin: 'https://example.org' },
      })
    ).status,
    403,
  )
})
test('survives database reopen', async (t) => {
  const file = './test-' + process.pid + '-' + Date.now() + '.sqlite'
  t.after(() => unlinkSync(file))
  const first = await open(t, file)
  const saved = await first.api(sample)
  await first.close()
  assert.deepEqual(await (await open(t, file)).api(), saved)
})
import { next } from './model.js'
const sample = {
  action: 'add',
  name: 'Music',
  cents: 799,
  cycle: 'monthly',
  start: '2024-01-31',
}
test('short months, leap years, today and future starts', () => {
  assert.equal(next(sample.start, 'monthly', '2024-02-01'), '2024-02-29')
  assert.equal(next(sample.start, 'monthly', '2024-03-01'), '2024-03-31')
  assert.equal(next('2024-02-29', 'yearly', '2025-02-28'), '2025-02-28')
  assert.equal(next(sample.start, 'monthly', '2023-01-01'), sample.start)
})
test('rejects invalid calendar dates and fractional cents', async (t) => {
  const { api } = await open(t)
  await api({ ...sample, start: '2025-02-29' }, 400)
  await api({ ...sample, cents: 1.2 }, 400)
  assert.equal((await api()).plans.length, 0)
})
test('pause and resume update annual totals', async (t) => {
  const { api } = await open(t)
  await api(sample)
  await api({ ...sample, cycle: 'yearly', cents: 5000 })
  assert.equal(
    (await api({ action: 'set', id: 1, active: false })).annual,
    5000,
  )
  assert.equal(
    (await api({ action: 'set', id: 1, active: true })).annual,
    14588,
  )
})
import { dueThisWeek } from './model.js'
test('seven UTC dates include today and exclude paused plans', () => {
  const plans = ['2026-12-29', '2027-01-04', '2027-01-05'].map(due =>
    ({ active: true, cents: 100, due }))
  plans.push({ active: false, due: '2027-01-01', cents: 400 })
  assert.equal(dueThisWeek(plans, '2026-12-29'), 200)
})
