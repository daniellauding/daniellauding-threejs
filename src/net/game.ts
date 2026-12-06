import * as THREE from 'three'
import { mapHooks } from '../maps/hooks'
import { scene } from '../scene'
import { cam } from '../input/keyboard'
import { addChatMessage, isChatActive, setChatSender } from '../ui/chat'
import { Lobby } from '../ui/lobby'
import { MpHud } from '../ui/mpHud'
import { NetClient } from './client'
import { isLocalHost } from './transport'
import { characterDef, tintedMaterial } from './characters'
import { AvatarFactory, RemotePlayers } from './remote'
import { getSnapshot, placePlayer, type LocalRefs } from './snapshot'
import { SNAPSHOT_HZ, type PlayerInfo, type ServerMsg, type TopEntry } from './protocol'
import { WEAPONS } from '../weapon/defs'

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
const SCORE_KEYS = new Set(['Backquote', 'KeyP'])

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
  private _o = new THREE.Vector3()
  private _e = new THREE.Vector3()

  constructor(d: MultiplayerDeps, name: string, character: string, spectator: boolean) {
    this.d = d
    this.spectator = spectator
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
      fired: (muzzle, end, hit) => {
        if (this.spectator || this.dead || !this.client.connected) return
        const target = hit ? this.remotes.byHitbox(hit) : undefined
        this.client.send({ t: 'shot', o: v3(muzzle), e: v3(end), hit: target?.info.id })
      },
      // weapons 2 (only with a server that knows them; otherwise they stay local)
      bullet: (w, muzzle, end, hit) => {
        if (w !== 'mg' || this.spectator || this.dead || !this.client.connected || this.features < 1) return
        const target = hit ? this.remotes.byHitbox(hit) : undefined
        this.client.send({ t: 'fire', w: 'mg', o: v3(muzzle), e: v3(end), hit: target?.info.id })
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
        mapHooks.onServerMap?.(typeof m.map === 'string' ? m.map : 'playground')
        this.d.weapon.arsenal?.health.fromServer(m.self.hp)
        this.remotes.clear()
        this.players.clear()
        for (const p of m.players) { this.players.set(p.id, p); this.remotes.add(p) }
        this.players.set(m.id, m.self)
        if (!this.spectator) void this.spawn(m.spawn, m.yaw)
        addChatMessage(this.spectator ? '* Spectating. Space: next player' : '* You are in the arena. Railgun: one shot, one frag.', 'system-msg')
        break
      }
      case 'join':
        this.players.set(m.player.id, m.player)
        this.remotes.add(m.player)
        break
      case 'leave':
        this.players.delete(m.id)
        this.remotes.remove(m.id)
        break
      case 'state':
        this.remotes.state(m.time, m.list, this.selfId)
        break
      case 'shot':
        this.remotes.shot(m.id, m.o, m.e)
        break
      case 'fire': {
        const r = this.remotes.map.get(m.id)
        const o = this._o.fromArray(m.o)
        if (r?.rifle) { const mz = r.muzzle(this._e); if (mz.distanceTo(o) < 2.5) o.copy(mz) }
        this.d.weapon.arsenal?.remoteBullet(o, this._e.fromArray(m.e))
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
        this.hud.killFeed(kn, vn, mine, WEAPONS[m.weapon]?.short ?? 'RAIL')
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
          placePlayer(this.d, m.p, m.yaw)
        } else this.remotes.map.get(m.id)?.teleport(m.p, m.yaw)
        break
      }
      case 'score': {
        for (const s of m.players) {
          const p = this.players.get(s.id)
          if (p) { p.frags = s.frags; p.deaths = s.deaths; p.ping = s.ping }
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
        break
    }
    if (m.t === 'join' || m.t === 'leave' || m.t === 'welcome' || m.t === 'score' || m.t === 'kill') this.refreshHud()
  }

  /** Spawn: rifle in hand, then to the server's spawn point */
  private async spawn(p: [number, number, number], yaw: number) {
    const { weapon, interactions, player } = this.d
    const rifle = interactions.items.find((it) => it.config.name === 'Rifle' && !it.config.carry)
    if (!weapon.holding && rifle?.model && !interactions.activeItem) {
      // stand on the rifle so it is the nearest item, then pick it up as G would
      // (no snapshots meanwhile: nobody should see him at the rifle)
      this.spawning = true
      player.position.copy(rifle.model.position).setY(0)
      await nextFrame()
      await nextFrame()
      // the rifle is in his hand once this returns its promise; the hold pose loads after
      if (interactions.nearestItem === rifle && !interactions.activeItem) void this.d.handleInteraction()
      this.spawning = false
    }
    placePlayer(this.d, p, yaw)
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
      if (down && !e.repeat) this.hud.renderScore([...this.players.values()], this.top, this.selfId)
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
    this.hud.setCorner([...this.players.values()], this.selfId, this.online)
    if (this.hud.scoreOpen) this.hud.renderScore([...this.players.values()], this.top, this.selfId)
  }

  // ---------- local body ----------
  /** Colour variant on the local model (its own material: first person hides it) */
  private wear(characterId: string) {
    const def = characterDef(characterId)
    if (!def.tint) return
    this.d.character.model?.traverse((o) => {
      const mesh = o as THREE.SkinnedMesh
      if (!mesh.isSkinnedMesh || Array.isArray(mesh.material)) return
      const old = mesh.material
      const m = tintedMaterial(old, def.tint!)
      m.colorWrite = old.colorWrite
      m.depthWrite = old.depthWrite
      mesh.material = m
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
