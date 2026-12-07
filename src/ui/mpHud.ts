import type { PlayerInfo, TopEntry } from '../net/protocol'

/** Team maps (src/maps): what the scoreboard and the corner show */
export interface ScoreOpts {
  /** teams: one table per team with its total */
  mode?: 'ffa' | 'teams'
  /** heading instead of "Arena" (e.g. the map, or "Round over") */
  title?: string
  /** a line under the heading (next map, time left) */
  note?: string
}

export const TEAM_NAMES = { a: 'Orange', b: 'Blue' } as const

/**
 * A name with the host's / admins' crown before it. The crown is drawn by CSS (an
 * aria-labelled span), so the name's text stays exactly the name
 */
export function crowned(p: PlayerInfo, prefix = ''): Node {
  const s = el('span', undefined, prefix)
  if (p.host || p.admin) {
    const c = el('span', 'mp-crown')
    c.setAttribute('role', 'img')
    c.setAttribute('aria-label', p.host ? 'host' : 'admin')
    s.append(c)
  }
  s.append(p.name)
  return s
}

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
  private vote = el('div', 'hidden')
  private voteTimer: ReturnType<typeof setInterval> | null = null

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
    this.vote.id = 'mp-vote'
    this.vote.setAttribute('role', 'group')
    this.vote.setAttribute('aria-label', 'Map vote')
    document.body.append(this.tags, this.corner, this.feed, this.center, this.death, this.score, this.vote)
  }

  /** A map vote: the question, a countdown, Yes / No (also /yes, /no); `mine` marks the pressed one */
  showVote(text: string, ms: number, mine: boolean | undefined, onVote: (yes: boolean) => void) {
    const v = this.vote
    v.textContent = ''
    const label = el('span', 'mp-vote-text', text)
    const left = el('span', 'mp-vote-left')
    const yes = el('button', 'yes', 'Yes')
    const no = el('button', 'no', 'No')
    yes.type = no.type = 'button'
    yes.setAttribute('aria-pressed', String(mine === true))
    no.setAttribute('aria-pressed', String(mine === false))
    yes.addEventListener('click', () => onVote(true))
    no.addEventListener('click', () => onVote(false))
    v.append(label, left, yes, no)
    v.classList.remove('hidden')
    const end = performance.now() + ms
    const tick = () => { left.textContent = `${Math.max(0, Math.ceil((end - performance.now()) / 1000))} s` }
    tick()
    if (this.voteTimer) clearInterval(this.voteTimer)
    this.voteTimer = setInterval(tick, 500)
  }

  hideVote() {
    this.vote.classList.add('hidden')
    if (this.voteTimer) clearInterval(this.voteTimer)
    this.voteTimer = null
  }

  get voteOpen() {
    return !this.vote.classList.contains('hidden')
  }

  /** Corner: online count and the current top 3 */
  setCorner(players: PlayerInfo[], selfId: string, online: boolean, opts: ScoreOpts = {}) {
    this.corner.textContent = ''
    const head = el('div', `mp-online${online ? '' : ' off'}`)
    head.append(el('span', 'dot'), online ? `${players.length} online` : 'Reconnecting…')
    this.corner.append(head)
    if (opts.mode === 'teams') {
      const t = teamTotals(players)
      const mine = players.find((p) => p.id === selfId)?.team
      const row = el('div', 'mp-teams')
      for (const k of ['a', 'b'] as const) {
        const s = el('span', `mp-team team-${k}${mine === k ? ' mine' : ''}`, `${TEAM_NAMES[k]} ${t[k]}`)
        row.append(s)
      }
      this.corner.append(row)
    }
    const top = players.filter((p) => !p.spectator).sort(byScore).slice(0, 3)
    if (top.length) {
      const ol = el('ol')
      top.forEach((p, i) => {
        const li = el('li', p.id === selfId ? 'me' : undefined)
        li.append(crowned(p, `${i + 1}. `), el('span', undefined, String(p.frags)))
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

  renderScore(players: PlayerInfo[], top: TopEntry[], selfId: string, opts: ScoreOpts = {}) {
    const s = this.score
    s.textContent = ''
    s.append(el('h2', undefined, opts.title ?? 'Arena'))
    if (opts.note) s.append(el('p', 'mp-note', opts.note))
    const list = players.filter((p) => !p.spectator).sort(byScore)
    const watching = players.filter((p) => p.spectator).length
    const row = (p: PlayerInfo) => ({ me: p.id === selfId, cells: [crowned(p), String(p.frags), String(p.deaths), p.ping ? `${p.ping} ms` : '–'] })
    if (!list.length) s.append(el('p', 'empty', 'Nobody is playing right now.'))
    else if (opts.mode === 'teams') {
      const t = teamTotals(list)
      for (const k of (t.b > t.a ? ['b', 'a'] : ['a', 'b']) as Array<'a' | 'b'>) {
        const h = el('h3', `mp-team-head team-${k}`)
        h.append(el('span', undefined, TEAM_NAMES[k]), el('span', 'num', `${t[k]} frags`))
        s.append(h)
        const members = list.filter((p) => p.team === k)
        if (members.length) s.append(table(['Player', 'Frags', 'Deaths', 'Ping'], members.map(row)))
        else s.append(el('p', 'empty', 'Nobody on this team.'))
      }
    } else s.append(table(['Player', 'Frags', 'Deaths', 'Ping'], list.map(row)))
    if (watching) s.append(el('p', 'empty', `${watching} watching`))
    s.append(el('h3', undefined, 'Best sessions'))
    if (!top.length) s.append(el('p', 'empty', 'No frags yet. Be the first.'))
    else s.append(table(['Player', 'Frags', 'Deaths', 'When'], top.map((t) => ({
      me: false,
      cells: [t.name, String(t.frags), String(t.deaths), new Date(t.at).toLocaleDateString()],
    }))))
  }

  dispose() {
    this.hideVote()
    for (const e of [this.tags, this.corner, this.feed, this.center, this.death, this.score, this.vote]) e.remove()
  }
}

function teamTotals(players: PlayerInfo[]) {
  const t = { a: 0, b: 0 }
  for (const p of players) if (p.team && !p.spectator) t[p.team] += p.frags
  return t
}

function byScore(a: PlayerInfo, b: PlayerInfo) {
  return b.frags - a.frags || a.deaths - b.deaths || a.name.localeCompare(b.name)
}

function table(head: string[], rows: Array<{ me: boolean; cells: Array<string | Node> }>) {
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
    r.cells.forEach((c, i) => {
      const td = el('td', i ? 'num' : undefined)
      td.append(c)
      tr.append(td)
    })
    tbody.append(tr)
  }
  t.append(thead, tbody)
  return t
}
