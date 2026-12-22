import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Printer,
  Share2,
  Mail,
  Copy,
  Pencil,
  CheckCircle2,
  Ban,
  Loader2,
  AlertCircle,
  FileMinus2,
  FilePlus2,
} from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { formatDateIN, formatINR } from '@/lib/format';

interface InvoiceDetailPayload {
  invoice: {
    id: string;
    invoiceNumber: string;
    invoiceType: string;
    status: string;
    paymentStatus: string;
    effectivePaymentStatus: string;
    invoiceDate: string;
    dueDate: string | null;
    deliveryNoteNumber: string | null;
    referenceNumber: string | null;
    referenceDate: string | null;
    buyersOrderNumber: string | null;
    buyersOrderDate: string | null;
    dispatchDocNumber: string | null;
    dispatchThrough: string | null;
    destination: string | null;
    termsOfDelivery: string | null;
    paymentTerms: string | null;
    buyerName: string;
    hospitalName: string | null;
    doctorName: string | null;
    buyerPhone: string | null;
    buyerEmail: string | null;
    buyerGstin: string | null;
    billingAddress: string | null;
    shippingAddress: string | null;
    placeOfSupplyState: string;
    placeOfSupplyStateCode: string;
    taxType: 'INTRA_STATE' | 'INTER_STATE';
    subtotal: string;
    totalDiscount: string;
    taxableAmount: string;
    cgstAmount: string;
    sgstAmount: string;
    igstAmount: string;
    totalTax: string;
    roundOff: string;
    grandTotal: string;
    paidAmount: string;
    balanceDue: string;
    amountInWords: string | null;
    notes: string | null;
    cancellationReason: string | null;
  };
  items: Array<{
    id: string;
    serialNumber: number;
    productId: string | null;
    batchId: string | null;
    productName: string;
    description: string | null;
    hsnSacCode: string;
    partNumber: string | null;
    productSize: string | null;
    batchNumber: string | null;
    unit: string;
    quantity: number;
    rate: string;
    discountPercent: string;
    discountAmount: string;
    taxableAmount: string;
    gstRate: string;
    cgstAmount: string;
    sgstAmount: string;
    igstAmount: string;
    totalAmount: string;
  }>;
  hsnSummary: Array<{
    hsnSacCode: string;
    gstRate: number;
    taxableAmount: number;
    cgstRate: number;
    cgstAmount: number;
    sgstRate: number;
    sgstAmount: number;
    igstRate: number;
    igstAmount: number;
    totalTax: number;
  }>;
  company: {
    companyName: string;
    tagline: string;
    partnerBrand: string;
    addressLine1: string;
    city: string;
    district: string;
    state: string;
    stateCode: string;
    pincode: string;
    country: string;
    phonePrimary: string;
    phoneSecondary: string | null;
    emailPrimary: string;
    emailSecondary: string | null;
    gstin: string;
    msmeNumber: string;
    logoUrl: string | null;
    bankName: string | null;
    bankBranch: string | null;
    bankAccountNumber: string | null;
    bankIfsc: string | null;
    bankAccountHolder: string | null;
    upiId: string | null;
    invoiceDeclaration: string;
    invoiceTerms: string;
  };
  payments: Array<{
    allocationId: string;
    allocatedAmount: string;
    receiptNumber: string;
    paymentDate: string;
    paymentMethod: string;
  }>;
}

export function InvoiceDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState<InvoiceDetailPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [notesModalOpen, setNotesModalOpen] = useState(false);
  const [metaForm, setMetaForm] = useState({
    dueDate: '',
    dispatchDocNumber: '',
    dispatchThrough: '',
    destination: '',
    termsOfDelivery: '',
    paymentTerms: '',
    notes: '',
    editReason: '',
  });

  async function loadInvoice() {
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<InvoiceDetailPayload>(`/api/invoices/${id}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load invoice.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadInvoice();
  }, [id]);

  function openNotesModal() {
    if (!data) return;
    const inv = data.invoice;
    setMetaForm({
      dueDate: inv.dueDate ? inv.dueDate.slice(0, 10) : '',
      dispatchDocNumber: inv.dispatchDocNumber || '',
      dispatchThrough: inv.dispatchThrough || '',
      destination: inv.destination || '',
      termsOfDelivery: inv.termsOfDelivery || '',
      paymentTerms: inv.paymentTerms || '',
      notes: inv.notes || '',
      editReason: '',
    });
    setNotesModalOpen(true);
  }

  async function handleSaveMetadata(e: React.FormEvent) {
    e.preventDefault();
    if (!id) return;
    setActionBusy(true);
    setError(null);
    try {
      await apiRequest(`/api/invoices/${id}/notes`, {
        method: 'PATCH',
        body: JSON.stringify(metaForm),
      });
      setNotesModalOpen(false);
      await loadInvoice();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update invoice notes/dispatch.');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleFinalize() {
    if (!id || !confirm('Finalize this GST invoice and deduct inventory stock?')) return;
    setActionBusy(true);
    setError(null);
    try {
      await apiRequest(`/api/invoices/${id}/finalize`, { method: 'POST', body: '{}' });
      await loadInvoice();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to finalize invoice.');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleCancel() {
    if (!id) return;
    const reason = prompt('Enter reason for cancelling this invoice (stock will be restored):');
    if (!reason || reason.trim().length < 3) return;
    setActionBusy(true);
    setError(null);
    try {
      await apiRequest(`/api/invoices/${id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: reason.trim() }),
      });
      await loadInvoice();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cancel invoice.');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleDuplicate() {
    if (!id) return;
    setActionBusy(true);
    try {
      const res = await apiRequest<{ invoice: { id: string } }>(`/api/invoices/${id}/duplicate`, {
        method: 'POST',
      });
      navigate(`/billing/edit/${res.invoice.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to duplicate invoice.');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleDebitNote() {
    if (!id || !data) return;
    const reason = prompt(
      'Enter reason for issuing a Debit Note (upward rate/tax adjustment) against this finalized invoice:'
    );
    if (!reason || reason.trim().length < 3) return;
    const amountRaw = prompt('Enter taxable adjustment amount (INR) to add on Debit Note:');
    const adjAmount = Number(amountRaw);
    if (!amountRaw || !Number.isFinite(adjAmount) || adjAmount <= 0) return;
    const firstItem = data.items[0];
    setActionBusy(true);
    setError(null);
    try {
      const res = await apiRequest<{ invoice: { id: string } }>(
        `/api/invoices/${id}/debit-note`,
        {
          method: 'POST',
          body: JSON.stringify({
            reason: reason.trim(),
            items: [
              {
                productId: firstItem?.productId ?? null,
                batchId: null,
                productName: `Debit Note Adjustment (${firstItem?.productName || data.invoice.invoiceNumber})`,
                description: reason.trim(),
                hsnSacCode: firstItem?.hsnSacCode || '90211000',
                partNumber: firstItem?.partNumber ?? null,
                unit: 'Nos',
                quantity: 1,
                rate: adjAmount,
                discountPercent: 0,
                discountAmount: 0,
                gstRate: Number(firstItem?.gstRate ?? 5),
              },
            ],
          }),
        }
      );
      navigate(`/invoices/${res.invoice.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create debit note.');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleFullCreditNote() {
    if (!id || !data) return;
    const reason = prompt('Enter reason for issuing a Credit Note against this finalized invoice:');
    if (!reason || reason.trim().length < 3) return;
    const restoreStock = confirm('Restore returned items back into inventory stock?');
    setActionBusy(true);
    setError(null);
    try {
      const res = await apiRequest<{ invoice: { id: string } }>(
        `/api/invoices/${id}/credit-note`,
        {
          method: 'POST',
          body: JSON.stringify({
            reason: reason.trim(),
            restoreStock,
            items: data.items.map((it) => ({
              productId: it.productId,
              batchId: it.batchId,
              productName: it.productName,
              description: it.description,
              hsnSacCode: it.hsnSacCode,
              partNumber: it.partNumber,
              productSize: it.productSize,
              batchNumber: it.batchNumber,
              unit: it.unit,
              quantity: it.quantity,
              rate: Number(it.rate),
              discountPercent: Number(it.discountPercent),
              discountAmount: Number(it.discountAmount),
              gstRate: Number(it.gstRate),
            })),
          }),
        }
      );
      navigate(`/invoices/${res.invoice.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to issue credit note.');
    } finally {
      setActionBusy(false);
    }
  }

  function handleWhatsAppShare() {
    if (!data) return;
    const { invoice, company } = data;
    const phoneDigits = (invoice.buyerPhone || '').replace(/\D/g, '');
    const msg = [
      `*${company.companyName}* (${company.tagline})`,
      `GST Tax Invoice: *${invoice.invoiceNumber}*`,
      `Date: ${formatDateIN(invoice.invoiceDate)}`,
      `Buyer: ${invoice.buyerName}${invoice.hospitalName ? ` (${invoice.hospitalName})` : ''}`,
      `Grand Total: *${formatINR(invoice.grandTotal)}*`,
      `Balance Due: ${formatINR(invoice.balanceDue)}`,
      `GSTIN: ${company.gstin}`,
      `Thank you for your business!`,
    ].join('\n');
    const url = phoneDigits
      ? `https://wa.me/${phoneDigits.length === 10 ? '91' + phoneDigits : phoneDigits}?text=${encodeURIComponent(msg)}`
      : `https://wa.me/?text=${encodeURIComponent(msg)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  function handleEmailShare() {
    if (!data) return;
    const { invoice, company } = data;
    const subject = `GST Invoice ${invoice.invoiceNumber} from ${company.companyName}`;
    const body = [
      `Dear ${invoice.buyerName},`,
      '',
      `Please find the details for GST Tax Invoice ${invoice.invoiceNumber} dated ${formatDateIN(invoice.invoiceDate)}:`,
      `Grand Total: ${formatINR(invoice.grandTotal)}`,
      `Amount Paid: ${formatINR(invoice.paidAmount)}`,
      `Balance Due: ${formatINR(invoice.balanceDue)}`,
      '',
      `Regards,`,
      `${company.companyName}`,
      `${company.phonePrimary}`,
    ].join('\n');
    window.location.href = `mailto:${invoice.buyerEmail || ''}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-slate-500">
        <Loader2 className="h-6 w-6 animate-spin text-navy-900" />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="mx-auto max-w-xl rounded-xl border border-red-200 bg-white p-6 text-center">
        <AlertCircle className="mx-auto h-7 w-7 text-red-600" />
        <p className="mt-2 text-sm text-red-700">{error || 'Invoice not found.'}</p>
        <Link
          to="/invoices"
          className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-navy-900"
        >
          <ArrowLeft className="h-4 w-4" /> Back to Invoices
        </Link>
      </div>
    );
  }

  const { invoice, items, hsnSummary, company, payments } = data;
  const isIntra = invoice.taxType === 'INTRA_STATE';
  const totalQty = items.reduce((s, it) => s + it.quantity, 0);

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      {/* Action Bar (hidden during print / PDF) */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex items-center gap-3">
          <Link
            to="/invoices"
            className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="font-mono text-base font-bold text-navy-900">
                {invoice.invoiceNumber}
              </h1>
              <span className="rounded-full bg-navy-100 px-2 py-0.5 text-[11px] font-semibold text-navy-900">
                {invoice.status}
              </span>
              {invoice.status !== 'CANCELLED' && (
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                  {invoice.effectivePaymentStatus.replace('_', ' ')}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500">
              Use &ldquo;Print / Save A4 PDF&rdquo; for a clean vector A4 Indian GST Invoice PDF.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-navy-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-navy-800"
          >
            <Printer className="h-3.5 w-3.5" />
            Print / Save A4 PDF
          </button>
          <button
            type="button"
            onClick={handleWhatsAppShare}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
          >
            <Share2 className="h-3.5 w-3.5" />
            WhatsApp
          </button>
          <button
            type="button"
            onClick={handleEmailShare}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Mail className="h-3.5 w-3.5" />
            Email
          </button>
          <button
            type="button"
            disabled={actionBusy}
            onClick={() => void handleDuplicate()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Copy className="h-3.5 w-3.5" />
            Duplicate
          </button>

          {invoice.status !== 'CANCELLED' && (
            <button
              type="button"
              onClick={openNotesModal}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Pencil className="h-3.5 w-3.5" />
              Edit Notes / Dispatch
            </button>
          )}

          {invoice.status === 'DRAFT' && (
            <>
              <Link
                to={`/billing/edit/${invoice.id}`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Pencil className="h-3.5 w-3.5" />
                Edit Draft
              </Link>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void handleFinalize()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Finalize
              </button>
            </>
          )}

          {invoice.status === 'FINALIZED' && invoice.invoiceType === 'TAX_INVOICE' && (
            <>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void handleFullCreditNote()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-purple-300 bg-purple-50 px-3 py-2 text-xs font-semibold text-purple-800 hover:bg-purple-100"
              >
                <FileMinus2 className="h-3.5 w-3.5" />
                Credit Note
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void handleDebitNote()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100"
              >
                <FilePlus2 className="h-3.5 w-3.5" />
                Debit Note
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void handleCancel()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100"
              >
                <Ban className="h-3.5 w-3.5" />
                Cancel Invoice
              </button>
            </>
          )}
        </div>
      </div>

      {error && (
        <div className="no-print flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* A4 Indian GST Tax Invoice Printable Sheet (responsive horizontal scroll on phones, full A4 on print) */}
      <div className="overflow-x-auto pb-2 print:overflow-visible print:pb-0">
      <div className="invoice-sheet min-w-[720px] print:min-w-0 rounded-xl border border-slate-300 bg-white p-6 shadow-sm text-[11px] leading-snug text-slate-900">
        {/* Title Row */}
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            {invoice.status === 'DRAFT'
              ? 'DRAFT — NOT A FINAL TAX INVOICE'
              : invoice.status === 'CANCELLED'
                ? 'CANCELLED INVOICE'
                : 'Original for Recipient'}
          </span>
          <h2 className="text-base font-bold uppercase tracking-wider text-navy-900">
            {invoice.invoiceType === 'CREDIT_NOTE' ? 'GST CREDIT NOTE' : 'TAX INVOICE'}
          </h2>
          <span className="text-[10px] font-semibold text-slate-600">
            {isIntra ? 'Intra-State Supply' : 'Inter-State Supply'}
          </span>
        </div>

        {/* Outer GST Bordered Frame */}
        <div className="border border-slate-800">
          {/* Header Split: Left = Seller + Buyer, Right = Invoice & Dispatch Grid */}
          <div className="grid grid-cols-12 border-b border-slate-800">
            {/* Left 6 cols: Seller & Buyer */}
            <div className="col-span-6 border-r border-slate-800">
              {/* Seller Block */}
              <div className="border-b border-slate-800 p-3">
                <div className="flex items-start gap-3">
                  <img
                    src={company.logoUrl || '/siri-logo.svg'}
                    alt={company.companyName}
                    className="h-12 w-16 shrink-0 object-contain"
                  />
                  <div>
                    <div className="text-base font-bold tracking-wide text-navy-900">
                      {company.companyName}
                    </div>
                    <div className="text-[10px] font-semibold italic text-slate-600">
                      {company.tagline}
                    </div>
                  </div>
                </div>
                <p className="mt-1.5 text-[10px] text-slate-700">
                  {company.addressLine1}, {company.city}, {company.district}, {company.state},{' '}
                  {company.country} – {company.pincode}
                </p>
                <div className="mt-1.5 grid grid-cols-2 gap-x-2 gap-y-0.5 text-[10px]">
                  <div>
                    <strong>GSTIN/UIN:</strong> <span className="font-mono">{company.gstin}</span>
                  </div>
                  <div>
                    <strong>MSME:</strong> {company.msmeNumber}
                  </div>
                  <div>
                    <strong>State:</strong> {company.state} ({company.stateCode})
                  </div>
                  <div>
                    <strong>Ph:</strong> {company.phonePrimary}
                    {company.phoneSecondary ? `, ${company.phoneSecondary}` : ''}
                  </div>
                  <div className="col-span-2">
                    <strong>Email:</strong> {company.emailPrimary}
                    {company.emailSecondary ? ` / ${company.emailSecondary}` : ''}
                  </div>
                </div>
              </div>

              {/* Buyer Block */}
              <div className="p-3">
                <div className="text-[10px] font-semibold uppercase text-slate-500">
                  Buyer (Bill To)
                </div>
                <div className="mt-0.5 text-xs font-bold text-slate-900">{invoice.buyerName}</div>
                {invoice.hospitalName && (
                  <div className="font-semibold text-slate-800">{invoice.hospitalName}</div>
                )}
                {invoice.doctorName && (
                  <div className="text-slate-700">Doctor: {invoice.doctorName}</div>
                )}
                {invoice.billingAddress && (
                  <p className="mt-1 text-[10px] text-slate-700">{invoice.billingAddress}</p>
                )}
                <div className="mt-1.5 grid grid-cols-2 gap-1 text-[10px]">
                  <div>
                    <strong>GSTIN:</strong>{' '}
                    <span className="font-mono">{invoice.buyerGstin || 'Unregistered'}</span>
                  </div>
                  <div>
                    <strong>Phone:</strong> {invoice.buyerPhone || '—'}
                  </div>
                  <div className="col-span-2">
                    <strong>Place of Supply:</strong> {invoice.placeOfSupplyState} (Code:{' '}
                    {invoice.placeOfSupplyStateCode})
                  </div>
                </div>
                {invoice.shippingAddress && invoice.shippingAddress !== invoice.billingAddress && (
                  <div className="mt-2 border-t border-slate-200 pt-1.5 text-[10px]">
                    <strong>Ship To:</strong> {invoice.shippingAddress}
                  </div>
                )}
              </div>
            </div>

            {/* Right 6 cols: Tally/GST Dispatch Metadata Grid */}
            <div className="col-span-6 grid grid-cols-2 text-[10px]">
              <div className="border-b border-r border-slate-800 p-2">
                <div className="text-slate-500">Invoice No.</div>
                <div className="font-mono text-xs font-bold text-navy-900">
                  {invoice.invoiceNumber}
                </div>
              </div>
              <div className="border-b border-slate-800 p-2">
                <div className="text-slate-500">Dated</div>
                <div className="font-semibold">{formatDateIN(invoice.invoiceDate)}</div>
              </div>
              <div className="border-b border-r border-slate-800 p-2">
                <div className="text-slate-500">Delivery Note</div>
                <div className="font-medium">{invoice.deliveryNoteNumber || '—'}</div>
              </div>
              <div className="border-b border-slate-800 p-2">
                <div className="text-slate-500">Mode / Terms of Payment</div>
                <div className="font-medium">{invoice.paymentTerms || '—'}</div>
              </div>
              <div className="border-b border-r border-slate-800 p-2">
                <div className="text-slate-500">Reference No. &amp; Date</div>
                <div className="font-medium">
                  {invoice.referenceNumber || '—'}{' '}
                  {invoice.referenceDate ? `(${formatDateIN(invoice.referenceDate)})` : ''}
                </div>
              </div>
              <div className="border-b border-slate-800 p-2">
                <div className="text-slate-500">Due Date</div>
                <div className="font-medium">{formatDateIN(invoice.dueDate)}</div>
              </div>
              <div className="border-b border-r border-slate-800 p-2">
                <div className="text-slate-500">Buyer&apos;s Order No.</div>
                <div className="font-medium">{invoice.buyersOrderNumber || '—'}</div>
              </div>
              <div className="border-b border-slate-800 p-2">
                <div className="text-slate-500">Order Dated</div>
                <div className="font-medium">{formatDateIN(invoice.buyersOrderDate)}</div>
              </div>
              <div className="border-b border-r border-slate-800 p-2">
                <div className="text-slate-500">Dispatch Doc No.</div>
                <div className="font-medium">{invoice.dispatchDocNumber || '—'}</div>
              </div>
              <div className="border-b border-slate-800 p-2">
                <div className="text-slate-500">Dispatched Through</div>
                <div className="font-medium">{invoice.dispatchThrough || '—'}</div>
              </div>
              <div className="border-r border-slate-800 p-2">
                <div className="text-slate-500">Destination</div>
                <div className="font-medium">{invoice.destination || '—'}</div>
              </div>
              <div className="p-2">
                <div className="text-slate-500">Terms of Delivery</div>
                <div className="font-medium">{invoice.termsOfDelivery || '—'}</div>
              </div>
            </div>
          </div>

          {/* Goods Line Items Table */}
          <table className="w-full border-collapse text-[10.5px]">
            <thead>
              <tr className="border-b border-slate-800 bg-slate-100 text-left font-bold text-slate-900">
                <th className="border-r border-slate-800 px-2 py-1.5 w-8 text-center">Sl</th>
                <th className="border-r border-slate-800 px-2 py-1.5">Description of Goods</th>
                <th className="border-r border-slate-800 px-2 py-1.5 w-18">HSN/SAC</th>
                <th className="border-r border-slate-800 px-2 py-1.5 w-20">Part No.</th>
                <th className="border-r border-slate-800 px-2 py-1.5 w-12 text-right">GST</th>
                <th className="border-r border-slate-800 px-2 py-1.5 w-14 text-right">Qty</th>
                <th className="border-r border-slate-800 px-2 py-1.5 w-20 text-right">Rate</th>
                <th className="border-r border-slate-800 px-2 py-1.5 w-12 text-center">Unit</th>
                <th className="border-r border-slate-800 px-2 py-1.5 w-14 text-right">Disc</th>
                <th className="px-2 py-1.5 w-24 text-right">Taxable Amt</th>
              </tr>
            </thead>
            <tbody>
              {items.map((it) => (
                <tr key={it.id} className="border-b border-slate-300">
                  <td className="border-r border-slate-800 px-2 py-1.5 text-center">
                    {it.serialNumber}
                  </td>
                  <td className="border-r border-slate-800 px-2 py-1.5">
                    <div className="font-semibold text-slate-900">{it.productName}</div>
                    {(it.batchNumber || it.productSize) && (
                      <div className="text-[9.5px] text-slate-600">
                        {it.batchNumber ? `Batch: ${it.batchNumber}` : ''}
                        {it.batchNumber && it.productSize ? ' | ' : ''}
                        {it.productSize ? `Size: ${it.productSize}` : ''}
                      </div>
                    )}
                  </td>
                  <td className="border-r border-slate-800 px-2 py-1.5 font-mono">
                    {it.hsnSacCode}
                  </td>
                  <td className="border-r border-slate-800 px-2 py-1.5 font-mono">
                    {it.partNumber || '—'}
                  </td>
                  <td className="border-r border-slate-800 px-2 py-1.5 text-right">
                    {Number(it.gstRate)}%
                  </td>
                  <td className="border-r border-slate-800 px-2 py-1.5 text-right font-semibold">
                    {it.quantity}
                  </td>
                  <td className="border-r border-slate-800 px-2 py-1.5 text-right">
                    {Number(it.rate).toFixed(2)}
                  </td>
                  <td className="border-r border-slate-800 px-2 py-1.5 text-center">{it.unit}</td>
                  <td className="border-r border-slate-800 px-2 py-1.5 text-right">
                    {Number(it.discountAmount) > 0 ? Number(it.discountAmount).toFixed(2) : '—'}
                  </td>
                  <td className="px-2 py-1.5 text-right font-semibold">
                    {Number(it.taxableAmount).toFixed(2)}
                  </td>
                </tr>
              ))}

              {/* Tax Totals Footer Rows */}
              <tr className="border-t border-slate-800 bg-slate-50/70">
                <td colSpan={5} className="border-r border-slate-800 px-2 py-1 text-right font-semibold">
                  Taxable Value
                </td>
                <td className="border-r border-slate-800 px-2 py-1 text-right font-bold">
                  {totalQty}
                </td>
                <td colSpan={3} className="border-r border-slate-800 px-2 py-1"></td>
                <td className="px-2 py-1 text-right font-semibold">
                  {Number(invoice.taxableAmount).toFixed(2)}
                </td>
              </tr>

              {isIntra ? (
                <>
                  <tr>
                    <td colSpan={9} className="border-r border-slate-800 px-2 py-1 text-right">
                      Output CGST
                    </td>
                    <td className="px-2 py-1 text-right font-medium">
                      {Number(invoice.cgstAmount).toFixed(2)}
                    </td>
                  </tr>
                  <tr>
                    <td colSpan={9} className="border-r border-slate-800 px-2 py-1 text-right">
                      Output SGST
                    </td>
                    <td className="px-2 py-1 text-right font-medium">
                      {Number(invoice.sgstAmount).toFixed(2)}
                    </td>
                  </tr>
                </>
              ) : (
                <tr>
                  <td colSpan={9} className="border-r border-slate-800 px-2 py-1 text-right">
                    Output IGST
                  </td>
                  <td className="px-2 py-1 text-right font-medium">
                    {Number(invoice.igstAmount).toFixed(2)}
                  </td>
                </tr>
              )}

              {Number(invoice.roundOff) !== 0 && (
                <tr>
                  <td colSpan={9} className="border-r border-slate-800 px-2 py-1 text-right">
                    Round Off
                  </td>
                  <td className="px-2 py-1 text-right">{Number(invoice.roundOff).toFixed(2)}</td>
                </tr>
              )}

              <tr className="border-t border-b border-slate-800 bg-slate-100 text-xs font-bold">
                <td colSpan={9} className="border-r border-slate-800 px-2 py-2 text-right uppercase">
                  Grand Total (INR)
                </td>
                <td className="px-2 py-2 text-right text-navy-900">
                  {formatINR(invoice.grandTotal)}
                </td>
              </tr>
            </tbody>
          </table>

          {/* Amount in Words */}
          <div className="border-b border-slate-800 px-3 py-2 text-[10.5px]">
            <span className="text-slate-500">Amount Chargeable (in words): </span>
            <strong className="text-slate-900">{invoice.amountInWords}</strong>
          </div>

          {/* HSN / SAC Tax Summary Table */}
          <table className="w-full border-collapse border-b border-slate-800 text-[10px]">
            <thead>
              <tr className="border-b border-slate-800 bg-slate-50 font-semibold">
                <th className="border-r border-slate-800 px-2 py-1 text-left">HSN/SAC</th>
                <th className="border-r border-slate-800 px-2 py-1 text-right">Taxable Value</th>
                {isIntra ? (
                  <>
                    <th className="border-r border-slate-800 px-2 py-1 text-right">CGST Rate</th>
                    <th className="border-r border-slate-800 px-2 py-1 text-right">CGST Amt</th>
                    <th className="border-r border-slate-800 px-2 py-1 text-right">SGST Rate</th>
                    <th className="border-r border-slate-800 px-2 py-1 text-right">SGST Amt</th>
                  </>
                ) : (
                  <>
                    <th className="border-r border-slate-800 px-2 py-1 text-right">IGST Rate</th>
                    <th className="border-r border-slate-800 px-2 py-1 text-right">IGST Amt</th>
                  </>
                )}
                <th className="px-2 py-1 text-right">Total Tax</th>
              </tr>
            </thead>
            <tbody>
              {hsnSummary.map((h) => (
                <tr key={`${h.hsnSacCode}-${h.gstRate}`} className="border-b border-slate-200">
                  <td className="border-r border-slate-800 px-2 py-1 font-mono">{h.hsnSacCode}</td>
                  <td className="border-r border-slate-800 px-2 py-1 text-right">
                    {h.taxableAmount.toFixed(2)}
                  </td>
                  {isIntra ? (
                    <>
                      <td className="border-r border-slate-800 px-2 py-1 text-right">
                        {h.cgstRate}%
                      </td>
                      <td className="border-r border-slate-800 px-2 py-1 text-right">
                        {h.cgstAmount.toFixed(2)}
                      </td>
                      <td className="border-r border-slate-800 px-2 py-1 text-right">
                        {h.sgstRate}%
                      </td>
                      <td className="border-r border-slate-800 px-2 py-1 text-right">
                        {h.sgstAmount.toFixed(2)}
                      </td>
                    </>
                  ) : (
                    <>
                      <td className="border-r border-slate-800 px-2 py-1 text-right">
                        {h.igstRate}%
                      </td>
                      <td className="border-r border-slate-800 px-2 py-1 text-right">
                        {h.igstAmount.toFixed(2)}
                      </td>
                    </>
                  )}
                  <td className="px-2 py-1 text-right font-semibold">{h.totalTax.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {/* Bank Details + Declaration + Signature Footer */}
          <div className="grid grid-cols-12 text-[10px]">
            <div className="col-span-7 border-r border-slate-800 p-3 space-y-2">
              {company.bankName && (
                <div>
                  <div className="font-bold uppercase text-navy-900">Company&apos;s Bank Details</div>
                  <div className="mt-0.5 space-y-0.5">
                    <div>
                      <strong>A/c Holder:</strong> {company.bankAccountHolder || company.companyName}
                    </div>
                    <div>
                      <strong>Bank Name:</strong> {company.bankName}
                      {company.bankBranch ? `, ${company.bankBranch}` : ''}
                    </div>
                    <div>
                      <strong>A/c No.:</strong>{' '}
                      <span className="font-mono">{company.bankAccountNumber || '—'}</span> &nbsp;|&nbsp;{' '}
                      <strong>IFSC:</strong>{' '}
                      <span className="font-mono">{company.bankIfsc || '—'}</span>
                    </div>
                    {company.upiId && (
                      <div>
                        <strong>UPI ID:</strong> {company.upiId}
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div>
                <div className="font-bold underline">Declaration</div>
                <p className="mt-0.5 text-slate-700">{company.invoiceDeclaration}</p>
              </div>

              {company.invoiceTerms && (
                <div>
                  <div className="font-bold">Terms &amp; Conditions</div>
                  <p className="mt-0.5 whitespace-pre-line text-slate-600">
                    {company.invoiceTerms}
                  </p>
                </div>
              )}
            </div>

            <div className="col-span-5 flex flex-col justify-between p-3 text-right">
              <div className="font-bold text-navy-900">for {company.companyName}</div>
              <div className="mt-14 border-t border-slate-400 pt-1 text-center font-semibold text-slate-700">
                Authorised Signatory
              </div>
            </div>
          </div>
        </div>

        <p className="mt-2 text-center text-[9.5px] text-slate-500">
          This is a Computer Generated GST Invoice &middot; {company.companyName} ({company.tagline}
          )
        </p>
      </div>
      </div>

      {/* Payment Allocations (screen-only reference) */}
      {payments.length > 0 && (
        <div className="no-print rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <h3 className="text-sm font-bold text-navy-900">Recorded Payments for This Invoice</h3>
          <div className="mt-3 divide-y divide-slate-100 text-xs">
            {payments.map((p) => (
              <div key={p.allocationId} className="flex items-center justify-between py-2">
                <div>
                  <span className="font-mono font-semibold text-navy-900">{p.receiptNumber}</span>
                  <span className="ml-2 text-slate-500">
                    {formatDateIN(p.paymentDate)} &middot; {p.paymentMethod}
                  </span>
                </div>
                <span className="font-semibold text-emerald-700">
                  {formatINR(p.allocatedAmount)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
      {/* Audited Notes / Dispatch Metadata Modal */}
      {notesModalOpen && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl space-y-4">
            <h2 className="text-lg font-bold text-navy-900">
              Edit Dispatch &amp; Notes ({invoice.invoiceNumber})
            </h2>
            <p className="text-xs text-slate-500">
              GST amounts, line items, and invoice totals remain locked for tax compliance. All changes here are saved to the audit log.
            </p>
            <form onSubmit={handleSaveMetadata} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Due Date</label>
                  <input
                    type="date"
                    value={metaForm.dueDate}
                    onChange={(e) => setMetaForm({ ...metaForm, dueDate: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Payment Terms</label>
                  <input
                    type="text"
                    value={metaForm.paymentTerms}
                    onChange={(e) => setMetaForm({ ...metaForm, paymentTerms: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Dispatch Doc #</label>
                  <input
                    type="text"
                    value={metaForm.dispatchDocNumber}
                    onChange={(e) => setMetaForm({ ...metaForm, dispatchDocNumber: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Dispatched Through</label>
                  <input
                    type="text"
                    value={metaForm.dispatchThrough}
                    onChange={(e) => setMetaForm({ ...metaForm, dispatchThrough: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Destination</label>
                  <input
                    type="text"
                    value={metaForm.destination}
                    onChange={(e) => setMetaForm({ ...metaForm, destination: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Invoice Notes</label>
                <textarea
                  rows={2}
                  value={metaForm.notes}
                  onChange={(e) => setMetaForm({ ...metaForm, notes: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Audit Reason *
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={metaForm.editReason}
                  onChange={(e) => setMetaForm({ ...metaForm, editReason: e.target.value })}
                  placeholder="e.g., Added courier LR number & hospital dispatch note"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setNotesModalOpen(false)}
                  className="min-h-[42px] rounded-lg border border-slate-300 px-4 py-2 text-sm"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionBusy}
                  className="min-h-[42px] rounded-lg bg-navy-900 px-4 py-2 text-sm font-semibold text-white hover:bg-navy-800 disabled:opacity-50"
                >
                  {actionBusy ? 'Saving...' : 'Save Audited Update'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
