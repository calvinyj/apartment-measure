import { acZones, hpLabel, type AcZone } from './ac'
import { lightWatts } from './geometry/lights'
import type { Solved } from './geometry/solve'
import {
  DEFAULT_POWER,
  lightKindInfo,
  type CabinetSection,
  type DayHours,
  type DayKind,
  type Light,
  type PowerConfig,
  type PowerOverride,
  type Project,
  type Room,
  type RoomType,
  type RoomUse,
} from './types'
import { fmtInt } from './units'

/** In the order a DayHours lists them. */
export const KINDS: DayKind[] = ['office', 'home', 'off']
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
export const DAYS_PER_MONTH = 365.25 / 12
export const WEEKS_PER_MONTH = DAYS_PER_MONTH / 7

const isKind = (v: unknown): v is DayKind => KINDS.includes(v as DayKind)
const isUse = (v: unknown): v is RoomUse => v === 'sleep' || v === 'work' || v === 'spare'
const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)

/** The estimate's settings: the usual, with whatever the layout has saved over it. */
export function powerConfig(p: Pick<Project, 'power'>): PowerConfig {
  const saved = p.power ?? {}
  const d = DEFAULT_POWER
  return {
    people: Math.min(12, Math.max(1, Math.round(num(saved.people, d.people)))),
    week: d.week.map((kind, i) => (isKind(saved.week?.[i]) ? saved.week[i] : kind)),
    wake: num(saved.wake, d.wake),
    bed: num(saved.bed, d.bed),
    leave: num(saved.leave, d.leave),
    back: num(saved.back, d.back),
    workHours: Math.max(0, num(saved.workHours, d.workHours)),
    outHours: Math.max(0, num(saved.outHours, d.outHours)),
    inverter: saved.inverter ?? d.inverter,
    acSleep: saved.acSleep ?? d.acSleep,
    acWork: saved.acWork ?? d.acWork,
    acLiving: saved.acLiving === 'home' || saved.acLiving === 'never' ? saved.acLiving : d.acLiving,
    rate: Math.max(0, num(saved.rate, d.rate)),
    rooms: saved.rooms ?? {},
    overrides: saved.overrides ?? {},
    extras: saved.extras ?? [],
  }
}

/** The kinds of day the week has, in the usual order. */
export const kindsInUse = (c: PowerConfig) => KINDS.filter((k) => c.week.includes(k))

/** How many of each kind of day a month has. */
export const daysPerMonth = (c: PowerConfig): DayHours =>
  KINDS.map((k) => c.week.filter((d) => d === k).length * WEEKS_PER_MONTH) as DayHours

/** The sun's up from about 7:15 to 19:15 in Malaysia, all year. */
const DAWN = 7.25
const DUSK = 19.25

/** One kind of day at home, in hours. */
export interface DayProfile {
  sleep: number
  /** at home and up */
  awake: number
  /** of those, working (a day working from home) */
  work: number
  /** and the rest */
  leisure: number
  /** at home and up while it's dark out */
  dark: number
}

const mod24 = (h: number) => ((h % 24) + 24) % 24
/** Whether time t is in the stretch from a to b, which may run past midnight. */
const within = (t: number, a: number, b: number) => (a <= b ? t >= a && t < b : t >= a || t < b)
const round2 = (n: number) => Math.round(n * 100) / 100

export function dayProfile(c: PowerConfig, kind: DayKind): DayProfile {
  // Five minutes at a time, so a bedtime after midnight or a night shift needs no special cases.
  const STEP = 1 / 12
  let sleep = 0
  let awake = 0
  let dark = 0
  for (let i = 0; i < 288; i++) {
    const t = (i + 0.5) * STEP
    if (!within(t, mod24(c.wake), mod24(c.bed))) {
      sleep += STEP
      continue
    }
    if (kind === 'office' && within(t, mod24(c.leave), mod24(c.back))) continue
    awake += STEP
    if (t < DAWN || t >= DUSK) dark += STEP
  }
  if (kind === 'off') {
    // Out in the daytime first.
    const out = Math.min(c.outHours, awake)
    dark -= Math.max(0, out - (awake - dark))
    awake -= out
  }
  const work = kind === 'home' ? Math.min(c.workHours, awake) : 0
  return { sleep: round2(sleep), awake: round2(awake), work: round2(work), leisure: round2(awake - work), dark: round2(dark) }
}

/** What a room is for, which sets how long its lights, fan and aircon are on. */
type Use = 'living' | 'dining' | 'kitchen' | 'bath' | 'pass' | 'rare' | RoomUse

const FIXED_USE: Partial<Record<RoomType, Use>> = {
  living: 'living',
  dining: 'dining',
  kitchen: 'kitchen',
  bathroom: 'bath',
  corridor: 'pass',
  balcony: 'rare',
  utility: 'rare',
  other: 'rare',
}

/** A desk's worth of things, in a plug point's remark or a furniture item's name. */
const DESK = /\b(pc|computer|desktop|laptop|monitor|desk|workstation)\b/i

/** The rooms whose use is a choice: bedrooms and studies. */
export const flexRooms = (rooms: Room[]) => rooms.filter((r) => !FIXED_USE[r.type])

/**
 * What each room is used for. A bedroom or study is as chosen, or else worked out: a study, or the bedroom
 * with a desk or PC in it, is worked in; the biggest bedrooms are slept in (a couple share the first), and
 * the rest are spare.
 */
export function roomUses(project: Project, solved: Solved, c: PowerConfig): Map<string, Use> {
  const uses = new Map<string, Use>()
  const flex = flexRooms(project.rooms)
  for (const r of project.rooms) {
    const fixed = FIXED_USE[r.type]
    if (fixed) uses.set(r.id, fixed)
    else if (isUse(c.rooms[r.id])) uses.set(r.id, c.rooms[r.id])
  }
  const open = () => flex.filter((r) => !uses.has(r.id))
  if (![...uses.values()].includes('work')) {
    const desk = (r: Room) =>
      project.plugs.some((p) => p.roomId === r.id && DESK.test(p.note)) || project.furniture.some((f) => f.roomId === r.id && DESK.test(f.name))
    const room = open().find((r) => r.type === 'study') ?? open().find(desk)
    if (room) uses.set(room.id, 'work')
  }
  const sleeping = Math.max(1, c.people - 1) - [...uses.values()].filter((u) => u === 'sleep').length
  const area = (r: Room) => solved.byId.get(r.id)?.area ?? 0
  open()
    .sort((a, b) => Number(b.type === 'bedroom') - Number(a.type === 'bedroom') || area(b) - area(a))
    .forEach((r, i) => uses.set(r.id, r.type === 'bedroom' && i < sleeping ? 'sleep' : 'spare'))
  return uses
}

/** How a line uses power: on for hours a day at so many watts, or so many kWh a run, a few times a week. */
export type PowerUse = { by: 'hours'; watts: number; hours: DayHours } | { by: 'runs'; kwh: number; times: number }

export type PowerGroup = 'aircon' | 'lights' | 'fans' | 'appliances'

export const POWER_GROUPS: { value: PowerGroup; label: string }[] = [
  { value: 'aircon', label: 'Aircon' },
  { value: 'lights', label: 'Lights' },
  { value: 'fans', label: 'Ceiling fans' },
  { value: 'appliances', label: 'Appliances' },
]

/** One line of the estimate. */
export interface PowerRow {
  /** stays the same as the layout changes, so a change made to the line stays with it */
  key: string
  group: PowerGroup
  name: string
  /** the rooms it's in, where its name doesn't say */
  where: string
  /** what it's worked out from, e.g. "1.5 HP inverter, installed" */
  detail: string
  /** what its usual figures stand for, for where they're changed */
  hint?: string
  /** as worked out */
  base: PowerUse
  /** with your changes */
  use: PowerUse
  /** left out of the estimate */
  off: boolean
  /** changed from what was worked out */
  edited: boolean
  /** an appliance added by hand: its id among the extras */
  extraId?: string
  /** kWh a month; 0 when left out */
  kwh: number
}

export function monthlyKwh(use: PowerUse, days: DayHours): number {
  if (use.by === 'runs') return use.kwh * use.times * WEEKS_PER_MONTH
  return (use.watts * use.hours.reduce((sum, h, i) => sum + h * days[i], 0)) / 1000
}

const okNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0

/** The line's use with a change made to it; only the figures its kind of use has count. */
export function applyOverride(base: PowerUse, o: PowerOverride | undefined): PowerUse {
  if (!o) return base
  if (base.by === 'runs') return { by: 'runs', kwh: okNumber(o.kwh) ? o.kwh : base.kwh, times: okNumber(o.times) ? o.times : base.times }
  const mine = Array.isArray(o.hours) ? o.hours : []
  return { by: 'hours', watts: okNumber(o.watts) ? o.watts : base.watts, hours: base.hours.map((h, i) => (okNumber(mine[i]) ? Math.min(24, mine[i]) : h)) as DayHours }
}

const sameUse = (a: PowerUse, b: PowerUse) => JSON.stringify(a) === JSON.stringify(b)

type HoursOf = (d: DayProfile, people: number, room: RoomType | null) => number

/** A usual household appliance, with the power and use it's given to start with. */
export interface ApplianceType {
  type: string
  label: string
  /** the furniture names and plug remarks it's recognised by; null = only added by hand */
  match: RegExp | null
  /** something on for hours: its watts while on, and its hours a day */
  watts?: number
  hours?: HoursOf
  /** something used by the run: kWh each time, and times a week */
  kwh?: number
  times?: (people: number) => number
  hint?: string
}

const allDay: HoursOf = () => 24
const watching: HoursOf = (d, _n, room) => (room === 'bedroom' ? Math.min(1.5, 0.12 * d.leisure) : Math.min(5, 0.5 * d.leisure))
const atDesk: HoursOf = (d) => d.work + 0.15 * d.leisure
const AVERAGED = 'It comes on and goes off by itself, so this is its average through the day: about its kWh a year ÷ 8.8.'

/** The first one a name matches is what it is, so the more particular come first ("dishwasher" before "washer"). */
export const APPLIANCES: ApplianceType[] = [
  { type: 'fridge', label: 'Fridge', match: /fridge|refrigerator/i, watts: 50, hours: allDay, hint: AVERAGED },
  { type: 'freezer', label: 'Freezer', match: /freezer/i, watts: 40, hours: allDay, hint: AVERAGED },
  { type: 'dishwasher', label: 'Dishwasher', match: /dish ?washer/i, kwh: 1, times: (n) => 3 + (n - 1) },
  { type: 'hairdryer', label: 'Hair dryer', match: /hair ?dryer/i, kwh: 0.1, times: (n) => 3 * n },
  { type: 'washer', label: 'Washing machine', match: /wash(er|ing machine)/i, kwh: 0.6, times: (n) => 2 + 1.5 * (n - 1), hint: 'A warm wash; a cold one takes about a third of this.' },
  { type: 'dryer', label: 'Dryer', match: /dryer/i, kwh: 2, times: (n) => 1.5 + (n - 1), hint: 'About 1.5 kWh a load for a heat-pump dryer, 3 to 4 for a condenser or vented one.' },
  { type: 'microwave', label: 'Microwave', match: /microwave/i, kwh: 0.1, times: (n) => 5 + 2 * (n - 1) },
  { type: 'airfryer', label: 'Air fryer', match: /air ?fryer/i, kwh: 0.45, times: () => 3 },
  { type: 'oven', label: 'Oven', match: /\boven\b/i, kwh: 1.2, times: (n) => 1 + 0.5 * (n - 1) },
  { type: 'hob', label: 'Induction hob', match: /induction|ceramic hob|electric (hob|stove|cooker)/i, kwh: 0.7, times: (n) => 5 + (n - 1) },
  { type: 'hood', label: 'Cooker hood', match: /\bhood\b/i, kwh: 0.06, times: (n) => 5 + (n - 1) },
  { type: 'ricecooker', label: 'Rice cooker', match: /rice ?cooker/i, kwh: 0.35, times: (n) => Math.min(7, 3 + n), hint: 'Cooking, then an hour or two keeping warm.' },
  { type: 'kettle', label: 'Kettle', match: /kettle/i, kwh: 0.12, times: (n) => 7 + 3 * (n - 1) },
  { type: 'coffee', label: 'Coffee machine', match: /coffee ?(machine|maker)|espresso/i, kwh: 0.08, times: (n) => 7 * n },
  { type: 'waterheater', label: 'Water heater', match: /water ?heater|\bheater\b/i, kwh: 0.45, times: (n) => 9 * n, hint: 'A warm shower from an instant heater: 3.6 kW for 7 or 8 minutes.' },
  { type: 'water', label: 'Water dispenser', match: /water ?(filter|purifier|dispenser)/i, watts: 15, hours: allDay, hint: 'One that heats or chills the water, averaged through the day. A plain filter uses no power: leave it out.' },
  { type: 'purifier', label: 'Air purifier', match: /air ?purifier/i, watts: 15, hours: allDay, hint: 'Left on, mostly at its lowest speed.' },
  { type: 'dehumidifier', label: 'Dehumidifier', match: /dehumidifier/i, watts: 250, hours: () => 4 },
  { type: 'soundbar', label: 'Sound bar', match: /sound ?bar|speaker|hi-?fi|home theat/i, watts: 30, hours: watching },
  { type: 'console', label: 'Game console', match: /playstation|\bps ?[45]\b|xbox|nintendo|game console/i, watts: 120, hours: (d) => 0.15 * d.leisure },
  // Not what a TV stands on.
  { type: 'tv', label: 'TV', match: /\btv\b(?!\s*(console|cabinet|bench|stand|rack|shelf|unit|table))|television/i, watts: 100, hours: watching },
  { type: 'modem', label: 'Fibre modem', match: /modem|broadband|fib(re|er)\b|\bont\b/i, watts: 7, hours: allDay },
  { type: 'router', label: 'Wi-Fi router', match: /router|wi-?fi|mesh|internet/i, watts: 10, hours: allDay },
  { type: 'cctv', label: 'CCTV camera', match: /cctv|camera|doorbell/i, watts: 5, hours: allDay },
  { type: 'monitor', label: 'Monitor', match: /monitor/i, watts: 30, hours: atDesk },
  { type: 'laptop', label: 'Laptop', match: /laptop|notebook|macbook/i, watts: 50, hours: atDesk },
  { type: 'pc', label: 'Desktop PC', match: /\bpc\b|computer|desktop|\bimac\b/i, watts: 120, hours: atDesk },
  { type: 'printer', label: 'Printer', match: /printer/i, watts: 3, hours: allDay, hint: 'Nearly all of it is waiting to print.' },
  { type: 'robot', label: 'Robot vacuum', match: /robo(t)?\s*(vacuum|vac|cleaner|mop)|roomba/i, watts: 5, hours: allDay, hint: 'Its dock charging it, averaged through the day.' },
  { type: 'vacuum', label: 'Vacuum cleaner', match: /vacuum/i, kwh: 0.25, times: () => 1.5 },
  { type: 'iron', label: 'Iron', match: /\biron\b|steamer/i, kwh: 0.3, times: (n) => n },
  { type: 'standfan', label: 'Stand fan', match: /(stand|table|desk|wall|floor) fan/i, watts: 45, hours: (d) => 0.5 * d.leisure },
  { type: 'charger', label: 'Chargers', match: /charger|charging/i, watts: 10, hours: (_d, n) => 3 * n },
  { type: 'other', label: 'Something else', match: null, watts: 100, hours: () => 1 },
]

const OTHER = APPLIANCES[APPLIANCES.length - 1]
const typeById = (type: string) => APPLIANCES.find((a) => a.type === type) ?? OTHER

/** The usual appliance a furniture item's name or a plug point's remark is; null for anything else (a sofa, a spare socket). */
export const applianceType = (text: string) => APPLIANCES.find((a) => a.match?.test(text)) ?? null

/** A plug point's remark can name several things: "Monitor, PC, Printer". */
const remarkParts = (note: string) => note.split(/[,;/&+]|\band\b/i).map((s) => s.trim()).filter(Boolean)

function cellAppliances(s: CabinetSection): string[] {
  if ('split' in s) return s.parts.flatMap((p) => cellAppliances(p.section))
  return s.front === 'appliance' && s.appliance !== 'other' ? [s.appliance] : []
}

interface Found {
  key: string
  a: ApplianceType
  name: string
  roomId: string | null
  detail: string
  extraId?: string
}

/**
 * The appliances there are: the furniture items that are one, the appliance spaces in cabinets, what plug
 * points' remarks name, and the ones added by hand. Something on the plan twice (a fridge, and the plug
 * point marked for it in the same room) counts once.
 */
function findAppliances(project: Project, c: PowerConfig): Found[] {
  const rooms = new Set(project.rooms.map((r) => r.id))
  const found: Found[] = []
  const seen = new Set<string>()
  const add = (f: Found) => {
    found.push(f)
    seen.add(`${f.a.type}:${f.roomId}`)
  }
  for (const f of project.furniture) {
    const a = rooms.has(f.roomId) && applianceType(f.name)
    if (a) add({ key: `f:${f.id}`, a, name: f.name.trim(), roomId: f.roomId, detail: f.model.trim() })
  }
  for (const cab of project.cabinets) {
    for (const type of new Set(cab.legs.flatMap(cellAppliances))) {
      const roomId = cab.walls.roomId
      if (rooms.has(roomId) && !seen.has(`${type}:${roomId}`)) add({ key: `c:${cab.id}:${type}`, a: typeById(type), name: typeById(type).label, roomId, detail: cab.name })
    }
  }
  for (const p of project.plugs) {
    if (!rooms.has(p.roomId)) continue
    for (const part of remarkParts(p.note)) {
      const a = applianceType(part)
      if (a && !seen.has(`${a.type}:${p.roomId}`)) add({ key: `p:${p.roomId}:${a.type}`, a, name: a.label, roomId: p.roomId, detail: 'from a plug point' })
    }
  }
  for (const x of c.extras) {
    const a = typeById(x.type)
    found.push({ key: `x:${x.id}`, a, name: x.name.trim() || a.label, roomId: null, detail: 'added here', extraId: x.id })
  }
  return found
}

/** BTU of cooling per Wh once the room's cool. An inverter turned down does better than a unit switching on and off. */
const EER = { inverter: 13, fixed: 10 }
/** And flat out, which is the most a unit draws. */
const EER_FLAT_OUT = { inverter: 11.5, fixed: 10 }
/** How much of the heat a unit is sized for (a hot afternoon) there is to take out: at night, in the day, in the evening. */
const LOAD = { night: 0.45, day: 0.7, evening: 0.55 }
/** Fans rarely run at top speed, which is what their watts are for. */
export const FAN_SPEED = 0.6

type Profiles = Record<DayKind, DayProfile>
const each = (profiles: Profiles, f: (d: DayProfile) => number): DayHours => KINDS.map((k) => round2(Math.max(0, Math.min(24, f(profiles[k]))))) as DayHours

const units = (z: AcZone) =>
  z.installed.length ? z.installed.map((u) => hpLabel(u.hp)).join(' + ') : `${z.units.count > 1 ? `${z.units.count} × ` : ''}${hpLabel(z.units.hp)}`

function airconRows(solved: Solved, project: Project, c: PowerConfig, profiles: Profiles, uses: Map<string, Use>, days: DayHours, workRoom: boolean) {
  return acZones(solved, project.settings).map((z) => {
    const zoneUses = z.rooms.map((r) => uses.get(r.room.id))
    const use = zoneUses.some((u) => u === 'living' || u === 'dining') ? 'living' : (['sleep', 'work'] as const).find((u) => zoneUses.includes(u)) ?? 'spare'
    // With nowhere else to work, it's done in the living area.
    const workHere = (d: DayProfile) => (use === 'living' && !workRoom && c.acWork ? d.work : 0)
    const hours =
      use === 'sleep'
        ? each(profiles, (d) => (c.acSleep ? d.sleep : 0))
        : use === 'work'
          ? each(profiles, (d) => (c.acWork ? d.work : 0))
          : use === 'living'
            ? each(profiles, (d) => (c.acLiving === 'home' ? d.leisure : c.acLiving === 'evening' ? d.dark : 0) + workHere(d))
            : each(profiles, () => 0)
    // The living area's is on in the evening and, for some, in the day: weigh the two by the hours of each.
    const inDark = KINDS.reduce((sum, k, i) => sum + Math.min(hours[i], profiles[k].dark) * days[i], 0)
    const inAll = hours.reduce((sum, h, i) => sum + h * days[i], 0)
    const load =
      use === 'sleep' ? LOAD.night : use === 'work' ? LOAD.day : inAll > 0 ? (LOAD.evening * inDark + LOAD.day * (inAll - inDark)) / inAll : LOAD.evening
    const kind = c.inverter ? 'inverter' : 'fixed'
    const btu = z.installed.length ? z.installedBtu : z.units.btu * z.units.count
    const watts = Math.round(Math.min((z.btu * load) / EER[kind], btu / EER_FLAT_OUT[kind]))
    return {
      key: `a:${z.rooms[0].room.id}`,
      group: 'aircon' as const,
      name: z.name,
      where: z.rooms.length > 1 ? z.rooms.map((r) => r.room.name).join(' + ') : '',
      detail: `${units(z)} ${c.inverter ? 'inverter' : 'non-inverter'}, ${z.installed.length ? 'installed' : 'suggested'}`,
      hint: `What it draws once the room is cool, from the ${fmtInt(z.btu)} BTU/h the space needs. A unit works hardest on a hot afternoon and least at night.`,
      base: { by: 'hours' as const, watts, hours },
    }
  })
}

function lightHours(use: Use, d: DayProfile, people: number, workRoom: boolean): number {
  const day = d.awake - d.dark
  switch (use) {
    case 'living':
      return 0.9 * d.dark + 0.1 * (day - d.work) + (workRoom ? 0 : 0.5 * d.work)
    case 'dining':
      return 0.3 * d.dark
    case 'kitchen':
      return 0.25 * d.dark + 0.03 * day
    case 'bath':
      return Math.min(3, 0.25 + 0.25 * people)
    case 'pass':
      return 0.15 * d.dark
    case 'sleep':
      return 0.25 * d.dark + 0.25
    case 'work':
      return 0.6 * d.work + 0.1 * d.dark
    default:
      return 0.1
  }
}

function fanHours(use: Use, d: DayProfile, c: PowerConfig, workRoom: boolean): number {
  switch (use) {
    case 'living':
      return 0.7 * d.leisure + (workRoom ? 0 : d.work)
    case 'dining':
      return 0.3 * d.leisure
    case 'kitchen':
      return 0.1 * d.leisure
    // With the aircon on too, the fan is on about half the time.
    case 'sleep':
      return d.sleep * (c.acSleep ? 0.5 : 1)
    case 'work':
      return d.work * (c.acWork ? 0.5 : 1)
    default:
      return 0
  }
}

const one = (label: string) => (label.startsWith('LED') ? label : label.toLowerCase())
/** "4 downlights, 1 LED tube" */
const lightCounts = (lights: Light[]) =>
  [...new Set(lights.map((l) => l.kind))]
    .map((k) => {
      const n = lights.filter((l) => l.kind === k).length
      return `${n} ${n === 1 ? one(lightKindInfo(k).label) : lightKindInfo(k).plural}`
    })
    .join(', ')

const unratedNote = (lights: Light[]) => {
  const n = lights.filter((l) => l.watt == null).length
  return n === 0 ? '' : n === lights.length ? ' · no power set' : ` · ${n} with no power set`
}

export interface PowerEstimate {
  config: PowerConfig
  profiles: Profiles
  /** how many of each kind of day a month has */
  days: DayHours
  rows: PowerRow[]
  /** the kinds of thing with lines, each with its kWh a month */
  groups: { group: PowerGroup; label: string; rows: PowerRow[]; kwh: number }[]
  /** kWh a month in all, and what it costs */
  kwh: number
  cost: number
  /** lights and fans with no power set, which the estimate can't count */
  unrated: number
}

/**
 * About how much electricity the home uses a month: what's on the plan (aircons, lights, fans, and the
 * appliances among the furniture and plug points), for as long as the household would have each on.
 * A starting point to change line by line, not a meter reading.
 */
export function powerEstimate(project: Project, solved: Solved): PowerEstimate {
  const c = powerConfig(project)
  const profiles = Object.fromEntries(KINDS.map((k) => [k, dayProfile(c, k)])) as Profiles
  const days = daysPerMonth(c)
  const uses = roomUses(project, solved, c)
  const workRoom = [...uses.values()].includes('work')

  const drafts: Omit<PowerRow, 'use' | 'off' | 'edited' | 'kwh'>[] = [...airconRows(solved, project, c, profiles, uses, days, workRoom)]

  for (const room of project.rooms) {
    const mine = project.lights.filter((l) => l.roomId === room.id)
    const use = uses.get(room.id) ?? 'rare'
    const lights = mine.filter((l) => l.kind !== 'fan')
    if (lights.length) {
      drafts.push({
        key: `l:${room.id}`,
        group: 'lights',
        name: room.name,
        where: '',
        detail: `${lightCounts(lights)}${unratedNote(lights)}`,
        base: { by: 'hours', watts: round2(lights.reduce((sum, l) => sum + lightWatts(l), 0)), hours: each(profiles, (d) => lightHours(use, d, c.people, workRoom)) },
      })
    }
    const fans = mine.filter((l) => l.kind === 'fan')
    if (fans.length) {
      drafts.push({
        key: `n:${room.id}`,
        group: 'fans',
        name: room.name,
        where: '',
        detail: `${fans.length > 1 ? `${fans.length} fans` : 'at'} about ${Math.round(FAN_SPEED * 100)}% of top speed${unratedNote(fans)}`,
        base: { by: 'hours', watts: round2(fans.reduce((sum, l) => sum + lightWatts(l), 0) * FAN_SPEED), hours: each(profiles, (d) => fanHours(use, d, c, workRoom)) },
      })
    }
  }

  const roomById = new Map(project.rooms.map((r) => [r.id, r]))
  for (const f of findAppliances(project, c)) {
    const room = f.roomId ? roomById.get(f.roomId) : undefined
    const { a } = f
    drafts.push({
      key: f.key,
      group: 'appliances',
      name: f.name,
      where: room?.name ?? '',
      detail: f.detail,
      hint: a.hint,
      extraId: f.extraId,
      base:
        a.kwh != null
          ? { by: 'runs', kwh: a.kwh, times: round2(a.times?.(c.people) ?? 1) }
          : { by: 'hours', watts: a.watts ?? 0, hours: each(profiles, (d) => a.hours?.(d, c.people, room?.type ?? null) ?? 0) },
    })
  }

  const rows = drafts.map((d): PowerRow => {
    const o = c.overrides[d.key]
    const use = applyOverride(d.base, o)
    const off = o?.off === true
    return { ...d, use, off, edited: !sameUse(use, d.base), kwh: off ? 0 : monthlyKwh(use, days) }
  })
  const kwh = rows.reduce((sum, r) => sum + r.kwh, 0)
  const groups = POWER_GROUPS.flatMap(({ value: group, label }) => {
    const mine = rows.filter((r) => r.group === group)
    return mine.length ? [{ group, label, rows: mine, kwh: mine.reduce((sum, r) => sum + r.kwh, 0) }] : []
  })
  const placed = new Set(project.rooms.map((r) => r.id))
  const unrated = project.lights.filter((l) => l.watt == null && placed.has(l.roomId)).length
  return { config: c, profiles, days, rows, groups, kwh, cost: kwh * c.rate, unrated }
}

/** The estimate's lines kind by kind, without the ones left out, for the report. */
export const countedGroups = (est: PowerEstimate) =>
  est.groups.map((g) => ({ ...g, rows: g.rows.filter((r) => !r.off) })).filter((g) => g.rows.length > 0)

/** A line's room and what it's worked out from, for under its name. */
export const rowNote = (r: PowerRow) => [r.where, r.detail].filter(Boolean).join(' · ')

/** "104", "3.9" or "0.3": kWh to as many figures as the estimate is good for. */
export const formatKwh = (kwh: number) => (kwh >= 10 ? fmtInt(kwh) : String(Math.round(kwh * 10) / 10))
export const formatWattage = (w: number) => (w >= 10 ? fmtInt(w) : String(Math.round(w * 10) / 10))
const formatHours = (h: number) => String(Math.round(h * 10) / 10)
/** A cost in ringgit to the nearest one, e.g. "RM 203". */
export const formatCost = (rm: number) => `RM ${fmtInt(rm)}`

const KIND_SHORT: Record<DayKind, string> = { office: 'office', home: 'home', off: 'off' }
const KIND_DAYS: Record<DayKind, string> = { office: 'office days', home: 'days at home', off: 'days off' }

/**
 * How long a line is on, e.g. "8 h a day", "4 h office · 5.8 h home · 4.4 h off" where the kinds of day
 * differ (leaving out those it's off on), or "2 × a week" for something used by the run. Only the kinds of
 * day the week has count.
 */
export function useLabel(use: PowerUse, kinds: DayKind[]): string {
  if (use.by === 'runs') return use.times > 0 ? `${formatHours(use.times)} × a week` : 'not used'
  const on = kinds.map((k) => ({ k, h: formatHours(use.hours[KINDS.indexOf(k)]) }))
  const used = on.filter((x) => x.h !== '0')
  if (!used.length) return 'not used'
  if (on.every((x) => x.h === '24')) return 'always on'
  if (new Set(on.map((x) => x.h)).size === 1) return `${on[0].h} h a day`
  if (used.length === 1) return `${used[0].h} h on ${KIND_DAYS[used[0].k]}`
  return used.map((x) => `${x.h} h ${KIND_SHORT[x.k]}`).join(' · ')
}

/** What a line draws: its watts while on, or its kWh a run. */
export const drawLabel = (use: PowerUse) => (use.by === 'runs' ? `${String(Math.round(use.kwh * 100) / 100)} kWh a run` : `${formatWattage(use.watts)} W`)

/** "Mon & Fri" */
const dayList = (days: string[]) => (days.length <= 1 ? days.join('') : `${days.slice(0, -1).join(', ')} & ${days[days.length - 1]}`)

/** The household in a line, for the report: who's home when, and how the aircons are used. */
export function householdSummary(c: PowerConfig): string {
  const on = (k: DayKind) => WEEKDAYS.filter((_, i) => c.week[i] === k)
  const week = [
    on('home').length > 0 && `working from home ${dayList(on('home'))}`,
    on('office').length > 0 && `at the office ${dayList(on('office'))}`,
    on('off').length > 0 && `off ${dayList(on('off'))}`,
  ].filter(Boolean)
  const aircon = [
    c.acSleep && 'while sleeping',
    c.acWork && c.week.includes('home') && 'while working from home',
    c.acLiving === 'evening' ? 'in the living area in the evening' : c.acLiving === 'home' && 'in the living area whenever someone’s home',
  ].filter(Boolean)
  return `${c.people} ${c.people === 1 ? 'person' : 'people'}, ${week.join(', ')}. Aircon (${c.inverter ? 'inverter' : 'non-inverter'}) ${
    aircon.length ? `on ${aircon.join(', ')}` : 'hardly used'
  }.`
}
