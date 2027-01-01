import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  listProducts, listCategories, listCustomers, reserveBill, finalizeBill, holdBill,
  getHeldBills, discardHeldBill, getCurrentShift, openShift,
  getBillReceipt, markBillPrinted, listPrintProfiles, getSettings,
  type RenderedReceipt,
  lookupProduct,
  type Product, type Category, type Bill, type Shift, type Customer,
  type PrintProfile, type BillItemInput, type PaymentInput, type ShopSettings,
} from '../api/endpoints';
import { formatReceipt } from '../print/formatReceipt';
import { forgetPendingSale, readPendingSales, rememberPendingSale, type PendingSale } from '../print/pendingSale';
import { useAuth } from '../store/auth';
import { useSidebar } from '../store/sidebar';
import QtyPicker from '../components/QtyPicker';
import NumericKeypad from '../components/NumericKeypad';
import { looksLikeBarcode, useBarcodeScanner } from '../hooks/useBarcodeScanner';

interface CartLine extends BillItemInput {
  key: number;
  name: string;         // display name
  displayQty: string;   // e.g. "500ml", "1L", "2 pcs"
  unit: string;         // base unit
}

type PayMode = 'CASH' | 'UPI' | 'CREDIT';
const CASH_DENOMINATIONS = [10, 20, 50, 100, 200, 500];

export default function Billing() {
  const navigate = useNavigate();
  const user = useAuth((s) => s.user);
  const { setCollapsed } = useSidebar();

  // Auto-collapse sidebar when billing screen opens
  useEffect(() => {
    setCollapsed(true);
    return () => setCollapsed(false); // restore when leaving
  }, [setCollapsed]);

  // ── Master data ──────────────────────────────────────────────
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [profiles, setProfiles] = useState<PrintProfile[]>([]);
  const [shopSettings, setShopSettings] = useState<ShopSettings | null>(null);
  const [shift, setShift] = useState<Shift | null>(null);
  const [shiftLoading, setShiftLoading] = useState(true);

  // ── Cart ─────────────────────────────────────────────────────
  const [cart, setCart] = useState<CartLine[]>([]);
  const [discount, setDiscount] = useState(0);

  // ── UI state ─────────────────────────────────────────────────
  const [search, setSearch] = useState('');
  const [activeCat, setActiveCat] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [customerQuery, setCustomerQuery] = useState('');
  const [customerHits, setCustomerHits] = useState<Customer[]>([]);
  const searchRef = useRef<HTMLInputElement>(null);
  const customerRef = useRef<HTMLInputElement>(null);
  const searchStateRef = useRef('');
  const cashRef = useRef('');
  const discountRef = useRef(0);
  const searchSnap = useRef('');
  const cashSnap = useRef('');
  const discountSnap = useRef(0);
  const customerQueryRef = useRef('');
  const customerSnap = useRef('');
  customerQueryRef.current = customerQuery;

  // Qty picker state
  const [pickerProduct, setPickerProduct] = useState<Product | null>(null);
  // Keypad for editing an existing cart line
  const [editingLine, setEditingLine] = useState<CartLine | null>(null);

  // ── Payment ──────────────────────────────────────────────────
  const [payMode, setPayMode] = useState<PayMode>('CASH');
  const [cashGiven, setCashGiven] = useState('');
  searchStateRef.current = search;
  cashRef.current = cashGiven;
  discountRef.current = discount;
  const [splitPayments, setSplitPayments] = useState<PaymentInput[]>([]);
  const [isSplit, setIsSplit] = useState(false);

  // ── Held bills ───────────────────────────────────────────────
  const [heldBills, setHeldBills] = useState<Bill[]>([]);
  const [showHeld, setShowHeld] = useState(false);

  // ── Print ────────────────────────────────────────────────────
  const [profileId, setProfileId] = useState<number | undefined>();

  // ── Status ───────────────────────────────────────────────────
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [pendingSave, setPendingSave] = useState<{
    billId: number;
    billNo: string;
    items: BillItemInput[];
    payments: PaymentInput[];
  } | null>(null);
  const [lastBill, setLastBill] = useState<{
    id: number; billNo: string; tokenNo: number; total: number; change: number;
  } | null>(null);
  const busyRef = useRef(false);
  const slipCache = useRef<{ billId: number; receipt: RenderedReceipt; printerName: string } | null>(null);

  // ── Init ─────────────────────────────────────────────────────
  useEffect(() => {
    void (async () => {
      try {
        const [p, c, pr, settings] = await Promise.all([
          listProducts(), listCategories(), listPrintProfiles(), getSettings(),
        ]);
        setProducts(p);
        setCategories(c);
        setProfiles(pr);
        setShopSettings(settings);
        const def = pr.find((x) => x.isDefault);
        if (def) setProfileId(def.id);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Load failed');
      }

      setShiftLoading(true);
      try { setShift(await getCurrentShift()); }
      catch { setShift(null); }
      finally { setShiftLoading(false); }
    })();
    setTimeout(() => searchRef.current?.focus(), 100);
  }, []);

  useEffect(() => {
    if (!window.desktop?.onPrintFailed) return;
    return window.desktop.onPrintFailed((message) => {
      setError(`Print: ${message}. Use Reprint.`);
    });
  }, []);

  useEffect(() => {
    const queued = readPendingSales();
    if (queued.length === 0) return;
    void (async () => {
      for (const sale of queued) {
        try {
          await finalizeBill(sale.billId, { items: sale.items, payments: sale.payments });
          forgetPendingSale(sale.billId);
        } catch (err) {
          setPendingSave(sale);
          const detail = err instanceof Error ? err.message : 'Bill save failed';
          setError(`Sale not saved for ${sale.billNo}. Press Save again. ${detail}`);
        }
      }
      void listProducts().then(setProducts).catch(() => {});
    })();
  }, []);

  // ── Keyboard shortcuts ────────────────────────────────────────
  // Electron delivers F1–F12 over IPC because Windows keeps F10, F11, and F12
  // for the menu, fullscreen, and DevTools. The DOM listener covers Escape
  // and a browser preview, where those keys are not taken.
  const lastShortcut = useRef<{ key: string; at: number }>({ key: '', at: 0 });
  const runShortcut = (key: string) => {
    const now = Date.now();
    // Windows can deliver the same key twice: once from the system hook and
    // once to the page. One press must bill only once.
    if (lastShortcut.current.key === key && now - lastShortcut.current.at < 400) return;
    lastShortcut.current = { key, at: now };
    if (pickerProduct || editingLine || showHeld) return;
    if (key === 'F2') { searchRef.current?.focus(); searchRef.current?.select(); }
    if (key === 'F4') { customerRef.current?.focus(); }
    if (key === 'F9') void handleHold();
    if (key === 'F10' || key === 'F12') void handleSaveBill();
    if (key === 'Escape') { setSearch(''); searchRef.current?.focus(); }
  };
  const shortcutRef = useRef(runShortcut);
  shortcutRef.current = runShortcut;

  useEffect(() => {
    if (!window.desktop?.onFunctionKey) return;
    return window.desktop.onFunctionKey((key) => shortcutRef.current(key));
  }, []);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const key = ['F2', 'F4', 'F9', 'F10', 'F12', 'Escape'].find((name) => name === e.key || name === e.code);
      if (!key) return;
      e.preventDefault();
      e.stopPropagation();
      shortcutRef.current(key);
    }
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  async function loadHeld() {
    try { setHeldBills(await getHeldBills()); } catch { /* ignore */ }
  }

  // ── Cart helpers ──────────────────────────────────────────────
  function isLoose(product: Product) {
    return product.itemType !== 'SERVICE' && ['l', 'kg', 'g', 'ml'].includes(product.unit.trim().toLowerCase());
  }

  /** Packet and barcoded items go straight in. Loose milk and weight still open the qty picker. */
  function quickAdd(product: Product) {
    if (isLoose(product) && !product.isBarcoded) {
      setPickerProduct(product);
      return;
    }
    addToCart(1, `1${product.unit}`, product);
  }

  function selectCategory(name: string) {
    setActiveCat(name);
    setSearch('');
    searchRef.current?.focus();
  }

  function addToCart(qty: number, displayLabel: string, product: Product) {
    setCart((prev) => {
      const existing = prev.find((l) => l.productId === product.id);
      if (existing) {
        // Merge into the existing line
        const newQty = existing.qty + qty;
        return prev.map((l) =>
          l.productId === product.id
            ? { ...l, qty: newQty, displayQty: `${Math.round(newQty * 1000) / 1000}${product.unit}` }
            : l
        );
      }
      return [
        ...prev,
        {
          key: Date.now() + Math.random(),
          productId: product.id,
          name: product.printName ?? product.name,
          displayQty: displayLabel,
          unit: product.unit,
          qty,
          unitPrice: product.price,
        },
      ];
    });
    setPickerProduct(null);
    setError('');
    setLastBill(null);
    searchRef.current?.focus();
  }

  function updateLineQty(key: number, qty: number, displayLabel: string) {
    if (qty <= 0) {
      setCart((c) => c.filter((l) => l.key !== key));
    } else {
      setCart((c) => c.map((l) => l.key === key ? { ...l, qty, displayQty: displayLabel } : l));
    }
    setEditingLine(null);
  }

  function incrLine(key: number, unit: string) {
    const step = ['L', 'kg'].includes(unit) ? 0.5 : 1;
    setCart((c) => c.map((l) => {
      if (l.key !== key) return l;
      const newQty = Math.round((l.qty + step) * 1000) / 1000;
      return { ...l, qty: newQty, displayQty: `${newQty}${unit}` };
    }));
  }

  function decrLine(key: number, unit: string) {
    const step = ['L', 'kg'].includes(unit) ? 0.5 : 1;
    setCart((c) => {
      return c.reduce<CartLine[]>((acc, l) => {
        if (l.key !== key) { acc.push(l); return acc; }
        const newQty = Math.round((l.qty - step) * 1000) / 1000;
        if (newQty > 0) acc.push({ ...l, qty: newQty, displayQty: `${newQty}${unit}` });
        return acc;
      }, []);
    });
  }

  function removeFromCart(key: number) {
    setCart((c) => c.filter((l) => l.key !== key));
  }

  // ── Totals ────────────────────────────────────────────────────
  const subtotal = cart.reduce((s, l) => s + l.qty * l.unitPrice, 0);
  const total = Math.max(0, subtotal - discount);
  const cashNum = parseFloat(cashGiven) || 0;
  const change = !isSplit && payMode === 'CASH' ? Math.max(0, cashNum - total) : 0;

  // ── Filtered products ─────────────────────────────────────────
  const query = search.trim().toLowerCase();
  const activeProducts = useMemo(
    () => products.filter((p) => p.isActive),
    [products],
  );
  const visibleCategories = useMemo(
    () => categories.filter((c) => c.isActive && activeProducts.some((p) => p.category === c.name)),
    [categories, activeProducts],
  );
  const fastProducts = useMemo(() => {
    const rank = (category: string) => {
      const name = category.toLowerCase();
      if (name.includes('milk')) return 0;
      if (name.includes('curd') || name.includes('dahi')) return 1;
      if (name.includes('paneer')) return 2;
      if (name.includes('ghee')) return 3;
      return 4;
    };
    const ranked = [...activeProducts]
      .sort((a, b) => rank(a.category) - rank(b.category) || a.name.localeCompare(b.name));
    const preferred = ranked.filter((p) => rank(p.category) < 4);
    return (preferred.length > 0 ? preferred : ranked).slice(0, 8);
  }, [activeProducts]);
  const filtered = activeProducts.filter((p) => {
    if (!query && activeCat && p.category !== activeCat) return false;
    if (!query) return true;
    return p.name.toLowerCase().includes(query)
      || (p.printName ?? '').toLowerCase().includes(query)
      || (p.barcode ?? '').toLowerCase().includes(query);
  });

  // ── Barcode scan handler ──────────────────────────────────────
  // When Enter is pressed in the search box, check if the value looks like
  // a barcode (8+ digits) and do a fast lookup. Otherwise filter tiles.
  async function handleSearchEnter(value: string) {
    const trimmed = value.trim();
    if (!trimmed) return;

    if (looksLikeBarcode(trimmed)) {
      // Try barcode lookup first
      try {
        const product = await lookupProduct({ barcode: trimmed });
        setSearch('');
        quickAdd(product);
        return;
      } catch {
        // Not found by barcode — fall through to show "not found" error
        setError(`Barcode not found: ${trimmed}`);
        return;
      }
    }

    // Not a barcode — if exactly one product matches, add it the same way as a tap
    if (filtered.length === 1) {
      setSearch('');
      quickAdd(filtered[0]);
    }
  }

  async function refreshCatalog() {
    setRefreshing(true);
    try {
      const [p, c] = await Promise.all([listProducts(), listCategories()]);
      setProducts(p);
      setCategories(c);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Refresh failed');
    } finally {
      setRefreshing(false);
    }
  }

  function clearCart() {
    setCart([]);
    setDiscount(0);
    setCashGiven('');
    setSplitPayments([]);
    setIsSplit(false);
    setConfirmClear(false);
    setCustomer(null);
    setCustomerQuery('');
    setCustomerHits([]);
    setError('');
    searchRef.current?.focus();
  }

  useEffect(() => {
    const q = customerQuery.trim();
    if (q.length < 1) {
      setCustomerHits([]);
      return;
    }
    const t = window.setTimeout(() => {
      void listCustomers(q).then(setCustomerHits).catch(() => setCustomerHits([]));
    }, 200);
    return () => window.clearTimeout(t);
  }, [customerQuery]);

  const scanBlocked = Boolean(pickerProduct || editingLine || showHeld);
  useBarcodeScanner(!scanBlocked, {
    onPrime: () => {
      searchSnap.current = searchStateRef.current;
      cashSnap.current = cashRef.current;
      discountSnap.current = discountRef.current;
      customerSnap.current = customerQueryRef.current;
    },
    onLeak: (target) => {
      const field = (target as HTMLInputElement | null)?.name;
      if (field === 'cashGiven') setCashGiven(cashSnap.current);
      if (field === 'discount') setDiscount(discountSnap.current);
      if (field === 'customerSearch') setCustomerQuery(customerSnap.current);
      setSearch(searchSnap.current);
    },
    onProgress: (code) => {
      if (looksLikeBarcode(code)) setSearch(code);
    },
    onScan: (code) => {
      setSearch('');
      void handleSearchEnter(code);
    },
    onAbort: () => {
      setSearch(searchSnap.current);
      setCashGiven(cashSnap.current);
      setDiscount(discountSnap.current);
      setCustomerQuery(customerSnap.current);
    },
  });

  // ── Print ─────────────────────────────────────────────────────
  const handlePrint = useCallback(async (billId: number) => {
    if (!profileId) return;
    try {
      const cached = slipCache.current?.billId === billId ? slipCache.current : null;
      const receipt = cached?.receipt ?? await getBillReceipt(billId, profileId);
      const settings = cached ? null : await getSettings();
      const result = await window.desktop.printReceipt({
        lines: receipt.lines,
        tokenLines: receipt.tokenLines,
        profile: receipt.profile,
        printerName: (cached?.printerName ?? settings?.printerName ?? '').trim(),
      });
      if (!result.success) {
        setError(`Print: ${result.error ?? 'failed'}`);
        return;
      }
      await markBillPrinted(billId);
    } catch (err) {
      setError(`Print: ${err instanceof Error ? err.message : 'failed'}`);
    }
  }, [profileId]);

  function clearCounter() {
    setCart([]);
    setDiscount(0);
    setCashGiven('');
    setSplitPayments([]);
    setSearch('');
    setCustomer(null);
    setCustomerQuery('');
    setCustomerHits([]);
    setIsSplit(false);
    setPayMode('CASH');
    searchRef.current?.focus();
  }

  function queueSaleSave(sale: PendingSale) {
    void finalizeBill(sale.billId, { items: sale.items, payments: sale.payments })
      .then(() => {
        forgetPendingSale(sale.billId);
        setPendingSave((current) => (current?.billId === sale.billId ? null : current));
        void listProducts().then(setProducts).catch(() => {});
      })
      .catch((err: unknown) => {
        setPendingSave(sale);
        const detail = err instanceof Error ? err.message : 'Bill save failed';
        setError(`Sale not saved for ${sale.billNo}. Press Save again. ${detail}`);
      });
  }

  // ── Save bill ─────────────────────────────────────────────────
  // Reserve the number, send the slip, clear the cart, then write the sale.
  async function handleSaveBill() {
    if (busyRef.current) return;
    if (cart.length === 0) { setError('Cart is empty'); return; }
    if (!user) return;
    // Lock before the first await so a second F10 cannot start another bill.
    busyRef.current = true;
    setSaving(true);
    setError('');
    const config = await window.desktop.getConfig();
    const stop = (message?: string) => {
      busyRef.current = false;
      setSaving(false);
      if (message) setError(message);
    };
    if (!config.counterId) {
      stop();
      navigate('/setup');
      return;
    }

    const payments: PaymentInput[] = isSplit
      ? splitPayments.filter((p) => p.amount > 0)
      : [{ method: payMode, amount: payMode === 'CASH' ? Math.max(total, cashNum) : total }];

    if (payments.length === 0) { stop('Add a payment'); return; }
    const creditAmount = payments.filter((p) => p.method === 'CREDIT').reduce((s, p) => s + p.amount, 0);
    if (creditAmount > 0 && !customer) {
      stop('Select a customer for a credit sale');
      return;
    }

    const qtyByProduct = new Map<number, number>();
    for (const line of cart) {
      qtyByProduct.set(line.productId, (qtyByProduct.get(line.productId) ?? 0) + line.qty);
    }
    for (const [productId, qty] of qtyByProduct) {
      const product = products.find((row) => row.id === productId);
      if (!product) { stop('A product in the cart is no longer available'); return; }
      if (product.itemType !== 'SERVICE' && product.stockQty < qty) {
        stop(`Insufficient stock for "${product.name}". Available: ${product.stockQty}`);
        return;
      }
    }

    const items = cart.map((l) => ({ productId: l.productId, qty: l.qty, unitPrice: l.unitPrice }));
    const profile = profiles.find((row) => row.id === profileId);
    try {
      const settings = shopSettings ?? await getSettings();
      if (!shopSettings) setShopSettings(settings);

      const reserved = await reserveBill({
        counterId: config.counterId,
        shiftId: shift?.id,
        customerId: customer?.id,
        items,
        payments,
        discount: discount || undefined,
      });
      const sale: PendingSale = { billId: reserved.id, billNo: reserved.billNo, items, payments };
      rememberPendingSale(sale);
      setLastBill({
        id: reserved.id,
        billNo: reserved.billNo,
        tokenNo: reserved.tokenNo,
        total: reserved.total,
        change: reserved.change,
      });

      let receipt: RenderedReceipt | null = null;
      if (profile) {
        const slipSubtotal = cart.reduce((sum, line) => sum + line.qty * line.unitPrice, 0);
        receipt = formatReceipt({
          billNo: reserved.billNo,
          tokenNo: reserved.tokenNo,
          createdAt: reserved.createdAt,
          counterName: reserved.counterName,
          cashierName: reserved.cashierName,
          customer: customer ? { name: customer.name, phone: customer.phone } : null,
          items: cart.map((line) => {
            const product = products.find((row) => row.id === line.productId);
            return {
              name: line.name,
              unit: line.unit,
              qty: line.qty,
              unitPrice: line.unitPrice,
              subtotal: line.qty * line.unitPrice,
              mrp: product?.mrp,
              hsnCode: product?.hsnCode,
            };
          }),
          subtotal: slipSubtotal,
          discount,
          total,
          payments,
        }, settings, profile);
        slipCache.current = {
          billId: reserved.id,
          receipt,
          printerName: (settings.printerName ?? '').trim(),
        };
      }

      // Unlock the counter before the printer runs. The hidden print window
      // was taking focus, so F10 and the product buttons stopped receiving input.
      clearCounter();
      busyRef.current = false;
      setSaving(false);
      queueSaleSave(sale);

      if (receipt) {
        const printedId = reserved.id;
        void window.desktop.printReceipt({
          lines: receipt.lines,
          tokenLines: receipt.tokenLines,
          profile: receipt.profile,
          printerName: (settings.printerName ?? '').trim(),
        }).then((result) => {
          if (!result.success) {
            setError(`Print: ${result.error ?? 'failed'}. Use Reprint.`);
            return;
          }
          void markBillPrinted(printedId).catch(() => {});
        }).catch((err: unknown) => {
          setError(`Print: ${err instanceof Error ? err.message : 'failed'}. Use Reprint.`);
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bill failed');
    } finally {
      busyRef.current = false;
      setSaving(false);
    }
  }

  async function handleRetrySave() {
    if (!pendingSave || retrying) return;
    setRetrying(true);
    try {
      await finalizeBill(pendingSave.billId, {
        items: pendingSave.items,
        payments: pendingSave.payments,
      });
      forgetPendingSale(pendingSave.billId);
      setPendingSave(null);
      setError('');
      void listProducts().then(setProducts).catch(() => {});
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bill save failed');
    } finally {
      setRetrying(false);
    }
  }

  // ── Hold ──────────────────────────────────────────────────────
  async function handleHold() {
    if (cart.length === 0) return;
    const config = await window.desktop.getConfig();
    if (!config.counterId) return;
    try {
      await holdBill({
        counterId: config.counterId,
        shiftId: shift?.id,
        customerId: customer?.id,
        items: cart.map((l) => ({ productId: l.productId, qty: l.qty, unitPrice: l.unitPrice })),
        discount: discount || undefined,
      });
      setCart([]); setDiscount(0); setCashGiven('');
      setCustomer(null); setCustomerQuery(''); setCustomerHits([]);
      setError(''); setLastBill(null);
    } catch (err) { setError(err instanceof Error ? err.message : 'Hold failed'); }
  }

  async function resumeHeld(bill: Bill) {
    const prod = (id: number) => products.find((p) => p.id === id);
    setCart(bill.items.map((i) => ({
      key: Date.now() + i.id,
      productId: i.product ? prod(0)?.id ?? 0 : 0, // will fix below
      name: i.product.printName ?? i.product.name,
      displayQty: `${i.qty}`,
      unit: i.product.unit,
      qty: i.qty,
      unitPrice: i.unitPrice,
    })));
    // Actually map by product name
    setCart(bill.items.map((i) => ({
      key: Date.now() + i.id + Math.random(),
      productId: products.find((p) => (p.printName ?? p.name) === (i.product.printName ?? i.product.name))?.id ?? 0,
      name: i.product.printName ?? i.product.name,
      displayQty: `${i.qty}${i.product.unit}`,
      unit: i.product.unit,
      qty: i.qty,
      unitPrice: i.unitPrice,
    })));
    if (bill.customer?.id) {
      setCustomer({
        id: bill.customer.id,
        name: bill.customer.name,
        phone: bill.customer.phone,
        address: null,
        balance: 0,
        isActive: true,
      });
    }
    await discardHeldBill(bill.id);
    await loadHeld();
    setShowHeld(false);
  }

  async function handleOpenShift() {
    try { setShift(await openShift(0)); }
    catch (err) { setError(err instanceof Error ? err.message : 'Cannot open shift'); }
  }

  if (shiftLoading) return <div className="center-screen">Loading…</div>;

  return (
    <div className="billing-layout">

      {/* ── Categories (GoFrugal-style rail) ─────────────── */}
      <aside className="billing-cats">
        <button
          type="button"
          className={`cat-btn ${activeCat === '' && !query ? 'active' : ''}`}
          onClick={() => selectCategory('')}
        >
          All
        </button>
        {visibleCategories.map((c) => (
          <button
            key={c.id}
            type="button"
            className={`cat-btn ${activeCat === c.name && !query ? 'active' : ''}`}
            onClick={() => selectCategory(c.name)}
          >
            {c.name}
          </button>
        ))}
      </aside>

      {/* ── CENTER: products ─────────────────────────────── */}
      <div className="billing-products">

        {/* Search bar + controls */}
        <div style={{ display: 'flex', gap: 8, marginBottom: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <input
            ref={searchRef}
            className="input-sm"
            placeholder="Search or scan barcode…"
            style={{ flex: 1, minWidth: 140 }}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleSearchEnter(search);
              }
            }}
          />
          <button
            className="btn btn-sm btn-secondary"
            onClick={() => void refreshCatalog()}
            disabled={refreshing}
            title="Reload products. The cart stays as it is."
          >
            {refreshing ? '…' : '↻ Refresh'}
          </button>
          <button
            className="btn btn-sm btn-secondary"
            onClick={() => { setShowHeld(true); void loadHeld(); }}
          >
            📋 Held
          </button>
          {!shift ? (
            <button className="btn btn-sm" onClick={handleOpenShift}>Open Shift</button>
          ) : (
            <span className="muted" style={{ fontSize: 11 }}>Shift #{shift.id}</span>
          )}
        </div>

        {fastProducts.length > 0 && !query && (
          <div className="fast-row">
            {fastProducts.map((p) => (
              <button
                key={p.id}
                type="button"
                className="fast-chip"
                onClick={() => quickAdd(p)}
              >
                <span className="fast-chip-name">{p.printName ?? p.name}</span>
                <span className="fast-chip-price">₹{p.price}</span>
              </button>
            ))}
          </div>
        )}

        {query && (
          <div className="muted" style={{ marginBottom: 6, fontSize: 11 }}>
            Searching all categories
          </div>
        )}

        {/* Product tiles */}
        <div className="product-grid">
          {filtered.map((p) => (
            <button
              key={p.id}
              className="product-tile"
              onClick={() => quickAdd(p)}
            >
              <div className="product-tile-name">{p.printName ?? p.name}</div>
              <div className="product-tile-price">₹{p.price}/{p.unit}</div>
              <div className="product-tile-stock">
                {p.itemType === 'SERVICE' ? <span className="pill">Service</span> :
                  <span className={p.stockQty <= p.lowStockAt ? 'pill pill-low' : 'pill'}>
                    {p.stockQty}{p.unit}
                  </span>}
              </div>
            </button>
          ))}
          {filtered.length === 0 && <p className="muted">No products match.</p>}
        </div>

        {/* Keyboard shortcuts hint */}
        <div style={{ marginTop: 8, fontSize: 11, color: 'var(--text-dim)' }}>
          F2 search &nbsp;·&nbsp; F4 customer &nbsp;·&nbsp; F9 hold &nbsp;·&nbsp; F10 or F12 bill &amp; print &nbsp;·&nbsp; Esc clear search
          <br />
          Packet items add on one tap. Milk and kg items open the quantity picker.
        </div>
      </div>

      {/* ── RIGHT: cart + payment ─────────────────────────── */}
      <div className="billing-cart">
        <div className="billing-cart-header" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span>
            🛒 Cart
            {cart.length > 0 && (
              <span className="muted" style={{ fontWeight: 400, fontSize: 13, marginLeft: 8 }}>
                {cart.length} item{cart.length > 1 ? 's' : ''}
              </span>
            )}
          </span>
          <span style={{ flex: 1 }} />
          {confirmClear ? (
            <>
              <button className="btn btn-sm" onClick={clearCart}>Clear cart</button>
              <button className="btn btn-sm btn-secondary" onClick={() => setConfirmClear(false)}>Keep</button>
            </>
          ) : (
            <button
              className="btn btn-sm btn-secondary"
              disabled={cart.length === 0}
              onClick={() => setConfirmClear(true)}
            >
              Clear
            </button>
          )}
        </div>

        <div style={{ padding: '8px 14px', borderBottom: '1px solid var(--border)' }}>
          {customer ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ flex: 1, fontSize: 13 }}>
                {customer.name}
                <span className="muted"> · {customer.phone ?? 'no phone'}</span>
                {customer.balance > 0 && (
                  <span style={{ color: 'var(--danger)' }}> · due ₹{customer.balance.toFixed(2)}</span>
                )}
              </span>
              <button className="link-btn" onClick={() => setCustomer(null)}>Remove</button>
            </div>
          ) : (
            <div style={{ position: 'relative' }}>
              <input
                ref={customerRef}
                className="input-sm"
                name="customerSearch"
                style={{ width: '100%' }}
                placeholder="Customer (required for credit)"
                value={customerQuery}
                autoComplete="off"
                onChange={(e) => setCustomerQuery(e.target.value)}
              />
              {customerHits.length > 0 && (
                <div style={{
                  position: 'absolute', zIndex: 5, left: 0, right: 0, top: '100%',
                  background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 6,
                  maxHeight: 160, overflow: 'auto',
                }}>
                  {customerHits.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className="link-btn"
                      style={{ display: 'block', width: '100%', textAlign: 'left', padding: '6px 8px' }}
                      onClick={() => {
                        setCustomer(c);
                        setCustomerQuery('');
                        setCustomerHits([]);
                      }}
                    >
                      {c.name}{c.phone ? ` · ${c.phone}` : ''}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Cart items */}
        <div className="billing-cart-items">
          {cart.length === 0 ? (
            <p className="muted" style={{ padding: '20px 14px', textAlign: 'center' }}>
              Tap a product to add
            </p>
          ) : (
            cart.map((line) => (
              <div key={line.key} className="cart-item">
                <div>
                  <div className="cart-item-name" title={line.name}>{line.name}</div>
                  <div className="muted" style={{ fontSize: 11 }}>
                    ₹{line.unitPrice}/{line.unit}
                  </div>
                </div>
                {/* Qty editor */}
                <div className="qty-editor">
                  <button className="qty-btn" onClick={() => decrLine(line.key, line.unit)}>−</button>
                  <span
                    className="qty-display"
                    title="Tap to edit"
                    onClick={() => setEditingLine(line)}
                  >
                    {line.displayQty}
                  </span>
                  <button className="qty-btn" onClick={() => incrLine(line.key, line.unit)}>+</button>
                </div>
                <div className="cart-item-subtotal">
                  ₹{(line.qty * line.unitPrice).toFixed(2)}
                </div>
                <button className="cart-item-remove" onClick={() => removeFromCart(line.key)}>✕</button>
              </div>
            ))
          )}
        </div>

        {/* Footer: totals + payment + actions */}
        <div className="billing-cart-footer">
          {/* Discount */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <span className="muted" style={{ fontSize: 13, flex: 1 }}>Discount</span>
            <input
              type="number"
              min="0"
              step="any"
              name="discount"
              value={discount || ''}
              onChange={(e) => setDiscount(Number(e.target.value) || 0)}
              placeholder="0"
              style={{
                width: 80, padding: '4px 8px',
                background: 'var(--surface-2)', border: '1px solid var(--border)',
                borderRadius: 6, color: 'var(--text)', textAlign: 'right',
              }}
            />
          </div>

          {/* Total */}
          <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, fontSize: 20, marginBottom: 12 }}>
            <span>TOTAL</span>
            <span style={{ color: 'var(--accent)' }}>₹{total.toFixed(2)}</span>
          </div>

          {/* Payment mode buttons */}
          <div className="payment-modes">
            {(['CASH','UPI','CREDIT'] as PayMode[]).map((m) => (
              <button
                key={m}
                className={`pay-mode-btn ${!isSplit && payMode === m ? 'active' : ''}`}
                onClick={() => { setPayMode(m); setIsSplit(false); }}
              >
                {m}
              </button>
            ))}
            <button
              className={`pay-mode-btn ${isSplit ? 'active' : ''}`}
              onClick={() => {
                setIsSplit(true);
                if (splitPayments.length === 0) setSplitPayments([{ method: 'CASH', amount: 0 }]);
              }}
            >
              SPLIT
            </button>
          </div>

          {/* Cash quick-pick denominations */}
          {!isSplit && payMode === 'CASH' && (
            <>
              <div className="cash-quick-grid">
                {CASH_DENOMINATIONS.filter((d) => d >= total - 0.01).slice(0, 5).map((d) => (
                  <button
                    key={d}
                    className="cash-quick-btn"
                    onClick={() => setCashGiven(String(d))}
                  >
                    ₹{d}
                  </button>
                ))}
                <button
                  className="cash-quick-btn"
                  style={{ fontWeight: 700 }}
                  onClick={() => setCashGiven(String(total))}
                >
                  Exact
                </button>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 4 }}>
                <span className="muted" style={{ fontSize: 13 }}>Cash given</span>
                <input
                  type="number"
                  step="any"
                  min="0"
                  name="cashGiven"
                  value={cashGiven}
                  onChange={(e) => setCashGiven(e.target.value)}
                  style={{
                    flex: 1, padding: '6px 10px',
                    background: 'var(--surface-2)', border: '1px solid var(--border)',
                    borderRadius: 6, color: 'var(--text)', textAlign: 'right', fontSize: 16,
                  }}
                />
              </div>
              {change > 0 && (
                <div style={{ textAlign: 'right', color: 'var(--accent)', fontWeight: 700, fontSize: 15, marginBottom: 4 }}>
                  Change: ₹{change.toFixed(2)}
                </div>
              )}
            </>
          )}

          {/* Split payment lines */}
          {isSplit && (
            <div style={{ marginBottom: 8 }}>
              {splitPayments.map((sp, i) => (
                <div key={i} style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
                  <select
                    className="input-sm"
                    style={{ width: 90 }}
                    value={sp.method}
                    onChange={(e) => setSplitPayments((s) =>
                      s.map((p, idx) => idx === i ? { ...p, method: e.target.value as PayMode } : p)
                    )}
                  >
                    <option>CASH</option><option>UPI</option><option>CREDIT</option>
                  </select>
                  <input
                    className="input-sm"
                    type="number"
                    step="any"
                    min="0"
                    value={sp.amount || ''}
                    onChange={(e) => setSplitPayments((s) =>
                      s.map((p, idx) => idx === i ? { ...p, amount: Number(e.target.value) } : p)
                    )}
                    style={{ flex: 1, textAlign: 'right' }}
                  />
                </div>
              ))}
              <button
                className="link-btn"
                onClick={() => setSplitPayments((s) => [...s, { method: 'CASH', amount: 0 }])}
              >
                + Add line
              </button>
            </div>
          )}

          {/* Print profile */}
          <select
            className="input-sm"
            style={{ width: '100%', marginBottom: 8 }}
            value={profileId ?? ''}
            onChange={(e) => setProfileId(e.target.value ? Number(e.target.value) : undefined)}
          >
            <option value="">No print</option>
            {profiles.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.paperWidthMm}mm)</option>)}
          </select>

          {/* Error */}
          {error && <div className="error" style={{ fontSize: 12, marginBottom: 8 }}>{error}</div>}
          {pendingSave && (
            <button
              className="btn btn-sm btn-secondary"
              style={{ width: '100%', marginBottom: 8 }}
              onClick={() => { void handleRetrySave(); }}
              disabled={retrying}
            >
              {retrying ? 'Saving…' : `Save again ${pendingSave.billNo}`}
            </button>
          )}

          {/* Last bill */}
          {lastBill && (
            <div className="success-note" style={{ fontSize: 12, marginBottom: 8 }}>
              ✓ {lastBill.billNo} · Token {lastBill.tokenNo} · ₹{lastBill.total.toFixed(2)}
              {lastBill.change > 0 && ` · Change ₹${lastBill.change.toFixed(2)}`}
              <button className="link-btn" style={{ marginLeft: 8 }} onClick={() => handlePrint(lastBill.id)}>
                Reprint
              </button>
            </div>
          )}

          {/* Action buttons */}
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              className="btn btn-sm btn-secondary"
              style={{ flex: 1 }}
              onClick={handleHold}
              disabled={cart.length === 0}
            >
              F9 Hold
            </button>
            <button
              className="bill-print-btn"
              style={{ flex: 2, marginTop: 0, padding: '10px', fontSize: 15 }}
              onClick={handleSaveBill}
              disabled={saving || cart.length === 0}
            >
              {saving ? (profileId ? 'Printing…' : 'Saving…') : `F10 / F12 Bill & Print ₹${total.toFixed(2)}`}
            </button>
          </div>
        </div>
      </div>

      {/* ── Qty Picker popup ──────────────────────────────── */}
      {pickerProduct && (
        <QtyPicker
          product={pickerProduct}
          onConfirm={(qty, label) => addToCart(qty, label, pickerProduct)}
          onCancel={() => setPickerProduct(null)}
        />
      )}

      {/* ── Keypad for editing existing cart line ─────────── */}
      {editingLine && (
        <NumericKeypad
          productName={editingLine.name}
          baseUnit={editingLine.unit}
          initialQty={editingLine.qty}
          price={editingLine.unitPrice}
          onConfirm={(qty, label) => updateLineQty(editingLine.key, qty, label)}
          onCancel={() => setEditingLine(null)}
        />
      )}

      {/* ── Held bills modal ──────────────────────────────── */}
      {showHeld && (
        <div className="modal-overlay" onClick={() => setShowHeld(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>Held Bills</h3>
            {heldBills.length === 0 ? (
              <p className="muted">No held bills.</p>
            ) : (
              <table>
                <thead><tr><th>Bill No</th><th>Items</th><th>Total</th><th></th></tr></thead>
                <tbody>
                  {heldBills.map((b) => (
                    <tr key={b.id}>
                      <td>{b.billNo}</td>
                      <td>{b.items.length}</td>
                      <td>₹{b.total.toFixed(2)}</td>
                      <td>
                        <button className="link-btn" onClick={() => resumeHeld(b)}>Resume</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <div className="modal-actions">
              <button className="btn btn-sm btn-secondary" onClick={() => setShowHeld(false)}>Close</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
