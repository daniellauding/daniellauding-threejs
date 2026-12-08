import * as THREE from 'three'
import { mapHooks } from '../maps/hooks'
import { scene } from '../scene'
import { cam } from '../input/keyboard'
import { addChatCommand, addChatMessage, isChatActive, setChatSender } from '../ui/chat'
import { Lobby } from '../ui/lobby'
import { MpHud } from '../ui/mpHud'
import { NetClient } from './client'
import { isLocalHost } from './transport'
import { characterDef, lookFor, tintedMaterial } from './characters'
import { AvatarFactory, RemotePlayers } from './remote'
import { getSnapshot, placePlayer, type LocalRefs } from './snapshot'
import { SNAPSHOT_HZ, FEATURE_VOTES, FEATURE_SNIPER, RAIL_DAMAGE, type MapModeWire, type PlayerInfo, type ServerMsg, type TopEntry } from './protocol'
import { WEAPONS } from '../weapon/defs'
import { vehicleHits } from '../tps/vehicleSim'
import { MAPS } from '../maps'
import { TEAM_NAMES } from '../ui/mpHud'

/**
 * Game sync: lobby → connection → remote players, shots, frags, chat, HUD.
 * Runs beside the game loop on its own requestAnimationFrame and only touches
 * the game through LocalRefs, the weapon's shotHook and the chat sender.
 */
export interface MultiplayerDeps extends LocalRefs {
  host: string
  /** resolves when the character and the objects have loaded */
  loaded: Promise<unknown>
  handleInteraction: () => Promise<void>
}

const ROOM = 'arena'
const SCORE_KEYS = new Set(['Tab', 'Backquote', 'KeyP'])

export async function initMultiplayer(deps: MultiplayerDeps) {
  const lobby = new Lobby()
  const choice = lobby.open()
  void probe(deps.host).then((n) => {
    if (n === null) lobby.setOffline('Server unreachable. You can still play offline.')
    else lobby.setOnline(n === 0 ? 'Arena is empty. Start it.' : `${n} in the arena`)
  })
  void deps.loaded.then(() => lobby.setReady())

  const c = await choice
  if (c.mode === 'offline') return
  await deps.loaded
  if (!deps.character.model) return
  new Session(deps, c.name, c.character, c.mode === 'spectate')
}

/** Players in the room right now (null: server unreachable) */
async function probe(host: string): Promise<number | null> {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), 4000)
  try {
    const proto = isLocalHost(host) ? 'http' : 'https'
    const res = await fetch(`${proto}://${host}/parties/main/${ROOM}`, { signal: ctrl.signal })
    if (!res.ok) return null
    const body = (await res.json()) as { online?: number }
    return typeof body.online === 'number' ? body.online : 0
  } catch {
    return null
  } finally {
    clearTimeout(t)
  }
}

class Session {
  private d: MultiplayerDeps
  private client: NetClient
  private hud = new MpHud()
  private remotes: RemotePlayers
  private players = new Map<string, PlayerInfo>()
  private top: TopEntry[] = []
  private selfId = ''
  private online = false
  private spectator: boolean
  private dead = false
  private deathPos = new THREE.Vector3()
  private prevPos = new THREE.Vector3()
  private savedCam: { distance: number; pitch: number } | null = null
  private sendAcc = 0
  private last = performance.now()
  /** spectating: index into the players being followed (-1 = free camera) */
  private follow = -1
  private spawning = false
  /** the server knows weapons 2 (machinegun, rockets, grenades) */
  private features = 0
  /** maps (features ≥ 2): ffa or teams, the map loading now, when the map rotates */
  private mode: MapModeWire = 'ffa'
  private mapId = 'playground'
  private mapReady: Promise<unknown> = Promise.resolve()
  private mapLoading = false
  private roundEndsAt = 0
  private roundOver: { until: number; next: string } | null = null
  private character: string
  private originals = new Map<THREE.SkinnedMesh, THREE.Material>()
  private _o = new THREE.Vector3()
  private _e = new THREE.Vector3()

  constructor(d: MultiplayerDeps, name: string, character: string, spectator: boolean) {
    this.d = d
    this.spectator = spectator
    this.character = character
    const rifleItem = d.interactions.items.find((it) => it.config.name === 'Rifle' && !it.config.carry)
    const attached = d.interactions.items.filter((it) => it.isActive && it.config.type === 'hold' && it.model).map((it) => it.model!)
    const factory = new AvatarFactory(d.character, attached, rifleItem?.model ?? null)
    this.remotes = new RemotePlayers(factory, scene, d.weapon.effects, this.hud.tags)

    if (spectator) this.hideLocalBody(true)
    else this.wear(character)

    this.client = new NetClient({
      host: d.host, room: ROOM, name, character, spectator,
      onMessage: (m) => this.onMessage(m),
      onStatus: (s) => {
        this.online = s === 'online'
        if (s === 'reconnecting' || s === 'offline') {
          this.remotes.clear()
          for (const id of [...this.players.keys()]) if (id !== this.selfId) this.players.delete(id)
          if (this.dead) this.respawnLocal()
        }
        if (s === 'offline') addChatMessage('* Lost the arena server. You are playing offline.', 'system-msg')
        this.refreshHud()
      },
    })

    d.weapon.shotHook = {
      collect: (list) => this.remotes.collectHitboxes(list),
      claims: (obj) => !!this.remotes.byHitbox(obj),
      yawOf: (obj) => this.remotes.byHitbox(obj)?.yaw,
      fired: (muzzle, end, hit) => {
        if (this.spectator || this.dead || !this.client.connected) return
        const target = hit ? this.remotes.byHitbox(hit) : undefined
        this.client.send({ t: 'shot', o: v3(muzzle), e: v3(end), hit: target?.info.id })
      },
      // weapons 2 (only with a server that knows them; otherwise they stay local)
      bullet: (w, muzzle, end, hit, _damage, head) => {
        if (this.spectator || this.dead || !this.client.connected) return
        const target = hit ? this.remotes.byHitbox(hit) : undefined
        if (w === 'sn') {
          // sniper (features 4); an older server only knows the railgun: the round goes as a rail shot
          if (this.features >= FEATURE_SNIPER) this.client.send({ t: 'fire', w: 'sn', o: v3(muzzle), e: v3(end), hit: target?.info.id, ...(head ? { head: true } : {}) })
          else this.client.send({ t: 'shot', o: v3(muzzle), e: v3(end), hit: target?.info.id })
          return
        }
        // pistol, knife and fists (features 4; older servers: local only)
        if ((w === 'pi' || w === 'kn' || w === 'fi') && this.features >= FEATURE_SNIPER) {
          this.client.send({ t: 'fire', w, o: v3(muzzle), e: v3(end), hit: target?.info.id, ...(w === 'kn' && head ? { back: true } : {}) })
          return
        }
        if (w !== 'mg' || this.features < 1) return
        this.client.send({ t: 'fire', w: 'mg', o: v3(muzzle), e: v3(end), hit: target?.info.id })
      },
      // fall damage (features 4): the server owns hp; older servers: the landing only flashes
      fell: (damage) => {
        if (this.spectator || this.dead || !this.client.connected || this.features < FEATURE_SNIPER) return
        this.client.send({ t: 'fall', hp: Math.round(damage) })
      },
      launched: (w, origin, vel) => {
        if ((w !== 'rl' && w !== 'gr') || this.spectator || this.dead || !this.client.connected || this.features < 1) return
        this.client.send({ t: 'proj', w, o: v3(origin), v: v3(vel) })
      },
      exploded: (w, at) => {
        if ((w !== 'rl' && w !== 'gr') || this.spectator || !this.client.connected || this.features < 1) return
        this.client.send({ t: 'boom', w, p: v3(at) })
      },
    }
    // health: the server owns it while playing online
    const arsenal = d.weapon.arsenal
    if (arsenal) {
      arsenal.spectator = spectator
      arsenal.health.server = !spectator
    }
    setChatSender((text) => {
      if (!this.client.connected) return false
      this.client.send({ t: 'chat', text })
      return true
    })
    // map votes and room roles (servers with features ≥ 3): /yes, /no, /admin, /kick, /rotation
    addChatCommand((text) => this.roomCommand(text))

    document.addEventListener('keydown', (e) => this.onKey(e, true), true)
    document.addEventListener('keyup', (e) => this.onKey(e, false), true)
    window.addEventListener('pagehide', () => this.client.close())
    if (new URLSearchParams(location.search).has('test')) {
      ;(window as unknown as { __net: unknown }).__net = this
    }
    requestAnimationFrame(this.frame)
  }

  get id() {
    return this.selfId
  }

  // ---------- messages ----------
  private onMessage(m: ServerMsg) {
    switch (m.t) {
      case 'welcome': {
        this.selfId = m.id
        this.top = m.top
        this.features = m.f ?? 0
        mapHooks.requestMap = this.features >= FEATURE_VOTES ? (id) => this.requestMap(id) : null
        this.mode = m.mode === 'teams' ? 'teams' : 'ffa'
        this.roundEndsAt = typeof m.left === 'number' ? performance.now() + m.left : 0
        this.roundOver = null
        this.loadMap(typeof m.map === 'string' ? m.map : 'playground')
        this.d.weapon.arsenal?.health.fromServer(m.self.hp)
        this.remotes.clear()
        this.players.clear()
        for (const p of m.players) { this.players.set(p.id, p); this.remotes.add(p, this.lookOf(p)); this.remotes.map.get(p.id)?.setCrown(!!(p.host || p.admin)) }
        this.players.set(m.id, m.self)
        this.hud.hideVote()
        this.applyOwnTeam()
        if (!this.spectator) void this.spawn(m.spawn, m.yaw)
        addChatMessage(this.spectator ? '* Spectating. Space: next player' : '* You are in the arena. Railgun: one shot, one frag.', 'system-msg')
        break
      }
      case 'join':
        this.players.set(m.player.id, m.player)
        this.remotes.add(m.player, this.lookOf(m.player))
        this.remotes.map.get(m.player.id)?.setCrown(!!(m.player.host || m.player.admin))
        break
      case 'room': {
        // who hosts, who is an admin, whether the maps rotate
        const admins = new Set(m.admins)
        for (const p of this.players.values()) {
          p.host = p.id === m.host || undefined
          p.admin = admins.has(p.id) || undefined
          if (!p.host) delete p.host
          if (!p.admin) delete p.admin
          this.remotes.map.get(p.id)?.setCrown(!!(p.host || p.admin))
        }
        this.roundEndsAt = typeof m.left === 'number' ? performance.now() + m.left : 0
        break
      }
      case 'vote': {
        const by = this.players.get(m.by)?.name ?? 'Someone'
        const name = MAPS.find((e) => e.id === m.map)?.name ?? m.map
        if (m.phase === 'end') {
          this.hud.hideVote()
          addChatMessage(`* Vote ${m.pass ? 'passed' : 'failed'}: ${name} (${m.yes} yes, ${m.no} no)`, 'system-msg')
          break
        }
        if (m.phase === 'start') addChatMessage(`* ${by} wants ${name}: /yes or /no (${Math.round(m.ms / 1000)} s)`, 'system-msg')
        if (this.spectator) break
        this.hud.showVote(`${m.by === this.selfId ? 'You want' : `${by} wants`} ${name} · ${m.yes} yes, ${m.no} no`, m.ms, m.mine, (yes) => this.castVote(yes))
        break
      }
      case 'map': {
        // the room moved on: load the new map (respawns follow), teams for this map
        this.mode = m.mode === 'teams' ? 'teams' : 'ffa'
        this.roundEndsAt = typeof m.left === 'number' ? performance.now() + m.left : 0
        this.roundOver = null
        const teams = new Map(m.teams ?? [])
        for (const p of this.players.values()) {
          const t = teams.get(p.id)
          if (t) p.team = t
          else delete p.team
          p.frags = 0
          p.deaths = 0
          if (p.id !== this.selfId) this.remotes.restyle(p, this.lookOf(p))
        }
        this.applyOwnTeam()
        this.loadMap(m.map)
        this.hud.showScore(false)
        const name = MAPS.find((e) => e.id === m.map)?.name ?? m.map
        const mine = this.players.get(this.selfId)?.team
        this.hud.message(name, mine ? `You are ${TEAM_NAMES[mine]}` : 'Free for all', 2600)
        break
      }
      case 'round': {
        // scoreboard up until the next map
        this.roundOver = { until: performance.now() + m.ms, next: m.next }
        this.hud.renderScore([...this.players.values()], this.top, this.selfId, this.scoreOpts())
        this.hud.showScore(true)
        const next = MAPS.find((e) => e.id === m.next)?.name ?? m.next
        const won = m.score ? (m.score.a === m.score.b ? 'A draw' : `${TEAM_NAMES[m.score.a > m.score.b ? 'a' : 'b']} wins`) : ''
        this.hud.message('Round over', [won, `Next: ${next}`].filter(Boolean).join(' · '), Math.min(m.ms, 4000))
        setTimeout(() => { if (this.roundOver && performance.now() >= this.roundOver.until - 50) this.hud.showScore(false) }, m.ms + 100)
        break
      }
      case 'leave':
        this.players.delete(m.id)
        this.remotes.remove(m.id)
        break
      case 'state':
        this.remotes.state(m.time, m.list, this.selfId)
        break
      case 'shot':
        this.remotes.shot(m.id, m.o, m.e)
        vehicleHits.remoteShot(m.e, RAIL_DAMAGE)
        break
      case 'fire': {
        const r = this.remotes.map.get(m.id)
        const o = this._o.fromArray(m.o)
        if (r?.rifle) { const mz = r.muzzle(this._e); if (mz.distanceTo(o) < 2.5) o.copy(mz) }
        // every round and stab that lands on a vehicle here hurts it (its own weapon's damage)
        vehicleHits.remoteShot(m.e, WEAPONS[m.w].damage)
        if (m.w === 'kn' || m.w === 'fi') break // a stab or a punch: nothing flies (the hp and kill messages tell the rest)
        if (m.w === 'sn') this.d.weapon.arsenal?.remoteSniper(o, this._e.fromArray(m.e))
        else this.d.weapon.arsenal?.remoteBullet(o, this._e.fromArray(m.e))
        break
      }
      case 'proj':
        this.d.weapon.arsenal?.remoteProjectile(m.id, m.w, this._o.fromArray(m.o), this._e.fromArray(m.v))
        break
      case 'boom':
        this.d.weapon.arsenal?.remoteExplosion(m.id, m.w, this._o.fromArray(m.p))
        break
      case 'hp': {
        const p = this.players.get(m.id)
        if (p) p.hp = m.hp
        if (m.id === this.selfId) this.d.weapon.arsenal?.health.fromServer(m.hp, this.players.get(m.by)?.name ?? '')
        break
      }
      case 'kill': {
        const killer = this.players.get(m.killer)
        const victim = this.players.get(m.victim)
        if (killer && m.killer !== m.victim) killer.frags++
        if (victim) { victim.deaths++; victim.alive = false; victim.hp = 0 }
        const kn = killer?.name || 'Someone'
        const vn = victim?.name || 'someone'
        const mine = m.killer === this.selfId || m.victim === this.selfId
        this.hud.killFeed(kn, vn, mine, m.weapon === 'fall' ? 'FALL' : WEAPONS[m.weapon]?.short ?? 'RAIL')
        if (m.killer === this.selfId && m.victim !== this.selfId) this.hud.message(`You fragged ${vn}`)
        if (m.victim === this.selfId) this.die(kn)
        break
      }
      case 'respawn': {
        const p = this.players.get(m.id)
        if (p) { p.alive = true; p.hp = 100 }
        if (m.id === this.selfId) {
          this.respawnLocal()
          this.d.weapon.arsenal?.health.reset()
          this.d.weapon.arsenal?.resetLoadout()
          if (!this.mapLoading) placePlayer(this.d, m.p, m.yaw)
          else {
            // a new map is loading: put him there once it is in (no snapshots meanwhile)
            this.spawning = true
            void this.mapReady.then(() => { placePlayer(this.d, m.p, m.yaw); this.spawning = false })
          }
        } else this.remotes.map.get(m.id)?.teleport(m.p, m.yaw)
        break
      }
      case 'score': {
        for (const s of m.players) {
          const p = this.players.get(s.id)
          if (!p) continue
          p.frags = s.frags; p.deaths = s.deaths; p.ping = s.ping
          if (s.team && s.team !== p.team) {
            p.team = s.team
            if (p.id === this.selfId) this.applyOwnTeam()
            else this.remotes.restyle(p, this.lookOf(p))
          }
        }
        this.top = m.top
        break
      }
      case 'chat':
        addChatMessage(`${m.name}: ${m.text}`, 'chat-msg')
        break
      case 'sys':
        addChatMessage(`* ${m.text}`, 'system-msg')
        break
      case 'error':
        addChatMessage(`* ${m.msg}`, 'system-msg')
        // kicked: stay out (no reconnecting); a reload comes back
        if (m.code === 'kicked') { this.hud.hideVote(); this.client.close() }
        break
    }
    if (m.t === 'join' || m.t === 'leave' || m.t === 'welcome' || m.t === 'score' || m.t === 'kill' || m.t === 'map') this.refreshHud()
  }

  /** Spawn: rifle in hand, then (once the room's map is in) to the server's spawn point */
  private async spawn(p: [number, number, number], yaw: number) {
    const { weapon, interactions, player } = this.d
    const rifle = interactions.items.find((it) => it.config.name === 'Rifle' && !it.config.carry)
    this.spawning = true
    // the map first: loading it moves him to one of its spawns, which must not happen mid-pickup
    if (this.mapLoading) await this.mapReady
    if (!weapon.holding && rifle?.model && !interactions.activeItem) {
      // stand on the rifle so it is the nearest item, then pick it up as G would
      // (no snapshots meanwhile: nobody should see him at the rifle). The rifle lies
      // on the playground: a loaded map's physics wait meanwhile
      mapHooks.paused = true
      player.position.copy(rifle.model.position).setY(0)
      await nextFrame()
      await nextFrame()
      // the rifle is in his hand once this returns its promise; the hold pose loads after
      if (interactions.nearestItem === rifle && !interactions.activeItem) void this.d.handleInteraction()
      mapHooks.paused = false
    }
    placePlayer(this.d, p, yaw)
    this.spawning = false
  }

  // ---------- map votes and room roles (features ≥ 3) ----------

  private requestMap(id: string) {
    if (!this.client.connected) return false
    if (this.spectator) { addChatMessage('* Spectators cannot change the map', 'system-msg'); return true }
    this.client.send({ t: 'mapreq', map: id })
    return true
  }

  private castVote(yes: boolean) {
    if (!this.client.connected) return
    this.client.send({ t: 'vote', yes })
  }

  private roomCommand(text: string): boolean {
    const m = text.trim().match(/^\/(yes|no|admin|kick|rotation)(?:\s+(.+))?$/i)
    if (!m) return false
    if (this.features < FEATURE_VOTES || !this.client.connected) {
      addChatMessage('* This arena server does not take votes or admin commands', 'system-msg')
      return true
    }
    const cmd = m[1].toLowerCase()
    const arg = (m[2] ?? '').trim()
    if (cmd === 'yes' || cmd === 'no') this.castVote(cmd === 'yes')
    else if (cmd === 'admin') {
      if (!arg) addChatMessage('* /admin <secret>', 'system-msg')
      else this.client.send({ t: 'admin', secret: arg })
    } else if (cmd === 'kick') {
      if (!arg) addChatMessage('* /kick <name>', 'system-msg')
      else this.client.send({ t: 'kick', name: arg })
    } else {
      const on = /^on$/i.test(arg) ? true : /^off$/i.test(arg) ? false : null
      if (on === null) addChatMessage('* /rotation on or /rotation off', 'system-msg')
      else this.client.send({ t: 'rotation', on })
    }
    return true
  }

  // ---------- maps and teams (features ≥ 2) ----------

  /** Load the room's map (src/maps); respawns wait for it */
  private loadMap(id: string) {
    this.mapId = id
    const pr = Promise.resolve(mapHooks.onServerMap?.(id)).catch(() => {})
    this.mapLoading = true
    this.mapReady = pr
    void pr.then(() => { if (this.mapReady === pr) this.mapLoading = false })
  }

  /** How a player is drawn: in the team's colour on team maps */
  private lookOf(p: PlayerInfo) {
    return lookFor(p.character, this.mode === 'teams' ? p.team : null)
  }

  /** The local player's team: his colour, and trap respawns on its spawns */
  private applyOwnTeam() {
    const me = this.players.get(this.selfId)
    const team = this.mode === 'teams' ? me?.team ?? null : null
    mapHooks.localTeam = team
    if (!this.spectator) this.wear(lookFor(this.character, team))
  }

  private scoreOpts() {
    const name = MAPS.find((e) => e.id === this.mapId)?.name ?? this.mapId
    const ro = this.roundOver
    if (ro) {
      const next = MAPS.find((e) => e.id === ro.next)?.name ?? ro.next
      return { mode: this.mode, title: 'Round over', note: `${name} · next: ${next}` }
    }
    const left = this.roundEndsAt ? Math.max(0, this.roundEndsAt - performance.now()) : 0
    const note = this.roundEndsAt ? `${name} · next map in ${Math.floor(left / 60000)}:${String(Math.floor(left / 1000) % 60).padStart(2, '0')}` : undefined
    return { mode: this.mode, note: this.features >= 2 && this.mapId !== 'playground' ? note ?? name : note }
  }

  // ---------- death / respawn ----------
  private die(by: string) {
    this.dead = true
    this.deathPos.copy(this.d.player.position)
    this.d.player.isProne = true
    this.hud.setDead(true)
    this.hud.message(`Fragged by ${by}`, 'Respawning…', 1900)
    // death cam: pull the third-person camera up and back
    if (cam.thirdPerson && !this.savedCam) {
      this.savedCam = { distance: cam.distance, pitch: cam.pitch }
      cam.distance = Math.max(cam.distance, 7)
      cam.pitch = 0.75
    }
  }

  private respawnLocal() {
    if (!this.dead) return
    this.dead = false
    this.d.player.isProne = false
    this.hud.setDead(false)
    if (this.savedCam) {
      cam.distance = this.savedCam.distance
      cam.pitch = this.savedCam.pitch
      this.savedCam = null
    }
  }

  // ---------- per frame ----------
  private frame = () => {
    requestAnimationFrame(this.frame)
    const now = performance.now()
    const dt = Math.min((now - this.last) / 1000, 0.1)
    this.last = now
    const { player } = this.d

    this.remotes.update(dt)

    if (this.spectator) {
      this.spectate()
      return
    }
    if (this.dead) {
      player.position.copy(this.deathPos)
      player.velocity.set(0, 0, 0)
      player.isProne = true
    } else {
      this.remotes.collide(player.position, player.velocity, this.prevPos)
    }
    this.prevPos.copy(player.position)
    this.sendAcc += dt
    if (this.sendAcc >= 1 / SNAPSHOT_HZ) {
      this.sendAcc %= 1 / SNAPSHOT_HZ
      if (this.client.connected && this.selfId && !this.spawning) this.client.send({ t: 's', s: getSnapshot(this.d) })
    }
  }

  private spectate() {
    const list = [...this.remotes.map.values()]
    if (this.follow >= list.length) this.follow = -1
    const target = this.follow >= 0 ? list[this.follow] : null
    if (target) {
      this.d.player.position.copy(target.pos)
      this.d.player.velocity.set(0, 0, 0)
    }
  }

  private onKey(e: KeyboardEvent, down: boolean) {
    if (isChatActive()) return
    if (SCORE_KEYS.has(e.code)) {
      if (e.code === 'Tab') e.preventDefault()
      if (down && !e.repeat) this.hud.renderScore([...this.players.values()], this.top, this.selfId, this.scoreOpts())
      this.hud.showScore(down)
      return
    }
    if (!this.spectator || !down) return
    // spectators have no body: nothing to pick up, Space cycles who to follow
    if (e.code === 'KeyG') e.stopImmediatePropagation()
    if (e.code === 'Space' && !e.repeat) {
      const list = [...this.remotes.map.values()]
      this.follow = this.follow + 1 >= list.length ? -1 : this.follow + 1
      const t = this.follow >= 0 ? list[this.follow] : null
      this.hud.message(t ? `Following ${t.info.name}` : 'Free camera', 'Space: next', 1500)
    }
  }

  private refreshHud() {
    this.hud.setCorner([...this.players.values()], this.selfId, this.online, { mode: this.mode })
    if (this.hud.scoreOpen) this.hud.renderScore([...this.players.values()], this.top, this.selfId, this.scoreOpts())
  }

  // ---------- local body ----------
  /** Colour variant on the local model (its own material: first person hides it); team maps change it */
  private wear(characterId: string) {
    const def = characterDef(characterId)
    if (!def.tint && !this.originals.size) return
    this.d.character.model?.traverse((o) => {
      const mesh = o as THREE.SkinnedMesh
      if (!mesh.isSkinnedMesh || Array.isArray(mesh.material)) return
      if (!this.originals.has(mesh)) this.originals.set(mesh, mesh.material)
      const base = this.originals.get(mesh)!
      const old = mesh.material
      const m = def.tint ? tintedMaterial(base, def.tint) : base
      if (m === old) return
      m.colorWrite = old.colorWrite
      m.depthWrite = old.depthWrite
      mesh.material = m
      if (old !== base) old.dispose()
    })
  }

  /** Spectators: the local character is not drawn (layer 1 is not rendered, nor in shadows) */
  private hideLocalBody(hide: boolean) {
    this.d.character.model?.traverse((o) => o.layers.set(hide ? 1 : 0))
  }
}

const v3 = (v: THREE.Vector3): [number, number, number] =>
  [Math.round(v.x * 100) / 100, Math.round(v.y * 100) / 100, Math.round(v.z * 100) / 100]

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()))
