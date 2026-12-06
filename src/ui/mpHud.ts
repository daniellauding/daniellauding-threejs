import type { PlayerInfo, TopEntry } from '../net/protocol'

/**
 * Multiplayer HUD: player count + top 3 (corner), kill feed, centre messages,
 * death tint and the scoreboard. Everything player-written goes in via
 * textContent, never as HTML.
 */
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

export class MpHud {
  readonly tags = el('div')
  private corner = el('div')
  private feed = el('div')
  private center = el('div', 'hidden')
  private death = el('div', 'hidden')
  private score = el('div', 'hidden')
  private centerTimer: ReturnType<typeof setTimeout> | null = null
  private pinned = false

  constructor() {
    this.tags.id = 'mp-tags'
    this.corner.id = 'mp-corner'
    this.feed.id = 'mp-feed'
    this.center.id = 'mp-center'
    this.center.setAttribute('role', 'status')
    this.death.id = 'mp-death'
    this.score.id = 'mp-score'
    this.feed.setAttribute('aria-live', 'polite')
    // touch has no ` or P: tapping the corner pins the scoreboard open
    this.corner.setAttribute('role', 'button')
    this.corner.tabIndex = 0
    this.corner.setAttribute('aria-label', 'Show scoreboard')
    this.corner.style.pointerEvents = 'auto'
    this.corner.style.cursor = 'pointer'
    this.corner.addEventListener('click', () => { this.pinned = !this.pinned; this.showScore(this.pinned) })
    document.body.append(this.tags, this.corner, this.feed, this.center, this.death, this.score)
  }

  /** Corner: online count and the current top 3 */
  setCorner(players: PlayerInfo[], selfId: string, online: boolean) {
    this.corner.textContent = ''
    const head = el('div', `mp-online${online ? '' : ' off'}`)
    head.append(el('span', 'dot'), online ? `${players.length} online` : 'Reconnecting…')
    this.corner.append(head)
    const top = players.filter((p) => !p.spectator).sort(byScore).slice(0, 3)
    if (top.length) {
      const ol = el('ol')
      top.forEach((p, i) => {
        const li = el('li', p.id === selfId ? 'me' : undefined)
        li.append(el('span', undefined, `${i + 1}. ${p.name}`), el('span', undefined, String(p.frags)))
        ol.append(li)
      })
      this.corner.append(ol)
    }
    this.corner.append(el('div', 'mp-keyhint', 'Hold ` or P: scores'))
  }

  killFeed(killer: string, victim: string, mine: boolean, weapon = 'RAIL') {
    const item = el('div', `mp-feed-item${mine ? ' me' : ''}`)
    item.append(killer, el('span', 'weapon', weapon), victim)
    this.feed.prepend(item)
    while (this.feed.children.length > 5) this.feed.lastElementChild?.remove()
    setTimeout(() => { item.style.opacity = '0'; setTimeout(() => item.remove(), 500) }, 5000)
  }

  message(text: string, small = '', ms = 2000) {
    this.center.textContent = text
    if (small) this.center.append(el('small', undefined, small))
    this.center.classList.remove('hidden')
    if (this.centerTimer) clearTimeout(this.centerTimer)
    this.centerTimer = setTimeout(() => this.center.classList.add('hidden'), ms)
  }

  setDead(dead: boolean) {
    this.death.classList.toggle('hidden', !dead)
  }

  showScore(show: boolean) {
    this.score.classList.toggle('hidden', !(show || this.pinned))
  }

  get scoreOpen() {
    return !this.score.classList.contains('hidden')
  }

  renderScore(players: PlayerInfo[], top: TopEntry[], selfId: string) {
    const s = this.score
    s.textContent = ''
    s.append(el('h2', undefined, 'Arena'))
    const list = players.filter((p) => !p.spectator).sort(byScore)
    const watching = players.filter((p) => p.spectator).length
    if (!list.length) s.append(el('p', 'empty', 'Nobody is playing right now.'))
    else s.append(table(['Player', 'Frags', 'Deaths', 'Ping'], list.map((p) => ({
      me: p.id === selfId,
      cells: [p.name, String(p.frags), String(p.deaths), p.ping ? `${p.ping} ms` : '–'],
    }))))
    if (watching) s.append(el('p', 'empty', `${watching} watching`))
    s.append(el('h3', undefined, 'Best sessions'))
    if (!top.length) s.append(el('p', 'empty', 'No frags yet. Be the first.'))
    else s.append(table(['Player', 'Frags', 'Deaths', 'When'], top.map((t) => ({
      me: false,
      cells: [t.name, String(t.frags), String(t.deaths), new Date(t.at).toLocaleDateString()],
    }))))
  }

  dispose() {
    for (const e of [this.tags, this.corner, this.feed, this.center, this.death, this.score]) e.remove()
  }
}

function byScore(a: PlayerInfo, b: PlayerInfo) {
  return b.frags - a.frags || a.deaths - b.deaths || a.name.localeCompare(b.name)
}

function table(head: string[], rows: Array<{ me: boolean; cells: string[] }>) {
  const t = el('table')
  const thead = el('thead')
  const hr = el('tr')
  head.forEach((h, i) => {
    const th = el('th', i ? 'num' : undefined, h)
    th.scope = 'col'
    hr.append(th)
  })
  thead.append(hr)
  const tbody = el('tbody')
  for (const r of rows) {
    const tr = el('tr', r.me ? 'me' : undefined)
    r.cells.forEach((c, i) => tr.append(el('td', i ? 'num' : undefined, c)))
    tbody.append(tr)
  }
  t.append(thead, tbody)
  return t
}
