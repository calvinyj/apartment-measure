import { Fragment, useMemo, useState, type ReactNode } from 'react'
import {
  APPLIANCES,
  countedGroups,
  DAYS_PER_MONTH,
  drawLabel,
  flexRooms,
  formatCost,
  formatKwh,
  kindsInUse,
  KINDS,
  powerEstimate,
  roomUses,
  rowNote,
  useLabel,
  WEEKDAYS,
  type PowerEstimate,
  type PowerRow,
} from '../power'
import { uid, useStore } from '../store'
import { DAY_KINDS, type DayKind, type LivingAircon, type PowerConfig, type PowerOverride, type RoomUse } from '../types'
import { fmtInt } from '../units'
import { Field, NumberInput, Segmented, useSolved } from './common'

/** For the list to add from: by name, with "Something else" last. */
const ADDABLE = [...APPLIANCES].sort((a, b) => Number(a.match == null) - Number(b.match == null) || a.label.localeCompare(b.label))

const ROOM_USES: { value: RoomUse; label: string }[] = [
  { value: 'sleep', label: 'Slept in' },
  { value: 'work', label: 'Worked in' },
  { value: 'spare', label: 'Spare' },
]

/** 7.5 as "07:30", for a time field. */
const toTime = (h: number) => {
  const m = Math.round((((h % 24) + 24) % 24) * 60) % 1440
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}
const fromTime = (t: string) => {
  const [h, m] = t.split(':').map(Number)
  return Number.isFinite(h) && Number.isFinite(m) ? h + m / 60 : null
}

function TimeField({ label, value, onChange }: { label: string; value: number; onChange: (h: number) => void }) {
  return (
    <Field label={label}>
      <input
        type="time"
        step={900}
        value={toTime(value)}
        onChange={(e) => {
          const h = fromTime(e.target.value)
          if (h != null) onChange(h)
        }}
      />
    </Field>
  )
}

/** A part of the whole as "23%"; "<1%" for a sliver, and nothing for none. */
const share = (part: number, whole: number) => (part <= 0 || whole <= 0 ? '' : part / whole < 0.005 ? '<1%' : `${Math.round((part / whole) * 100)}%`)
/** "13 office days" */
const dayCount = (n: number, one: string, many: string) => `${Math.round(n)} ${Math.round(n) === 1 ? one : many}`

/** The estimate's headline figures: kWh a month and what that costs. */
export function PowerStats({ est }: { est: PowerEstimate }) {
  return (
    <div className="stat-row">
      <div className="stat">
        <span className="stat-label">Electricity a month</span>
        <span className="stat-value">{formatKwh(est.kwh)} kWh</span>
        <span className="muted">about {formatKwh(est.kwh / DAYS_PER_MONTH)} kWh a day</span>
      </div>
      <div className="stat">
        <span className="stat-label">Costs about</span>
        <span className="stat-value">{formatCost(est.cost)}</span>
        <span className="muted">a month, at RM {est.config.rate} a kWh</span>
      </div>
      <div className="stat">
        <span className="stat-label">A year</span>
        <span className="stat-value">{fmtInt(est.kwh * 12)} kWh</span>
        <span className="muted">{formatCost(est.cost * 12)}</span>
      </div>
    </div>
  )
}

/** What each kind of thing uses, biggest first: a name, a bar and its kWh, the bars on one scale. */
function GroupBars({ est }: { est: PowerEstimate }) {
  const groups = [...est.groups].sort((a, b) => b.kwh - a.kwh)
  const most = Math.max(...groups.map((g) => g.kwh), 0)
  return (
    <div className="power-bars">
      {groups.map((g) => (
        <div key={g.group} className="power-bar" title={`${g.label}: ${formatKwh(g.kwh)} kWh a month, ${share(g.kwh, est.kwh)} of it all`}>
          <span>{g.label}</span>
          <span className="power-bar-track">
            <span className="power-bar-fill" style={{ width: most > 0 ? `${(g.kwh / most) * 100}%` : 0 }} />
          </span>
          <span className="power-bar-value">{formatKwh(g.kwh)} kWh</span>
        </div>
      ))}
    </div>
  )
}

/** A line's own figures, in place of the ones worked out; a blank field goes back to those (shown greyed). */
function RowEditor({
  row,
  kinds,
  override,
  extraName,
  onChange,
  onName,
  onRemove,
  onDone,
}: {
  row: PowerRow
  kinds: DayKind[]
  override: PowerOverride
  /** the name typed for one added by hand; null for a line from the plan */
  extraName: string | null
  onChange: (patch: Partial<PowerOverride>) => void
  onName: (name: string) => void
  onRemove: () => void
  onDone: () => void
}) {
  const { base } = row
  const setHours = (i: number, h: number | null) => {
    const hours = KINDS.map((_, j) => (j === i ? h : (override.hours?.[j] ?? null)))
    onChange({ hours: hours.every((x) => x == null) ? undefined : hours })
  }
  return (
    <div className="stack">
      {extraName != null && (
        <Field label="Name">
          <input value={extraName} placeholder={row.name} onChange={(e) => onName(e.target.value)} />
        </Field>
      )}
      {base.by === 'hours' ? (
        <div className="power-fields">
          <Field label="Draws while on">
            <NumberInput value={override.watts ?? null} placeholder={base.watts} zero unit="W" onChange={(watts) => onChange({ watts: watts ?? undefined })} />
          </Field>
          {kinds.map((k) => {
            const i = KINDS.indexOf(k)
            return (
              <Field key={k} label={kinds.length > 1 ? `Hours, ${DAY_KINDS[i].day}` : 'Hours a day'}>
                <NumberInput value={override.hours?.[i] ?? null} placeholder={base.hours[i]} zero unit="h" onChange={(h) => setHours(i, h == null ? null : Math.min(24, h))} />
              </Field>
            )
          })}
        </div>
      ) : (
        <div className="power-fields">
          <Field label="Each run takes">
            <NumberInput value={override.kwh ?? null} placeholder={base.kwh} zero unit="kWh" onChange={(kwh) => onChange({ kwh: kwh ?? undefined })} />
          </Field>
          <Field label="Runs a week">
            <NumberInput value={override.times ?? null} placeholder={base.times} zero unit="×" onChange={(times) => onChange({ times: times ?? undefined })} />
          </Field>
        </div>
      )}
      <p className="muted small">
        {row.hint && `${row.hint} `}
        The greyed figures are the usual ones; type over any, or clear a field to go back to it.
      </p>
      <div className="row wrap">
        <button className="btn small" onClick={() => onChange({ off: row.off ? undefined : true })}>
          {row.off ? 'Count it again' : 'Leave it out'}
        </button>
        {row.edited && (
          <button className="btn small" onClick={() => onChange({ watts: undefined, hours: undefined, kwh: undefined, times: undefined })}>
            Back to the usual
          </button>
        )}
        {extraName != null && (
          <button className="btn small danger" onClick={onRemove}>
            Remove
          </button>
        )}
        <button className="btn small primary" onClick={onDone}>
          Done
        </button>
      </div>
    </div>
  )
}

/**
 * The estimate line by line, kind by kind. On the Power tab (`edit`) a line opens to change it, and the ones
 * left out are listed too. On a narrow screen what a line draws and how long it's on go under its name.
 */
export function PowerTable({
  est,
  edit,
}: {
  est: PowerEstimate
  edit?: { open: string | null; setOpen: (key: string | null) => void; editor: (row: PowerRow) => ReactNode }
}) {
  const kinds = kindsInUse(est.config)
  const groups = edit ? est.groups : countedGroups(est)
  return (
    <div className="table-wrap">
      <table className="table power-table">
        <thead>
          <tr>
            <th />
            <th className="wide">Draws</th>
            <th className="wide">On for</th>
            <th className="num">kWh a month</th>
            {edit && <th className="num wide">Share</th>}
          </tr>
        </thead>
        {groups.map((g) => (
          <tbody key={g.group}>
            <tr className="power-group">
              <th>{g.label}</th>
              <th className="wide" colSpan={2} />
              <th className="num">{formatKwh(g.kwh)}</th>
              {edit && <th className="num wide">{share(g.kwh, est.kwh)}</th>}
            </tr>
            {g.rows.map((r) => {
              const open = edit?.open === r.key
              return (
                <Fragment key={r.key}>
                  <tr
                    className={[edit && 'clickable', r.off && 'power-off', open && 'on'].filter(Boolean).join(' ') || undefined}
                    onClick={edit && (() => edit.setOpen(open ? null : r.key))}
                  >
                    <td>
                      {r.name}
                      {edit && r.edited && !r.off && <span className="badge partial">changed</span>}
                      {rowNote(r) && <div className="muted small">{rowNote(r)}</div>}
                      <div className="muted small power-brief">{r.off ? 'left out' : `${drawLabel(r.use)} · ${useLabel(r.use, kinds)}`}</div>
                    </td>
                    {r.off ? (
                      <td colSpan={2} className="muted wide">
                        left out
                      </td>
                    ) : (
                      <>
                        <td className="nowrap wide">{drawLabel(r.use)}</td>
                        <td className="wide power-use">{useLabel(r.use, kinds)}</td>
                      </>
                    )}
                    <td className="num">{r.off ? <span className="muted">–</span> : formatKwh(r.kwh)}</td>
                    {edit && <td className="num muted wide">{share(r.kwh, est.kwh)}</td>}
                  </tr>
                  {open && (
                    <tr className="power-edit">
                      <td colSpan={5}>{edit.editor(r)}</td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>
        ))}
        <tfoot>
          <tr>
            <td>Total</td>
            <td className="wide" colSpan={2} />
            <td className="num">{formatKwh(est.kwh)}</td>
            {edit && <td className="wide" />}
          </tr>
        </tfoot>
      </table>
    </div>
  )
}

export function PowerPage() {
  const project = useStore((s) => s.project)
  const updatePower = useStore((s) => s.updatePower)
  const setTab = useStore((s) => s.setTab)
  const solved = useSolved()
  const est = useMemo(() => powerEstimate(project, solved), [project, solved])
  const [open, setOpen] = useState<string | null>(null)

  if (!solved.rooms.length || !solved.mmPerPx) {
    return (
      <div className="empty">
        <h2>No rooms yet</h2>
        <p>Set the scale and trace rooms on the Plan tab. The estimate is worked out from what’s in them.</p>
      </div>
    )
  }

  const c = est.config
  const kinds = kindsInUse(c)
  const has = (k: DayKind) => c.week.includes(k)
  const set = <K extends keyof PowerConfig>(key: K, value: PowerConfig[K]) => updatePower({ [key]: value } as Partial<PowerConfig>)
  const uses = roomUses(project, solved, c)
  const flex = flexRooms(project.rooms)

  const setOverride = (key: string, patch: Partial<PowerOverride>) => {
    const next = Object.fromEntries(Object.entries({ ...c.overrides[key], ...patch }).filter(([, v]) => v !== undefined))
    const overrides = { ...c.overrides }
    if (Object.keys(next).length) overrides[key] = next as PowerOverride
    else delete overrides[key]
    updatePower({ overrides })
  }
  // Choosing one room's use fixes the others as they are, so they don't change places behind it.
  const setRoomUse = (id: string, use: RoomUse) =>
    updatePower({ rooms: Object.fromEntries(flex.map((r) => [r.id, r.id === id ? use : ((uses.get(r.id) ?? 'spare') as RoomUse)])) })
  const addExtra = (type: string) => {
    const id = uid()
    updatePower({ extras: [...c.extras, { id, type, name: '' }] })
    setOpen(`x:${id}`)
  }
  const removeExtra = (id: string) => {
    const overrides = { ...c.overrides }
    delete overrides[`x:${id}`]
    updatePower({ extras: c.extras.filter((x) => x.id !== id), overrides })
    setOpen(null)
  }
  const days = (k: DayKind) => est.days[KINDS.indexOf(k)]

  return (
    <div className="page">
      <h2>Power · {project.name}</h2>

      <section className="card">
        <h3>Estimate</h3>
        <PowerStats est={est} />
        {est.kwh > 0 && <GroupBars est={est} />}
        {est.unrated > 0 && (
          <div className="callout warn">
            {est.unrated === 1 ? '1 light or fan has' : `${est.unrated} lights or fans have`} no power set, so {est.unrated === 1 ? 'it isn’t' : 'they aren’t'}{' '}
            counted. Set it on the{' '}
            <button className="link" onClick={() => setTab('lighting')}>
              Electrical
            </button>{' '}
            tab.
          </div>
        )}
        <p className="muted small">
          Worked out from what’s on the plan and how the household below lives in it: a starting point, not a meter reading. The
          aircon is most of a bill and depends most on habit, so check its hours first.
        </p>
      </section>

      <div className="power-setup">
        <section className="card">
          <h3>Household</h3>
          <Field label="People living here">
            <select value={c.people} onChange={(e) => set('people', Number(e.target.value))}>
              {Array.from({ length: Math.max(8, c.people) }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </Field>
          <div className="field">
            <span className="field-label">The week</span>
            <div className="power-week">
              {WEEKDAYS.map((day, i) => (
                <label key={day}>
                  <span className="muted small">{day}</span>
                  <select aria-label={day} value={c.week[i]} onChange={(e) => set('week', c.week.map((k, j) => (j === i ? (e.target.value as DayKind) : k)))}>
                    {DAY_KINDS.map((k) => (
                      <option key={k.value} value={k.value}>
                        {k.label}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            <span className="field-hint">
              Office: out at work. Home: working from home. Off: a day off. A month comes to about{' '}
              {[
                has('office') && dayCount(days('office'), 'office day', 'office days'),
                has('home') && dayCount(days('home'), 'day', 'days') + ' working from home',
                has('off') && dayCount(days('off'), 'day off', 'days off'),
              ]
                .filter(Boolean)
                .join(', ')}
              .
            </span>
          </div>
          <div className="grid2">
            <TimeField label="Up at" value={c.wake} onChange={(h) => set('wake', h)} />
            <TimeField label="To bed at" value={c.bed} onChange={(h) => set('bed', h)} />
            {has('office') && <TimeField label="Leaves for work at" value={c.leave} onChange={(h) => set('leave', h)} />}
            {has('office') && <TimeField label="Back home at" value={c.back} onChange={(h) => set('back', h)} />}
            {has('home') && (
              <Field label="Hours worked at home">
                <NumberInput value={c.workHours} zero unit="h" onChange={(h) => h != null && set('workHours', Math.min(24, h))} />
              </Field>
            )}
            {has('off') && (
              <Field label="Hours out on a day off">
                <NumberInput value={c.outHours} zero unit="h" onChange={(h) => h != null && set('outHours', Math.min(24, h))} />
              </Field>
            )}
          </div>
          {flex.length > 0 && (
            <div className="field">
              <span className="field-label">Bedrooms and studies</span>
              <div className="power-rooms">
                {flex.map((r) => (
                  <label key={r.id}>
                    <span>{r.name}</span>
                    <select value={uses.get(r.id) ?? 'spare'} onChange={(e) => setRoomUse(r.id, e.target.value as RoomUse)}>
                      {ROOM_USES.map((u) => (
                        <option key={u.value} value={u.value}>
                          {u.label}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              <span className="field-hint">
                {Object.keys(c.rooms).length
                  ? 'As you chose. '
                  : 'Worked out until you choose: the biggest bedrooms are slept in, and one with a desk or PC is worked in. '}
                A spare room’s aircon and fan stay off.
              </span>
            </div>
          )}
        </section>

        <div className="stack">
          <section className="card">
            <h3>Aircon</h3>
            <Field label="Units" hint="An inverter unit turns itself down once the room is cool, and uses about a quarter less.">
              <Segmented
                value={c.inverter ? 'yes' : 'no'}
                onChange={(v) => set('inverter', v === 'yes')}
                options={[
                  { value: 'yes', label: 'Inverter' },
                  { value: 'no', label: 'Non-inverter' },
                ]}
              />
            </Field>
            <label className="check">
              <input type="checkbox" checked={c.acSleep} onChange={(e) => set('acSleep', e.target.checked)} /> On through the night in bedrooms slept in
            </label>
            {has('home') && (
              <label className="check">
                <input type="checkbox" checked={c.acWork} onChange={(e) => set('acWork', e.target.checked)} /> On while working from home
              </label>
            )}
            <Field label="In the living area" hint="Evenings: from dusk to bedtime. Whenever home: any time someone’s in and up, apart from working hours.">
              <Segmented<LivingAircon>
                value={c.acLiving}
                onChange={(v) => set('acLiving', v)}
                options={[
                  { value: 'evening', label: 'Evenings' },
                  { value: 'home', label: 'Whenever home' },
                  { value: 'never', label: 'Not used' },
                ]}
              />
            </Field>
          </section>

          <section className="card">
            <h3>Price</h3>
            <Field
              label="A kWh costs"
              hint="TNB’s home tariff is 44.43 sen a kWh (energy, capacity and network charges) before its rebate for lower use and any taxes. For your own rate, divide a bill by its kWh."
            >
              <NumberInput value={c.rate} zero unit="RM" onChange={(rate) => rate != null && set('rate', rate)} />
            </Field>
          </section>
        </div>
      </div>

      <section className="card">
        <h3>What uses it</h3>
        <PowerTable
          est={est}
          edit={{
            open,
            setOpen,
            editor: (r) => (
              <RowEditor
                row={r}
                kinds={kinds}
                override={c.overrides[r.key] ?? {}}
                extraName={r.extraId ? (c.extras.find((x) => x.id === r.extraId)?.name ?? '') : null}
                onChange={(patch) => setOverride(r.key, patch)}
                onName={(name) => updatePower({ extras: c.extras.map((x) => (x.id === r.extraId ? { ...x, name } : x)) })}
                onRemove={() => r.extraId && removeExtra(r.extraId)}
                onDone={() => setOpen(null)}
              />
            ),
          }}
        />
        <div className="row wrap">
          <select
            className="power-add"
            aria-label="Add an appliance"
            value=""
            onChange={(e) => {
              if (e.target.value) addExtra(e.target.value)
            }}
          >
            <option value="">Add an appliance that isn’t on the plan…</option>
            {ADDABLE.map((a) => (
              <option key={a.type} value={a.type}>
                {a.label}
              </option>
            ))}
          </select>
        </div>
        <p className="muted small">
          Tap a line to put in its own figures or leave it out. Aircons are the ones noted on the{' '}
          <button className="link" onClick={() => setTab('plan')}>
            Plan
          </button>{' '}
          tab (or the size suggested where there’s none). Lights and fans are from the{' '}
          <button className="link" onClick={() => setTab('lighting')}>
            Electrical
          </button>{' '}
          tab, with the power set there. Appliances are picked up from the{' '}
          <button className="link" onClick={() => setTab('furniture')}>
            Furniture
          </button>{' '}
          tab, appliance spaces in cabinets and what plug points’ remarks name, each with the usual power and use for one of
          its kind. Anything without a plug point of its own, such as a water heater, can be added here.
        </p>
      </section>
    </div>
  )
}
