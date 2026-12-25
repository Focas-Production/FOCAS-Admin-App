import { useEffect, useMemo, useRef, useState } from 'react'
import api from '../services/api'

// Searchable product picker for All Orders.
//   value    — the picked product ({ _id, name }) or null for all products
//   query    — the page's other filters as a query string, so the count beside
//              each product equals the orders that picking it will list
// The list is fetched each time the picker opens: always current, and nothing is
// loaded for admins who never use it.
export default function ProductFilter({ value, query, onChange }) {
  const [open, setOpen] = useState(false)
  const [products, setProducts] = useState([])
  const [status, setStatus] = useState('loading')   // loading | ready | error
  const [attempt, setAttempt] = useState(0)         // bumped by "Try again"
  const [search, setSearch] = useState('')
  const [active, setActive] = useState(0)
  const [alignLeft, setAlignLeft] = useState(true)
  const rootRef = useRef(null)
  const buttonRef = useRef(null)
  const inputRef = useRef(null)
  const listRef = useRef(null)

  useEffect(() => {
    if (!open) return
    const ctrl = new AbortController()
    setStatus('loading')
    api.get(`/admin/purchases/product-options?${query}`, { signal: ctrl.signal })
      .then(({ data }) => { setProducts(data.products || []); setStatus('ready') })
      .catch(() => { if (!ctrl.signal.aborted) setStatus('error') })
    return () => ctrl.abort()
  }, [open, query, attempt])

  useEffect(() => {
    if (!open) return
    const onDown = (e) => { if (!rootRef.current?.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  // Every typed word must appear, in any order: "combo g1" finds "G1 COMBO".
  const options = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean)
    const found = products.filter((p) => words.every((w) => p.name.toLowerCase().includes(w)))
    return words.length ? found : [null, ...found]   // null = "All products"
  }, [products, search])

  useEffect(() => {
    if (open) listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [open, active])

  function openPicker() {
    setSearch('')
    setActive(0)
    // The filter row wraps, so open towards whichever side has room for the panel
    // (384px) — otherwise it can slide under the sidebar or off the screen.
    setAlignLeft(window.innerWidth - buttonRef.current.getBoundingClientRect().left >= 400)
    setOpen(true)
  }

  function pick(product) {
    setOpen(false)
    buttonRef.current?.focus()
    if ((product?._id || '') !== (value?._id || '')) onChange(product ? { _id: product._id, name: product.name } : null)
  }

  function onKeyDown(e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(i + 1, options.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)) }
    else if (e.key === 'Enter') { e.preventDefault(); if (status === 'ready' && active < options.length) pick(options[active]) }
    else if (e.key === 'Escape') { e.preventDefault(); setOpen(false); buttonRef.current?.focus() }
    else if (e.key === 'Tab') setOpen(false)
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => (open ? setOpen(false) : openPicker())}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={value ? value.name : 'Product'}
        className={`flex items-center justify-between gap-2 border rounded-lg px-3 py-1.5 text-sm w-48 focus:outline-none focus:ring-2 focus:ring-blue-500 ${
          value ? 'border-blue-500 bg-blue-50 text-blue-700' : 'border-gray-300'
        }`}
      >
        <span className="truncate">{value ? value.name : 'All Products'}</span>
        <span aria-hidden="true" className="text-xs">▾</span>
      </button>

      {open && (
        <div className={`absolute ${alignLeft ? 'left-0' : 'right-0'} z-30 mt-1 w-96 max-w-[90vw] bg-white border border-gray-200 rounded-lg shadow-lg`}>
          <div className="p-2 border-b border-gray-100">
            <input
              ref={inputRef}
              autoFocus
              type="text"
              role="combobox"
              aria-expanded="true"
              aria-controls="product-filter-list"
              aria-activedescendant={status === 'ready' && options.length ? `product-filter-${active}` : undefined}
              aria-label="Search products"
              placeholder="Search products"
              value={search}
              onChange={(e) => { setSearch(e.target.value); setActive(0) }}
              onKeyDown={onKeyDown}
              className="w-full border border-gray-300 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          {status === 'loading' && <p className="px-3 py-4 text-sm text-gray-500">Loading products…</p>}
          {status === 'error' && (
            <p className="px-3 py-4 text-sm text-red-600">
              Could not load products.{' '}
              <button type="button" onClick={() => { setAttempt((n) => n + 1); inputRef.current?.focus() }} className="underline">Try again</button>
            </p>
          )}
          {status === 'ready' && options.length === 0 && (
            <p className="px-3 py-4 text-sm text-gray-500">No product matches “{search.trim()}”</p>
          )}
          {status === 'ready' && options.length > 0 && (
            <ul ref={listRef} id="product-filter-list" role="listbox" aria-label="Products" className="max-h-80 overflow-y-auto py-1">
              {options.map((p, i) => {
                const selected = (p?._id || '') === (value?._id || '')
                // Several products share a name, so show what tells them apart.
                const details = p ? [
                  p.price != null && `₹${p.price.toLocaleString('en-IN')}`,
                  p.isBundle && 'Bundle',
                  p.isCustom && 'Custom',
                  p.isHidden && 'Hidden',
                  p.deleted && 'Deleted',
                ].filter(Boolean).join(' · ') : ''
                return (
                  <li
                    key={p?._id || 'all'}
                    id={`product-filter-${i}`}
                    role="option"
                    aria-selected={selected}
                    data-active={i === active}
                    onMouseMove={() => setActive(i)}
                    onClick={() => pick(p)}
                    className={`flex items-start justify-between gap-3 px-3 py-2 text-sm cursor-pointer ${i === active ? 'bg-gray-100' : ''}`}
                  >
                    <span className="min-w-0">
                      <span className={`block break-words ${selected ? 'font-semibold text-blue-700' : 'text-gray-800'}`}>
                        {p ? p.name : 'All Products'}
                      </span>
                      {details && <span className="block text-xs text-gray-500">{details}</span>}
                    </span>
                    {p && (
                      <span className="shrink-0 text-xs text-gray-500 tabular-nums">
                        {p.orders} {p.orders === 1 ? 'order' : 'orders'}
                      </span>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
