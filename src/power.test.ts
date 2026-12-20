import { describe, expect, it } from 'vitest'
import { solveProject } from './geometry/solve'
import {
  applianceType,
  applyOverride,
  countedGroups,
  dayProfile,
  daysPerMonth,
  DAYS_PER_MONTH,
  FAN_SPEED,
  householdSummary,
  kindsInUse,
  monthlyKwh,
  powerConfig,
  powerEstimate,
  roomUses,
  useLabel,
  WEEKS_PER_MONTH,
} from './power'
import { DEFAULT_POWER, DEFAULT_SETTINGS, type Edge, type FurnitureItem, type Light, type PlugPoint, type PowerConfig, type Project, type Room, type RoomType } from './types'

// 1 px = 10 mm. Rooms side by side along x, each `w` by `h` px.
function room(id: string, type: RoomType, x: number, w: number, h: number, extra: Partial<Room> = {}): Room {
  const pts: [number, number][] = [[x, 0], [x + w, 0], [x + w, h], [x, h]]
  const edges: Edge[] = pts.map((_, i) => ({ id: `${id}-${i}`, kind: 'wall', measured: null, thickness: null, side: 'auto', openings: [] }))
  return { id, name: id, type, points: pts.map(([x, y]) => ({ x, y })), edges, height: 2700, acZone: '', ac: null, sunny: null, ...extra }
}

const light = (id: string, roomId: string, kind: Light['kind'], watt: number | null): Light => ({
  id,
  kind,
  roomId,
  x: 0,
  y: 0,
  angle: 0,
  length: kind === 'fan' ? 1170 : 0,
  size: null,
  watt,
  temp: null,
  model: '',
})
const plug = (id: string, roomId: string, note: string): PlugPoint => ({ id, roomId, x: 0, y: 0, count: 1, existing: true, note })
const item = (id: string, roomId: string, name: string, model = ''): FurnitureItem => ({
  id,
  roomId,
  x: 0,
  y: 0,
  name,
  model,
  url: '',
  width: null,
  depth: null,
  height: null,
  price: null,
  status: 'pending',
})

// A living room and three bedrooms: 5×4 m, then 4×4 m, 3×3 m and 3×3.5 m.
function project(extra: Partial<Project> = {}): Project {
  return {
    version: 3,
    north: null,
    name: 't',
    image: null,
    calibration: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 }, mm: 1000 },
    rooms: [
      room('Living', 'living', 0, 500, 400, { acInstalled: 2 }),
      room('Master', 'bedroom', 600, 400, 400, { acInstalled: 1.5 }),
      room('Small', 'bedroom', 1100, 300, 300, { acInstalled: 1 }),
      room('Middle', 'bedroom', 1500, 300, 350),
    ],
    settings: { ...DEFAULT_SETTINGS, traceMode: 'inside' },
    advertised: null,
    lights: [],
    plugs: [],
    cabinets: [],
    furniture: [],
    ...extra,
  }
}

const estimate = (p: Project) => powerEstimate(p, solveProject(p))
const line = (p: Project, key: string) => {
  const r = estimate(p).rows.find((x) => x.key === key)
  if (!r) throw new Error(`no line ${key}`)
  return r
}
const config = (power: Partial<PowerConfig> = {}) => powerConfig({ power })
/** One person, working from home on Monday and Friday. */
const HYBRID: Partial<PowerConfig> = { people: 1, week: ['home', 'office', 'office', 'office', 'home', 'off', 'off'] }

describe('the estimate’s settings', () => {
  it('are the usual until something is saved over them', () => {
    expect(powerConfig({})).toEqual(DEFAULT_POWER)
    expect(config({ people: 1 })).toEqual({ ...DEFAULT_POWER, people: 1 })
  })

  it('make do with a saved one that’s off', () => {
    const c = config({ people: 0, week: ['home', 'nonsense' as never], rate: -1, acLiving: 'sometimes' as never })
    expect(c.people).toBe(1)
    expect(c.week).toEqual(['home', 'office', 'office', 'office', 'office', 'off', 'off'])
    expect(c.rate).toBe(0)
    expect(c.acLiving).toBe('evening')
  })
})

describe('a day at home', () => {
  // Up at 7, out from 8 to 7, bed at 11; the sun's up from 7:15 to 19:15.
  it('is the evening and a bit of the morning on an office day', () => {
    expect(dayProfile(config(), 'office')).toEqual({ sleep: 8, awake: 5, work: 0, leisure: 5, dark: 4 })
  })

  it('is working hours and the rest when working from home', () => {
    expect(dayProfile(config(), 'home')).toEqual({ sleep: 8, awake: 16, work: 9, leisure: 7, dark: 4 })
  })

  it('is less the hours out on a day off, which come out of the daytime', () => {
    expect(dayProfile(config(), 'off')).toEqual({ sleep: 8, awake: 12, work: 0, leisure: 12, dark: 4 })
    // Out longer than there's daylight: the evening goes too.
    expect(dayProfile(config({ outHours: 14 }), 'off')).toMatchObject({ awake: 2, dark: 2 })
  })

  it('takes a bedtime after midnight', () => {
    expect(dayProfile(config({ bed: 1, wake: 8 }), 'home')).toMatchObject({ sleep: 7, awake: 17, dark: 5.75 })
  })

  it('makes a month of the week', () => {
    const days = daysPerMonth(config(HYBRID))
    expect(days.map((d) => Math.round(d * 10) / 10)).toEqual([13, 8.7, 8.7])
    expect(days.reduce((a, b) => a + b)).toBeCloseTo(DAYS_PER_MONTH)
    expect(kindsInUse(config({ week: ['off', 'off', 'off', 'off', 'off', 'off', 'off'] }))).toEqual(['off'])
  })
})

describe('what a name is', () => {
  it.each([
    ['Fridge', 'fridge'],
    ['TV (Wall Mount)', 'tv'],
    ['Tv', 'tv'],
    ['Washer', 'washer'],
    ['Washing machine', 'washer'],
    ['Dishwasher', 'dishwasher'],
    ['Dryer', 'dryer'],
    ['Hair dryer', 'hairdryer'],
    ['Microwave oven', 'microwave'],
    ['Air fryer oven', 'airfryer'],
    ['Water heater', 'waterheater'],
    ['Water filter', 'water'],
    ['Air Purifier', 'purifier'],
    ['Robo cleaner', 'robot'],
    ['Internet', 'router'],
    ['Broadband', 'modem'],
    ['Sound bar', 'soundbar'],
    ['PC', 'pc'],
  ])('%s is a %s', (name, type) => {
    expect(applianceType(name)?.type).toBe(type)
  })

  it.each(['TV console', 'Coffee table', 'Outdoor Filter', 'Sofa 3-seater', 'Hob', 'Ironing board', 'Dining table', 'Cookware', ''])('%s isn’t an appliance', (name) => {
    expect(applianceType(name)).toBeNull()
  })
})

describe('what rooms are for', () => {
  const uses = (p: Project) => Object.fromEntries(roomUses(p, solveProject(p), powerConfig(p)))

  it('has one person sleep in the biggest bedroom', () => {
    expect(uses(project({ power: { people: 1 } }))).toEqual({ Living: 'living', Master: 'sleep', Middle: 'spare', Small: 'spare' })
  })

  it('has a couple share it, and each one more take the next biggest', () => {
    expect(uses(project({ power: { people: 2 } }))).toMatchObject({ Master: 'sleep', Middle: 'spare', Small: 'spare' })
    expect(uses(project({ power: { people: 3 } }))).toMatchObject({ Master: 'sleep', Middle: 'sleep', Small: 'spare' })
  })

  it('has the bedroom with the PC worked in, and a study before it', () => {
    const p = project({ power: { people: 1 }, plugs: [plug('p', 'Small', 'Monitor,PC,Printer')] })
    expect(uses(p)).toMatchObject({ Master: 'sleep', Small: 'work', Middle: 'spare' })
    p.rooms.push(room('Study', 'study', 1900, 200, 300))
    expect(uses(p)).toMatchObject({ Study: 'work', Small: 'spare' })
  })

  it('keeps to what’s chosen', () => {
    const p = project({ power: { people: 1, rooms: { Master: 'spare', Small: 'sleep' } } })
    expect(uses(p)).toMatchObject({ Master: 'spare', Small: 'sleep', Middle: 'spare' })
  })
})

describe('aircon', () => {
  // At 60 BTU/ft² and the reference ceiling, the 4×4 m bedroom needs about 10,330 BTU/h and the 5×4 m living room 12,920.
  it('runs through the night in the bedroom slept in, at what the room needs then', () => {
    const r = line(project({ power: HYBRID }), 'a:Master')
    expect(r).toMatchObject({ group: 'aircon', name: 'Master', detail: '1.5 HP inverter, installed' })
    expect(r.use).toEqual({ by: 'hours', watts: 358, hours: [8, 8, 8] })
    expect(r.kwh).toBeCloseTo((358 * 8 * DAYS_PER_MONTH) / 1000)
  })

  it('stays off in a spare room, and when it isn’t used for sleeping', () => {
    expect(line(project({ power: HYBRID }), 'a:Small').use).toMatchObject({ hours: [0, 0, 0] })
    expect(line(project({ power: { ...HYBRID, acSleep: false } }), 'a:Master').kwh).toBe(0)
  })

  it('runs in working hours where the work is done', () => {
    const p = project({ power: HYBRID, plugs: [plug('p', 'Small', 'PC')] })
    expect(line(p, 'a:Small').use).toMatchObject({ hours: [0, 9, 0] })
    // With no room to work in, it's done in the living area.
    expect(line(project({ power: HYBRID }), 'a:Living').use).toMatchObject({ hours: [4, 13, 4] })
    expect(line(p, 'a:Living').use).toMatchObject({ hours: [4, 4, 4] })
  })

  it('runs in the living area in the evening, whenever someone’s home, or not at all', () => {
    const p = (acLiving: PowerConfig['acLiving']) => project({ power: { ...HYBRID, acLiving }, plugs: [plug('p', 'Small', 'PC')] })
    expect(line(p('evening'), 'a:Living').use).toMatchObject({ watts: 546, hours: [4, 4, 4] })
    // In the day there's more heat to take out, so it draws more on average.
    expect(line(p('home'), 'a:Living').use).toMatchObject({ watts: 617, hours: [5, 7, 12] })
    expect(line(p('never'), 'a:Living').kwh).toBe(0)
  })

  it('draws more when it isn’t an inverter', () => {
    expect(line(project({ power: { ...HYBRID, inverter: false } }), 'a:Master')).toMatchObject({ detail: '1.5 HP non-inverter, installed', use: { watts: 465 } })
  })

  it('can’t draw more than the unit does flat out', () => {
    // 1 HP (9,000 BTU/h) in a 5×4 m study, in the day: 12,920 × 0.7 ÷ 10 would be 904 W.
    const p = project({ power: { ...HYBRID, inverter: false } })
    p.rooms[0] = { ...p.rooms[0], type: 'study', acInstalled: 1 }
    expect(line(p, 'a:Living').use).toMatchObject({ watts: 900, hours: [0, 9, 0] })
  })

  it('is the suggested unit where none is installed, and one line for a zone', () => {
    const p = project({ power: { people: 3 } })
    expect(line(p, 'a:Middle')).toMatchObject({ detail: '1.0 HP inverter, suggested' })
    p.rooms.push(room('Dining', 'dining', 1900, 300, 300, { acZone: 'Open plan' }))
    p.rooms[0].acZone = 'Open plan'
    expect(line(p, 'a:Living')).toMatchObject({ name: 'Open plan', where: 'Living + Dining' })
  })
})

describe('lights and fans', () => {
  const lit = (power: Partial<PowerConfig> = HYBRID) =>
    project({
      power,
      lights: [light('a', 'Living', 'downlight', 12), light('b', 'Living', 'downlight', 12), light('c', 'Living', 'pendant', 20), light('f', 'Living', 'fan', 40), light('g', 'Master', 'fan', 40), light('h', 'Small', 'surface', null)],
    })

  it('add up a room’s lights, on mostly after dark', () => {
    const r = line(lit(), 'l:Living')
    expect(r).toMatchObject({ group: 'lights', name: 'Living', detail: '2 downlights, 1 pendant' })
    // 90% of the 4 dark hours, 10% of the daylight ones, and half the hours worked here.
    expect(r.use).toEqual({ by: 'hours', watts: 44, hours: [3.7, 8.4, 4.4] })
  })

  it('count a fan at less than top speed, and half the night with the aircon on', () => {
    expect(line(lit(), 'n:Living').use).toMatchObject({ watts: 40 * FAN_SPEED })
    expect(line(lit(), 'n:Master').use).toMatchObject({ hours: [4, 4, 4] })
    expect(line(lit({ ...HYBRID, acSleep: false }), 'n:Master').use).toMatchObject({ hours: [8, 8, 8] })
  })

  it('say which have no power set', () => {
    expect(line(lit(), 'l:Small')).toMatchObject({ detail: '1 surface light · no power set', kwh: 0 })
    expect(estimate(lit()).unrated).toBe(1)
  })
})

describe('appliances', () => {
  const keys = (p: Project) => estimate(p).rows.filter((r) => r.group === 'appliances').map((r) => r.key)

  it('are the furniture that is one, by its name', () => {
    const p = project({ furniture: [item('1', 'Living', 'Sofa'), item('2', 'Living', 'TV (Wall Mount)', 'Samsung 65"'), item('3', 'Living', 'TV console'), item('4', 'gone', 'Fridge')] })
    expect(keys(p)).toEqual(['f:2'])
    expect(line(p, 'f:2')).toMatchObject({ name: 'TV (Wall Mount)', where: 'Living', detail: 'Samsung 65"', use: { by: 'hours', watts: 100 } })
  })

  it('are what plug points are marked for, each thing once a room', () => {
    const p = project({
      furniture: [item('1', 'Living', 'TV')],
      plugs: [plug('a', 'Living', 'Tv, Sound bar'), plug('b', 'Living', 'TV'), plug('c', 'Master', 'Tv'), plug('d', 'Master', ''), plug('e', 'Small', 'Monitor,PC & Printer')],
    })
    expect(keys(p)).toEqual(['f:1', 'p:Living:soundbar', 'p:Master:tv', 'p:Small:monitor', 'p:Small:pc', 'p:Small:printer'])
    expect(line(p, 'p:Master:tv')).toMatchObject({ name: 'TV', where: 'Master', detail: 'from a plug point' })
  })

  it('are the appliance spaces in cabinets', () => {
    const cell = { front: 'appliance', hinge: 'left', drawers: 0, shelves: 0, rail: false, appliance: 'oven' } as const
    const cabinet = { id: 'k', name: 'Tall', walls: { roomId: 'Living', edgeIds: [], start: 0, length: null }, legs: [{ split: 'stack', parts: [{ size: null, section: cell }, { size: null, section: { ...cell, appliance: 'other' } }] }] }
    const p = project({ cabinets: [cabinet as never] })
    expect(keys(p)).toEqual(['c:k:oven'])
  })

  it('are used by the hour or by the run, more with more people', () => {
    const p = (people: number) => project({ power: { ...HYBRID, people }, furniture: [item('w', 'Living', 'Washer'), item('f', 'Living', 'Fridge'), item('t', 'Living', 'TV'), item('b', 'Master', 'TV')] })
    expect(line(p(1), 'f:w').use).toEqual({ by: 'runs', kwh: 0.6, times: 2 })
    expect(line(p(3), 'f:w').use).toEqual({ by: 'runs', kwh: 0.6, times: 5 })
    expect(line(p(1), 'f:w').kwh).toBeCloseTo(0.6 * 2 * WEEKS_PER_MONTH)
    expect(line(p(1), 'f:f')).toMatchObject({ use: { watts: 50, hours: [24, 24, 24] } })
    expect(line(p(1), 'f:f').kwh).toBeCloseTo((50 * 24 * DAYS_PER_MONTH) / 1000)
    // Half the hours at leisure, up to 5; one in a bedroom is on far less.
    expect(line(p(1), 'f:t').use).toMatchObject({ hours: [2.5, 3.5, 5] })
    expect(line(p(1), 'f:b').use).toMatchObject({ hours: [0.6, 0.84, 1.44] })
  })

  it('can be added by hand', () => {
    const p = project({ power: { people: 2, extras: [{ id: 'h', type: 'waterheater', name: '' }, { id: 'o', type: 'other', name: 'Aquarium' }, { id: 'z', type: 'gone', name: '' }] } })
    expect(keys(p)).toEqual(['x:h', 'x:o', 'x:z'])
    expect(line(p, 'x:h')).toMatchObject({ name: 'Water heater', where: '', extraId: 'h', use: { by: 'runs', kwh: 0.45, times: 18 } })
    expect(line(p, 'x:o')).toMatchObject({ name: 'Aquarium', use: { by: 'hours', watts: 100, hours: [1, 1, 1] } })
    expect(line(p, 'x:z')).toMatchObject({ name: 'Something else' })
  })
})

describe('a line’s own figures', () => {
  const base = { by: 'hours', watts: 100, hours: [1, 2, 3] } as const

  it('go over the ones worked out, a kind of day at a time', () => {
    expect(applyOverride({ ...base, hours: [1, 2, 3] }, { watts: 80, hours: [null, 0, null] })).toEqual({ by: 'hours', watts: 80, hours: [1, 0, 3] })
    expect(applyOverride({ ...base, hours: [1, 2, 3] }, { hours: [30, -1, 'x' as never] })).toEqual({ by: 'hours', watts: 100, hours: [24, 2, 3] })
    expect(applyOverride({ by: 'runs', kwh: 2, times: 3 }, { kwh: 1.4, watts: 9 })).toEqual({ by: 'runs', kwh: 1.4, times: 3 })
  })

  it('show as changed, and a line left out counts for nothing', () => {
    const p = (overrides: PowerConfig['overrides']) => project({ power: { ...HYBRID, overrides }, furniture: [item('f', 'Living', 'Fridge'), item('d', 'Living', 'Dryer')] })
    expect(line(p({}), 'f:f')).toMatchObject({ edited: false, off: false })
    expect(line(p({ 'f:f': { watts: 42 } }), 'f:f')).toMatchObject({ edited: true, use: { watts: 42 }, base: { watts: 50 } })
    // The same as worked out isn't a change.
    expect(line(p({ 'f:f': { watts: 50 } }), 'f:f').edited).toBe(false)
    const out = estimate(p({ 'f:d': { off: true } }))
    expect(out.rows.find((r) => r.key === 'f:d')).toMatchObject({ off: true, kwh: 0 })
    expect(countedGroups(out).flatMap((g) => g.rows.map((r) => r.key))).not.toContain('f:d')
    expect(out.kwh).toBeCloseTo(estimate(p({})).kwh - 2 * 1.5 * WEEKS_PER_MONTH)
  })
})

describe('the estimate', () => {
  it('adds up its lines, kind by kind, and prices them', () => {
    const p = project({ power: { ...HYBRID, rate: 0.5 }, lights: [light('a', 'Living', 'downlight', 12), light('f', 'Living', 'fan', 40)], furniture: [item('f', 'Living', 'Fridge')] })
    const est = estimate(p)
    expect(est.groups.map((g) => g.group)).toEqual(['aircon', 'lights', 'fans', 'appliances'])
    expect(est.kwh).toBeCloseTo(est.rows.reduce((sum, r) => sum + r.kwh, 0))
    expect(est.kwh).toBeCloseTo(est.groups.reduce((sum, g) => sum + g.kwh, 0))
    expect(est.cost).toBeCloseTo(est.kwh * 0.5)
    expect(est.kwh).toBeGreaterThan(100)
  })

  it('has nothing for a layout with nothing in it', () => {
    const est = estimate(project({ rooms: [room('Hall', 'corridor', 0, 300, 100)] }))
    expect(est).toMatchObject({ rows: [], groups: [], kwh: 0, cost: 0 })
  })

  it('works a line out by the hour or by the run', () => {
    expect(monthlyKwh({ by: 'hours', watts: 1000, hours: [1, 2, 3] }, [10, 10, 10])).toBe(60)
    expect(monthlyKwh({ by: 'runs', kwh: 2, times: 7 }, [10, 10, 10])).toBeCloseTo(14 * WEEKS_PER_MONTH)
  })
})

describe('in words', () => {
  it('says how long a line is on, for the kinds of day there are', () => {
    expect(useLabel({ by: 'hours', watts: 1, hours: [24, 24, 24] }, ['office', 'home', 'off'])).toBe('always on')
    expect(useLabel({ by: 'hours', watts: 1, hours: [8, 8, 8] }, ['office', 'home', 'off'])).toBe('8 h a day')
    expect(useLabel({ by: 'hours', watts: 1, hours: [3.7, 9, 0.44] }, ['office', 'home', 'off'])).toBe('3.7 h office · 9 h home · 0.4 h off')
    // The kinds of day it's off on go unsaid.
    expect(useLabel({ by: 'hours', watts: 1, hours: [0, 9, 0.44] }, ['office', 'home', 'off'])).toBe('9 h home · 0.4 h off')
    expect(useLabel({ by: 'hours', watts: 1, hours: [0, 9, 0] }, ['office', 'home', 'off'])).toBe('9 h on days at home')
    expect(useLabel({ by: 'hours', watts: 1, hours: [0, 9, 0] }, ['office', 'off'])).toBe('not used')
    expect(useLabel({ by: 'hours', watts: 1, hours: [3, 9, 3] }, ['office', 'off'])).toBe('3 h a day')
    expect(useLabel({ by: 'runs', kwh: 1, times: 1.5 }, ['office'])).toBe('1.5 × a week')
    expect(useLabel({ by: 'runs', kwh: 1, times: 0 }, ['office'])).toBe('not used')
  })

  it('sums up the household', () => {
    expect(householdSummary(config(HYBRID))).toBe(
      '1 person, working from home Mon & Fri, at the office Tue, Wed & Thu, off Sat & Sun. Aircon (inverter) on while sleeping, while working from home, in the living area in the evening.',
    )
    expect(householdSummary(config({ acSleep: false, acLiving: 'never', inverter: false }))).toBe(
      '2 people, at the office Mon, Tue, Wed, Thu & Fri, off Sat & Sun. Aircon (non-inverter) hardly used.',
    )
  })
})
