import { useEffect, useState, useCallback, useRef } from 'react'
import api, { API_BASE } from '../services/api'
import StatusBadge from '../components/StatusBadge'
import Pagination from '../components/Pagination'
import ShipmentTracking from '../components/ShipmentTracking'
import ReshipModal from '../components/ReshipModal'
import ProductFilter from '../components/ProductFilter'

const SOURCE_TABS = [
  { key: '', label: 'All' },
  { key: 'website', label: 'Website' },
  { key: 'shopify', label: 'Shopify' },
  { key: 'combo', label: 'Combo' },
  { key: 'custom', label: 'Custom' },
  { key: 'access', label: 'Access' },
  // Orders pushed in from the qb.focasedu.com storefront. Named after the site,
  // not the product, because that store sells several products.
  { key: 'market', label: 'Market' },
  // Orders from the React kit store (kit.focasedu.com) that replaced Shopify.
  { key: 'kitstore', label: 'Kit Store' },
  { key: 'shipto', label: 'Delivery' },
]

const emptyFilters = { orderId: '', name: '', phone: '', dateFrom: '', dateTo: '', fulfillmentStatus: '', awbStatus: '', scheduled: '', paymentPending: '', product: null }

// The page's filters as API query params — one place, so the list, the CSV export
// and the product dropdown's counts can never disagree.
function orderParams(f, src) {
  const params = new URLSearchParams()
  // 'shipto' is a frontend alias — map to hasPhysicalItem filter
  if (src === 'shipto') params.set('hasPhysicalItem', 'true')
  else if (src)         params.set('source', src)
  for (const key of ['orderId', 'name', 'phone', 'dateFrom', 'dateTo', 'fulfillmentStatus', 'awbStatus', 'scheduled', 'paymentPending']) {
    if (f[key]) params.set(key, f[key])
  }
  if (f.product) params.set('productId', f.product._id)
  return params
}

function fmt(date) {
  if (!date) return '—'
  return new Date(date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
}

function fmtAmount(items) {
  const total = (items || []).reduce((s, i) => s + (i.amount || 0), 0)
  return total > 0 ? `₹${total.toLocaleString('en-IN')}` : '—'
}

const rupees = (n) => `₹${(n || 0).toLocaleString('en-IN')}`

// Split a balance into `count` equal whole-rupee parts, the last part taking the
// remainder — mirrors the server's calcEmiAmounts so the preview is exact.
function splitParts(total, count) {
  if (!(count >= 1) || !(total >= 1)) return []
  const base = Math.floor(total / count)
  const arr  = Array(count).fill(base)
  arr[count - 1] += total - base * count
  return arr
}
const MAX_LATER_PARTS = 5   // 1 paid now + up to 5 later = 6 parts (server limit)

// "21 Jan 2027" — the date `days` after today (instalment due-date preview;
// Accounts counts every part 30 days apart from the date of sale).
function dayAfter(days) {
  return new Date(Date.now() + days * 86_400_000).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
}

// Mirrors the server rule: total refunds on an order can never exceed what was paid.
function refundableOf(order) {
  const gross    = (order?.items   || []).reduce((s, i) => s + (Number(i.amount) || 0), 0)
  const refunded = (order?.refunds || []).reduce((s, r) => s + (Number(r.amount) || 0), 0)
  return { gross, refunded, refundable: Math.max(0, gross - refunded) }
}

function displayPincode(address = {}) {
  return address.pincode || address.zip || address.postalCode || address.postal_code || ''
}

// A payment-proof image stored privately in R2. Fetches a short-lived signed URL
// by its key, then renders the thumbnail (click to open full size in a new tab).
function ProofImage({ proofKey, name }) {
  const [url, setUrl]   = useState(null)
  const [err, setErr]   = useState(false)

  useEffect(() => {
    let alive = true
    if (!proofKey) { setErr(true); return }
    api.get(`/admin/uploads/view?key=${encodeURIComponent(proofKey)}`)
      .then(({ data }) => { if (alive) setUrl(data.url) })
      .catch(() => { if (alive) setErr(true) })
    return () => { alive = false }
  }, [proofKey])

  if (err) return (
    <div className="aspect-square rounded-lg border border-gray-200 bg-gray-50 flex items-center justify-center text-[11px] text-gray-400">
      Unavailable
    </div>
  )
  if (!url) return <div className="aspect-square rounded-lg border border-gray-200 bg-gray-100 animate-pulse" />

  return (
    <a href={url} target="_blank" rel="noopener noreferrer" title={name || 'Open proof'} className="block">
      <img src={url} alt={name || 'Payment proof'}
        className="w-full aspect-square object-cover rounded-lg border border-gray-200 bg-gray-50 hover:opacity-90 transition-opacity" />
    </a>
  )
}

// Earlier parcels of a reshipped order, newest first. Each stays collapsed until
// opened; open, it is the full tracking view (it keeps syncing until the parcel
// is back with us).
function PreviousParcels({ shipments }) {
  const [open, setOpen] = useState(null)
  const list = [...shipments].reverse()
  return (
    <div className="mt-3 space-y-2">
      <h4 className="text-xs font-semibold text-gray-400 uppercase tracking-wider">Previous parcels ({list.length})</h4>
      {list.map((s) => (
        <div key={s.awb} className="rounded-lg border border-gray-200 bg-white">
          <button type="button" onClick={() => setOpen(open === s.awb ? null : s.awb)} aria-expanded={open === s.awb}
            className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left hover:bg-gray-50">
            <span className="min-w-0">
              <span className="flex items-center gap-2">
                <span className="font-mono text-sm text-gray-800">{s.awb}</span>
                <StatusBadge value={s.trackingStatus || null} />
              </span>
              <span className="block text-xs text-gray-500 mt-0.5 truncate">
                Reshipped {fmt(s.endedAt)}{s.endedBy ? ` by ${s.endedBy}` : ''}{s.endNote ? ` — ${s.endNote}` : ''}
              </span>
            </span>
            <span className="text-xs text-indigo-600 whitespace-nowrap">{open === s.awb ? 'Hide' : 'View'}</span>
          </button>
          {open === s.awb && (
            <div className="border-t border-gray-100 bg-gray-50 px-4 py-4">
              <ShipmentTracking key={s.awb} shipment={s} />
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

// ─── Record the next part of a manual instalment payment ────────────────────
// Amount (prefilled with the planned part, editable) + screenshot(s). A different
// amount re-splits what's left over the remaining parts; the server checks it all.
function RecordPartForm({ emi, onDone, onCancel }) {
  const next = emi.next_part
  const [amount, setAmount] = useState(next ? String(next.amount) : '')
  const [proofs, setProofs] = useState([])   // { id, name, previewUrl, key, status, error }
  const [saving, setSaving] = useState(false)
  const [error, setError]   = useState('')
  const fileRef = useRef(null)
  const uploading = proofs.some((p) => p.status === 'uploading')

  const amt     = Math.round(Number(amount)) || 0
  const left    = emi.pending - amt
  const isLast  = !!next?.is_last
  const laterN  = Math.max(0, emi.emi_total - emi.emi_paid - 1)   // open parts after this one
  const laterSplit = left > 0 && laterN > 0 && left >= laterN ? splitParts(left, laterN) : []

  async function handleFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) => f.type.startsWith('image/'))
    if (!files.length) return
    setError('')
    const big = files.find((f) => f.size > 10 * 1024 * 1024)
    if (big) { setError(`${big.name}: image must be under 10MB`); return }
    const entries = files.map((f) => ({
      id: (crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`),
      name: f.name, previewUrl: URL.createObjectURL(f), key: null, status: 'uploading', error: '',
    }))
    setProofs((prev) => [...prev, ...entries])
    try {
      const { data } = await api.post('/admin/uploads/presign', {
        prefix: 'payment-proofs',
        files: files.map((f) => ({ name: f.name, contentType: f.type, size: f.size })),
      })
      await Promise.all((data.uploads || []).map(async (u, i) => {
        const entry = entries[i]
        try {
          const put = await fetch(u.uploadUrl, { method: 'PUT', body: files[i], headers: { 'Content-Type': files[i].type } })
          if (!put.ok) throw new Error('upload failed')
          setProofs((prev) => prev.map((p) => (p.id === entry.id ? { ...p, key: u.key, status: 'done' } : p)))
        } catch {
          setProofs((prev) => prev.map((p) => (p.id === entry.id ? { ...p, status: 'error', error: 'Upload failed' } : p)))
        }
      }))
    } catch (err) {
      const msg = err.response?.data?.error || 'Upload failed'
      const ids = new Set(entries.map((e) => e.id))
      setProofs((prev) => prev.map((p) => (ids.has(p.id) ? { ...p, status: 'error', error: msg } : p)))
    }
  }

  function removeProof(id) {
    setProofs((prev) => {
      const t = prev.find((p) => p.id === id)
      if (t?.previewUrl) URL.revokeObjectURL(t.previewUrl)
      return prev.filter((p) => p.id !== id)
    })
  }

  async function submit() {
    setError('')
    if (!Number.isInteger(Number(amount)) || amt < 1) return setError('Enter the amount received (whole rupees)')
    if (amt > emi.pending) return setError(`Only ${rupees(emi.pending)} is left to pay`)
    if (isLast && amt !== emi.pending) return setError(`This is the last part — it must be the full balance ${rupees(emi.pending)}`)
    if (left > 0 && left < laterN) return setError(`${rupees(left)} left can't be split into ${laterN} more parts`)
    if (uploading) return setError('Please wait for images to finish uploading')
    const done = proofs.filter((p) => p.status === 'done' && p.key)
    if (!done.length) return setError('Upload at least one payment proof image')
    setSaving(true)
    try {
      await api.post(`/payment/${emi.payment_id}/manual-instalment`, {
        amount: amt,
        part:   next?.emi_index,
        paymentProofs: done.map((p) => ({ key: p.key, name: p.name })),
      })
      proofs.forEach((p) => p.previewUrl && URL.revokeObjectURL(p.previewUrl))
      onDone()
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to record the payment')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50/60 p-4 space-y-3">
      <h3 className="text-sm font-semibold text-emerald-800">
        Record payment — part {next?.emi_index ?? emi.emi_paid + 1} of {emi.emi_total}
      </h3>
      <div>
        <label className="block text-xs font-medium text-gray-600 mb-1">Amount received (₹) <span className="text-red-500">*</span></label>
        <input type="number" min="1" step="1" value={amount} onChange={(e) => setAmount(e.target.value)}
          className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white" />
        <div className="text-[11px] text-gray-500 mt-1 space-y-0.5">
          {next && <p>Planned for this part: {rupees(next.amount)} · Balance: {rupees(emi.pending)}</p>}
          {amt >= 1 && amt <= emi.pending && (
            left === 0
              ? <p className="text-emerald-700 font-medium">This clears the balance — the order becomes fully paid.</p>
              : laterSplit.length > 0 && <p>Left after this: {rupees(left)} → {laterSplit.map(rupees).join(' + ')}</p>
          )}
        </div>
      </div>

      <div>
        <label className="block text-xs font-medium text-gray-600 mb-1">Payment Proof <span className="text-red-500">*</span></label>
        <input ref={fileRef} type="file" accept="image/*" multiple className="hidden"
          onChange={(e) => { handleFiles(e.target.files); e.target.value = '' }} />
        {proofs.length > 0 && (
          <div className="grid grid-cols-4 gap-2 mb-2">
            {proofs.map((p) => (
              <div key={p.id} className="relative aspect-square rounded-lg overflow-hidden border border-gray-200">
                <img src={p.previewUrl} alt={p.name} className="w-full h-full object-cover" />
                {p.status === 'uploading' && <div className="absolute inset-0 bg-black/40 flex items-center justify-center text-[10px] text-white">Uploading…</div>}
                {p.status === 'error' && <div className="absolute inset-0 bg-red-600/60 flex items-center justify-center text-[10px] text-white px-1 text-center">{p.error || 'Failed'}</div>}
                {p.status === 'done' && <span className="absolute bottom-1 right-1 bg-green-500 text-white rounded-full w-4 h-4 flex items-center justify-center text-[10px]">✓</span>}
                <button type="button" onClick={() => removeProof(p.id)} aria-label="Remove"
                  className="absolute top-1 right-1 bg-black/60 hover:bg-black/80 text-white rounded-full w-5 h-5 flex items-center justify-center text-xs leading-none">×</button>
              </div>
            ))}
          </div>
        )}
        <button type="button" onClick={() => fileRef.current?.click()}
          className="w-full border-2 border-dashed border-gray-300 rounded-lg py-2.5 text-sm text-gray-500 hover:border-emerald-400 hover:text-emerald-700 bg-white">
          + Add screenshot(s)
        </button>
      </div>

      {error && <p className="text-xs text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={onCancel} className="flex-1 py-2 rounded-lg border border-gray-300 text-gray-600 text-sm hover:bg-white">Cancel</button>
        <button type="button" onClick={submit} disabled={saving || uploading}
          className="flex-1 py-2 rounded-lg bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700 disabled:opacity-50">
          {saving ? 'Saving…' : uploading ? 'Uploading…' : 'Save payment'}
        </button>
      </div>
    </div>
  )
}

// ─── Order Detail Drawer ─────────────────────────────────────────────────────

function OrderDrawer({ orderId, onClose, onChanged }) {
  const [order, setOrder]   = useState(null)
  const [showPart, setShowPart] = useState(false)   // "Record payment" form open
  const [partDone, setPartDone] = useState('')      // confirmation after saving a part
  const [loading, setLoading] = useState(true)
  const [notes, setNotes]   = useState('')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved]   = useState(false)

  const [showRefund, setShowRefund]     = useState(false)
  const [refundAmt, setRefundAmt]       = useState('')
  const [refundNotes, setRefundNotes]   = useState('')
  // The proof screenshot: { name, previewUrl, key, status: 'uploading'|'done'|'error', error }
  const [refundProof, setRefundProof]   = useState(null)
  const refundFileRef = useRef(null)
  const [refundSaving, setRefundSaving] = useState(false)
  const [refundError, setRefundError]   = useState('')

  const [showReship, setShowReship] = useState(null)   // { oldStillActive } while the form is open
  const [reshipDone, setReshipDone] = useState(null)   // { awb, previousAwb } after a reship

  useEffect(() => {
    if (!orderId) return
    setLoading(true)
    api.get(`/admin/purchases/${orderId}`)
      .then(({ data }) => {
        setOrder(data.purchase)
        setNotes(data.purchase.notes || '')
      })
      .catch(console.error)
      .finally(() => setLoading(false))
  }, [orderId])

  async function afterPart() {
    setShowPart(false)
    try {
      const { data } = await api.get(`/admin/purchases/${orderId}`)
      setOrder(data.purchase)
      const e = data.purchase.emi
      setPartDone(e && e.pending > 0
        ? `Payment saved — ${rupees(e.paid)} paid, ${rupees(e.pending)} still due.`
        : 'Payment saved — the order is now fully paid.')
    } catch (err) {
      console.error(err)
    }
    onChanged?.()   // refresh the list's paid / due amounts
  }

  async function afterReship(result) {
    setShowReship(null)
    setReshipDone(result)
    try {
      const { data } = await api.get(`/admin/purchases/${orderId}`)
      setOrder(data.purchase)
    } catch (err) {
      console.error(err)
    }
  }

  async function saveNotes() {
    setSaving(true)
    try {
      await api.patch(`/admin/purchases/${orderId}/notes`, { notes })
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
    } catch (err) {
      console.error(err)
    } finally {
      setSaving(false)
    }
  }

  // Upload the chosen screenshot straight to R2 (presigned PUT, same path as
  // manual-payment proofs) under refund-proofs/. The refund then records the
  // object key; the server checks the object exists and is an image.
  async function handleRefundFile(file) {
    if (!file) return
    setRefundError('')
    if (!file.type.startsWith('image/')) { setRefundError('Only image files (JPG/PNG/WEBP) are allowed'); return }
    if (file.size > 10 * 1024 * 1024)    { setRefundError('Image must be under 10MB'); return }
    if (refundProof?.previewUrl) URL.revokeObjectURL(refundProof.previewUrl)
    const entry = { name: file.name, previewUrl: URL.createObjectURL(file), key: null, status: 'uploading', error: '' }
    setRefundProof(entry)
    // Only touch state if this is still the file being shown (the admin may
    // have picked another one while this upload was in flight).
    const patch = (fields) => setRefundProof((p) => (p?.previewUrl === entry.previewUrl ? { ...p, ...fields } : p))
    try {
      const { data } = await api.post('/admin/uploads/presign', {
        prefix: 'refund-proofs',
        files: [{ name: file.name, contentType: file.type, size: file.size }],
      })
      const u = data.uploads?.[0]
      if (!u?.uploadUrl) throw new Error('presign failed')
      const put = await fetch(u.uploadUrl, { method: 'PUT', body: file, headers: { 'Content-Type': file.type } })
      if (!put.ok) throw new Error('upload failed')
      patch({ key: u.key, status: 'done' })
    } catch (err) {
      patch({ status: 'error', error: err.response?.data?.error || 'Upload failed — try again' })
    }
  }

  function clearRefundProof() {
    if (refundProof?.previewUrl) URL.revokeObjectURL(refundProof.previewUrl)
    setRefundProof(null)
    if (refundFileRef.current) refundFileRef.current.value = ''
  }

  function resetRefundForm() {
    clearRefundProof()
    setShowRefund(false)
    setRefundAmt(''); setRefundNotes(''); setRefundError('')
  }

  async function submitRefund() {
    setRefundError('')
    if (!refundAmt || Number(refundAmt) <= 0) { setRefundError('Amount is required'); return }
    const { refundable } = refundableOf(order)
    if (Number(refundAmt) > refundable) { setRefundError(`Only ${rupees(refundable)} can still be refunded on this order`); return }
    if (!refundNotes.trim())  { setRefundError('Notes is required'); return }
    if (refundProof?.status === 'uploading') { setRefundError('Please wait for the proof image to finish uploading'); return }
    if (refundProof?.status !== 'done' || !refundProof.key) { setRefundError('Upload a proof image of the refund'); return }
    setRefundSaving(true)
    try {
      await api.post(`/admin/purchases/${orderId}/refund`, {
        amount:    Number(refundAmt),
        notes:     refundNotes.trim(),
        proofKey:  refundProof.key,
        proofName: refundProof.name,
      })
      // Refresh to show new refund record
      const { data } = await api.get(`/admin/purchases/${orderId}`)
      setOrder(data.purchase)
      resetRefundForm()
    } catch (err) {
      setRefundError(err.response?.data?.error || 'Failed to submit refund')
    } finally {
      setRefundSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex">
      {/* Backdrop */}
      <div className="flex-1 bg-black/40" onClick={onClose} />

      {/* Panel */}
      <div className="w-full max-w-xl bg-white shadow-2xl flex flex-col h-screen">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200 sticky top-0 bg-white z-10">
          <h2 className="font-semibold text-gray-900 text-base">Order Details</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700 text-xl leading-none">&times;</button>
        </div>

        {loading ? (
          <div className="flex-1 flex items-center justify-center text-gray-400 text-sm">Loading...</div>
        ) : !order ? (
          <div className="flex-1 flex items-center justify-center text-red-400 text-sm">Failed to load order</div>
        ) : (
          <div className="flex-1 overflow-y-auto p-6 space-y-6">
            {/* Order ID + Source */}
            <div className="flex items-center gap-3 flex-wrap">
              <span className="font-mono text-xs bg-gray-100 px-2 py-1 rounded text-gray-700">{order.orderId || order._id}</span>
              <StatusBadge value={order.source} />
              <StatusBadge value={order.status} />
              <StatusBadge value={order.fulfillmentStatus} />
              {typeof order.scheduled === 'boolean' && (
                <span className={`text-xs font-medium px-2 py-1 rounded ${order.scheduled ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}`}>
                  {order.scheduled ? '✓ Class Scheduled' : 'Class Not Scheduled'}
                </span>
              )}
            </div>

            {/* Customer */}
            <section>
              <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">Customer</h3>
              <div className="bg-gray-50 rounded-lg px-4 py-3 space-y-1 text-sm">
                <p className="font-medium text-gray-800">{order.customerName || order.userId?.name || '—'}</p>
                <p className="text-gray-500">{order.customerPhone || order.userId?.phoneNumber || '—'}</p>
                {order.userId?.email && <p className="text-gray-500">{order.userId.email}</p>}
              </div>
            </section>

            {/* Delivery Address */}
            {order.address?.line1 && (
              <section>
                <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">Delivery Address</h3>
                <div className="bg-gray-50 rounded-lg px-4 py-3 text-sm text-gray-700 space-y-0.5">
                  <p>{order.address.line1}</p>
                  {order.address.line2 && <p>{order.address.line2}</p>}
                  <p>{[order.address.city, order.address.state, displayPincode(order.address)].filter(Boolean).join(', ')}</p>
                  {order.address.country && <p>{order.address.country}</p>}
                </div>
              </section>
            )}

            {/* Items */}
            <section>
              <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">Items ({order.items?.length || 0})</h3>
              <div className="border border-gray-200 rounded-lg divide-y divide-gray-100 overflow-hidden">
                {(order.items || []).map((item, i) => (
                  <div key={i} className="flex items-center gap-3 px-4 py-3">
                    {item.productId?.imageUrl && (
                      <img src={item.productId.imageUrl} alt={item.name} className="w-10 h-10 rounded object-cover flex-shrink-0" />
                    )}
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-gray-800 truncate">{item.name || item.productId?.name || '—'}</p>
                      {(item.category || item.subCategory || item.level) && (
                        <p className="text-xs text-gray-400">
                          {[item.category, item.subCategory, item.level].filter(Boolean).join(' · ')}
                        </p>
                      )}
                    </div>
                    <span className="text-sm font-semibold text-gray-700 whitespace-nowrap">
                      {item.amount ? `₹${item.amount.toLocaleString('en-IN')}` : '—'}
                    </span>
                  </div>
                ))}
                {order.discount && (
                  <>
                    <div className="flex justify-between px-4 py-2 bg-gray-50">
                      <span className="text-xs font-semibold text-gray-500">Price before discount</span>
                      <span className="text-sm text-gray-500 line-through">{rupees(order.discount.original)}</span>
                    </div>
                    <div className="flex justify-between px-4 py-2 bg-gray-50">
                      <span className="text-xs font-semibold text-emerald-700">Discount</span>
                      <span className="text-sm font-semibold text-emerald-700">−{rupees(order.discount.amount)}</span>
                    </div>
                  </>
                )}
                <div className="flex justify-between px-4 py-2 bg-gray-50">
                  <span className="text-xs font-semibold text-gray-500">Total</span>
                  <span className="text-sm font-bold text-gray-800">{fmtAmount(order.items)}</span>
                </div>
                {order.emi && (
                  <>
                    <div className="flex justify-between px-4 py-2 bg-gray-50">
                      <span className="text-xs font-semibold text-gray-500">Paid (EMI {order.emi.emi_paid}/{order.emi.emi_total})</span>
                      <span className="text-sm font-bold text-emerald-700">{rupees(order.emi.paid)}</span>
                    </div>
                    <div className="flex justify-between px-4 py-2 bg-gray-50">
                      <span className="text-xs font-semibold text-gray-500">Pending</span>
                      <span className={`text-sm font-bold ${order.emi.pending > 0 ? 'text-red-600' : 'text-gray-800'}`}>{rupees(order.emi.pending)}</span>
                    </div>
                  </>
                )}
              </div>
              {partDone && <p className="mt-2 text-xs font-medium text-emerald-700">{partDone}</p>}
              {/* Manual payment in instalments: record the next part by hand */}
              {order.emi?.manual && order.emi.pending > 0 && !order.refunds?.length && (
                showPart ? (
                  <RecordPartForm emi={order.emi} onDone={afterPart} onCancel={() => setShowPart(false)} />
                ) : (
                  <button type="button" onClick={() => { setShowPart(true); setPartDone('') }}
                    className="mt-3 w-full py-2 rounded-lg border border-emerald-500 text-emerald-700 text-sm font-medium hover:bg-emerald-50">
                    + Record next payment ({rupees(order.emi.next_part?.amount || order.emi.pending)} planned)
                  </button>
                )
              )}
            </section>

            {/* Payment Proof (GPay / offline) */}
            {(order.paymentProofs?.length > 0 || order.paymentProofUrl) && (
              <section>
                <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">
                  Payment Proof{order.paymentProofs?.length > 1 ? ` (${order.paymentProofs.length})` : ''}
                </h3>
                {order.paymentProofs?.length > 0 ? (
                  <div className="grid grid-cols-2 gap-2">
                    {order.paymentProofs.map((p, i) => (
                      <div key={p.key || i}>
                        <ProofImage proofKey={p.key} name={p.name} />
                        {p.emi_index != null && <p className="text-[11px] text-gray-500 mt-0.5">Part {p.emi_index}</p>}
                      </div>
                    ))}
                  </div>
                ) : (
                  // Legacy single-URL proof (older manual orders)
                  <>
                    <a href={order.paymentProofUrl} target="_blank" rel="noopener noreferrer" className="block">
                      <img
                        src={order.paymentProofUrl}
                        alt="Payment proof"
                        className="w-full max-h-72 object-contain rounded-lg border border-gray-200 bg-gray-50"
                        onError={(e) => { e.currentTarget.style.display = 'none' }}
                      />
                    </a>
                    <a href={order.paymentProofUrl} target="_blank" rel="noopener noreferrer"
                      className="inline-block mt-2 text-xs text-blue-600 hover:underline break-all">
                      Open proof ↗
                    </a>
                  </>
                )}
              </section>
            )}

            {/* Shipment */}
            {order.shipment?.awb && (
              <section>
                <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">Shipment</h3>
                {reshipDone && (
                  <div className="mb-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
                    New parcel booked — AWB <span className="font-mono font-semibold">{reshipDone.awb}</span>.
                    The returned parcel is kept below under “Previous parcels”.
                  </div>
                )}
                <div className="bg-gray-50 rounded-lg px-4 py-4">
                  <ShipmentTracking
                    key={order.shipment.awb}
                    shipment={order.shipment}
                    destination={order.address?.city ? { city: order.address.city, pincode: displayPincode(order.address) } : undefined}
                    renderActions={(m) => m.canReship && (
                      <div className="flex items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-white px-4 py-3">
                        <p className="text-xs text-gray-600">
                          {m.state === 'notpicked'
                            ? 'Delhivery never picked this parcel up. Send a new one — make sure this booking is cancelled in Delhivery One.'
                            : m.oldStillActive
                              ? 'Delivery failed. You can send a new parcel — cancel this one in Delhivery One first.'
                              : 'This parcel won’t reach the student. You can send a new one now — no need to wait for the return.'}
                        </p>
                        <button type="button" onClick={() => setShowReship({ oldStillActive: m.oldStillActive })}
                          className="whitespace-nowrap rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700">
                          Send a new parcel
                        </button>
                      </div>
                    )}
                  />
                </div>
                {order.previousShipments?.length > 0 && (
                  <PreviousParcels shipments={order.previousShipments} />
                )}
              </section>
            )}
            {showReship && (
              <ReshipModal order={order} oldStillActive={showReship.oldStillActive} onClose={() => setShowReship(null)} onDone={afterReship} />
            )}

            {/* Dates */}
            <section>
              <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">Timeline</h3>
              <div className="bg-gray-50 rounded-lg px-4 py-3 text-sm space-y-1">
                <div className="flex justify-between">
                  <span className="text-gray-500">Ordered</span>
                  <span className="text-gray-700">{fmt(order.createdAt)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-500">Updated</span>
                  <span className="text-gray-700">{fmt(order.updatedAt)}</span>
                </div>
              </div>
            </section>

            {/* Notes + Initiate Refund */}
            <section>
              <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">Admin Notes</h3>
              <textarea
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Add internal notes about this order..."
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
              />
              <div className="mt-2 flex items-center gap-2">
                <button
                  onClick={saveNotes}
                  disabled={saving}
                  className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium rounded-lg disabled:opacity-50 transition-colors"
                >
                  {saving ? 'Saving…' : saved ? '✓ Saved' : 'Save Notes'}
                </button>
                {!showRefund && refundableOf(order).refundable > 0 && (
                  <button
                    onClick={() => setShowRefund(true)}
                    className="px-4 py-1.5 rounded-lg border border-red-300 text-red-600 text-sm font-medium hover:bg-red-50 transition-colors"
                  >
                    Initiate Refund
                  </button>
                )}
                {!showRefund && refundableOf(order).gross > 0 && refundableOf(order).refundable === 0 && (
                  <span className="text-xs text-gray-400">Fully refunded</span>
                )}
              </div>

              {showRefund && (
                <div className="mt-3 rounded-lg border border-red-200 bg-red-50/40 px-4 py-4 space-y-3">
                  <h3 className="text-sm font-semibold text-red-700">Initiate Refund</h3>

                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">
                      Amount (₹) <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="number" min="1" max={refundableOf(order).refundable}
                      value={refundAmt}
                      onChange={(e) => setRefundAmt(e.target.value)}
                      placeholder="e.g. 500"
                      className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-red-400"
                    />
                    <p className="text-xs text-gray-500 mt-1">
                      Refundable: {rupees(refundableOf(order).refundable)} of {rupees(refundableOf(order).gross)} paid
                      {refundableOf(order).refunded > 0 && ` (${rupees(refundableOf(order).refunded)} already refunded)`}
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">
                      Notes <span className="text-red-500">*</span>
                    </label>
                    <textarea
                      rows={3}
                      value={refundNotes}
                      onChange={(e) => setRefundNotes(e.target.value)}
                      placeholder="Reason for refund…"
                      className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-red-400 resize-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">
                      Proof Image <span className="text-red-500">*</span>
                    </label>
                    <input
                      ref={refundFileRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; handleRefundFile(f) }}
                    />
                    {refundProof ? (
                      <div className="flex items-center gap-3 rounded-lg border border-gray-200 bg-white px-3 py-2">
                        <div className="relative w-14 h-14 rounded-md overflow-hidden border border-gray-200 bg-gray-50 flex-shrink-0">
                          <img src={refundProof.previewUrl} alt={refundProof.name} className="w-full h-full object-cover" />
                          {refundProof.status === 'uploading' && (
                            <div className="absolute inset-0 bg-black/40 flex items-center justify-center">
                              <span className="text-[10px] text-white">Uploading…</span>
                            </div>
                          )}
                          {refundProof.status === 'done' && (
                            <span className="absolute bottom-0.5 right-0.5 bg-green-500 text-white rounded-full w-4 h-4 flex items-center justify-center text-[10px]">✓</span>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-xs text-gray-700 truncate">{refundProof.name}</p>
                          <p className={`text-[11px] ${refundProof.status === 'error' ? 'text-red-600' : 'text-gray-400'}`}>
                            {refundProof.status === 'uploading' ? 'Uploading…' : refundProof.status === 'error' ? refundProof.error : 'Uploaded'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => { clearRefundProof(); if (refundProof.status === 'error') refundFileRef.current?.click() }}
                          disabled={refundProof.status === 'uploading' || refundSaving}
                          className="text-xs text-gray-500 hover:text-red-600 disabled:opacity-40 flex-shrink-0"
                        >
                          {refundProof.status === 'error' ? 'Choose another' : 'Remove'}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => refundFileRef.current?.click()}
                        className="w-full border-2 border-dashed border-gray-300 rounded-lg py-3 text-sm text-gray-500 hover:border-red-400 hover:text-red-600 transition-colors"
                      >
                        + Upload proof image
                      </button>
                    )}
                    <p className="text-[11px] text-gray-400 mt-1">Screenshot of the refund transfer. JPG/PNG/WEBP, up to 10MB.</p>
                  </div>

                  {refundError && <p className="text-xs text-red-600">{refundError}</p>}

                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      onClick={resetRefundForm}
                      className="flex-1 py-2 rounded-lg border border-gray-300 text-gray-600 text-sm hover:bg-gray-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={submitRefund}
                      disabled={refundSaving}
                      className="flex-1 py-2 rounded-lg bg-red-600 text-white text-sm font-medium hover:bg-red-700 disabled:opacity-50"
                    >
                      {refundSaving ? 'Submitting…' : 'Submit Refund'}
                    </button>
                  </div>
                </div>
              )}
            </section>

            {/* Past refunds */}
            {order.refunds?.length > 0 && (
              <section>
                <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">Refund History</h3>
                <div className="space-y-2">
                  {order.refunds.map((r, i) => (
                    <div key={i} className="bg-red-50 border border-red-100 rounded-lg px-4 py-3 text-sm space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-red-700">−₹{r.amount?.toLocaleString('en-IN')}</span>
                        <span className="text-xs text-gray-400">
                          {r.initiatedAt ? new Date(r.initiatedAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : ''}
                        </span>
                      </div>
                      {r.notes && <p className="text-gray-600 text-xs">{r.notes}</p>}
                      {r.proof?.key ? (
                        // Uploaded to R2 — private object, thumbnail via signed URL
                        <div className="w-20 pt-1">
                          <ProofImage proofKey={r.proof.key} name={r.proof.name || 'Refund proof'} />
                        </div>
                      ) : r.imageUrl ? (
                        // Legacy refunds recorded before uploads existed
                        <a href={r.imageUrl} target="_blank" rel="noopener noreferrer"
                          className="text-xs text-blue-600 hover:underline break-all">
                          View Proof
                        </a>
                      ) : null}
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

// ─── Notes inline cell ───────────────────────────────────────────────────────

function NotesCell({ orderId, initial }) {
  const [notes, setNotes] = useState(initial || '')
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const inputRef = useRef(null)

  useEffect(() => {
    if (editing) inputRef.current?.focus()
  }, [editing])

  async function save() {
    setSaving(true)
    try {
      await api.patch(`/admin/purchases/${orderId}/notes`, { notes })
    } catch (err) {
      console.error(err)
    } finally {
      setSaving(false)
      setEditing(false)
    }
  }

  if (editing) {
    return (
      <div className="flex gap-1 items-center" onClick={(e) => e.stopPropagation()}>
        <input
          ref={inputRef}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setEditing(false) }}
          className="border border-blue-400 rounded px-2 py-0.5 text-xs w-36 focus:outline-none"
        />
        <button onClick={save} disabled={saving} className="text-blue-600 text-xs font-medium">
          {saving ? '…' : '✓'}
        </button>
        <button onClick={() => setEditing(false)} className="text-gray-400 text-xs">✕</button>
      </div>
    )
  }

  return (
    <div
      onClick={(e) => { e.stopPropagation(); setEditing(true) }}
      title="Click to edit"
      className="cursor-pointer text-xs text-gray-600 hover:text-blue-600 max-w-[140px] truncate"
    >
      {notes || <span className="text-gray-300 italic">Add note</span>}
    </div>
  )
}

// ─── Record GPay Payment Modal ───────────────────────────────────────────────
// Records an offline GPay payment for one or more existing products, with an
// optional ₹ discount. The backend runs the same flow as a fully-paid custom
// order (purchase, grants, inventory, WATI msg).

function GpayPaymentModal({ onClose, onSuccess }) {
  const [products, setProducts] = useState([])
  const [search,   setSearch]   = useState('')
  const [showList, setShowList] = useState(false)
  const [form, setForm] = useState({
    name: '', phone: '', notes: '',
    hasDelivery: false, line1: '', line2: '', city: '', state: '', pincode: '',
  })
  const [items, setItems] = useState([])   // { product_id, name, price }
  const [showDiscount, setShowDiscount] = useState(false)
  const [discountAmt,  setDiscountAmt]  = useState('')
  const [proofs, setProofs] = useState([])  // { id, name, previewUrl, key, status, error }
  const fileRef = useRef(null)
  const uploading = proofs.some((p) => p.status === 'uploading')
  const [saving, setSaving] = useState(false)
  const [error,  setError]  = useState('')
  // 'full' = paid in full; 'parts' = paid in instalments (part now, rest later)
  const [payMode,    setPayMode]    = useState('full')
  const [paidNow,    setPaidNow]    = useState('')
  const [laterParts, setLaterParts] = useState(1)

  useEffect(() => {
    api.get('/admin/products?limit=1000')
      .then(({ data }) => setProducts(data.products || []))
      .catch(() => setProducts([]))
  }, [])

  function set(key, value) { setForm((f) => ({ ...f, [key]: value })) }

  // Upload selected images straight to R2 via presigned URLs, tracking each one's status.
  async function handleFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) => f.type.startsWith('image/'))
    if (!files.length) return
    setError('')
    const entries = files.map((f) => ({
      id: (crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`),
      name: f.name, previewUrl: URL.createObjectURL(f), key: null, status: 'uploading', error: '',
    }))
    setProofs((prev) => [...prev, ...entries])
    try {
      const { data } = await api.post('/admin/uploads/presign', {
        prefix: 'payment-proofs',
        files: files.map((f) => ({ name: f.name, contentType: f.type, size: f.size })),
      })
      const uploads = data.uploads || []
      await Promise.all(uploads.map(async (u, i) => {
        const entry = entries[i]
        try {
          const put = await fetch(u.uploadUrl, { method: 'PUT', body: files[i], headers: { 'Content-Type': files[i].type } })
          if (!put.ok) throw new Error('upload failed')
          setProofs((prev) => prev.map((p) => (p.id === entry.id ? { ...p, key: u.key, status: 'done' } : p)))
        } catch {
          setProofs((prev) => prev.map((p) => (p.id === entry.id ? { ...p, status: 'error', error: 'Upload failed' } : p)))
        }
      }))
    } catch (err) {
      const msg = err.response?.data?.error || 'Upload failed'
      const ids = new Set(entries.map((e) => e.id))
      setProofs((prev) => prev.map((p) => (ids.has(p.id) ? { ...p, status: 'error', error: msg } : p)))
    }
  }

  function removeProof(id) {
    setProofs((prev) => {
      const t = prev.find((p) => p.id === id)
      if (t?.previewUrl) URL.revokeObjectURL(t.previewUrl)
      return prev.filter((p) => p.id !== id)
    })
  }

  // Add a product (price prefilled from the catalogue, editable), or remove it if already picked.
  function toggleProduct(prod) {
    setItems((prev) => prev.some((i) => i.product_id === prod._id)
      ? prev.filter((i) => i.product_id !== prod._id)
      : [...prev, { product_id: prod._id, name: prod.name, price: prod.price != null ? String(prod.price) : '' }])
  }
  function setItemPrice(id, value) {
    setItems((prev) => prev.map((i) => (i.product_id === id ? { ...i, price: value } : i)))
  }
  function removeItem(id) {
    setItems((prev) => prev.filter((i) => i.product_id !== id))
  }

  const subtotal = items.reduce((s, i) => s + (Math.round(Number(i.price)) || 0), 0)
  const discAmt  = showDiscount ? Math.max(0, Math.round(Number(discountAmt) || 0)) : 0
  const total    = subtotal - discAmt
  const inParts  = payMode === 'parts'
  const nowAmt   = Math.round(Number(paidNow)) || 0
  const balance  = total - nowAmt
  const laterSplit = inParts && nowAmt >= 1 && balance >= laterParts ? splitParts(balance, laterParts) : []

  async function submit() {
    setError('')
    if (!form.name.trim())  return setError('Customer name is required')
    if (!form.phone.trim()) return setError('Phone number is required')
    if (!items.length)      return setError('Please select at least one product')
    if (items.some((i) => !(Number(i.price) >= 1))) return setError('Enter a valid price for every product')
    if (discAmt >= subtotal) return setError('Discount must be less than the total')
    if (inParts) {
      if (!Number.isInteger(Number(paidNow)) || nowAmt < 1) return setError('Enter the amount paid now (whole rupees)')
      if (nowAmt >= total) return setError(`Amount paid now must be less than the total ${rupees(total)} — or choose "Full payment"`)
      if (balance < laterParts) return setError(`${rupees(balance)} can't be split into ${laterParts} parts`)
    }
    if (uploading) return setError('Please wait for images to finish uploading')
    const doneProofs = proofs.filter((p) => p.status === 'done' && p.key)
    if (!doneProofs.length) return setError('Upload at least one payment proof image')
    if (form.hasDelivery) {
      if (!form.line1.trim())   return setError('Address Line 1 is required for delivery')
      if (!form.city.trim())    return setError('City is required for delivery')
      if (!form.state.trim())   return setError('State is required for delivery')
      if (!form.pincode.trim()) return setError('Pincode is required for delivery')
    }
    setSaving(true)
    try {
      await api.post('/payment/manual', {
        name:          form.name.trim(),
        phone:         form.phone.trim(),
        items:           items.map((i) => ({ product_id: i.product_id, price: Math.round(Number(i.price)) })),
        discount_amount: discAmt > 0 ? discAmt : undefined,
        instalment_plan: inParts ? { paid_now: nowAmt, remaining_parts: laterParts } : undefined,
        paymentProofs: doneProofs.map((p) => ({ key: p.key, name: p.name })),
        notes:         form.notes.trim() || undefined,
        hasDelivery:   form.hasDelivery,
        address:       form.hasDelivery ? {
          line1:   form.line1.trim(),
          line2:   form.line2.trim() || undefined,
          city:    form.city.trim(),
          state:   form.state.trim(),
          pincode: form.pincode.trim(),
        } : undefined,
      })
      onSuccess()
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to record payment')
    } finally {
      setSaving(false)
    }
  }

  const filtered = search
    ? products.filter((p) => p.name?.toLowerCase().includes(search.toLowerCase()))
    : products
  const inputCls = 'w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500'

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-6 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-1">
          <h3 className="font-semibold text-gray-900">Record Manual Payment</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 text-xl leading-none">&times;</button>
        </div>
        <p className="text-xs text-gray-400 mb-4">For customers who paid directly (GPay, PhonePe, UPI, bank transfer). Recorded as a custom order.</p>

        <div className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Customer Name <span className="text-red-500">*</span></label>
            <input value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Rajesh" className={inputCls} />
          </div>

          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Phone Number <span className="text-red-500">*</span></label>
            <input value={form.phone} onChange={(e) => set('phone', e.target.value)} placeholder="10-digit GPay number" className={inputCls} />
          </div>

          <div className="relative">
            <label className="block text-xs font-medium text-gray-600 mb-1">Products <span className="text-red-500">*</span> <span className="text-gray-400 font-normal">(existing only — pick one or more)</span></label>
            <input
              value={search}
              onChange={(e) => { setSearch(e.target.value); setShowList(true) }}
              onFocus={() => setShowList(true)}
              onBlur={() => setTimeout(() => setShowList(false), 150)}
              placeholder="Search and add products…"
              className={inputCls}
            />
            {showList && (
              <div className="absolute z-10 mt-1 w-full max-h-48 overflow-y-auto bg-white border border-gray-200 rounded-lg shadow-lg">
                {filtered.length === 0 ? (
                  <p className="px-3 py-2 text-xs text-gray-400">No products found</p>
                ) : filtered.map((p) => {
                  const picked = items.some((i) => i.product_id === p._id)
                  return (
                    <button
                      type="button"
                      key={p._id}
                      onMouseDown={(e) => { e.preventDefault(); toggleProduct(p) }}
                      className={`w-full flex items-center gap-2 text-left px-3 py-2 text-sm hover:bg-blue-50 border-b border-gray-50 last:border-0 ${picked ? 'bg-blue-50' : ''}`}
                    >
                      <input type="checkbox" readOnly checked={picked} className="w-4 h-4 rounded accent-blue-600 shrink-0 pointer-events-none" />
                      <span className="flex-1">{p.name}</span>
                      {p.price != null && <span className="text-gray-500 shrink-0">₹{p.price}</span>}
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          {items.length > 0 && (
            <div className="rounded-lg border border-gray-200 bg-gray-50 overflow-hidden">
              {items.map((item) => (
                <div key={item.product_id} className="flex items-center gap-2 px-3 py-2 border-b border-gray-100 last:border-0">
                  <span className="flex-1 text-sm text-gray-800">{item.name}</span>
                  <span className="text-xs text-gray-500">₹</span>
                  <input
                    type="number"
                    min="1"
                    value={item.price}
                    onChange={(e) => setItemPrice(item.product_id, e.target.value)}
                    className="w-24 border border-gray-200 rounded px-2 py-1 text-sm text-right focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                  />
                  <button type="button" onClick={() => removeItem(item.product_id)} className="text-red-400 hover:text-red-600 text-sm px-1" title="Remove">×</button>
                </div>
              ))}

              <div className="border-t border-gray-200 bg-gray-100">
                {discAmt > 0 && (
                  <div className="px-3 py-1.5 flex items-center justify-between text-xs text-gray-500">
                    <span>Subtotal</span>
                    <span>₹{subtotal.toLocaleString('en-IN')}</span>
                  </div>
                )}
                {showDiscount && (
                  <div className="px-3 py-2 flex items-center gap-2 border-t border-dashed border-gray-200">
                    <span className="text-xs text-emerald-700 font-medium flex-1">Discount</span>
                    <span className="text-xs text-gray-500">₹</span>
                    <input
                      type="number"
                      min="0"
                      max={subtotal}
                      value={discountAmt}
                      onChange={(e) => setDiscountAmt(e.target.value)}
                      placeholder="0"
                      className="w-24 border border-emerald-300 rounded px-2 py-1 text-sm text-right focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white"
                      autoFocus
                    />
                  </div>
                )}
                <div className="px-3 py-2 flex items-center justify-between border-t border-gray-200">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-gray-700">{inParts ? 'Order total' : 'Amount paid'}</span>
                    <button
                      type="button"
                      onClick={() => { setShowDiscount((v) => !v); if (showDiscount) setDiscountAmt('') }}
                      className={`text-xs px-2 py-0.5 rounded-full border font-medium transition-colors ${
                        showDiscount
                          ? 'bg-emerald-100 border-emerald-300 text-emerald-700 hover:bg-emerald-200'
                          : 'border-gray-300 text-gray-400 hover:border-emerald-400 hover:text-emerald-600'
                      }`}
                    >
                      {showDiscount ? (discAmt > 0 ? `−₹${discAmt.toLocaleString('en-IN')}` : 'Discount') : '₹ Discount'}
                    </button>
                  </div>
                  <span className={`text-sm font-bold ${total < 1 ? 'text-red-600' : 'text-gray-900'}`}>₹{total.toLocaleString('en-IN')}</span>
                </div>
              </div>
            </div>
          )}

          {items.length > 0 && (
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Payment</label>
              <div className="grid grid-cols-2 gap-2">
                {[['full', 'Full payment'], ['parts', 'Instalments']].map(([val, label]) => (
                  <button key={val} type="button" onClick={() => setPayMode(val)}
                    className={`py-2 rounded-lg border text-sm font-medium transition-colors ${
                      payMode === val ? 'bg-blue-600 border-blue-600 text-white' : 'border-gray-300 text-gray-600 hover:border-blue-400'
                    }`}>
                    {label}
                  </button>
                ))}
              </div>

              {inParts && (
                <div className="mt-2 rounded-lg border border-indigo-200 bg-indigo-50/60 p-3 space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-gray-600 mb-1">Paid now (₹) <span className="text-red-500">*</span></label>
                      <input type="number" min="1" step="1" value={paidNow} onChange={(e) => setPaidNow(e.target.value)}
                        placeholder="e.g. 22500" className={inputCls} />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-gray-600 mb-1">Balance in</label>
                      <select value={laterParts} onChange={(e) => setLaterParts(Number(e.target.value))} className={inputCls}>
                        {Array.from({ length: MAX_LATER_PARTS }, (_, i) => i + 1).map((n) => (
                          <option key={n} value={n}>{n} more part{n > 1 ? 's' : ''}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                  {nowAmt >= 1 && nowAmt < total ? (
                    <div className="text-xs text-gray-600 space-y-0.5">
                      <div className="flex justify-between"><span>Part 1 — paid today</span><span className="font-semibold text-emerald-700">{rupees(nowAmt)}</span></div>
                      {laterSplit.map((a, i) => (
                        <div key={i} className="flex justify-between">
                          <span>Part {i + 2} — due {dayAfter(30 * (i + 1))}</span>
                          <span className="font-semibold text-gray-800">{rupees(a)}</span>
                        </div>
                      ))}
                      <div className="flex justify-between border-t border-indigo-200 pt-1 mt-1">
                        <span className="font-medium">Balance due</span><span className="font-bold text-red-600">{rupees(balance)}</span>
                      </div>
                      <p className="text-[11px] text-gray-500 pt-1">Record each later part from this order's details when the student pays.</p>
                    </div>
                  ) : nowAmt >= total && total > 0 ? (
                    <p className="text-xs text-red-600">Paid now must be less than the total — or choose "Full payment".</p>
                  ) : null}
                </div>
              )}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">
              Payment Proof <span className="text-red-500">*</span>
              <span className="text-gray-400 font-normal"> (upload screenshot(s){inParts ? ' of the amount paid now' : ''})</span>
            </label>

            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => { handleFiles(e.target.files); e.target.value = '' }}
            />

            {/* Thumbnails */}
            {proofs.length > 0 && (
              <div className="grid grid-cols-4 gap-2 mb-2">
                {proofs.map((p) => (
                  <div key={p.id} className="relative aspect-square rounded-lg overflow-hidden border border-gray-200 group">
                    <img src={p.previewUrl} alt={p.name} className="w-full h-full object-cover" />
                    {p.status === 'uploading' && (
                      <div className="absolute inset-0 bg-black/40 flex items-center justify-center">
                        <span className="text-[10px] text-white">Uploading…</span>
                      </div>
                    )}
                    {p.status === 'error' && (
                      <div className="absolute inset-0 bg-red-600/60 flex items-center justify-center">
                        <span className="text-[10px] text-white px-1 text-center">{p.error || 'Failed'}</span>
                      </div>
                    )}
                    {p.status === 'done' && (
                      <span className="absolute bottom-1 right-1 bg-green-500 text-white rounded-full w-4 h-4 flex items-center justify-center text-[10px]">✓</span>
                    )}
                    <button
                      type="button"
                      onClick={() => removeProof(p.id)}
                      className="absolute top-1 right-1 bg-black/60 hover:bg-black/80 text-white rounded-full w-5 h-5 flex items-center justify-center text-xs leading-none"
                      aria-label="Remove"
                    >×</button>
                  </div>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="w-full border-2 border-dashed border-gray-300 rounded-lg py-3 text-sm text-gray-500 hover:border-blue-400 hover:text-blue-600 transition-colors"
            >
              + Add image(s)
            </button>
            <p className="text-[11px] text-gray-400 mt-1">JPG/PNG/WEBP, up to 10MB each. You can add multiple.</p>
          </div>

          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Admin Notes <span className="text-gray-400 font-normal">(optional)</span></label>
            <textarea rows={2} value={form.notes} onChange={(e) => set('notes', e.target.value)} placeholder="Any internal note about this payment…" className={`${inputCls} resize-none`} />
          </div>

          {/* Has Delivery — admin-controlled; reveals address fields when ticked */}
          <label className="flex items-center gap-2 cursor-pointer select-none pt-1">
            <input
              type="checkbox"
              checked={form.hasDelivery}
              onChange={(e) => set('hasDelivery', e.target.checked)}
              className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
            />
            <span className="text-sm font-medium text-gray-700">Has Delivery</span>
            <span className="text-xs text-gray-400">(ship a physical item)</span>
          </label>

          {form.hasDelivery && (
            <div className="space-y-3 rounded-lg border border-gray-200 bg-gray-50/60 p-3">
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Address Line 1 <span className="text-red-500">*</span></label>
                <input value={form.line1} onChange={(e) => set('line1', e.target.value)} placeholder="House no, street" className={inputCls} />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Address Line 2</label>
                <input value={form.line2} onChange={(e) => set('line2', e.target.value)} placeholder="Area, landmark (optional)" className={inputCls} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">City <span className="text-red-500">*</span></label>
                  <input value={form.city} onChange={(e) => set('city', e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">State <span className="text-red-500">*</span></label>
                  <input value={form.state} onChange={(e) => set('state', e.target.value)} className={inputCls} />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Pincode <span className="text-red-500">*</span></label>
                <input value={form.pincode} onChange={(e) => set('pincode', e.target.value)} placeholder="6-digit pincode" className={inputCls} />
              </div>
            </div>
          )}

          {error && <p className="text-xs text-red-600">{error}</p>}

          <div className="flex gap-2 pt-1">
            <button type="button" onClick={onClose} className="flex-1 py-2 rounded-lg border border-gray-300 text-gray-600 text-sm hover:bg-gray-50">
              Cancel
            </button>
            <button type="button" onClick={submit} disabled={saving || uploading} className="flex-1 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-50">
              {saving ? 'Recording…' : uploading ? 'Uploading…' : 'Record Payment'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

// ─── Main Page ────────────────────────────────────────────────────────────────

export default function AllOrders() {
  const [orders, setOrders] = useState([])
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1, total: 0 })
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [filters, setFilters] = useState(emptyFilters)
  const [sourceTab, setSourceTab] = useState('')
  const [limit, setLimit] = useState(20)
  const [selectedId, setSelectedId] = useState(null)
  const [actionLoading, setActionLoading] = useState({})
  const [rateModal, setRateModal] = useState(null)
  const [addressOrder, setAddressOrder] = useState(null)   // custom order getting a manual address
  const [exporting, setExporting] = useState(false)
  const [showGpay, setShowGpay] = useState(false)
  const [selectedIds, setSelectedIds] = useState([])   // bulk-select on Delivery tab
  const [bulkLoading, setBulkLoading] = useState(false)
  const debounceRef = useRef(null)
  const loadSeqRef = useRef(0)   // only the newest request may fill the table

  const load = useCallback(async (page = 1, f = filters, src = sourceTab, lim = limit) => {
    const seq = ++loadSeqRef.current
    setLoading(true)
    setLoadError(false)
    try {
      const params = orderParams(f, src)
      params.set('page', page)
      params.set('limit', lim)
      const { data } = await api.get(`/admin/purchases?${params}`)
      if (seq !== loadSeqRef.current) return   // a newer filter was applied meanwhile
      // The last row of the last page can leave the filter (e.g. its balance was
      // just paid) — step back instead of showing an empty page.
      const { totalPages } = data.pagination
      if (page > totalPages && totalPages > 0) return load(totalPages, f, src, lim)
      setOrders(data.purchases || [])
      setSelectedIds([])   // selection is per page/tab — reset on any reload
      setPagination({
        page: data.pagination.page,
        totalPages: data.pagination.totalPages,
        total: data.pagination.total,
      })
    } catch (err) {
      console.error(err)
      if (seq !== loadSeqRef.current) return
      // Never leave the previous filter's orders on screen under the new filter.
      setOrders([])
      setSelectedIds([])
      setPagination({ page: 1, totalPages: 1, total: 0 })
      setLoadError(true)
    } finally {
      if (seq === loadSeqRef.current) setLoading(false)
    }
  }, [filters, sourceTab, limit])

  useEffect(() => { load(1) }, [load])

  function handleFilterChange(key, value) {
    const f = { ...filters, [key]: value }
    setFilters(f)
    clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => load(1, f, sourceTab, limit), 400)
  }

  function handleTabChange(src) {
    clearTimeout(debounceRef.current)   // a pending search would reload the old tab
    setSourceTab(src)
    // Clear delivery-only filters when leaving the Delivery tab
    const f = src !== 'shipto'
      ? { ...filters, awbStatus: '', fulfillmentStatus: '' }
      : filters
    setFilters(f)
    load(1, f, src, limit)
  }

  function handleClear() {
    clearTimeout(debounceRef.current)
    setFilters(emptyFilters)
    load(1, emptyFilters, sourceTab, limit)
  }

  async function handleSync(id) {
    setActionLoading((p) => ({ ...p, [id]: 'sync' }))
    try {
      await api.post(`/delivery/sync/${id}`)
      await load(pagination.page, filters, sourceTab, limit)
    } catch (err) {
      alert(err.response?.data?.error || 'Sync failed')
    } finally {
      setActionLoading((p) => { const n = { ...p }; delete n[id]; return n })
    }
  }

  // Save a manual delivery address on a custom order, then reload so the Sync/Rate
  // buttons appear (backend sets hasPhysicalItem + manualDelivery + show_sync).
  async function handleSaveAddress(id, address) {
    await api.patch(`/admin/purchases/${id}/address`, address)
    setAddressOrder(null)
    await load(pagination.page, filters, sourceTab, limit)
  }

  // Mark whether the ops team has scheduled the class for this order.
  // Only shown for orders that carry the `scheduled` key (created after the
  // feature shipped) — older orders display "—".
  async function handleToggleScheduled(id, value) {
    setActionLoading((p) => ({ ...p, [id]: 'sched' }))
    try {
      await api.patch(`/admin/purchases/${id}/scheduled`, { scheduled: value })
      setOrders((prev) => prev.map((o) => (o._id === id ? { ...o, scheduled: value } : o)))
    } catch (err) {
      alert(err.response?.data?.error || 'Failed to update scheduled status')
    } finally {
      setActionLoading((p) => { const n = { ...p }; delete n[id]; return n })
    }
  }

  async function handleGetRate(id) {
    setActionLoading((p) => ({ ...p, [id]: 'rate' }))
    try {
      const { data } = await api.get(`/delivery/rate/${id}`)
      setRateModal(data)
    } catch (err) {
      alert(err.response?.data?.error || 'Failed to get rate')
    } finally {
      setActionLoading((p) => { const n = { ...p }; delete n[id]; return n })
    }
  }

  async function handleDownloadLabel(awb, id) {
    if (!awb) return
    setActionLoading((p) => ({ ...p, [id]: 'label' }))
    try {
      const token = localStorage.getItem('admin_token')
      const res = await fetch(`${API_BASE}/delivery/label/${awb}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        alert(err.error || 'Failed to download label')
        return
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `label-${awb}.pdf`
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      alert('Failed to download label')
    } finally {
      setActionLoading((p) => { const n = { ...p }; delete n[id]; return n })
    }
  }

  const hasFilter = filters.orderId || filters.name || filters.phone || filters.dateFrom || filters.dateTo || filters.fulfillmentStatus || filters.awbStatus || filters.scheduled || filters.paymentPending || filters.product

  async function handleExport() {
    setExporting(true)
    try {
      const params = orderParams(filters, sourceTab)
      params.set('page', 1)
      params.set('limit', 10000)

      const { data } = await api.get(`/admin/purchases?${params}`)
      const rows = data.purchases || []
      if (!rows.length) { alert('No data to export'); return }

      const hasDelivery = rows.some((o) => o.hasPhysicalItem || o.shipment?.awb)

      const headers = [
        'Date', 'Order ID',
        'Customer Name', 'Customer Phone', 'Customer Email',
        'Source', 'Items', 'Discount', 'Total Amount', 'Paid Amount', 'Pending Amount',
        'Payment Status', 'Fulfillment Status', 'Class Scheduled', 'Admin Notes',
      ]
      if (hasDelivery) {
        headers.push('AWB', 'Tracking Status', 'Tracking Location',
          'Address Line 1', 'Address Line 2', 'City', 'State', 'Pincode')
      }

      const esc = (v) => {
        const s = String(v ?? '')
        return (s.includes(',') || s.includes('"') || s.includes('\n'))
          ? `"${s.replace(/"/g, '""')}"` : s
      }

      const csvRows = rows.map((o) => {
        const items = (o.items || [])
          .map((i) => `${i.name || i.productId?.name || 'Unknown'} (Rs.${i.amount || 0})`)
          .join(' | ')
        const total = (o.items || []).reduce((s, i) => s + (i.amount || 0), 0)
        const row = [
          new Date(o.createdAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }),
          o.orderId || o._id,
          o.customerName || o.userId?.name || '',
          o.customerPhone || o.userId?.phoneNumber || '',
          o.userId?.email || '',
          o.source || '',
          items,
          o.discount ? o.discount.amount : 0,
          total,
          o.emi ? o.emi.paid : total,
          o.emi ? o.emi.pending : 0,
          o.status || '',
          o.fulfillmentStatus || '',
          typeof o.scheduled === 'boolean' ? (o.scheduled ? 'Yes' : 'No') : '',
          o.notes || '',
        ]
        if (hasDelivery) {
          row.push(
            o.shipment?.awb || '',
            o.shipment?.trackingStatus || '',
            o.shipment?.trackingLocation || '',
            o.address?.line1 || '',
            o.address?.line2 || '',
            o.address?.city || '',
            o.address?.state || '',
            o.address?.pincode || o.address?.zip || o.address?.postalCode || '',
          )
        }
        return row
      })

      const csv = [headers, ...csvRows].map((r) => r.map(esc).join(',')).join('\n')
      const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' })
      const url  = URL.createObjectURL(blob)
      const a    = document.createElement('a')
      a.href     = url
      const tab  = sourceTab ? `${sourceTab}-` : ''
      const date = new Date().toISOString().slice(0, 10)
      a.download = `orders-${tab}${date}.csv`
      a.click()
      URL.revokeObjectURL(url)
    } catch (err) {
      alert('Export failed: ' + (err.message || 'Unknown error'))
    } finally {
      setExporting(false)
    }
  }

  const COLS = ['Date', 'Order ID', 'Customer', 'Source', 'Items', 'Amount', 'Payment', 'Fulfillment', 'Class Scheduled', 'Delivery Status', 'AWB', 'Notes', 'Actions']

  // ── Bulk selection (Delivery tab only) ──────────────────────────────────────
  const showSelect = sourceTab === 'shipto'
  const colCount   = COLS.length + (showSelect ? 1 : 0)
  // Only un-synced orders (no AWB) are eligible for sync — "select all" targets these,
  // so already-synced/Manifested orders are never bulk-selected by accident.
  const syncableIds         = orders.filter((o) => !o.shipment?.awb).map((o) => o._id)
  const allSyncableSelected = syncableIds.length > 0 && syncableIds.every((id) => selectedIds.includes(id))

  function toggleSelect(id) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }
  function toggleSelectAll() {
    setSelectedIds(allSyncableSelected ? [] : syncableIds)
  }

  // Validate an order for shipping: must have weight + a complete delivery address
  function getOrderIssues(o) {
    const issues = []
    if (!(o.items || []).some((i) => (i.productId?.weight || 0) > 0)) issues.push('no weight')
    const a = o.address || {}
    const pincode = a.pincode || a.zip || a.postalCode || a.postal_code
    if (!a.line1?.trim()) issues.push('no address')
    if (!a.city?.trim())  issues.push('no city')
    if (!a.state?.trim()) issues.push('no state')
    if (!pincode)         issues.push('no pincode')
    return issues
  }

  async function handleBulkSync() {
    const selected = orders.filter((o) => selectedIds.includes(o._id))
    const toSync   = selected.filter((o) => !o.shipment?.awb)
    if (toSync.length === 0) { alert('No un-synced orders selected (already-synced orders are skipped).'); return }

    // Validation: if ANY selected order is missing a required field, abort the whole sync.
    const invalid = toSync.map((o) => ({ o, issues: getOrderIssues(o) })).filter((x) => x.issues.length)
    if (invalid.length) {
      const msg = invalid.map((x) => `• ${x.o.orderId || x.o._id} (${x.o.customerName || x.o.userId?.name || '—'}): ${x.issues.join(', ')}`).join('\n')
      alert(`Cannot sync — fix these orders first:\n\n${msg}`)
      return
    }

    setBulkLoading(true)
    try {
      const { data } = await api.post('/delivery/bulk-sync', { purchaseIds: toSync.map((o) => o._id) })
      const failed = (data.results || []).filter((r) => !r.success)
      let summary = `Synced ${data.synced} of ${data.total} order(s).`
      if (failed.length) summary += `\n\nFailed:\n` + failed.map((r) => `• ${r.purchaseId}: ${r.error}`).join('\n')
      alert(summary)
      await load(pagination.page, filters, sourceTab, limit)
    } catch (err) {
      alert(err.response?.data?.error || 'Bulk sync failed')
    } finally {
      setBulkLoading(false)
    }
  }

  async function handleBulkLabel() {
    const selected = orders.filter((o) => selectedIds.includes(o._id))
    const awbs = selected.map((o) => o.shipment?.awb).filter(Boolean)
    if (awbs.length === 0) { alert('Selected orders have no AWB. Sync them first.'); return }

    setBulkLoading(true)
    try {
      const token = localStorage.getItem('admin_token')
      const res = await fetch(`${API_BASE}/delivery/labels/${awbs.join(',')}`, { headers: { Authorization: `Bearer ${token}` } })
      if (!res.ok) {
        const e = await res.json().catch(() => ({}))
        alert(e.error || 'Failed to download labels')
        return
      }
      const failedAwbs = res.headers.get('X-Failed-Awbs')
      if (failedAwbs) alert(`Some labels could not be fetched: ${failedAwbs}`)
      const blob = await res.blob()
      const url  = URL.createObjectURL(blob)
      const a    = document.createElement('a')
      a.href = url
      a.download = `labels-${awbs.length}.pdf`
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      alert('Failed to download labels')
    } finally {
      setBulkLoading(false)
    }
  }

  return (
    <div className="space-y-4">
      {/* Title + filter row */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-3">
          <p className="text-sm text-gray-500">{pagination.total} total orders</p>
          {sourceTab === 'custom' && (
            <button
              onClick={() => setShowGpay(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium rounded-lg transition-colors"
            >
              + Record Manual Payment
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Global search — resets to page 1, queries all records */}
          <input
            type="text"
            placeholder="Order ID"
            value={filters.orderId}
            onChange={(e) => handleFilterChange('orderId', e.target.value)}
            className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm w-36 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <input
            type="text"
            placeholder="Customer name"
            value={filters.name}
            onChange={(e) => handleFilterChange('name', e.target.value)}
            className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm w-36 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <input
            type="text"
            placeholder="Phone number"
            value={filters.phone}
            onChange={(e) => handleFilterChange('phone', e.target.value)}
            className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm w-36 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <input
            type="date"
            value={filters.dateFrom}
            onChange={(e) => handleFilterChange('dateFrom', e.target.value)}
            title="From date"
            className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <span className="text-gray-400 text-xs">to</span>
          <input
            type="date"
            value={filters.dateTo}
            onChange={(e) => handleFilterChange('dateTo', e.target.value)}
            title="To date"
            className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />

          {/* Orders that include the picked product, alone or with others */}
          <ProductFilter
            value={filters.product}
            query={orderParams({ ...filters, product: null }, sourceTab).toString()}
            onChange={(product) => handleFilterChange('product', product)}
          />

          {/* Instalment orders (payment link or manual) with a balance still due */}
          <select
            value={filters.paymentPending}
            onChange={(e) => handleFilterChange('paymentPending', e.target.value)}
            title="Payment"
            className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <option value="">All Payments</option>
            <option value="true">Payment Pending</option>
          </select>

          {/* Class scheduling filter — legacy orders (before the feature) match neither option */}
          <select
            value={filters.scheduled}
            onChange={(e) => handleFilterChange('scheduled', e.target.value)}
            title="Class Scheduling"
            className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <option value="">All Scheduling</option>
            <option value="true">Scheduled</option>
            <option value="false">Unscheduled</option>
          </select>

          {/* Delivery status filters — only on Delivery tab */}
          {sourceTab === 'shipto' && (
            <>
              <select
                value={filters.awbStatus}
                onChange={(e) => handleFilterChange('awbStatus', e.target.value)}
                title="Delivery Sync"
                className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">All Delivery</option>
                <option value="unsynced">Not Synced</option>
                <option value="synced">Synced (Has AWB)</option>
              </select>

              <select
                value={filters.fulfillmentStatus}
                onChange={(e) => handleFilterChange('fulfillmentStatus', e.target.value)}
                title="Fulfillment Status"
                className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">All Fulfillment</option>
                <option value="unfulfilled">Unfulfilled</option>
                <option value="partial">Partial</option>
                <option value="fulfilled">Fulfilled</option>
                <option value="restocked">Restocked</option>
              </select>
            </>
          )}

          {hasFilter && (
            <button onClick={handleClear} className="text-xs text-gray-400 hover:text-gray-600 underline">
              Clear
            </button>
          )}
          {(hasFilter || sourceTab) && (
            <button
              onClick={handleExport}
              disabled={exporting}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium rounded-lg disabled:opacity-50 transition-colors"
            >
              {exporting ? 'Exporting…' : '↓ Export CSV'}
            </button>
          )}
        </div>
      </div>

      {/* Source tabs */}
      <div className="flex gap-1 border-b border-gray-200">
        {SOURCE_TABS.map((tab) => (
          <button
            key={tab.key}
            onClick={() => handleTabChange(tab.key)}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
              sourceTab === tab.key
                ? 'border-blue-600 text-blue-600'
                : 'border-transparent text-gray-500 hover:text-gray-800'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Bulk action bar — Delivery tab only */}
      {showSelect && selectedIds.length > 0 && (
        <div className="flex items-center gap-3 bg-blue-50 border border-blue-200 rounded-lg px-4 py-2.5">
          <span className="text-sm font-medium text-blue-800">{selectedIds.length} selected</span>
          <button
            onClick={handleBulkSync}
            disabled={bulkLoading}
            className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium rounded-lg disabled:opacity-50 transition-colors"
          >
            {bulkLoading ? 'Working…' : 'Bulk Sync'}
          </button>
          <button
            onClick={handleBulkLabel}
            disabled={bulkLoading}
            className="px-3 py-1.5 bg-gray-700 hover:bg-gray-800 text-white text-xs font-medium rounded-lg disabled:opacity-50 transition-colors"
          >
            {bulkLoading ? 'Working…' : 'Bulk Label'}
          </button>
          <button onClick={() => setSelectedIds([])} className="ml-auto text-xs text-gray-500 hover:text-gray-700 underline">
            Clear
          </button>
        </div>
      )}

      {/* Table */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>
                {showSelect && (
                  <th className="px-4 py-3 w-10">
                    <input
                      type="checkbox"
                      checked={allSyncableSelected}
                      disabled={syncableIds.length === 0}
                      onChange={toggleSelectAll}
                      title="Select all un-synced orders"
                      className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
                    />
                  </th>
                )}
                {COLS.map((h) => (
                  <th key={h} className="text-left text-xs font-semibold text-gray-500 uppercase tracking-wider px-4 py-3 whitespace-nowrap">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                [...Array(10)].map((_, i) => (
                  <tr key={i}>
                    {[...Array(colCount)].map((_, j) => (
                      <td key={j} className="px-4 py-3">
                        <div className="h-4 bg-gray-100 rounded animate-pulse" />
                      </td>
                    ))}
                  </tr>
                ))
              ) : loadError ? (
                <tr>
                  <td colSpan={colCount} className="px-4 py-8 text-center text-red-600">
                    Could not load orders.{' '}
                    <button type="button" onClick={() => load(1, filters, sourceTab, limit)} className="underline">Try again</button>
                  </td>
                </tr>
              ) : orders.length === 0 ? (
                <tr>
                  <td colSpan={colCount} className="px-4 py-8 text-center text-gray-400">No orders found</td>
                </tr>
              ) : (
                orders.map((o) => (
                  <tr
                    key={o._id}
                    onClick={() => setSelectedId(o._id)}
                    className="hover:bg-blue-50 cursor-pointer transition-colors"
                  >
                    {showSelect && (
                      <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(o._id)}
                          onChange={() => toggleSelect(o._id)}
                          className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                        />
                      </td>
                    )}
                    <td className="px-4 py-3 text-gray-400 text-xs whitespace-nowrap">{fmt(o.createdAt)}</td>
                    <td className="px-4 py-3 font-mono text-xs text-gray-700 max-w-[140px] truncate">{o.orderId || '—'}</td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-gray-900 text-xs">{o.customerName || o.userId?.name || '—'}</div>
                      <div className="text-gray-400 text-xs">{o.customerPhone || o.userId?.phoneNumber || ''}</div>
                    </td>
                    <td className="px-4 py-3"><StatusBadge value={o.source} /></td>
                    <td className="px-4 py-3 text-gray-600 text-xs max-w-[240px]">
                      {(o.items || []).length === 0 ? (
                        <div className="text-gray-800">—</div>
                      ) : (
                        <ul className="space-y-0.5 text-gray-800">
                          {(o.items || []).map((i, idx) => (
                            <li key={idx} className="flex gap-1.5">
                              <span className="text-gray-400 flex-shrink-0">{idx + 1}.</span>
                              <span className="break-words">{i.name || i.productId?.name || 'Unknown'}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                      <div className="text-gray-400 mt-1">{(o.items || []).length} item(s)</div>
                    </td>
                    <td className="px-4 py-3 text-gray-700 font-medium text-xs">
                      {fmtAmount(o.items)}
                      {o.discount && (
                        <div
                          className="mt-1 font-normal whitespace-nowrap text-emerald-700"
                          title={`Discount ${rupees(o.discount.amount)} on ${rupees(o.discount.original)}`}
                        >
                          −{rupees(o.discount.amount)} discount
                        </div>
                      )}
                      {o.emi?.pending > 0 && (
                        <div
                          className="mt-1 font-normal whitespace-nowrap"
                          title={`EMI ${o.emi.emi_paid}/${o.emi.emi_total} paid — total ${rupees(o.emi.total)}, paid ${rupees(o.emi.paid)}, pending ${rupees(o.emi.pending)}`}
                        >
                          <span className="text-emerald-700">{rupees(o.emi.paid)} paid</span>
                          <span className="text-gray-300"> · </span>
                          <span className="text-red-600">{rupees(o.emi.pending)} due</span>
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3"><StatusBadge value={o.status} /></td>
                    <td className="px-4 py-3"><StatusBadge value={o.fulfillmentStatus} /></td>
                    <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                      {typeof o.scheduled !== 'boolean' ? (
                        <span className="text-xs text-gray-400" title="No class to schedule — order has no 'Needs Class Scheduling' product (or predates the feature)">—</span>
                      ) : o.scheduled ? (
                        <button
                          onClick={() => { if (confirm('Mark this order back to Unscheduled?')) handleToggleScheduled(o._id, false) }}
                          disabled={actionLoading[o._id] === 'sched'}
                          title="Class scheduled — click to unmark"
                          className="px-2 py-1 bg-emerald-100 text-emerald-700 text-xs font-medium rounded hover:bg-emerald-200 disabled:opacity-50 whitespace-nowrap"
                        >
                          {actionLoading[o._id] === 'sched' ? '...' : '✓ Scheduled'}
                        </button>
                      ) : (
                        <button
                          onClick={() => handleToggleScheduled(o._id, true)}
                          disabled={actionLoading[o._id] === 'sched'}
                          title="Mark class as scheduled"
                          className="px-2 py-1 bg-amber-100 text-amber-700 text-xs font-medium rounded hover:bg-amber-200 disabled:opacity-50 whitespace-nowrap"
                        >
                          {actionLoading[o._id] === 'sched' ? '...' : 'Mark Scheduled'}
                        </button>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge value={o.shipment?.trackingStatus || null} />
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-gray-500">{o.shipment?.awb || '—'}</td>
                    <td className="px-4 py-3">
                      <NotesCell orderId={o._id} initial={o.notes} />
                    </td>
                    <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center gap-1.5 flex-wrap">
                      {/* Razorpay payment-link order (no address captured at checkout),
                          not yet synced → add or edit its delivery address */}
                      {o.is_razorpay_link && !o.shipment?.awb && (
                        <button
                          onClick={() => setAddressOrder(o)}
                          className={`px-2 py-1 text-xs rounded whitespace-nowrap font-medium ${o.address?.line1 ? 'bg-gray-100 text-gray-700 hover:bg-gray-200' : 'bg-amber-100 text-amber-700 hover:bg-amber-200'}`}
                        >
                          {o.address?.line1 ? 'Edit Address' : '+ Add Address'}
                        </button>
                      )}
                      {(o.hasPhysicalItem || (o.items || []).some(i => i.productId?.shipToHome)) && (
                        <>
                          {o.shipment?.awb ? (
                            <button
                              onClick={() => handleDownloadLabel(o.shipment.awb, o._id)}
                              disabled={!!actionLoading[o._id]}
                              className="px-2 py-1 bg-gray-100 text-gray-700 text-xs rounded hover:bg-gray-200 disabled:opacity-50 whitespace-nowrap"
                            >
                              {actionLoading[o._id] === 'label' ? '...' : 'Label'}
                            </button>
                          ) : (o.source !== 'custom' || o.show_sync) ? (() => {
                            const isOutOfStock = (o.items || []).some(
                              i => i.productId && i.productId.stock !== null && i.productId.stock !== undefined && i.productId.stock < 0
                            )
                            const hasWeight = (o.items || []).some(i => (i.productId?.weight || 0) > 0)
                            if (isOutOfStock) return (
                              <span
                                title="Product not available — stock is zero or negative. Restock before syncing."
                                className="text-xs text-gray-500 bg-gray-100 border border-gray-200 px-2 py-1 rounded font-medium whitespace-nowrap cursor-default"
                              >
                                N/A
                              </span>
                            )
                            if (!hasWeight) return (
                              <span className="text-xs text-red-600 bg-red-50 border border-red-200 px-2 py-1 rounded font-medium whitespace-nowrap">
                                No weight set
                              </span>
                            )
                            return (
                              <>
                                <button
                                  onClick={() => handleSync(o._id)}
                                  disabled={!!actionLoading[o._id]}
                                  className="px-2 py-1 bg-blue-600 text-white text-xs rounded hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
                                >
                                  {actionLoading[o._id] === 'sync' ? '...' : 'Sync'}
                                </button>
                                <button
                                  onClick={() => handleGetRate(o._id)}
                                  disabled={!!actionLoading[o._id]}
                                  className="px-2 py-1 bg-gray-100 text-gray-700 text-xs rounded hover:bg-gray-200 disabled:opacity-50 whitespace-nowrap"
                                >
                                  {actionLoading[o._id] === 'rate' ? '...' : 'Get Rate'}
                                </button>
                              </>
                            )
                          })() : null}
                        </>
                      )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <Pagination
          page={pagination.page}
          totalPages={pagination.totalPages}
          total={pagination.total}
          limit={limit}
          onPageChange={(p) => load(p, filters, sourceTab, limit)}
          onLimitChange={(lim) => { setLimit(lim); load(1, filters, sourceTab, lim) }}
        />
      </div>

      {/* Rate Modal */}
      {rateModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-semibold text-gray-900">Delivery Rate</h3>
              <button onClick={() => setRateModal(null)} className="text-gray-400 hover:text-gray-600 text-xl leading-none">&times;</button>
            </div>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-gray-500">Order ID</span>
                <span className="font-mono text-gray-700">{rateModal.orderId}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Weight</span>
                <span>{rateModal.cgm}g</span>
              </div>
              {rateModal.address && (
                <div className="mt-2 bg-gray-50 rounded-lg p-3">
                  <p className="text-xs font-semibold text-gray-500 uppercase mb-1">Delivery Address</p>
                  <p className="text-xs text-gray-700">{[rateModal.address.line1, rateModal.address.line2].filter(Boolean).join(', ')}</p>
                  <p className="text-xs text-gray-700">{[rateModal.address.city, rateModal.address.state, rateModal.address.pincode].filter(Boolean).join(', ')}</p>
                </div>
              )}
              {rateModal.rates && (
                <div className="mt-3 bg-gray-50 rounded-lg p-3">
                  <p className="text-xs font-semibold text-gray-500 uppercase mb-2">Rate Details</p>
                  {(() => {
                    const rateData = Array.isArray(rateModal.rates)
                      ? rateModal.rates
                      : Array.isArray(rateModal.rates?.data)
                      ? rateModal.rates.data
                      : null
                    if (rateData && rateData.length > 0) {
                      return (
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="text-gray-500 border-b border-gray-200">
                              <th className="text-left pb-1">Service</th>
                              <th className="text-right pb-1">Charge (₹)</th>
                            </tr>
                          </thead>
                          <tbody>
                            {rateData.map((r, i) => (
                              <tr key={i} className="border-b border-gray-100">
                                <td className="py-1 text-gray-700">{r.service_type || r.md || r.name || '—'}</td>
                                <td className="py-1 text-right font-medium text-gray-900">
                                  {r.total_amount ?? r.charge ?? r.rate ?? '—'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )
                    }
                    return <pre className="text-xs text-gray-700 overflow-auto max-h-40">{JSON.stringify(rateModal.rates, null, 2)}</pre>
                  })()}
                </div>
              )}
            </div>
            <button onClick={() => setRateModal(null)} className="mt-4 w-full py-2 bg-gray-100 text-gray-700 rounded-lg text-sm hover:bg-gray-200">
              Close
            </button>
          </div>
        </div>
      )}

      {/* Order detail drawer */}
      {selectedId && (
        <OrderDrawer
          orderId={selectedId}
          onClose={() => setSelectedId(null)}
          onChanged={() => load(pagination.page, filters, sourceTab, limit)}
        />
      )}

      {/* Record GPay payment modal */}
      {showGpay && (
        <GpayPaymentModal
          onClose={() => setShowGpay(false)}
          onSuccess={() => { setShowGpay(false); load(1, filters, sourceTab, limit) }}
        />
      )}

      {/* Add manual delivery address to a custom order */}
      {addressOrder && (
        <AddressModal
          order={addressOrder}
          onClose={() => setAddressOrder(null)}
          onSave={handleSaveAddress}
        />
      )}
    </div>
  )
}

// ─── Add-address modal (custom orders) ────────────────────────────────────────
function AddressModal({ order, onClose, onSave }) {
  const [form, setForm] = useState({
    line1: order.address?.line1 || '',
    line2: order.address?.line2 || '',
    city: order.address?.city || '',
    state: order.address?.state || '',
    pincode: displayPincode(order.address || {}),
    country: order.address?.country || 'India',
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))

  async function submit(e) {
    e.preventDefault()
    if (!form.line1.trim())   return setError('Address Line 1 is required')
    if (!form.city.trim())    return setError('City is required')
    if (!form.state.trim())   return setError('State is required')
    if (!form.pincode.trim()) return setError('Pincode is required')
    setSaving(true); setError('')
    try {
      await onSave(order._id, form)
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save address')
      setSaving(false)
    }
  }

  const inp = 'w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500'
  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-1">
          <h3 className="font-semibold text-gray-900">Add Delivery Address</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 text-xl leading-none">&times;</button>
        </div>
        <p className="text-xs text-gray-400 mb-4">Order <span className="font-mono">{order.orderId}</span> · {order.customerName || '—'}. After saving, Sync &amp; Get Rate become available.</p>
        <form onSubmit={submit} className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Address Line 1 <span className="text-red-500">*</span></label>
            <input value={form.line1} onChange={set('line1')} autoFocus className={inp} placeholder="House / street" />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Address Line 2</label>
            <input value={form.line2} onChange={set('line2')} className={inp} placeholder="Area / landmark (optional)" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">City <span className="text-red-500">*</span></label>
              <input value={form.city} onChange={set('city')} className={inp} />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">State <span className="text-red-500">*</span></label>
              <input value={form.state} onChange={set('state')} className={inp} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Pincode <span className="text-red-500">*</span></label>
              <input value={form.pincode} onChange={set('pincode')} className={inp} inputMode="numeric" />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Country</label>
              <input value={form.country} onChange={set('country')} className={inp} />
            </div>
          </div>
          {error && <p className="text-xs text-red-500">{error}</p>}
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm font-medium text-gray-600 hover:bg-gray-100 rounded-lg">Cancel</button>
            <button type="submit" disabled={saving} className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-50">
              {saving ? 'Saving…' : 'Save Address'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
