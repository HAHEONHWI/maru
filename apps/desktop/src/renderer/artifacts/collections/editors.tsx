import { useState, type FormEvent } from 'react'
import type { FilterDef, PropertyDef, PropertyType, SortDef, ViewDef } from './model'
import { operatorsFor, PROPERTY_TYPES, type FilterOperator } from './model'
import { useT, type MessageKey, type T } from '../../i18n'

const OPERATOR_LABELS: Record<FilterOperator, MessageKey> = {
  eq: 'artifacts.operator.eq',
  ne: 'artifacts.operator.ne',
  gt: 'artifacts.operator.gt',
  gte: 'artifacts.operator.gte',
  lt: 'artifacts.operator.lt',
  lte: 'artifacts.operator.lte',
  contains: 'artifacts.operator.contains',
  is_empty: 'artifacts.operator.isEmpty',
  is_not_empty: 'artifacts.operator.isNotEmpty',
}

const TYPE_LABELS: Record<PropertyType, MessageKey> = {
  text: 'artifacts.propertyType.text',
  number: 'artifacts.propertyType.number',
  select: 'artifacts.propertyType.select',
  multi_select: 'artifacts.propertyType.multiSelect',
  date: 'artifacts.propertyType.date',
  checkbox: 'artifacts.propertyType.checkbox',
  url: 'artifacts.propertyType.url',
  email: 'artifacts.propertyType.email',
  phone: 'artifacts.propertyType.phone',
  relation: 'artifacts.propertyType.relation',
  files: 'artifacts.propertyType.files',
  created: 'artifacts.propertyType.created',
  updated: 'artifacts.propertyType.updated',
  snapshot: 'artifacts.propertyType.snapshot',
}

const DIRECTION_LABELS: Record<SortDef['direction'], MessageKey> = {
  asc: 'artifacts.sort.asc',
  desc: 'artifacts.sort.desc',
}

export function AddViewForm({
  properties,
  onAdd,
}: {
  properties: readonly PropertyDef[]
  onAdd: (view: ViewDef) => void
}) {
  const t = useT()
  const selects = properties.filter((property) => property.type === 'select')
  const [name, setName] = useState('')
  const [type, setType] = useState<ViewDef['type']>('table')
  const [group, setGroup] = useState(selects[0]?.id ?? '')
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const trimmed = name.trim()
    if (trimmed === '') return
    if (type === 'board' && group === '') return
    onAdd({
      id: `view-${crypto.randomUUID()}`,
      name: trimmed,
      type,
      filters: [],
      sorts: [],
      properties: null,
      group: type === 'board' ? group : null,
    })
    setName('')
  }
  return (
    <form className="collection-add-view" onSubmit={submit}>
      <input
        aria-label={t('artifacts.view.name')}
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <select
        aria-label={t('artifacts.view.type')}
        value={type}
        onChange={(event) => setType(event.target.value as ViewDef['type'])}
      >
        <option value="table">{t('artifacts.view.table')}</option>
        <option value="board">{t('artifacts.view.board')}</option>
        <option value="list">{t('artifacts.view.list')}</option>
      </select>
      {type === 'board' ? (
        <select
          aria-label={t('artifacts.view.group')}
          value={group}
          onChange={(event) => setGroup(event.target.value)}
        >
          {selects.map((property) => (
            <option key={property.id} value={property.id}>
              {property.name}
            </option>
          ))}
        </select>
      ) : null}
      <button type="submit">{t('common.add')}</button>
    </form>
  )
}

export function FilterEditor({
  properties,
  filters,
  onChange,
}: {
  properties: readonly PropertyDef[]
  filters: readonly FilterDef[]
  onChange: (filters: FilterDef[]) => void
}) {
  const t = useT()
  const [propertyId, setPropertyId] = useState(properties[0]?.id ?? '')
  const property = properties.find((item) => item.id === propertyId) ?? properties[0]
  const operators = property ? operatorsFor(property.type) : []
  const [operator, setOperator] = useState<FilterDef['operator']>(operators[0] ?? 'eq')
  const [raw, setRaw] = useState('')
  const chosen = operators.includes(operator) ? operator : (operators[0] ?? 'eq')
  const needsValue = chosen !== 'is_empty' && chosen !== 'is_not_empty'
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!property) return
    const value = needsValue ? filterValue(property, chosen, raw) : undefined
    if (needsValue && value === undefined) return
    const next: FilterDef = { property: property.id, operator: chosen }
    onChange(value === undefined ? [...filters, next] : [...filters, { ...next, value }])
    setRaw('')
  }
  return (
    <div className="collection-filters">
      <ul className="collection-filter-list">
        {filters.map((filter, index) => (
          <li key={`${filter.property}-${filter.operator}-${String(index)}`}>
            <span>{filterLabel(t, properties, filter)}</span>
            <button
              type="button"
              aria-label={t('artifacts.filter.remove', { property: filter.property })}
              onClick={() => onChange(filters.filter((_, item) => item !== index))}
            >
              {t('common.remove')}
            </button>
          </li>
        ))}
      </ul>
      <form className="collection-filter-row" onSubmit={submit}>
        <select
          aria-label={t('artifacts.filter.property')}
          value={property?.id ?? ''}
          onChange={(event) => setPropertyId(event.target.value)}
        >
          {properties.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
        <select
          aria-label={t('artifacts.filter.operator')}
          value={chosen}
          onChange={(event) => setOperator(event.target.value as FilterDef['operator'])}
        >
          {operators.map((item) => (
            <option key={item} value={item}>
              {t(OPERATOR_LABELS[item])}
            </option>
          ))}
        </select>
        {needsValue && property?.type === 'select' ? (
          <select
            aria-label={t('artifacts.filter.value')}
            value={raw}
            onChange={(event) => setRaw(event.target.value)}
          >
            <option value="">-</option>
            {property.options.map((option) => (
              <option key={option.id} value={option.id}>
                {option.name}
              </option>
            ))}
          </select>
        ) : null}
        {needsValue && property?.type !== 'select' ? (
          <input
            aria-label={t('artifacts.filter.value')}
            value={raw}
            onChange={(event) => setRaw(event.target.value)}
          />
        ) : null}
        <button type="submit">{t('artifacts.filter.add')}</button>
      </form>
    </div>
  )
}

export function SortEditor({
  properties,
  sorts,
  onChange,
}: {
  properties: readonly PropertyDef[]
  sorts: readonly SortDef[]
  onChange: (sorts: SortDef[]) => void
}) {
  const t = useT()
  const [propertyId, setPropertyId] = useState(properties[0]?.id ?? '')
  const [direction, setDirection] = useState<SortDef['direction']>('asc')
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (propertyId === '') return
    onChange([
      ...sorts.filter((sort) => sort.property !== propertyId),
      { property: propertyId, direction },
    ])
  }
  return (
    <div className="collection-sorts">
      <ul className="collection-filter-list">
        {sorts.map((sort) => (
          <li key={sort.property}>
            <span>
              {t('artifacts.sort.label', {
                property:
                  properties.find((item) => item.id === sort.property)?.name ?? sort.property,
                direction: t(DIRECTION_LABELS[sort.direction]),
              })}
            </span>
            <button
              type="button"
              aria-label={t('artifacts.sort.remove', { property: sort.property })}
              onClick={() => onChange(sorts.filter((item) => item.property !== sort.property))}
            >
              {t('common.remove')}
            </button>
          </li>
        ))}
      </ul>
      <form className="collection-filter-row" onSubmit={submit}>
        <select
          aria-label={t('artifacts.sort.property')}
          value={propertyId}
          onChange={(event) => setPropertyId(event.target.value)}
        >
          {properties.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
        <select
          aria-label={t('artifacts.sort.direction')}
          value={direction}
          onChange={(event) => setDirection(event.target.value as SortDef['direction'])}
        >
          <option value="asc">{t('artifacts.sort.asc')}</option>
          <option value="desc">{t('artifacts.sort.desc')}</option>
        </select>
        <button type="submit">{t('artifacts.sort.add')}</button>
      </form>
    </div>
  )
}

export function ColumnEditor({
  properties,
  selected,
  onChange,
}: {
  properties: readonly PropertyDef[]
  selected: readonly string[] | null
  onChange: (properties: string[]) => void
}) {
  const t = useT()
  const visible = selected ?? properties.map((property) => property.id)
  const toggle = (id: string, checked: boolean) => {
    const order = properties.map((property) => property.id)
    const next = new Set(visible)
    if (checked) next.add(id)
    else next.delete(id)
    onChange(order.filter((item) => next.has(item)))
  }
  return (
    <div className="collection-columns" role="group" aria-label={t('artifacts.collection.columns')}>
      {properties.map((property) => (
        <label key={property.id} className="collection-check">
          <input
            type="checkbox"
            aria-label={t('artifacts.column.toggle', { name: property.name })}
            checked={visible.includes(property.id)}
            onChange={(event) => toggle(property.id, event.target.checked)}
          />
          {property.name}
        </label>
      ))}
    </div>
  )
}

export function SchemaEditor({
  properties,
  onAdd,
  onRemove,
  onAddOption,
}: {
  properties: readonly PropertyDef[]
  onAdd: (name: string, type: PropertyType) => void
  onRemove: (id: string) => void
  onAddOption: (propertyId: string, name: string) => void
}) {
  const t = useT()
  const [name, setName] = useState('')
  const [type, setType] = useState<PropertyType>('text')
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (name.trim() === '') return
    onAdd(name, type)
    setName('')
  }
  return (
    <div className="collection-schema">
      <ul className="collection-filter-list">
        {properties.map((property) => (
          <li key={property.id}>
            <span>
              {t('artifacts.schema.row', {
                name: property.name,
                type: t(TYPE_LABELS[property.type]),
              })}
            </span>
            <button
              type="button"
              aria-label={t('artifacts.schema.remove', { name: property.name })}
              onClick={() => onRemove(property.id)}
            >
              {t('common.remove')}
            </button>
            {property.type === 'select' || property.type === 'multi_select' ? (
              <OptionForm property={property} onAdd={onAddOption} />
            ) : null}
          </li>
        ))}
      </ul>
      <form className="collection-filter-row" onSubmit={submit}>
        <input
          aria-label={t('artifacts.editor.propertyName')}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <select
          aria-label={t('artifacts.schema.type')}
          value={type}
          onChange={(event) => setType(event.target.value as PropertyType)}
        >
          {PROPERTY_TYPES.map((item) => (
            <option key={item} value={item}>
              {t(TYPE_LABELS[item])}
            </option>
          ))}
        </select>
        <button type="submit">{t('common.add')}</button>
      </form>
    </div>
  )
}

function OptionForm({
  property,
  onAdd,
}: {
  property: PropertyDef
  onAdd: (propertyId: string, name: string) => void
}) {
  const t = useT()
  const [name, setName] = useState('')
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (name.trim() === '') return
    onAdd(property.id, name)
    setName('')
  }
  return (
    <form className="collection-filter-row" onSubmit={submit}>
      <input
        aria-label={t('artifacts.schema.option', { name: property.name })}
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <button type="submit">{t('artifacts.schema.addOption')}</button>
    </form>
  )
}

function filterLabel(t: T, properties: readonly PropertyDef[], filter: FilterDef): string {
  const property = properties.find((item) => item.id === filter.property)
  const name = property?.name ?? filter.property
  const operator = t(OPERATOR_LABELS[filter.operator])
  if (filter.value === undefined) return t('artifacts.filter.label', { property: name, operator })
  return t('artifacts.filter.labelValue', {
    property: name,
    operator,
    value: formatValue(property, filter.value),
  })
}

function formatValue(property: PropertyDef | undefined, value: unknown): string {
  if (property?.type === 'select' && typeof value === 'string') {
    return property.options.find((option) => option.id === value)?.name ?? value
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }
  return JSON.stringify(value)
}

function filterValue(property: PropertyDef, operator: FilterDef['operator'], raw: string): unknown {
  if (operator === 'is_empty' || operator === 'is_not_empty') return undefined
  if (raw.trim() === '') return undefined
  if (property.type === 'checkbox') {
    if (raw === 'true') return true
    if (raw === 'false') return false
    return undefined
  }
  if (property.type === 'number') {
    const parsed = Number(raw)
    return Number.isFinite(parsed) ? parsed : undefined
  }
  if (
    property.type === 'multi_select' ||
    property.type === 'relation' ||
    property.type === 'files'
  ) {
    if (operator === 'contains') return raw.trim()
    return raw
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part.length > 0)
  }
  return raw
}
