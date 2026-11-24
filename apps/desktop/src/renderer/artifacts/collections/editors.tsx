import { useState, type FormEvent } from 'react'
import type { FilterDef, PropertyDef, PropertyType, SortDef, ViewDef } from './model'
import { operatorsFor, PROPERTY_TYPES } from './model'

export function AddViewForm({
  properties,
  onAdd,
}: {
  properties: readonly PropertyDef[]
  onAdd: (view: ViewDef) => void
}) {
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
        aria-label="View name"
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <select
        aria-label="View type"
        value={type}
        onChange={(event) => setType(event.target.value as ViewDef['type'])}
      >
        <option value="table">Table</option>
        <option value="board">Board</option>
        <option value="list">List</option>
      </select>
      {type === 'board' ? (
        <select aria-label="Group" value={group} onChange={(event) => setGroup(event.target.value)}>
          {selects.map((property) => (
            <option key={property.id} value={property.id}>
              {property.name}
            </option>
          ))}
        </select>
      ) : null}
      <button type="submit">Add</button>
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
            <span>{filterLabel(properties, filter)}</span>
            <button
              type="button"
              aria-label={`Remove filter ${filter.property}`}
              onClick={() => onChange(filters.filter((_, item) => item !== index))}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
      <form className="collection-filter-row" onSubmit={submit}>
        <select
          aria-label="Filter property"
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
          aria-label="Filter operator"
          value={chosen}
          onChange={(event) => setOperator(event.target.value as FilterDef['operator'])}
        >
          {operators.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
        {needsValue && property?.type === 'select' ? (
          <select
            aria-label="Filter value"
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
            aria-label="Filter value"
            value={raw}
            onChange={(event) => setRaw(event.target.value)}
          />
        ) : null}
        <button type="submit">Add filter</button>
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
              {properties.find((item) => item.id === sort.property)?.name ?? sort.property}{' '}
              {sort.direction}
            </span>
            <button
              type="button"
              aria-label={`Remove sort ${sort.property}`}
              onClick={() => onChange(sorts.filter((item) => item.property !== sort.property))}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
      <form className="collection-filter-row" onSubmit={submit}>
        <select
          aria-label="Sort property"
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
          aria-label="Sort direction"
          value={direction}
          onChange={(event) => setDirection(event.target.value as SortDef['direction'])}
        >
          <option value="asc">asc</option>
          <option value="desc">desc</option>
        </select>
        <button type="submit">Add sort</button>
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
  const visible = selected ?? properties.map((property) => property.id)
  const toggle = (id: string, checked: boolean) => {
    const order = properties.map((property) => property.id)
    const next = new Set(visible)
    if (checked) next.add(id)
    else next.delete(id)
    onChange(order.filter((item) => next.has(item)))
  }
  return (
    <div className="collection-columns" role="group" aria-label="Columns">
      {properties.map((property) => (
        <label key={property.id} className="collection-check">
          <input
            type="checkbox"
            aria-label={`Column ${property.name}`}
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
              {property.name} {property.type}
            </span>
            <button
              type="button"
              aria-label={`Remove ${property.name}`}
              onClick={() => onRemove(property.id)}
            >
              Remove
            </button>
            {property.type === 'select' || property.type === 'multi_select' ? (
              <OptionForm property={property} onAdd={onAddOption} />
            ) : null}
          </li>
        ))}
      </ul>
      <form className="collection-filter-row" onSubmit={submit}>
        <input
          aria-label="Property name"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <select
          aria-label="Property type"
          value={type}
          onChange={(event) => setType(event.target.value as PropertyType)}
        >
          {PROPERTY_TYPES.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
        <button type="submit">Add</button>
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
        aria-label={`Option for ${property.name}`}
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <button type="submit">Add option</button>
    </form>
  )
}

function filterLabel(properties: readonly PropertyDef[], filter: FilterDef): string {
  const property = properties.find((item) => item.id === filter.property)
  const name = property?.name ?? filter.property
  if (filter.value === undefined) return `${name} ${filter.operator}`
  return `${name} ${filter.operator} ${formatValue(property, filter.value)}`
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
