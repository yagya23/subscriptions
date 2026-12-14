export const port = 4132
export function setup(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS plans(
    id INTEGER PRIMARY KEY, name TEXT, cents INTEGER, cycle TEXT, start TEXT, active INTEGER DEFAULT 1)`)
}
export function next(start, cycle, today) {
  const [year, month, day] = start.split('-').map(Number)
  const step = cycle === 'monthly' ? 1 : 12
  const gap =
    (Number(today.slice(0, 4)) - year) * 12 + Number(today.slice(5, 7)) - month
  let offset = Math.max(0, Math.floor(gap / step) * step)
  for (;;) {
    const last = new Date(Date.UTC(year, month + offset, 0))
    last.setUTCDate(Math.min(day, last.getUTCDate()))
    const due = last.toISOString().slice(0, 10)
    if (due >= today) return due
    offset += step
  }
}
export function dueThisWeek(plans, today) {
  const end = new Date(today)
  end.setUTCDate(end.getUTCDate() + 7)
  const cutoff = end.toISOString().slice(0, 10)
  return plans.reduce((sum, plan) =>
    plan.active && plan.due >= today && plan.due < cutoff
      ? sum + plan.cents : sum, 0)
}
export function list(db) {
  const today = new Date().toISOString().slice(0, 10)
  const plans = db.prepare('SELECT * FROM plans').all()
  let annual = 0
  for (const plan of plans)
    if (plan.active) {
      annual += plan.cents * (plan.cycle === 'monthly' ? 12 : 1)
      plan.due = next(plan.start, plan.cycle, today)
    }
  plans.sort((a, b) => (a.due || 'z').localeCompare(b.due || 'z'))
  return { plans, annual, today, dueWeek: dueThisWeek(plans, today) }
}
export function change(db, { action, id, name, cents, cycle, start, active }) {
  if (
    action === 'set' &&
    Number.isSafeInteger(id) &&
    typeof active === 'boolean' &&
    db.prepare('UPDATE plans SET active=? WHERE id=?').run(Number(active), id)
      .changes
  )
    return
  if (
    action !== 'add' ||
    typeof name !== 'string' ||
    !name.trim() ||
    name.length > 80 ||
    !Number.isInteger(cents) ||
    cents < 1 ||
    cents > 99999999 ||
    !['monthly', 'yearly'].includes(cycle) ||
    typeof start !== 'string' ||
    !/^(19|20)\d\d-\d\d-\d\d$/.test(start) ||
    !Number.isFinite(Date.parse(start)) ||
    new Date(start).toISOString().slice(0, 10) !== start
  )
    throw new RangeError(
      'Check plan, price (€0.01–999999.99), cycle and date (1900–2099).',
    )
  db.prepare('INSERT INTO plans(name,cents,cycle,start) VALUES(?,?,?,?)').run(
    name.trim(),
    cents,
    cycle,
    start,
  )
}
