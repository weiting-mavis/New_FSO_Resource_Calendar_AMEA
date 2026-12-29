import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent } from 'react'
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Filter,
  Plus,
  Search,
  Trash2,
  Undo2,
  UserMinus,
  UserPlus,
  X,
} from 'lucide-react'
import { Fragment } from 'react'
import { supabase, type AvailabilityEntry, type Engineer as EngineerRecord } from './lib/supabase'
import './App.css'
import { memo } from 'react'

type Engineer = {
  id: number
  name: string
  title: string
  hub: string
  initials: string
  color: string
}

type CalendarUpdate = {
  id: string
  date: string
  engineerId: number
  code: string
  note: string
}

type ScheduleDay = {
  date: Date
  iso: string
  month: number
  weekKey: string
  weekLabel: string
}

type DayGroup = {
  key: string
  label: string
  days: ScheduleDay[]
}

type HubOption = {
  id: string
  name: string
}

type DateDragSelection = {
  startRowIndex: number
  startDayIndex: number
  endRowIndex: number
  endDayIndex: number
}

type UndoCellSnapshot = {
  engineerId: number
  date: string
  previous: { code: string; note: string } | null
}

const year = 2027

const codes = [
  { code: 'S', label: 'Services / Support' },
  { code: 'SI', label: 'SI Tasks / Projects' },
  { code: 'IA', label: 'Installation Agreements' },
  { code: 'UP', label: 'Upgrade Team' },
  { code: 'P', label: 'Other Projects' },
  { code: 'OC', label: 'On Call' },
  { code: 'OS', label: 'MCN2 OS Support' },
  { code: 'T', label: 'Training' },
  { code: 'Mtg', label: 'Meeting' },
  { code: 'L', label: 'Leave' },
  { code: 'CD', label: 'Compensation Day' },
  { code: 'H', label: 'Public Holiday' },
  { code: 'R&R', label: 'Rest & Recuperation' },
  { code: '!KCE', label: 'Key Customer Event' },
  { code: '!PLN', label: 'Planned Event' },
  { code: '!EMG', label: 'Emergency Event' },
]

const LEGEND_STYLES: Record<string, { backgroundColor: string; color: string; outline?: string }> = {
  S: { backgroundColor: '#67b7e8', color: '#0b2d48' },
  SI: { backgroundColor: '#4b3f9e', color: '#ffffff' },
  IA: { backgroundColor: '#3be0e8', color: '#06383e' },
  UP: { backgroundColor: '#d6249f', color: '#ffffff' },
  P: { backgroundColor: '#e6b85c', color: '#3d2800' },
  OC: { backgroundColor: '#f5ee27', color: '#242400' },
  OS: { backgroundColor: '#cfa8be', color: '#2b1624' },
  T: { backgroundColor: '#5cb868', color: '#103818' },
  Mtg: { backgroundColor: '#d8aee8', color: '#3a194a' },
  V: { backgroundColor: '#141920', color: '#ffffff' },
  L: { backgroundColor: '#b85614', color: '#ffffff' },
  CD: { backgroundColor: '#4b5d6b', color: '#ffffff' },
  H: { backgroundColor: '#e5e7eb', color: '#b8141e' },
  'R&R': { backgroundColor: '#6e1414', color: '#ffe8e8' },
  '!KCE': { backgroundColor: '#ff7b82', color: '#2b090c' },
  '!PLN': { backgroundColor: '#1f5fd6', color: '#ffffff' },
  '!EMG': { backgroundColor: '#d90429', color: '#ffffff', outline: '2px solid #590010' },
}

const monthNames = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

const engineerColors = ['coral', 'blue', 'green', 'purple', 'yellow', 'teal']

function toIsoDate(date: Date) {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

function getTodayIso() {
  const now = new Date()
  if (now.getFullYear() !== year) {
    return `${year}-01-01`
  }
  return toIsoDate(now)
}

function escapeCsvCell(value: string) {
  const safe = value.replace(/"/g, '""')
  return /[",\n\r]/.test(safe) ? `"${safe}"` : safe
}

function exportScheduleCsv(
  rows: Engineer[],
  days: ScheduleDay[],
  cellMap: Map<string, CalendarUpdate>,
  selectedYear: number,
) {
  const header = ['Engineer', 'Title', 'Hub', ...days.map((d) => d.iso)]
  const lines = [header.map(escapeCsvCell).join(',')]

  for (const eng of rows) {
    const rowCells = [
      eng.name,
      eng.title,
      eng.hub,
      ...days.map((day) => cellMap.get(`${eng.id}:${day.iso}`)?.code ?? 'Available'),
    ]
    lines.push(rowCells.map(escapeCsvCell).join(','))
  }

  const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `amea-fso-schedule-${selectedYear}.csv`
  link.click()
  URL.revokeObjectURL(url)
}

function formatDateRangeLabel(dates: string[]) {
  if (dates.length === 0) return ''
  const formatter = new Intl.DateTimeFormat('en', {
    month: 'short',
    day: 'numeric',
  })
  const parseIso = (iso: string) => {
    const [y, m, d] = iso.split('-').map(Number)
    return new Date(y, (m || 1) - 1, d || 1)
  }

  const first = parseIso(dates[0])
  if (dates.length === 1) {
    return new Intl.DateTimeFormat('en', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(first)
  }

  const last = parseIso(dates[dates.length - 1])
  const sameMonth = first.getFullYear() === last.getFullYear() && first.getMonth() === last.getMonth()
  const startText = formatter.format(first)
  const endText = sameMonth ? String(last.getDate()) : formatter.format(last)
  return `${startText} – ${endText}, ${last.getFullYear()}`
}

function getIsoWeek(date: Date) {
  const weekDate = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()))
  weekDate.setUTCDate(weekDate.getUTCDate() + 4 - (weekDate.getUTCDay() || 7))
  const weekYear = weekDate.getUTCFullYear()
  const yearStart = new Date(Date.UTC(weekYear, 0, 1))
  const weekNumber = Math.ceil(((weekDate.getTime() - yearStart.getTime()) / 86400000 + 1) / 7)
  const weekLabel = `W${String(weekNumber).padStart(2, '0')}`
  return {
    key: `${weekYear}-${weekNumber}`,
    label: weekYear === date.getFullYear() ? weekLabel : `${weekLabel} · ${weekYear}`,
  }
}

function buildYearDays(selectedYear: number): ScheduleDay[] {
  const daysInYear = (new Date(selectedYear + 1, 0, 1).getTime() - new Date(selectedYear, 0, 1).getTime()) / 86400000
  return Array.from({ length: daysInYear }, (_, index) => {
    const date = new Date(selectedYear, 0, index + 1)
    const week = getIsoWeek(date)
    return {
      date,
      iso: toIsoDate(date),
      month: date.getMonth(),
      weekKey: week.key,
      weekLabel: week.label,
    }
  })
}

function groupDays(
  days: ScheduleDay[],
  getKey: (day: ScheduleDay) => string,
  getLabel: (day: ScheduleDay) => string,
): DayGroup[] {
  const groups: DayGroup[] = []
  for (const day of days) {
    const key = getKey(day)
    let group = groups[groups.length - 1]
    if (!group || group.key !== key) {
      group = { key, label: getLabel(day), days: [] }
      groups.push(group)
    }
    group.days.push(day)
  }
  return groups
}

function getCodeClass(code: string) {
  return `code-${code.toLowerCase().replace(/[^a-z]/g, '')}`
}

type EngineerRowProps = {
  engineer: Engineer
  yearDays: ScheduleDay[]
  updatesByCell: Map<string, CalendarUpdate>
  isSelected: boolean
  todayIso: string
  onSelect: (id: number) => void
  onDeleteRow: (id: number) => void
  onHoverStart: (e: React.MouseEvent<HTMLTableCellElement>, engineer: Engineer) => void
  onHoverEnd: () => void
  onOpenCell: (date: string, engineerIds: number[]) => void
  suppressClickRef: React.MutableRefObject<boolean>
}

const EngineerRow = memo(function EngineerRow({
  engineer,
  yearDays,
  updatesByCell,
  isSelected,
  todayIso,
  onSelect,
  onDeleteRow,
  onHoverStart,
  onHoverEnd,
  onOpenCell,
  suppressClickRef,
}: EngineerRowProps) {
  return (
    <tr data-engineer-id={engineer.id} className={isSelected ? 'selected-row' : ''}>
      <th
        className="engineer-name"
        scope="row"
        onMouseEnter={(e) => onHoverStart(e, engineer)}
        onMouseLeave={onHoverEnd}
        onMouseDown={onHoverEnd}
        onClick={() => onSelect(engineer.id)}
        onDoubleClick={() => {
          onSelect(engineer.id)
          onDeleteRow(engineer.id)
        }}
      >
        <span className="engineer-details">
          <strong>{engineer.name}</strong>
          <small>{engineer.title}</small>
        </span>
      </th>
      {yearDays.map((day, dayIndex) => {
        const update = updatesByCell.get(`${engineer.id}:${day.iso}`)
        const weekend = day.date.getDay() === 0 || day.date.getDay() === 6
        const isToday = day.iso === todayIso
        return (
          <td
            className={[weekend ? 'weekend-cell' : '', isToday ? 'today-cell' : ''].filter(Boolean).join(' ')}
            key={day.iso}
          >
            <button
              className={`schedule-status ${update ? getCodeClass(update.code) : 'empty-status'}`}
              type="button"
              data-day-index={dayIndex}
              title={update ? `${engineer.name} · ${day.iso} · ${update.note}` : `${engineer.name} · ${day.iso} · Add status`}
              aria-label={update ? `${engineer.name}, ${day.iso}: ${update.code}, ${update.note}` : `${engineer.name}, ${day.iso}: no status`}
              onClick={() => {
                if (suppressClickRef.current) return
                onOpenCell(day.iso, [engineer.id])
              }}
            >
              {update?.code ?? ''}
            </button>
          </td>
        )
      })}
    </tr>
  )
})

function getErrorMessage(error: unknown) {
  if (error instanceof Error) return error.message
  if (typeof error !== 'object' || error === null) return 'Unknown error.'

  const details = [
    'code' in error && typeof error.code === 'string' ? `[${error.code}]` : '',
    'message' in error && typeof error.message === 'string' ? error.message : '',
    'details' in error && typeof error.details === 'string' ? error.details : '',
    'hint' in error && typeof error.hint === 'string' ? `Hint: ${error.hint}` : '',
  ].filter(Boolean)

  return details.join(' — ') || 'Unknown error.'
}

function getInitials(name: string) {
  const parts = name.trim().split(/\s+/)
  return parts.length > 1
    ? `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
    : name.slice(0, 2).toUpperCase()
}

function mapEngineer(record: EngineerRecord, hubNames: Map<string, string>, index: number): Engineer {
  if (!Number.isSafeInteger(record.id) || !record.name.trim()) {
    throw new Error('Supabase returned an engineer without a valid id or name.')
  }
  return {
    id: record.id,
    name: record.name.trim(),
    title: record.title?.trim() || 'Field Service Engineer', // <-- fallback if null/empty
    hub: record.hub_id ? hubNames.get(record.hub_id) ?? 'Unmapped hub' : 'No hub assigned',
    initials: getInitials(record.name),
    color: engineerColors[index % engineerColors.length],
  }
}

function mapAvailabilityEntry(record: AvailabilityEntry): CalendarUpdate {
  const code = codes.find((item) => item.code === record.code)
  if (
    !Number.isSafeInteger(record.engineer_id) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(record.date_iso) ||
    !code
  ) {
    throw new Error('Supabase returned an availability entry with an invalid engineer, date, or status code.')
  }

  return {
    id: record.id ?? `${record.engineer_id}:${record.date_iso}`,
    date: record.date_iso,
    engineerId: record.engineer_id,
    code: record.code,
    note: record.note?.trim() || code.label,
  }
}

function isCalendarUpdate(value: unknown): value is CalendarUpdate {
  if (typeof value !== 'object' || value === null) return false
  return (
    'id' in value &&
    'date' in value &&
    'engineerId' in value &&
    'code' in value &&
    'note' in value &&
    typeof value.id === 'string' &&
    typeof value.date === 'string' &&
    typeof value.engineerId === 'number' &&
    typeof value.code === 'string' &&
    typeof value.note === 'string'
  )
}

function loadUpdates() {
  const saved = localStorage.getItem('fso-pulse-updates-v2')
  if (!saved) return []

  try {
    const parsed: unknown = JSON.parse(saved)
    if (Array.isArray(parsed) && parsed.every(isCalendarUpdate)) return parsed
    console.error('Saved FSO Pulse updates have an invalid format.')
  } catch (error) {
    console.error('Could not parse saved FSO Pulse updates.', error)
  }
  return []
}

function App() {
  const [engineers, setEngineers] = useState<Engineer[]>([])
  const [hubOptions, setHubOptions] = useState<HubOption[]>([])
  const [loadingEngineers, setLoadingEngineers] = useState(true)
  const [engineersError, setEngineersError] = useState<string | null>(null)
  const [reloadEngineers, setReloadEngineers] = useState(0)
  const [loadingAvailability, setLoadingAvailability] = useState(true)
  const [availabilityError, setAvailabilityError] = useState<string | null>(null)
  const [reloadAvailability, setReloadAvailability] = useState(0)
  const [updates, setUpdates] = useState<CalendarUpdate[]>(loadUpdates)
  const [modalOpen, setModalOpen] = useState(false)
  const [selectedDate, setSelectedDate] = useState(`${year}-01-01`)
  const [selectedDates, setSelectedDates] = useState<string[]>([`${year}-01-01`])
  const [selectedEngineerIds, setSelectedEngineerIds] = useState<number[]>([])
  const [selectedCode, setSelectedCode] = useState('S')
  const [note, setNote] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [savingUpdate, setSavingUpdate] = useState(false)
  const [deletingAvailability, setDeletingAvailability] = useState(false)
  const [confirmingAvailabilityDelete, setConfirmingAvailabilityDelete] = useState(false)
  const [rosterModal, setRosterModal] = useState<'add' | 'delete' | null>(null)
  const [newEngineerName, setNewEngineerName] = useState('')
  const [newEngineerHubId, setNewEngineerHubId] = useState('')
  const [newEngineerTitle, setNewEngineerTitle] = useState('')
  const [newEngineerEmail, setNewEngineerEmail] = useState('')
  const [engineerToDeleteId, setEngineerToDeleteId] = useState<number | null>(null)
  const [deleteFromRowClick, setDeleteFromRowClick] = useState(false)
  const [highlightedEngineerId, setHighlightedEngineerId] = useState<number | null>(null)
  const [confirmingEngineerDelete, setConfirmingEngineerDelete] = useState(false)
  const [rosterError, setRosterError] = useState<string | null>(null)
  const [savingRoster, setSavingRoster] = useState(false)
  const [undoStack, setUndoStack] = useState<UndoCellSnapshot[][]>([])
  const [undoing, setUndoing] = useState(false)
  const [collapsedHubs, setCollapsedHubs] = useState<Set<string>>(() => new Set())
  const [selectedHub, setSelectedHub] = useState('all')
  const [engineerSearchInput, setEngineerSearchInput] = useState('')
  const [appliedEngineerSearch, setAppliedEngineerSearch] = useState('')
  const sheetScroller = useRef<HTMLDivElement>(null)
  const hasCenteredInitialRef = useRef(false)
  const [isScrollReady, setIsScrollReady] = useState(false)
  const scrollAnimationFrame = useRef<number | null>(null)
  const activeDateDrag = useRef<DateDragSelection | null>(null)
  const suppressCellClick = useRef(false)
const draggedCells = useRef(new Set<HTMLButtonElement>())
  const [hoveredEngineer, setHoveredEngineer] = useState<{
    engineer: Engineer
    top: number
    left: number
  } | null>(null)
  const hoverTimerRef = useRef<number | null>(null)
  const [todayIso] = useState<string>(() => getTodayIso())

  function scheduleEngineerTooltip(event: React.MouseEvent<HTMLTableCellElement>, engineer: Engineer) {
    if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current)
    const rect = event.currentTarget.getBoundingClientRect()
    const top = rect.top + rect.height / 2
    const left = rect.right + 8
    hoverTimerRef.current = window.setTimeout(() => {
      setHoveredEngineer({ engineer, top, left })
    }, 300)
  }

  function clearEngineerTooltip() {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current)
      hoverTimerRef.current = null
    }
    setHoveredEngineer(null)
  }

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current)
    }
  }, [])

  // Removed: duplicate effect referenced undeclared `hasCenteredInitialToday`
  // and competed with the single `useLayoutEffect` scroll-center below.

  useEffect(() => {
    const controller = new AbortController()

    async function fetchAvailability() {
      setLoadingAvailability(true)
      setAvailabilityError(null)
      if (!supabase) {
        setAvailabilityError('Supabase is not configured.')
        setLoadingAvailability(false)
        return
      }

      try {
        const allEntries: AvailabilityEntry[] = []
        const pageSize = 500
        let offset = 0

        while (!controller.signal.aborted) {
          const { data, error } = await supabase
            .from('availability_entries')
            .select('id,engineer_id,date_iso,code,note')
            .gte('date_iso', `${year}-01-01`)
            .lt('date_iso', `${year + 1}-01-01`)
            .order('date_iso')
            .order('engineer_id')
            .range(offset, offset + pageSize - 1)
            .abortSignal(controller.signal)
          if (error) throw new Error(error.message)

          const page = (data ?? []) as AvailabilityEntry[]
          allEntries.push(...page)
          if (page.length < pageSize) break
          offset += pageSize
        }

        if (controller.signal.aborted) return
        const databaseUpdates = allEntries.map(mapAvailabilityEntry)
        setUpdates(databaseUpdates)
      } catch (error) {
        if (controller.signal.aborted) return
        setAvailabilityError(error instanceof Error ? error.message : 'Could not load availability entries.')
      } finally {
        if (!controller.signal.aborted) setLoadingAvailability(false)
      }
    }

    void fetchAvailability()
    return () => controller.abort()
  }, [reloadAvailability])

  useEffect(() => {
    const controller = new AbortController()

    async function fetchEngineers() {
      setLoadingEngineers(true)
      setEngineersError(null)
      if (!supabase) {
        setEngineersError('Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.')
        setLoadingEngineers(false)
        return
      }

      try {
        const allEngineers: EngineerRecord[] = []
        const pageSize = 500
        let offset = 0

        while (!controller.signal.aborted) {
          const { data, error } = await supabase
            .from('engineers')
            .select('id,hub_id,name,title')
            .order('name')
            .order('id')
            .range(offset, offset + pageSize - 1)
            .abortSignal(controller.signal)
          if (error) throw new Error(error.message)

          const page = data ?? []
          allEngineers.push(...page)
          if (page.length < pageSize) break
          offset += pageSize
        }

        if (controller.signal.aborted) return
        const { data: hubs, error: hubsError } = await supabase
          .from('hubs')
          .select('id,name')
          .abortSignal(controller.signal)
        if (hubsError) console.error(`Could not load hub names: ${hubsError.message}`)
        if (controller.signal.aborted) return
        setHubOptions((hubs ?? []).map((hub) => ({ id: hub.id, name: hub.name })))
        const hubNames = new Map((hubs ?? []).map((hub) => [hub.id, hub.name]))
        setEngineers(allEngineers.map((engineer, index) => mapEngineer(engineer, hubNames, index)))
      } catch (error) {
        if (controller.signal.aborted) return
        setEngineersError(error instanceof Error ? error.message : 'Could not load engineers.')
      } finally {
        if (!controller.signal.aborted) setLoadingEngineers(false)
      }
    }

    void fetchEngineers()
    return () => controller.abort()
  }, [reloadEngineers])

  const yearDays = useMemo(() => buildYearDays(year), [])

  useLayoutEffect(() => {
    if (hasCenteredInitialRef.current || loadingEngineers) return
    const scroller = sheetScroller.current
    if (!scroller || yearDays.length === 0) return

    const todayIndex = yearDays.findIndex((d) => d.iso === todayIso)
    if (todayIndex === -1) {
      hasCenteredInitialRef.current = true
      setIsScrollReady(true)
      return
    }

    const engineerColWidth = 218
    const dateColWidth = 34
    const visibleGridWidth = Math.max(0, scroller.clientWidth - engineerColWidth)
    const todayCenterOffset = todayIndex * dateColWidth + dateColWidth / 2
    const targetScrollLeft = Math.max(0, todayCenterOffset - visibleGridWidth / 2)

    const prevBehavior = scroller.style.scrollBehavior
    scroller.style.scrollBehavior = 'auto'
    scroller.scrollLeft = targetScrollLeft
    scroller.style.scrollBehavior = prevBehavior

    hasCenteredInitialRef.current = true
    setIsScrollReady(true)
  }, [loadingEngineers, todayIso, yearDays])

  const monthGroups = useMemo(
    () => groupDays(yearDays, (day) => String(day.month), (day) => monthNames[day.month]),
    [yearDays],
  )
  const weekGroups = useMemo(
    () => groupDays(yearDays, (day) => day.weekKey, (day) => day.weekLabel),
    [yearDays],
  )
  const fetchedHubs = useMemo(
    () => [...new Set(engineers.map((engineer) => engineer.hub))].sort((first, second) => first.localeCompare(second)),
    [engineers],
  )
  const filteredEngineers = useMemo(() => {
    const searchTerm = appliedEngineerSearch.toLocaleLowerCase()
    return engineers.filter((engineer) => (
      (selectedHub === 'all' || engineer.hub === selectedHub) &&
      engineer.name.toLocaleLowerCase().includes(searchTerm)
    ))
  }, [engineers, selectedHub, appliedEngineerSearch])
  const engineersByHub = useMemo(() => {
    const groups = new Map<string, Engineer[]>()
    filteredEngineers.forEach((engineer) => {
      const members = groups.get(engineer.hub) ?? []
      members.push(engineer)
      groups.set(engineer.hub, members)
    })
    return [...groups.entries()]
      .sort(([firstHub], [secondHub]) => firstHub.localeCompare(secondHub))
      .map(([hub, members]) => ({
        hub,
        engineers: members.sort((first, second) => first.name.localeCompare(second.name)),
      }))
  }, [filteredEngineers])
  const visibleEngineerIds = useMemo(
    () => engineersByHub.flatMap(({ hub, engineers: members }) => (
      collapsedHubs.has(hub) ? [] : members.map((engineer) => engineer.id)
    )),
    [engineersByHub, collapsedHubs],
  )
  const visibleRowIndexByEngineer = useMemo(
    () => new Map(visibleEngineerIds.map((id, index) => [id, index])),
    [visibleEngineerIds],
  )
  const updatesByCell = useMemo(
    () => new Map(updates.map((update) => [`${update.engineerId}:${update.date}`, update])),
    [updates],
  )
  const selectedEngineerRecords = selectedEngineerIds
    .map((id) => engineers.find((engineer) => engineer.id === id))
    .filter((engineer): engineer is Engineer => engineer !== undefined)
  const selectedAvailabilityCount = updates.reduce(
    (count, update) => (
      selectedEngineerIds.includes(update.engineerId) && selectedDates.includes(update.date)
        ? count + 1
        : count
    ),
    0,
  )

  function openUpdate(date: string, engineerIds: number[], dates: string[] = [date]) {
    const targetEngineerIds = [...new Set(engineerIds)]
    if (targetEngineerIds.length === 0) return

    const targetDates = [...new Set(dates)].sort()
  const firstDate = targetDates[0] ?? date
    const selectedUpdates = targetEngineerIds.flatMap((engineerId) =>
      targetDates
        .map((iso) => updatesByCell.get(`${engineerId}:${iso}`))
        .filter((item): item is CalendarUpdate => item !== undefined),
    )
    const uniqueCodes = [...new Set(selectedUpdates.map((item) => item.code))]
    const uniqueNotes = [...new Set(selectedUpdates.map((item) => item.note.trim()).filter(Boolean))]

    setSelectedDate(firstDate)
    setSelectedDates(targetDates)
    setSelectedEngineerIds(targetEngineerIds)
    setSelectedCode(
      selectedUpdates.length === 0
        ? 'S'
        : uniqueCodes.length === 1
          ? uniqueCodes[0]
          : 'MIXED',
    )
    setNote(uniqueNotes.length === 1 ? uniqueNotes[0] : '')
    const firstCellUpdate = updatesByCell.get(`${targetEngineerIds[0]}:${firstDate}`)
    setEditingId(targetDates.length === 1 ? firstCellUpdate?.id ?? null : null)
    setFormError(null)
    setConfirmingAvailabilityDelete(false)
    setModalOpen(true)
  }

  function clearDateDragHighlight() {
    draggedCells.current.forEach((cell) => cell.classList.remove('drag-selected'))
    draggedCells.current.clear()
  }

  function paintDateDragSelection(selection: DateDragSelection) {
    const scroller = sheetScroller.current
    if (!scroller) return
    clearDateDragHighlight()

    const firstRow = Math.min(selection.startRowIndex, selection.endRowIndex)
    const lastRow = Math.max(selection.startRowIndex, selection.endRowIndex)
    const firstDay = Math.min(selection.startDayIndex, selection.endDayIndex)
    const lastDay = Math.max(selection.startDayIndex, selection.endDayIndex)

    for (let rowIndex = firstRow; rowIndex <= lastRow; rowIndex += 1) {
      const engineerId = visibleEngineerIds[rowIndex]
      if (engineerId === undefined) continue
      const row = scroller.querySelector<HTMLTableRowElement>(`tr[data-engineer-id="${engineerId}"]`)
      const cells = row?.querySelectorAll<HTMLButtonElement>('.schedule-status')
      if (!cells) continue
      for (let dayIndex = firstDay; dayIndex <= lastDay; dayIndex += 1) {
        const cell = cells[dayIndex]
        if (!cell) continue
        cell.classList.add('drag-selected')
        draggedCells.current.add(cell)
      }
    }
  }

  function getDateCellCoordinates(target: EventTarget | null) {
    if (!(target instanceof Element)) return null
    const cell = target.closest<HTMLButtonElement>('.schedule-status[data-day-index]')
    const row = cell?.closest<HTMLTableRowElement>('tr[data-engineer-id]')
    if (!cell || !row) return null

    const rowIndex = visibleRowIndexByEngineer.get(Number(row.dataset.engineerId))
    const dayIndex = Number(cell.dataset.dayIndex)
    if (rowIndex === undefined || !Number.isInteger(dayIndex)) return null
    return { rowIndex, dayIndex }
  }

  function startDateDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return
    const coordinates = getDateCellCoordinates(event.target)
    if (!coordinates) return
    cancelSheetScrollAnimation()
    const selection = {
      startRowIndex: coordinates.rowIndex,
      startDayIndex: coordinates.dayIndex,
      endRowIndex: coordinates.rowIndex,
      endDayIndex: coordinates.dayIndex,
    }
    activeDateDrag.current = selection
    paintDateDragSelection(selection)
  }

  function extendDateDrag(event: ReactPointerEvent<HTMLDivElement>) {
    const current = activeDateDrag.current
    if (!current) return
    const coordinates = getDateCellCoordinates(document.elementFromPoint(event.clientX, event.clientY))
    if (
      !coordinates ||
      (current.endRowIndex === coordinates.rowIndex && current.endDayIndex === coordinates.dayIndex)
    ) return
    const selection = {
      ...current,
      endRowIndex: coordinates.rowIndex,
      endDayIndex: coordinates.dayIndex,
    }
    activeDateDrag.current = selection
    paintDateDragSelection(selection)
  }

  function finishDateDrag() {
    const selection = activeDateDrag.current
    if (!selection) return
    activeDateDrag.current = null
    clearDateDragHighlight()
    if (
      selection.startRowIndex === selection.endRowIndex &&
      selection.startDayIndex === selection.endDayIndex
    ) return

    const firstRow = Math.min(selection.startRowIndex, selection.endRowIndex)
    const lastRow = Math.max(selection.startRowIndex, selection.endRowIndex)
    const firstDay = Math.min(selection.startDayIndex, selection.endDayIndex)
    const lastDay = Math.max(selection.startDayIndex, selection.endDayIndex)
    const engineerIds = visibleEngineerIds.slice(firstRow, lastRow + 1)
    const dates = yearDays.slice(firstDay, lastDay + 1).map((day) => day.iso)
    suppressCellClick.current = true
    window.setTimeout(() => { suppressCellClick.current = false }, 0)
    openUpdate(dates[0], engineerIds, dates)
  }

  function cancelDateDrag() {
    activeDateDrag.current = null
    clearDateDragHighlight()
  }

  const finishDateDragRef = useRef(finishDateDrag)
  const cancelDateDragRef = useRef(cancelDateDrag)
  finishDateDragRef.current = finishDateDrag
  cancelDateDragRef.current = cancelDateDrag

  useEffect(() => {
    const handlePointerUp = () => finishDateDragRef.current()
    const handlePointerCancel = () => cancelDateDragRef.current()
    window.addEventListener('pointerup', handlePointerUp)
    window.addEventListener('pointercancel', handlePointerCancel)
    return () => {
      window.removeEventListener('pointerup', handlePointerUp)
      window.removeEventListener('pointercancel', handlePointerCancel)
    }
  }, [])

  useEffect(() => {
    function handleUndoShortcut(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'z') {
        const target = event.target as HTMLElement | null
        const isTyping =
          target instanceof HTMLInputElement ||
          target instanceof HTMLTextAreaElement ||
          target instanceof HTMLSelectElement ||
          Boolean(target?.isContentEditable)

        if (isTyping || modalOpen || rosterModal || undoStack.length === 0 || undoing || savingUpdate || deletingAvailability) {
          return
        }

        event.preventDefault()
        void undoLastChange()
      }
    }

    window.addEventListener('keydown', handleUndoShortcut)
    return () => window.removeEventListener('keydown', handleUndoShortcut)
  }, [undoStack.length, undoing, savingUpdate, deletingAvailability, modalOpen, rosterModal])

  function cancelSheetScrollAnimation() {
    if (scrollAnimationFrame.current === null) return
    cancelAnimationFrame(scrollAnimationFrame.current)
    scrollAnimationFrame.current = null
  }

  async function saveUpdate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (selectedCode === 'MIXED') {
      setFormError('Choose a status before saving changes to mixed cells.')
      return
    }
    const availableEngineerIds = new Set(engineers.map((engineer) => engineer.id))
    if (selectedEngineerIds.length === 0 || selectedEngineerIds.some((id) => !availableEngineerIds.has(id))) {
      setFormError('One or more selected engineers are no longer available.')
      return
    }
    if (!supabase) {
      setFormError('Supabase is not configured. This update cannot be saved.')
      return
    }

    const noteText = note.trim() || codes.find((item) => item.code === selectedCode)?.label || ''
    setFormError(null)
    setSavingUpdate(true)

    const snapshot: UndoCellSnapshot[] = selectedEngineerIds.flatMap((engineerId) =>
      selectedDates.map((date) => {
        const existing = updatesByCell.get(`${engineerId}:${date}`)
        return {
          engineerId,
          date,
          previous: existing ? { code: existing.code, note: existing.note } : null,
        }
      }),
    )

    try {
      const { data: updatedRows, error: updateError } = await supabase
        .from('availability_entries')
        .update({ code: selectedCode, note: noteText })
        .in('engineer_id', selectedEngineerIds)
        .in('date_iso', selectedDates)
        .select('id,engineer_id,date_iso,code,note')
      if (updateError) throw updateError

      const persistedEntries = [...((updatedRows ?? []) as AvailabilityEntry[])]
      const savedCellKeys = new Set(
        persistedEntries.map((entry) => `${entry.engineer_id}:${entry.date_iso}`),
      )
      const missingEntries = selectedEngineerIds.flatMap((engineerId) =>
        selectedDates
          .filter((date) => !savedCellKeys.has(`${engineerId}:${date}`))
          .map((date) => ({
            engineer_id: engineerId,
            date_iso: date,
            code: selectedCode,
            note: noteText,
          })),
      )

      for (let offset = 0; offset < missingEntries.length; offset += 500) {
        const { data: insertedRows, error: insertError } = await supabase
          .from('availability_entries')
          .insert(missingEntries.slice(offset, offset + 500))
          .select('id,engineer_id,date_iso,code,note')
        if (insertError) throw insertError
        persistedEntries.push(...((insertedRows ?? []) as AvailabilityEntry[]))
      }

      const selectedEngineerIdSet = new Set(selectedEngineerIds)
      const selectedDateSet = new Set(selectedDates)
      const savedUpdatesByCell = new Map(
        persistedEntries.map((entry) => {
          const update = mapAvailabilityEntry(entry)
          return [`${update.engineerId}:${update.date}`, update]
        }),
      )
      const nextUpdates = [
        ...updates.filter((item) => !selectedEngineerIdSet.has(item.engineerId) || !selectedDateSet.has(item.date)),
        ...savedUpdatesByCell.values(),
      ]

      localStorage.setItem('fso-pulse-updates-v2', JSON.stringify(nextUpdates))
      setUpdates(nextUpdates)
      setUndoStack((stack) => [...stack.slice(-19), snapshot])
      setNote('')
      setEditingId(null)
      setModalOpen(false)
    } catch (error) {
      setFormError(`Could not save to Supabase: ${getErrorMessage(error)}`)
      setReloadAvailability((attempt) => attempt + 1)
    } finally {
      setSavingUpdate(false)
    }
  }

  async function deleteSelectedAvailability() {
    if (!supabase) {
      setFormError('Supabase is not configured. This event cannot be deleted.')
      return
    }

    setFormError(null)
    setDeletingAvailability(true)
    const snapshot: UndoCellSnapshot[] = selectedEngineerIds.flatMap((engineerId) =>
      selectedDates.map((date) => {
        const existing = updatesByCell.get(`${engineerId}:${date}`)
        return {
          engineerId,
          date,
          previous: existing ? { code: existing.code, note: existing.note } : null,
        }
      }),
    )
    try {
      const { error } = await supabase
        .from('availability_entries')
        .delete()
        .in('engineer_id', selectedEngineerIds)
        .in('date_iso', selectedDates)
      if (error) throw error

      const selectedEngineerIdSet = new Set(selectedEngineerIds)
      const selectedDateSet = new Set(selectedDates)
      const nextUpdates = updates.filter(
        (update) => !selectedEngineerIdSet.has(update.engineerId) || !selectedDateSet.has(update.date),
      )
      localStorage.setItem('fso-pulse-updates-v2', JSON.stringify(nextUpdates))
      setUpdates(nextUpdates)
      setUndoStack((stack) => [...stack.slice(-19), snapshot])
      setConfirmingAvailabilityDelete(false)
      setModalOpen(false)
    } catch (error) {
      setFormError(`Could not delete availability from Supabase: ${getErrorMessage(error)}`)
      setReloadAvailability((attempt) => attempt + 1)
    } finally {
      setDeletingAvailability(false)
    }
  }

  async function undoLastChange() {
    if (!supabase || undoStack.length === 0 || undoing) return
    const lastSnapshot = undoStack[undoStack.length - 1]
    setUndoing(true)

    try {
      const toRestore = lastSnapshot
        .filter((item): item is UndoCellSnapshot & { previous: { code: string; note: string } } => item.previous !== null)
        .map((item) => ({
          engineer_id: item.engineerId,
          date_iso: item.date,
          code: item.previous.code,
          note: item.previous.note,
        }))

      const toRemove = lastSnapshot.filter((item) => item.previous === null)

      for (let offset = 0; offset < toRestore.length; offset += 500) {
        const { error } = await supabase
          .from('availability_entries')
          .upsert(toRestore.slice(offset, offset + 500), { onConflict: 'engineer_id,date_iso' })
        if (error) throw error
      }

      for (const item of toRemove) {
        const { error } = await supabase
          .from('availability_entries')
          .delete()
          .eq('engineer_id', item.engineerId)
          .eq('date_iso', item.date)
        if (error) throw error
      }

      const restoreMap = new Map(
        toRestore.map((row) => [
          `${row.engineer_id}:${row.date_iso}`,
          {
            id: `${row.engineer_id}:${row.date_iso}`,
            engineerId: row.engineer_id,
            date: row.date_iso,
            code: row.code,
            note: row.note,
          },
        ]),
      )
      const removeKeys = new Set(toRemove.map((item) => `${item.engineerId}:${item.date}`))

      const nextUpdates = [
        ...updates.filter((u) => {
          const key = `${u.engineerId}:${u.date}`
          return !restoreMap.has(key) && !removeKeys.has(key)
        }),
        ...restoreMap.values(),
      ]

      localStorage.setItem('fso-pulse-updates-v2', JSON.stringify(nextUpdates))
      setUpdates(nextUpdates)
      setUndoStack((stack) => stack.slice(0, -1))
    } finally {
      setUndoing(false)
    }
  }

  function openRosterModal(action: 'add' | 'delete', engineerId?: number) {
    setRosterError(null)
    setConfirmingEngineerDelete(false)
    if (action === 'add') {
      setDeleteFromRowClick(false)
      setNewEngineerName('')
      setNewEngineerTitle('')
      setNewEngineerEmail('')
      setNewEngineerHubId('')
    } else {
      const isRowClick = engineerId !== undefined
      setDeleteFromRowClick(isRowClick)
      setEngineerToDeleteId(engineerId ?? engineers[0]?.id ?? null)
    }
    setRosterModal(action)
  }

  async function addEngineer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase) {
      setRosterError('Supabase is not configured. This engineer cannot be added.')
      return
    }

    const name = newEngineerName.trim()
    const title = newEngineerTitle.trim()
    const email = newEngineerEmail.trim()
    const selectedHubName = hubOptions.find((hub) => 
      hub.id === newEngineerHubId)?.name ?? 'No hub assigned'
    if (!name) {
      setRosterError('Enter an engineer name.')
      return
    }
    if (!newEngineerHubId) {
      setRosterError('Select a hub before adding an engineer.')
      return
    }

    setRosterError(null)
    setSavingRoster(true)
    try {
      const { error } = await supabase
        .from('engineers')
        .insert({
          name,
          title: title || null,
          email: email || null,
          hub_id: newEngineerHubId || null,
          hub: selectedHubName,
        })
      if (error) throw error

      setRosterModal(null)
      setReloadEngineers((attempt) => attempt + 1)
    } catch (error) {
      setRosterError(`Could not add engineer to Supabase: ${getErrorMessage(error)}`)
    } finally {
      setSavingRoster(false)
    }
  }

  async function deleteEngineer() {
    if (!supabase || engineerToDeleteId === null) {
      setRosterError('Select an engineer before deleting.')
      return
    }

    setRosterError(null)
    setSavingRoster(true)
    let availabilityDeleted = false
    try {
      const { error: availabilityError } = await supabase
        .from('availability_entries')
        .delete()
        .eq('engineer_id', engineerToDeleteId)
      if (availabilityError) throw availabilityError
      availabilityDeleted = true

      const { data, error } = await supabase
        .from('engineers')
        .delete()
        .eq('id', engineerToDeleteId)
        .select('id')
      if (error) throw error
      if (!data?.length) throw new Error('No engineer row was deleted. Check DELETE permissions and RLS policies.')

      const nextUpdates = updates.filter((update) => update.engineerId !== engineerToDeleteId)
      localStorage.setItem('fso-pulse-updates-v2', JSON.stringify(nextUpdates))
      setUpdates(nextUpdates)
      setRosterModal(null)
      setReloadAvailability((attempt) => attempt + 1)
      setReloadEngineers((attempt) => attempt + 1)
    } catch (error) {
      const details = getErrorMessage(error)
      setRosterError(availabilityDeleted
        ? `Availability entries were deleted, but the engineer could not be deleted: ${details}`
        : `Could not delete engineer: ${details}`)
      if (availabilityDeleted) setReloadAvailability((attempt) => attempt + 1)
    } finally {
      setSavingRoster(false)
    }
  }

  function scrollSheet(direction: -1 | 1) {
    const scroller = sheetScroller.current
    if (!scroller) return
    cancelSheetScrollAnimation()

    const start = scroller.scrollLeft
    const distance = direction * Math.min(720, Math.max(360, scroller.clientWidth * 0.72))
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      scroller.scrollLeft = start + distance
      return
    }

    const startTime = performance.now()
    const duration = 180
    const animate = (time: number) => {
      const progress = Math.min((time - startTime) / duration, 1)
      scroller.scrollLeft = start + distance * (1 - Math.pow(1 - progress, 3))
      if (progress < 1) scrollAnimationFrame.current = requestAnimationFrame(animate)
      else scrollAnimationFrame.current = null
    }
    scrollAnimationFrame.current = requestAnimationFrame(animate)
  }

  function toggleHub(hub: string) {
    setCollapsedHubs((current) => {
      const next = new Set(current)
      if (next.has(hub)) next.delete(hub)
      else next.add(hub)
      return next
    })
  }

  const engineerToDelete = engineers.find((engineer) => engineer.id === engineerToDeleteId) ?? null

  return (
    <div className="app-shell">
      <main className="main-content">
        {/* <header className="topbar">
          <div className="topbar-left">
            <a className="brand topbar-brand" href="#" aria-label="FSO Pulse home">
              <span className="brand-mark"><span /></span>
              <span className="brand-copy"><strong>FSO</strong><small>PULSE</small></span>
            </a>
          </div>
        </header> */}

        <div className="page-wrap">
          {/* <section className="page-heading">
            <div>
              <div className="eyebrow"><span className="eyebrow-line" /> AMEA FIELD SERVICES</div>
              <h1>Engineer schedule <span>{year}</span></h1>
            </div>
            <button
              className="primary-button"
              type="button"
              onClick={() => openUpdate(`${year}-01-01`)}
              disabled={loadingEngineers || engineers.length === 0}
            >
              <Plus size={17} /> Add update
            </button>
          </section> */}

          <section className="schedule-panel" aria-label={`${year} engineer schedule`}>
            <div className="schedule-toolbar">
              <div className="sheet-title">
                <strong>AMEA FSO {year}</strong>
                <span>
                  {loadingEngineers
                    ? 'Loading engineers'
                    : selectedHub !== 'all' || appliedEngineerSearch
                      ? `${filteredEngineers.length} of ${engineers.length} engineers`
                      : `${engineers.length} engineers`}
                  <i /> 365 days
                </span>
              </div>
              <div className="schedule-tools">
                <button
                  type="button"
                  className="roster-action roster-add"
                  onClick={() => openRosterModal('add')}
                  disabled={loadingEngineers || savingRoster}
                >
                  <UserPlus size={14} /> Add engineer
                </button>
                <button
                  type="button"
                  className="roster-action roster-delete"
                  onClick={() => openRosterModal('delete')}
                  disabled={loadingEngineers || engineers.length === 0 || savingRoster}
                >
                  <UserMinus size={14} /> Delete engineer
                </button>
                <button
                  type="button"
                  className="roster-action"
                  onClick={() => exportScheduleCsv(filteredEngineers, yearDays, updatesByCell, year)}
                  disabled={loadingEngineers || filteredEngineers.length === 0}
                >
                  <Download size={14} /> Export CSV
                </button>
                <button
                  type="button"
                  className="roster-action"
                  onClick={() => void undoLastChange()}
                  disabled={undoStack.length === 0 || undoing || savingUpdate || deletingAvailability}
                >
                  <Undo2 size={14} /> Undo{undoStack.length > 0 ? ` (${undoStack.length})` : ''}
                </button>
                <label className="hub-select">
                  <Filter size={13} aria-hidden="true" />
                  <select
                    aria-label="Filter engineers by hub"
                    value={selectedHub}
                    onChange={(event) => setSelectedHub(event.target.value)}
                  >
                    <option value="all">All hubs</option>
                    {fetchedHubs.map((hub) => <option value={hub} key={hub}>{hub}</option>)}
                  </select>
                  <ChevronDown size={12} aria-hidden="true" />
                </label>
                <form
                  className="search-field engineer-search"
                  role="search"
                  onSubmit={(event) => {
                    event.preventDefault()
                    setAppliedEngineerSearch(engineerSearchInput.trim())
                  }}
                >
                  <input
                    aria-label="Search engineer names"
                    placeholder="Search engineer"
                    value={engineerSearchInput}
                    onChange={(event) => setEngineerSearchInput(event.target.value)}
                  />
                  <button type="submit" aria-label="Search engineers"><Search size={14} /></button>
                </form>
                <div className="sheet-scroll-controls" aria-label="Scroll schedule horizontally">
                  <button type="button" aria-label="Scroll left" onClick={() => scrollSheet(-1)}><ChevronLeft size={17} /></button>
                  <button type="button" aria-label="Scroll right" onClick={() => scrollSheet(1)}><ChevronRight size={17} /></button>
                </div>
              </div>
            </div>

            <div className="schedule-body">
              {loadingEngineers && (
                <div className="sheet-center-loader" role="status" aria-live="polite">
                  <div className="sheet-spinner" aria-hidden="true" />
                  <span>Loading data......</span>
                </div>
              )}
              <div
                className={`sheet-scroll ${loadingEngineers ? 'is-loading' : ''}`}
                ref={sheetScroller}
                style={{ opacity: isScrollReady ? 1 : 0 }}
                aria-busy={loadingEngineers}
                role="region"
                aria-label="Scrollable 2027 schedule grid"
                tabIndex={0}
                onScroll={clearEngineerTooltip}
                onPointerDown={(event) => {
                  clearEngineerTooltip()
                  startDateDrag(event)
                }}
                onPointerMove={extendDateDrag}
                onPointerUp={finishDateDrag}
                onPointerCancel={cancelDateDrag}
                onWheel={cancelSheetScrollAnimation}
              >
                <table className="schedule-sheet">
                <colgroup>
                  <col className="engineer-col" />
                  {yearDays.map((day) => <col className="date-col" key={day.iso} />)}
                </colgroup>
                <thead>
                  <tr className="month-band">
                    <th className="engineer-head" rowSpan={3} scope="col">
                      <span>ENGINEERS</span>
                      <small>NAME · HUB</small>
                    </th>
                    {monthGroups.map((group) => (
                      <th colSpan={group.days.length} key={group.key} scope="colgroup">{group.label}</th>
                    ))}
                  </tr>
                  <tr className="week-band">
                    {weekGroups.map((group) => (
                      <th colSpan={group.days.length} key={group.key} scope="colgroup">{group.label}</th>
                    ))}
                  </tr>
                  <tr className="date-band">
                    {yearDays.map((day) => {
                      const isWeekend = day.date.getDay() === 0 || day.date.getDay() === 6
                      const isToday = day.iso === todayIso
                      return (
                        <th
                          className={[isWeekend ? 'weekend-head' : '', isToday ? 'today-head' : ''].filter(Boolean).join(' ')}
                          data-iso={day.iso}
                          key={day.iso}
                          scope="col"
                        >
                          <span>{day.date.toLocaleDateString('en', { weekday: 'narrow' })}</span>
                          <b>{day.date.getDate()}</b>
                        </th>
                      )
                    })}
                  </tr>
                </thead>
                <tbody>
                  {loadingEngineers && (
                    <tr><td className="table-state" colSpan={yearDays.length + 1} /></tr>
                  )}
                  {!loadingEngineers && engineersError && (
                    <tr>
                      <td className="table-state error-state" colSpan={yearDays.length + 1}>
                        <div className="state-message">
                          <span>Could not load engineers: {engineersError}</span>
                          {engineersError.includes('permission denied') && (
                            <small>This app uses the Supabase anon key without sign-in. Add authenticated roster access or a trusted API; do not make private roster data public.</small>
                          )}
                        </div>
                        <button type="button" className="retry-button" onClick={() => setReloadEngineers((attempt) => attempt + 1)}>Retry</button>
                      </td>
                    </tr>
                  )}
                  {!loadingEngineers && !engineersError && engineers.length === 0 && (
                    <tr><td className="table-state" colSpan={yearDays.length + 1}>No engineers were found in Supabase.</td></tr>
                  )}
                  {!loadingEngineers && !engineersError && engineers.length > 0 && filteredEngineers.length === 0 && (
                    <tr><td className="table-state" colSpan={yearDays.length + 1}>No engineers match the selected hub and search.</td></tr>
                  )}
                  {engineersByHub.map(({ hub, engineers: hubEngineers }) => (
                    <Fragment key={hub}>
                      <tr className="hub-section-row">
                        <th className="hub-section-title" scope="row">
                          <button
                            type="button"
                            className={`hub-section-toggle ${collapsedHubs.has(hub) ? 'collapsed' : ''}`}
                            aria-expanded={!collapsedHubs.has(hub)}
                            onClick={() => toggleHub(hub)}
                          >
                            <ChevronDown size={12} />
                            <span>{hub}</span>
                            <small>{hubEngineers.length}</small>
                          </button>
                        </th>
                        <td className="hub-section-fill" colSpan={yearDays.length} />
                      </tr>
{!collapsedHubs.has(hub) && hubEngineers.map((engineer) => (
                        <EngineerRow
                          key={engineer.id}
                          engineer={engineer}
                          yearDays={yearDays}
                          updatesByCell={updatesByCell}
                          isSelected={highlightedEngineerId === engineer.id}
                          todayIso={todayIso}
                          onSelect={(id) =>
                            setHighlightedEngineerId((current) => (current === id ? null : id))
                          }
                          onDeleteRow={(id) => openRosterModal('delete', id)}
                          onHoverStart={scheduleEngineerTooltip}
                          onHoverEnd={clearEngineerTooltip}
                          onOpenCell={openUpdate}
                          suppressClickRef={suppressCellClick}
                        />
                      ))}
                    </Fragment>
                  ))}
                  {!loadingAvailability && availabilityError && (
                    <tr>
                      <td className="table-state error-state" colSpan={yearDays.length + 1}>
                        <div className="state-message">
                          <span>Could not load availability entries: {availabilityError}</span>
                          {availabilityError.includes('PGRST205') && (
                            <small>The app expects public.availability_entries with id, engineer_id, date_iso, code, and note columns. Confirm the table name/schema and that it is exposed through Supabase.</small>
                          )}
                        </div>
                        <button type="button" className="retry-button" onClick={() => setReloadAvailability((attempt) => attempt + 1)}>Retry</button>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
              </div>
            </div>

            <div className="schedule-footer">
              <div className="legend" aria-label="All schedule status codes">
                <span className="legend-entry" key="available">
                  <i className="legend-code legend-available" aria-hidden="true" />
                  <span>Available</span>
                </span>
                  {codes.map((item) => (
                    <span className="legend-entry" key={item.code}>
                      <i className="legend-code" style={LEGEND_STYLES[item.code]}>
                        {item.code}
                      </i>
                      <span>{item.label}</span>
                    </span>
                  ))}
              </div>
            </div>
          </section>
        </div>
      </main>

      {modalOpen && (
        <div className="modal-backdrop" onMouseDown={(event) => { if (!savingUpdate && !deletingAvailability && event.target === event.currentTarget) setModalOpen(false) }}>
          <section className="update-modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
            <div className="modal-heading">
              <div>
                <span className="modal-kicker">AMEA FSO {year}</span>
                <h2 id="modal-title">
                  {selectedDates.length > 1 || selectedEngineerIds.length > 1
                    ? 'Set availability for selected cells'
                    : editingId
                      ? 'Edit availability update'
                      : 'Add availability update'}
                </h2>
              </div>
              <button type="button" className="icon-button" aria-label="Close dialog" disabled={savingUpdate || deletingAvailability} onClick={() => setModalOpen(false)}><X size={19} /></button>
            </div>
            <p className="modal-description">
              {selectedEngineerIds.length * selectedDates.length > 1
                ? `The selected status and note will apply to ${selectedEngineerIds.length * selectedDates.length} cells.`
                : 'Choose a date and schedule status for this engineer.'}
            </p>
            <form onSubmit={saveUpdate}>
              <div className="form-field">
                <span>{selectedEngineerRecords.length > 1 ? 'Engineers' : 'Engineer'}</span>
                <div className={`read-only-field ${selectedEngineerRecords.length > 1 ? 'multiple' : ''}`}>
                  {selectedEngineerRecords.length > 0
                    ? selectedEngineerRecords.map((engineer) => `${engineer.name} · ${engineer.hub}`).join(', ')
                    : 'Engineer unavailable'}
                </div>
              </div>
              <div className="form-row">
                <label className="form-field">Date
                  {selectedDates.length > 1 ? (
                    <div className="read-only-field date-range-field" title={selectedDates.join(', ')}>
                      <span className="date-range-text">{formatDateRangeLabel(selectedDates)}</span>
                      <span className="date-range-pill">{selectedDates.length} days</span>
                    </div>
                  ) : (
                    <input
                      type="date"
                      min={`${year}-01-01`}
                      max={`${year}-12-31`}
                      value={selectedDate}
                      onChange={(event) => {
                        setSelectedDate(event.target.value)
                        setSelectedDates([event.target.value])
                      }}
                      required
                    />
                  )}
                </label>
                <label className="form-field">Status
                  <select value={selectedCode} onChange={(event) => setSelectedCode(event.target.value)}>
                    {selectedCode === 'MIXED' && (
                      <option value="MIXED" disabled>Mixed statuses — choose one to apply</option>
                    )}
                    {codes.map((item) => <option value={item.code} key={item.code}>{item.code} — {item.label}</option>)}
                  </select>
                </label>
              </div>
              <label className="form-field">Note <span className="optional">(optional)</span><input value={note} onChange={(event) => setNote(event.target.value)} placeholder="Add a short detail" maxLength={100} /></label>
              {(selectedDates.length > 1 || selectedEngineerIds.length > 1) && (
                <div className="form-field">
                  <span>Existing events in selection ({selectedAvailabilityCount})</span>
                  <div className="read-only-field multiple">
                    {selectedAvailabilityCount === 0 ? (
                      'No existing events in these cells.'
                    ) : (
                      selectedEngineerIds.flatMap((engineerId) => {
                        const engineer = engineers.find((item) => item.id === engineerId)
                        return selectedDates.flatMap((iso) => {
                          const entry = updatesByCell.get(`${engineerId}:${iso}`)
                          if (!entry) return []
                          return [
                            <div key={entry.id}>
                              <strong>{entry.date}</strong>
                              {selectedEngineerIds.length > 1 && engineer ? ` · ${engineer.name}` : ''}
                              {' · '}
                              <b>{entry.code}</b>
                              {entry.note ? ` — ${entry.note}` : ''}
                            </div>,
                          ]
                        })
                      })
                    )}
                  </div>
                </div>
              )}
              {formError && <p className="form-error" role="alert">{formError}</p>}
              {confirmingAvailabilityDelete && (
                <div className="delete-confirmation" role="alert">
                  <p>Delete availability from {selectedAvailabilityCount} selected cell{selectedAvailabilityCount === 1 ? '' : 's'}?</p>
                  <div>
                    <button type="button" className="cancel-button" disabled={deletingAvailability} onClick={() => setConfirmingAvailabilityDelete(false)}>Keep</button>
                    <button type="button" className="danger-button" disabled={deletingAvailability} onClick={() => void deleteSelectedAvailability()}>
                      <Trash2 size={14} /> {deletingAvailability ? 'Deleting…' : 'Confirm delete'}
                    </button>
                  </div>
                </div>
              )}
              <div className="modal-actions">
                {selectedAvailabilityCount > 0 && !confirmingAvailabilityDelete && (
                  <button type="button" className="delete-event-button" disabled={savingUpdate || deletingAvailability} onClick={() => setConfirmingAvailabilityDelete(true)}>
                    <Trash2 size={14} /> Delete event{selectedAvailabilityCount === 1 ? '' : 's'}
                  </button>
                )}
                <button type="button" className="cancel-button" disabled={savingUpdate || deletingAvailability} onClick={() => setModalOpen(false)}>Cancel</button>
                <button type="submit" className="primary-button" disabled={savingUpdate || deletingAvailability || confirmingAvailabilityDelete}>
                  <Plus size={16} /> {savingUpdate ? 'Saving…' : 'Save update'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {rosterModal && (
        <div className="modal-backdrop" onMouseDown={(event) => { if (!savingRoster && event.target === event.currentTarget) setRosterModal(null) }}>
          <section className="update-modal" role="dialog" aria-modal="true" aria-labelledby="roster-modal-title">
            <div className="modal-heading">
              <div>
                <span className="modal-kicker">ENGINEER ROSTER</span>
                <h2 id="roster-modal-title">{rosterModal === 'add' ? 'Add engineer' : 'Delete engineer'}</h2>
              </div>
              <button type="button" className="icon-button" aria-label="Close dialog" disabled={savingRoster} onClick={() => setRosterModal(null)}><X size={19} /></button>
            </div>
            {rosterModal === 'add' ? (
              <form onSubmit={addEngineer}>
                <label className="form-field">Engineer name
                  <input value={newEngineerName} onChange={(event) => setNewEngineerName(event.target.value)} maxLength={120} required />
                </label>
                <label className="form-field">Title
                  <input
                    value={newEngineerTitle}
                    onChange={(event) => setNewEngineerTitle(event.target.value)}
                    placeholder="example: Field Engineer"
                    maxLength={120}
                  />
                </label>
                <label className="form-field">Email
                  <input
                    type="email"
                    value={newEngineerEmail}
                    onChange={(event) => setNewEngineerEmail(event.target.value)}
                    placeholder="xxx@motorolasolutions.com"
                    maxLength={160}
                  />
                </label>
                <label className="form-field">Hub
                  <select value={newEngineerHubId} onChange={(event) => setNewEngineerHubId(event.target.value)}>
                    <option value="">No hub assigned yet</option>
                    {hubOptions.map((hub) => <option value={hub.id} key={hub.id}>{hub.name}</option>)}
                  </select>
                </label>
                {rosterError && <p className="form-error" role="alert">{rosterError}</p>}
                <div className="modal-actions">
                  <button type="button" className="cancel-button" disabled={savingRoster} onClick={() => setRosterModal(null)}>Cancel</button>
                  <button type="submit" className="primary-button" disabled={savingRoster}>
                    <UserPlus size={15} /> {savingRoster ? 'Adding…' : 'Add engineer'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="roster-delete-form">
                {deleteFromRowClick && engineerToDelete ? (
                  <div className="form-field">
                    <span>Engineer</span>
                    <div className="read-only-field">
                      {engineerToDelete.name} · {engineerToDelete.hub}
                    </div>
                  </div>
                ) : (
                  <label className="form-field">Engineer
                    <select
                      value={engineerToDeleteId ?? ''}
                      disabled={savingRoster || confirmingEngineerDelete}
                      onChange={(event) => {
                        setEngineerToDeleteId(event.target.value ? Number(event.target.value) : null)
                        setConfirmingEngineerDelete(false)
                      }}
                    >
                      {engineers.map((engineer) => <option value={engineer.id} key={engineer.id}>{engineer.name} · {engineer.hub}</option>)}
                    </select>
                  </label>
                )}
                <p className="modal-description">Deleting an engineer also removes all of their availability entries from database.</p>
                {rosterError && <p className="form-error" role="alert">{rosterError}</p>}
                {confirmingEngineerDelete ? (
                  <div className="delete-confirmation" role="alert">
                    <p>Delete {engineers.find((engineer) => engineer.id === engineerToDeleteId)?.name ?? 'this engineer'} and all of their availability? This cannot be undone.</p>
                    <div>
                      <button type="button" className="cancel-button" disabled={savingRoster} onClick={() => setConfirmingEngineerDelete(false)}>Keep engineer</button>
                      <button type="button" className="danger-button" disabled={savingRoster} onClick={() => void deleteEngineer()}>
                        <Trash2 size={14} /> {savingRoster ? 'Deleting…' : 'Confirm delete'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="modal-actions">
                    <button type="button" className="cancel-button" disabled={savingRoster} onClick={() => setRosterModal(null)}>Cancel</button>
                    <button type="button" className="danger-button" disabled={savingRoster || engineerToDeleteId === null} onClick={() => setConfirmingEngineerDelete(true)}>
                      <UserMinus size={14} /> Delete engineer
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {hoveredEngineer && (
        <div
          className="engineer-hover-tooltip"
          role="tooltip"
          style={{ top: hoveredEngineer.top, left: hoveredEngineer.left }}
        >
          <strong>{hoveredEngineer.engineer.name}</strong>
          <span>{hoveredEngineer.engineer.title} · {hoveredEngineer.engineer.hub}</span>
        </div>
      )}
    </div>
  )
}

export default App
