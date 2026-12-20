import { useState } from 'react'
import { acZones } from '../ac'
import { formatPrice, furnitureList, itemHref, linkSite, sizeLabel, statusTotals } from '../furniture'
import { formatFacing, roomFacing } from '../geometry/facing'
import { fixtureList } from '../geometry/lights'
import { OPENING_LABELS, openingList } from '../geometry/openings'
import { bySize, plugSchedule } from '../geometry/plugs'
import { countedGroups, householdSummary, powerEstimate } from '../power'
import {
  addTally,
  fixtureQty,
  fixtureRooms,
  fixtureRuns,
  fixtureSpec,
  installedLabel,
  OPENING_COLORS,
  openingSide,
  openingTotals,
  paintArea,
  pct,
  plugRemarks,
  plural,
  reportCaveats,
  suggestedLabel,
  tallyLabel,
} from '../report'
import { downloadFile, useStore } from '../store'
import { lightKindInfo, ORDER_STATUSES, roomTypeInfo, type PlugPoint } from '../types'
import { formatArea, formatLength, formatLengthValue, formatSqft, fmtInt, M2_TO_SQFT, m2 } from '../units'
import { cabinetCsv, CabinetsReport } from './CabinetReport'
import { useSolved } from './common'
import { ExportPdf } from './ExportPdf'
import { StatusIcon, StatusSummary } from './Furniture'
import { LightIcon } from './Lights'
import { PlugBadge } from './Plugs'
import { PowerStats, PowerTable } from './PowerPage'
import { ReportPlan } from './ReportPlan'

/** Each plug point as its badge, with its remark. */
function PlugBadges({ plugs }: { plugs: PlugPoint[] }) {
  if (!plugs.length) return <span className="muted">–</span>
  return (
    <span className="plug-badges">
      {plugs.map((p) => (
        <span key={p.id} className="plug-item">
          <PlugBadge count={p.count} existing={p.existing} />
          {p.note.trim() && ` ${p.note.trim()}`}
        </span>
      ))}
    </span>
  )
}

export function Report() {
  const project = useStore((s) => s.project)
  const setAdvertised = useStore((s) => s.setAdvertised)
  const setTab = useStore((s) => s.setTab)
  const solved = useSolved()
  const settings = project.settings
  const zones = acZones(solved, settings)
  const [advText, setAdvText] = useState(project.advertised ? String(project.advertised.value) : '')
  const [exporting, setExporting] = useState(false)

  if (!solved.rooms.length || !solved.mmPerPx) {
    return (
      <div className="empty">
        <h2>No rooms yet</h2>
        <p>Set the scale and trace rooms on the Plan tab, then measure them.</p>
      </div>
    )
  }

  const caveats = reportCaveats(solved, settings)
  const adv = project.advertised
  const advMm2 = adv ? (adv.unit === 'sqft' ? adv.value / M2_TO_SQFT : adv.value) * 1e6 : null
  const hasBalcony = solved.rooms.some((r) => r.room.type === 'balcony')
  const fixtures = fixtureList(project.rooms, project.lights)
  const fixtureWatts = fixtures.reduce((sum, f) => sum + f.watts, 0)
  // A + where some have no power set, so the total is at least this.
  const unrated = fixtures.some((f) => f.watt == null)
  const unit = settings.inputUnit
  const plugRows = plugSchedule(project.rooms, project.plugs)
  const none = { points: 0, sockets: 0 }
  const plugsExisting = plugRows.reduce((t, r) => addTally(t, r.existing), none)
  const plugsToAdd = plugRows.reduce((t, r) => addTally(t, r.toAdd), none)
  // The points to add by how many sockets each has, for the electrician's quote.
  const toAddBySize = bySize(plugRows.flatMap((r) => r.toAddPlugs.map((p) => p.count)))
  const furniture = furnitureList(project.rooms, project.furniture)
  const statusOf = (v: string) => ORDER_STATUSES.find((s) => s.value === v)!.label
  const openings = openingList(solved)
  const power = powerEstimate(project, solved)
  const powerGroups = countedGroups(power)

  const exportCsv = () => {
    const rows = [
      ['Room', 'Type', 'Faces', 'Net area (m2)', 'Net area (ft2)', 'Ceiling (mm)', 'Volume (m3)', 'Walls measured', 'Closure error (mm)'],
      ...solved.rooms.map((r) => [
        r.room.name,
        roomTypeInfo(r.room.type).label,
        formatFacing(roomFacing(solved, r)),
        m2(r.area).toFixed(2),
        (m2(r.area) * M2_TO_SQFT).toFixed(1),
        Math.round(r.height),
        ((r.area * r.height) / 1e9).toFixed(2),
        `${r.measuredCount}/${r.wallCount}`,
        r.status === 'empty' ? '' : Math.round(r.closure.measuredError),
      ]),
      [],
      ['Total net', '', '', m2(solved.netArea).toFixed(2), (m2(solved.netArea) * M2_TO_SQFT).toFixed(1)],
      ['Estimated built-up (incl. walls)', '', '', m2(solved.grossArea).toFixed(2), (m2(solved.grossArea) * M2_TO_SQFT).toFixed(1)],
      ...(openings.length
        ? [
            [],
            ['Door or window', 'Room', 'Wall', 'Other side', 'Faces', 'Width (mm)', 'Height (mm)', 'Sill (mm)', 'From corner A (mm)'],
            ...openings.map((o) => [
              OPENING_LABELS[o.opening.kind],
              o.room.name,
              o.wallNo,
              o.beyond?.name ?? 'outside',
              o.faces ?? '',
              Math.round(o.opening.width),
              Math.round(o.opening.height),
              Math.round(o.opening.sill),
              Math.round(o.from),
            ]),
          ]
        : []),
      [],
      ['Aircon zone', 'Rooms', 'Afternoon sun', 'Area (ft2)', 'BTU/h', 'Installed', 'Installed BTU/h', 'Installed enough', 'Suggested'],
      ...zones.map((z) => [
        z.name,
        z.rooms.map((r) => r.room.name).join(' + '),
        z.sunny ? 'yes' : 'no',
        (m2(z.area) * M2_TO_SQFT).toFixed(0),
        Math.round(z.btu),
        installedLabel(z),
        z.installed.length ? z.installedBtu : '',
        z.enough == null ? '' : z.enough ? 'yes' : 'no',
        suggestedLabel(z),
      ]),
      ...(fixtures.length
        ? [
            [],
            ['Light or fan', 'Model', 'Size, power and colour', 'Quantity', 'Rooms', 'Watts'],
            ...fixtures.map((f) => [
              lightKindInfo(f.kind).label,
              f.model,
              fixtureSpec(f, unit),
              fixtureRuns(f) ? `${fixtureQty(f)} (${fixtureRuns(f)})` : fixtureQty(f),
              fixtureRooms(f),
              f.watt == null ? '' : Math.round(f.watts),
            ]),
          ]
        : []),
      ...(plugRows.length
        ? [
            [],
            ['Room', 'Existing plug points', 'Existing sockets', 'New plug points', 'New sockets', 'Remarks'],
            ...plugRows.map((r) => [
              r.room.name,
              r.existing.points,
              r.existing.sockets,
              r.toAdd.points,
              r.toAdd.sockets,
              plugRemarks([...r.existingPlugs, ...r.toAddPlugs]),
            ]),
            ['Total', plugsExisting.points, plugsExisting.sockets, plugsToAdd.points, plugsToAdd.sockets],
            ...(toAddBySize.length
              ? [['New plug points by size', toAddBySize.map(([c, n]) => `${n} × ${plural(c, 'socket')}`).join(', ')]]
              : []),
          ]
        : []),
      ...cabinetCsv(project, solved),
      ...(furniture.length
        ? [
            [],
            ['Furniture or appliance', 'Model', 'Room', 'Width (mm)', 'Depth (mm)', 'Height (mm)', 'Price (RM)', 'Status', 'Link'],
            ...furniture.map(({ item: f, room }) => [
              f.name.trim(),
              f.model.trim(),
              room.name,
              f.width ?? '',
              f.depth ?? '',
              f.height ?? '',
              f.price ?? '',
              statusOf(f.status),
              f.url.trim(),
            ]),
          ]
        : []),
      ...(powerGroups.length
        ? [
            [],
            ['Power estimate', 'Kind', 'Room', 'From', 'Watts while on', 'Hours on an office day', 'Hours on a day working from home', 'Hours on a day off', 'kWh a run', 'Runs a week', 'kWh a month'],
            ...powerGroups.flatMap((g) =>
              g.rows.map((r) => [
                r.name,
                g.label,
                r.where,
                r.detail,
                ...(r.use.by === 'hours' ? [r.use.watts, ...r.use.hours, '', ''] : ['', '', '', '', r.use.kwh, r.use.times]),
                r.kwh.toFixed(1),
              ]),
            ),
            ['Total', '', '', '', '', '', '', '', '', '', power.kwh.toFixed(1)],
            ['Cost a month (RM)', '', '', '', '', '', '', '', '', '', power.cost.toFixed(2)],
          ]
        : []),
    ]
    const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n')
    downloadFile(`${project.name || 'apartment'}-areas.csv`, csv, 'text/csv')
  }

  return (
    <div className="page">
      <div className="row between wrap">
        <h2>Report · {project.name}</h2>
        <div className="row">
          <button className="btn" onClick={exportCsv}>
            Export CSV
          </button>
          <button className="btn" onClick={() => setExporting(true)}>
            Export PDF
          </button>
        </div>
      </div>
      {exporting && <ExportPdf solved={solved} onClose={() => setExporting(false)} />}

      {caveats.length > 0 && (
        <div className="callout warn">
          {caveats.map((c, i) => (
            <div key={i}>{c}</div>
          ))}
        </div>
      )}

      <section className="card">
        <h3>Floor plan</h3>
        <ReportPlan solved={solved} />
      </section>

      <section className="card">
        <h3>Floor area</h3>
        <div className="stat-row">
          <div className="stat">
            <span className="stat-label">Net (carpet) area</span>
            <span className="stat-value">{formatArea(solved.netArea)}</span>
            <span className="muted">
              {formatSqft(solved.netArea)} · inside the walls{solved.rooms.some((r) => r.pillarArea > 0) && ', less pillars'}
            </span>
          </div>
          {hasBalcony && (
            <div className="stat">
              <span className="stat-label">Net, excluding balcony</span>
              <span className="stat-value">{formatArea(solved.netIndoorArea)}</span>
              <span className="muted">{formatSqft(solved.netIndoorArea)}</span>
            </div>
          )}
          <div className="stat">
            <span className="stat-label">Estimated built-up</span>
            <span className="stat-value">{formatArea(solved.grossArea)}</span>
            <span className="muted">
              {formatSqft(solved.grossArea)} · incl. walls ({fmtInt(settings.externalShare * 100)}% of external)
            </span>
          </div>
        </div>

        <div className="advertised">
          <label className="field inline">
            <span className="field-label">Advertised area</span>
            <input
              inputMode="decimal"
              value={advText}
              placeholder="e.g. 1,050"
              onChange={(e) => {
                setAdvText(e.target.value)
                const v = parseFloat(e.target.value.replace(/,/g, ''))
                setAdvertised(Number.isFinite(v) && v > 0 ? { value: v, unit: adv?.unit ?? 'sqft' } : null)
              }}
            />
            <select
              value={adv?.unit ?? 'sqft'}
              onChange={(e) => adv && setAdvertised({ ...adv, unit: e.target.value as 'sqft' | 'm2' })}
            >
              <option value="sqft">ft²</option>
              <option value="m2">m²</option>
            </select>
          </label>
          {advMm2 && (
            <table className="table compare">
              <tbody>
                <tr>
                  <td>Advertised</td>
                  <td>{formatArea(advMm2)}</td>
                  <td>{formatSqft(advMm2)}</td>
                  <td />
                </tr>
                <tr>
                  <td>Estimated built-up</td>
                  <td>{formatArea(solved.grossArea)}</td>
                  <td>{formatSqft(solved.grossArea)}</td>
                  <td className={solved.grossArea < advMm2 * 0.97 ? 'neg' : ''}>{pct(solved.grossArea / advMm2 - 1)}</td>
                </tr>
                <tr>
                  <td>Net (usable)</td>
                  <td>{formatArea(solved.netArea)}</td>
                  <td>{formatSqft(solved.netArea)}</td>
                  <td>{((solved.netArea / advMm2) * 100).toFixed(0)}% of advertised</td>
                </tr>
              </tbody>
            </table>
          )}
          <p className="muted small">
            Developers usually advertise built-up area, which includes the walls and often balconies and yards. Compare it with
            the built-up estimate; the net figure is what you can actually furnish. Methods differ on external walls — change
            how much of them counts in <button className="link" onClick={() => setTab('settings')}>Settings</button> to see the range.
          </p>
        </div>
      </section>

      <section className="card">
        <h3>Rooms</h3>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Room</th>
                <th className="num">m²</th>
                <th className="num">ft²</th>
                <th className="num">Ceiling</th>
                <th className="num">Wall paint area</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {solved.rooms.map((r) => {
                const paint = paintArea(r)
                const facing = roomFacing(solved, r)
                return (
                  <tr key={r.room.id}>
                    <td>
                      <span className="swatch" style={{ background: roomTypeInfo(r.room.type).color }} />
                      {r.room.name}
                      {facing.length > 0 && <div className="muted small">faces {formatFacing(facing)}</div>}
                      {r.pillarArea > 0 && <div className="muted small">less {formatArea(r.pillarArea)} of pillars</div>}
                    </td>
                    <td className="num">{m2(r.area).toFixed(2)}</td>
                    <td className="num">{Math.round(m2(r.area) * M2_TO_SQFT)}</td>
                    <td className="num">{formatLength(r.height)}</td>
                    <td className="num">{m2(paint).toFixed(1)} m²</td>
                    <td>
                      {r.status === 'empty'
                        ? 'not measured'
                        : r.status === 'partial'
                          ? `${r.measuredCount}/${r.wallCount} walls`
                          : r.closure.checkable === 'none'
                            ? 'unverified'
                            : r.closureOk
                              ? '✓'
                              : `⚠ ${Math.round(r.closure.measuredError)} mm`}
                    </td>
                  </tr>
                )
              })}
            </tbody>
            <tfoot>
              <tr>
                <td>Total</td>
                <td className="num">{m2(solved.netArea).toFixed(2)}</td>
                <td className="num">{Math.round(m2(solved.netArea) * M2_TO_SQFT)}</td>
                <td colSpan={3} />
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      <section className="card">
        <h3>Doors &amp; windows</h3>
        {openings.length === 0 ? (
          <p className="muted">
            No doors or windows yet. Add them wall by wall on the{' '}
            <button className="link" onClick={() => setTab('measure')}>
              Measure
            </button>{' '}
            tab.
          </p>
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Room</th>
                    <th>Wall</th>
                    <th>Type</th>
                    <th>Size (W × H)</th>
                    <th className="num">Sill</th>
                    <th className="num">From corner A</th>
                  </tr>
                </thead>
                <tbody>
                  {openings.map((o) => (
                    <tr key={o.opening.id}>
                      <td>{o.room.name}</td>
                      <td>
                        wall {o.wallNo}
                        <div className="muted small">{openingSide(o)}</div>
                      </td>
                      <td className="nowrap">
                        <span className="swatch" style={{ background: OPENING_COLORS[o.opening.kind] }} />
                        {OPENING_LABELS[o.opening.kind]}
                      </td>
                      <td className="nowrap">
                        {formatLengthValue(o.opening.width, unit)} × {formatLengthValue(o.opening.height, unit)} {unit}
                      </td>
                      <td className="num nowrap">{o.opening.sill > 0 ? formatLength(o.opening.sill, unit) : <span className="muted">–</span>}</td>
                      <td className="num nowrap">{formatLength(o.from, unit)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td>Total</td>
                    <td colSpan={5}>{openingTotals(openings)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <p className="muted small">
              As entered on each wall of the{' '}
              <button className="link" onClick={() => setTab('measure')}>
                Measure
              </button>{' '}
              tab, where the walls are numbered. The sill is from the floor to the bottom, and the position is from the wall’s
              corner A to the near side. A door between two rooms is listed in the room it was entered in.
            </p>
          </>
        )}
      </section>

      <section className="card">
        <h3>Aircon sizing</h3>
        {zones.length === 0 ? (
          <p className="muted">No rooms marked as needing aircon.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Space</th>
                  <th className="num">Area</th>
                  <th className="num">Avg ceiling</th>
                  <th className="num">Needed</th>
                  <th>Unit</th>
                </tr>
              </thead>
              <tbody>
                {zones.map((z) => (
                  <tr key={z.name}>
                    <td>
                      {z.name}
                      {z.rooms.length > 1 && <div className="muted small">{z.rooms.map((r) => r.room.name).join(' + ')}</div>}
                      {z.sunny && <div className="muted small">afternoon sun</div>}
                    </td>
                    <td className="num">{Math.round(m2(z.area) * M2_TO_SQFT)} ft²</td>
                    <td className="num">{formatLength(z.volume / z.area)}</td>
                    <td className="num">{fmtInt(z.btu)} BTU/h</td>
                    <td>
                      {z.enough == null ? (
                        <>
                          <strong>{suggestedLabel(z)}</strong> <span className="muted">({fmtInt(z.units.btu)} BTU)</span>
                          <div className="muted small">suggested</div>
                        </>
                      ) : (
                        <>
                          <strong>{installedLabel(z)}</strong> <span className="muted">({fmtInt(z.installedBtu)} BTU)</span>{' '}
                          <span className={`badge ${z.enough ? 'ok' : 'bad'}`}>{z.enough ? 'enough' : 'may be too small'}</span>
                          <div className="muted small">
                            installed{z.rooms.length > 1 && ` in ${z.installed.map((u) => u.room).join(', ')}`}
                            {!z.enough && ` · ${fmtInt(z.btu - z.installedBtu)} BTU/h short; ${suggestedLabel(z)} would cover it`}
                          </div>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted small">
          Rule of thumb: {settings.acBtuPerSqft} BTU/h per ft², scaled for ceilings above/below{' '}
          {formatLength(settings.acRefHeight)}, +{Math.round((settings.acSunnyFactor - 1) * 100)}% for rooms with afternoon sun
          {project.north == null ? ' (set north on the Plan tab to work these out)' : ' (outside walls facing SW, W or NW)'}. Good
          for budgeting and shortlisting; ask the installer to confirm, especially for west-facing glass, top floors or open
          kitchens. Group open-plan rooms with an aircon zone on the Plan tab. A unit that’s already installed counts as
          enough if the estimate is no more than {Math.round(settings.acShortfall * 100)}% above its rating.
        </p>
      </section>

      <section className="card">
        <h3>Lighting &amp; fans</h3>
        {fixtures.length === 0 ? (
          <p className="muted">
            No lights or fans yet. Place them on the{' '}
            <button className="link" onClick={() => setTab('lighting')}>
              Electrical
            </button>{' '}
            tab.
          </p>
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Light or fan</th>
                    <th>Model</th>
                    <th>Size, power and colour</th>
                    <th className="num">Qty</th>
                    <th>Rooms</th>
                    <th className="num">Watts</th>
                  </tr>
                </thead>
                <tbody>
                  {fixtures.map((f, i) => (
                    <tr key={i}>
                      <td>
                        <span className="fixture">
                          <LightIcon kind={f.kind} />
                          {lightKindInfo(f.kind).label}
                        </span>
                      </td>
                      <td>{f.model || <span className="muted">not set</span>}</td>
                      <td>{fixtureSpec(f, unit) || <span className="muted">–</span>}</td>
                      <td className="num">
                        {fixtureQty(f)}
                        {fixtureRuns(f) && <div className="muted small">{fixtureRuns(f)}</div>}
                      </td>
                      <td>{fixtureRooms(f)}</td>
                      <td className="num">{f.watt == null ? <span className="muted">–</span> : fmtInt(f.watts)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={5}>Total</td>
                    <td className="num">
                      {fixtureWatts ? (
                        `${fmtInt(fixtureWatts)}${unrated ? '+' : ''}`
                      ) : (
                        <span className="muted">–</span>
                      )}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <p className="muted small">
              Lights that match in type, model, size, power and colour share a row.
              {unrated && fixtureWatts > 0 && ' + Some have no power set yet, so the total is at least this.'} Set
              models and settings on the{' '}
              <button className="link" onClick={() => setTab('lighting')}>
                Electrical
              </button>{' '}
              tab.
            </p>
          </>
        )}
      </section>

      <section className="card">
        <h3>Plug points</h3>
        {plugRows.length === 0 ? (
          <p className="muted">
            No plug points yet. Mark the ones already there and plan new ones on the{' '}
            <button className="link" onClick={() => setTab('lighting')}>
              Electrical
            </button>{' '}
            tab.
          </p>
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Room</th>
                    <th>Existing</th>
                    <th>New</th>
                  </tr>
                </thead>
                <tbody>
                  {plugRows.map((r) => (
                    <tr key={r.room.id}>
                      <td>{r.room.name}</td>
                      <td>
                        <PlugBadges plugs={r.existingPlugs} />
                      </td>
                      <td>
                        <PlugBadges plugs={r.toAddPlugs} />
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td>Total</td>
                    <td>{plugsExisting.points ? tallyLabel(plugsExisting) : <span className="muted">–</span>}</td>
                    <td>{plugsToAdd.points ? tallyLabel(plugsToAdd) : <span className="muted">–</span>}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <p className="muted small">
              Each badge is one point on the wall, with how many sockets it has (2 for a twin socket) and its remark.
              {toAddBySize.length > 0 && (
                <>
                  {' '}
                  New points by size:{' '}
                  {toAddBySize.map(([count, n], i) => (
                    <span key={count} className="nowrap">
                      {i > 0 && ', '}
                      {n} × <PlugBadge count={count} existing={false} />
                    </span>
                  ))}
                  .
                </>
              )}
            </p>
          </>
        )}
      </section>

      <section className="card">
        <h3>Cabinets</h3>
        {project.cabinets.length === 0 ? (
          <p className="muted">
            No cabinets yet. Plan them on the{' '}
            <button className="link" onClick={() => setTab('cabinets')}>
              Cabinets
            </button>{' '}
            tab.
          </p>
        ) : (
          <CabinetsReport solved={solved} />
        )}
      </section>

      <section className="card">
        <h3>Furniture &amp; appliances</h3>
        {furniture.length === 0 ? (
          <p className="muted">
            No furniture or appliances yet. Plan them on the{' '}
            <button className="link" onClick={() => setTab('furniture')}>
              Furniture
            </button>{' '}
            tab.
          </p>
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th>Model</th>
                    <th>Size</th>
                    <th>Room</th>
                    <th className="num">Price</th>
                    <th>Status</th>
                    <th>Link</th>
                  </tr>
                </thead>
                <tbody>
                  {furniture.map(({ item: f, room }) => {
                    const href = itemHref(f.url)
                    return (
                      <tr key={f.id}>
                        <td>{f.name.trim() || <span className="muted">Unnamed</span>}</td>
                        <td>{f.model.trim() || <span className="muted">–</span>}</td>
                        <td className="nowrap">{sizeLabel(f, unit) || <span className="muted">–</span>}</td>
                        <td>{room.name}</td>
                        <td className="num nowrap">{f.price != null ? formatPrice(f.price) : <span className="muted">–</span>}</td>
                        <td>
                          <span className="fixture nowrap">
                            <StatusIcon status={f.status} />
                            {statusOf(f.status)}
                          </span>
                        </td>
                        <td>
                          {href ? (
                            <a href={href} target="_blank" rel="noopener noreferrer" className="nowrap">
                              {linkSite(f.url)} ↗
                            </a>
                          ) : (
                            <span className="muted">{f.url.trim() || '–'}</span>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <StatusSummary totals={statusTotals(furniture.map((x) => x.item))} />
            <p className="muted small">
              Prices are for reference, as you entered them. Plan furniture and appliances on the{' '}
              <button className="link" onClick={() => setTab('furniture')}>
                Furniture
              </button>{' '}
              tab.
            </p>
          </>
        )}
      </section>

      <section className="card">
        <h3>Power estimate</h3>
        {powerGroups.length === 0 ? (
          <p className="muted">
            Nothing to estimate yet. Note the aircons on the Plan tab, place lights and fans on the Electrical tab, and add
            appliances on the Furniture tab; then see the{' '}
            <button className="link" onClick={() => setTab('power')}>
              Power
            </button>{' '}
            tab.
          </p>
        ) : (
          <>
            <PowerStats est={power} />
            <PowerTable est={power} />
            <p className="muted small">
              For {householdSummary(power.config)} Worked out from what’s on the plan, with the usual power and use for each
              appliance: a starting point, not a meter reading. Change the household, or any line, on the{' '}
              <button className="link" onClick={() => setTab('power')}>
                Power
              </button>{' '}
              tab.
            </p>
          </>
        )}
      </section>
    </div>
  )
}
