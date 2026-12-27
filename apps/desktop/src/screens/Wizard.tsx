import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import sfourLogo from '../../public/SFOUR_logo.png';
import {
  registerCounter,
  setupBulkCounters,
  listCountersPublic,
  initSetup,
  getSetupStatus,
  type Counter,
} from '../api/endpoints';
import { setApiBaseUrl } from '../api/client';
import { useBusiness, type BusinessType } from '../store/business';

// ── Types ──────────────────────────────────────────────────────────

interface CounterDraft {
  name: string;
  billPrefix: string;
}

type SetupMode = 'main' | 'join'; // main = server PC, join = counter PC

// ── Business type options ─────────────────────────────────────────
const BIZ_OPTIONS: { value: BusinessType; label: string; desc: string; icon: string }[] = [
  { value: 'GENERAL', label: 'General Retail / Kirana', desc: 'Grocery, stationery, any retail shop', icon: '🛒' },
  { value: 'DAIRY',   label: 'Dairy / Milk Shop',       desc: 'Milk, curd, ghee, farmer milk collection', icon: '🥛' },
  { value: 'SUPERMARKET', label: 'Supermarket',         desc: 'Barcode scanning, MRP, GST invoicing', icon: '🏪' },
];

// ── Server readiness gate ─────────────────────────────────────────
// Shows a "Server starting…" indicator while the embedded server is
// still booting. Polls /health every 2 seconds until it responds.
function ServerReadyGate({ serverAddress }: { serverAddress: string }) {
  const [status, setStatus] = useState<'checking' | 'ready' | 'slow'>('checking');

  useEffect(() => {
    let tries = 0;
    const check = async () => {
      try {
        const url = serverAddress.replace(/\/$/, '');
        const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(2000) });
        if (res.ok) { setStatus('ready'); return; }
      } catch { /* not ready yet */ }
      tries++;
      if (tries >= 5) setStatus('slow');
      setTimeout(() => void check(), 2000);
    };
    void check();
  }, [serverAddress]);

  if (status === 'ready') {
    return (
      <div style={{
        display: 'flex', alignItems: 'center', gap: 8,
        padding: '8px 12px', marginBottom: 14,
        background: 'rgba(46,160,67,0.1)',
        border: '1px solid rgba(46,160,67,0.4)',
        borderRadius: 8, fontSize: 13, color: 'var(--accent)',
      }}>
        ✓ Server is running — ready to create account
      </div>
    );
  }

  if (status === 'slow') {
    return (
      <div style={{
        padding: '8px 12px', marginBottom: 14,
        background: 'rgba(209,36,47,0.08)',
        border: '1px solid rgba(209,36,47,0.3)',
        borderRadius: 8, fontSize: 13, color: 'var(--danger)',
      }}>
        ⚠ Server is taking longer than expected. Please wait…
        <br />
        <span style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 4, display: 'block' }}>
          If this persists, restart the app and try again.
        </span>
      </div>
    );
  }

  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 8,
      padding: '8px 12px', marginBottom: 14,
      background: 'var(--surface-2)',
      border: '1px solid var(--border)',
      borderRadius: 8, fontSize: 13, color: 'var(--text-dim)',
    }}>
      <span style={{ animation: 'spin 1s linear infinite', display: 'inline-block' }}>↻</span>
      Server starting… please wait (usually takes 3–5 seconds)
    </div>
  );
}

// ── Step progress dots ────────────────────────────────────────────
function StepDots({ total, current }: { total: number; current: number }) {
  return (
    <div className="wizard-steps">
      {Array.from({ length: total }, (_, i) => (
        <div
          key={i}
          className={`wizard-step-dot ${i < current ? 'done' : i === current ? 'active' : ''}`}
        />
      ))}
    </div>
  );
}

// ── Main wizard component ─────────────────────────────────────────
export default function Wizard() {
  const navigate = useNavigate();
  const { setType: setBizType } = useBusiness();

  const TOTAL_STEPS = 6;  // 0=Welcome 1=BizType 2=Shop 3=Counters 4=Account 5=Done
  const [step, setStep] = useState(0);

  // Step 2 — business type
  const [bizType, setBizTypeLocal] = useState<BusinessType>('GENERAL');

  // Step 3 — shop details
  const [shopName, setShopName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [shopPhone, setShopPhone] = useState('');
  const [shopAddress, setShopAddress] = useState('');
  const [shopGstin, setShopGstin] = useState('');

  // Step 4b — owner account (only on main PC, only if no users exist yet)
  const [ownerUsername, setOwnerUsername] = useState('owner');
  const [ownerPassword, setOwnerPassword] = useState('');
  const [ownerPasswordConfirm, setOwnerPasswordConfirm] = useState('');
  const [needsAccount, setNeedsAccount] = useState(true); // true until checked

  // Step 4 — counter setup
  const [serverAddress, setServerAddress] = useState('http://localhost:4000');
  const [setupMode, setSetupMode] = useState<SetupMode>('main');
  const [pcIdentifier, setPcIdentifier] = useState('');
  const [counterCount, setCounterCount] = useState(1);
  const [counters, setCounters] = useState<CounterDraft[]>([
    { name: 'Counter 1', billPrefix: 'C1' },
  ]);
  // For join mode — existing counters to pick from
  const [existingCounters, setExistingCounters] = useState<Counter[]>([]);
  const [selectedCounterId, setSelectedCounterId] = useState<number | ''>('');
  const [fetchingCounters, setFetchingCounters] = useState(false);

  // Status
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    void window.desktop.getPcIdentifier().then(setPcIdentifier);
    void window.desktop.getConfig().then((cfg) => {
      if (cfg.apiBaseUrl) setServerAddress(cfg.apiBaseUrl);
    });
  }, []);

  // ── Counter draft helpers ───────────────────────────────────────

  function syncCounterDrafts(n: number) {
    setCounterCount(n);
    setCounters((prev) => {
      const result: CounterDraft[] = [];
      for (let i = 0; i < n; i++) {
        result.push(prev[i] ?? { name: `Counter ${i + 1}`, billPrefix: `C${i + 1}` });
      }
      return result;
    });
  }

  function updateCounter(i: number, patch: Partial<CounterDraft>) {
    setCounters((prev) => prev.map((c, idx) => idx === i ? { ...c, ...patch } : c));
  }

  // ── Fetch existing counters (join mode) ─────────────────────────

  async function fetchExistingCounters() {
    setFetchingCounters(true);
    setError('');
    try {
      setApiBaseUrl(serverAddress);
      const list = await listCountersPublic();
      setExistingCounters(list);
      if (list.length > 0) setSelectedCounterId(list[0].id);
    } catch {
      setError('Could not connect to server. Check the server address and make sure the server is running.');
      setExistingCounters([]);
    } finally { setFetchingCounters(false); }
  }

  // ── Navigation ─────────────────────────────────────────────────

  function next() { setError(''); setStep((s) => s + 1); }
  function back() { setError(''); setStep((s) => s - 1); }

  function validateStep3() {
    if (!shopName.trim()) { setError('Shop name is required'); return false; }
    return true;
  }

  async function validateAndProceedStep4() {
    setError('');
    setApiBaseUrl(serverAddress);
    if (setupMode === 'main') {
      next();
    } else {
      // Join mode: fetch counters to confirm server is reachable
      await fetchExistingCounters();
      if (existingCounters.length > 0 || error === '') next();
    }
  }

  // ── Final step — complete setup ─────────────────────────────────

  async function completeSetup() {
    setLoading(true);
    setError('');
    try {
      setApiBaseUrl(serverAddress);

      let assignedCounter: Counter;

      if (setupMode === 'main') {
        // 1. Create all counters
        const created = await setupBulkCounters(counters);
        assignedCounter = await registerCounter(pcIdentifier, counters[0].name);
        if (!assignedCounter?.id) assignedCounter = created[0];

        // 2. Create owner account + seed settings via /api/setup/init
        if (needsAccount) {
          // Retry once after 3 seconds in case server just started
          const tryInit = async () => {
            try {
              await initSetup({
                username: ownerUsername,
                password: ownerPassword,
                shopName,
                businessType: bizType,
                shopPhone,
                shopAddress,
                shopGstin,
              });
            } catch (e) {
              const msg = e instanceof Error ? e.message : '';
              if (msg.toLowerCase().includes('network') || msg.toLowerCase().includes('failed')) {
                // Wait 3 seconds and retry once
                await new Promise(r => setTimeout(r, 3000));
                await initSetup({
                  username: ownerUsername,
                  password: ownerPassword,
                  shopName,
                  businessType: bizType,
                  shopPhone,
                  shopAddress,
                  shopGstin,
                });
              } else {
                throw e;
              }
            }
          };
          await tryInit();
        }
      } else {
        const selected = existingCounters.find((c) => c.id === Number(selectedCounterId));
        if (!selected) { setError('Select a counter'); setLoading(false); return; }
        assignedCounter = await registerCounter(pcIdentifier, selected.name);
      }

      // Save local config — isMainPc tells Electron whether to start the server
      await window.desktop.saveConfig({
        counterId: assignedCounter.id,
        counterName: assignedCounter.name,
        apiBaseUrl: serverAddress,
        setupDone: true,
        isMainPc: setupMode === 'main',
      } as Parameters<typeof window.desktop.saveConfig>[0]);

      setBizType(bizType);
      next();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Setup failed. Check server connection.');
    } finally { setLoading(false); }
  }

  // ── Steps rendering ────────────────────────────────────────────

  // Step 0 — Welcome
  if (step === 0) {
    return (
      <div className="wizard-wrap">
        <div className="wizard-card">
          <StepDots total={TOTAL_STEPS} current={0} />
          <div style={{ textAlign: 'center', padding: '20px 0' }}>
            <div style={{ marginBottom: 16, display: 'flex', justifyContent: 'center' }}>
              <img
                src={sfourLogo}
                alt="SFOUR"
                style={{ width: 80, height: 80, objectFit: 'contain' }}
              />
            </div>
            <div className="wizard-title">Welcome to SFOUR</div>
            <div className="wizard-sub">
              Professional billing for every retail business.
              Let's set up your shop in 4 quick steps.
            </div>
            <button className="btn" onClick={next} style={{ maxWidth: 280, margin: '0 auto' }}>
              Get Started →
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Step 1 — Business type
  if (step === 1) {
    return (
      <div className="wizard-wrap">
        <div className="wizard-card">
          <StepDots total={TOTAL_STEPS} current={1} />
          <div className="wizard-title">What type of shop do you run?</div>
          <div className="wizard-sub">This sets which features appear in the app.</div>

          {BIZ_OPTIONS.map((opt) => (
            <div
              key={opt.value}
              className={`biz-option ${bizType === opt.value ? 'selected' : ''}`}
              onClick={() => setBizTypeLocal(opt.value)}
            >
              <div className="biz-option-icon">{opt.icon}</div>
              <div>
                <div className="biz-option-title">{opt.label}</div>
                <div className="biz-option-desc">{opt.desc}</div>
              </div>
              {bizType === opt.value && (
                <span style={{ marginLeft: 'auto', color: 'var(--accent)', fontSize: 20 }}>✓</span>
              )}
            </div>
          ))}

          <div className="wizard-nav">
            <button className="btn btn-sm btn-secondary" onClick={back}>← Back</button>
            <button className="btn btn-sm" onClick={next}>Next →</button>
          </div>
        </div>
      </div>
    );
  }

  // Step 2 — Shop details
  if (step === 2) {
    return (
      <div className="wizard-wrap">
        <div className="wizard-card">
          <StepDots total={TOTAL_STEPS} current={2} />
          <div className="wizard-title">Tell us about your shop</div>
          <div className="wizard-sub">These details appear on receipts and reports.</div>

          {error && <div className="error">{error}</div>}

          <div className="field">
            <label>Shop name *</label>
            <input
              value={shopName}
              onChange={(e) => setShopName(e.target.value)}
              placeholder="e.g. Krishna General Store"
              autoFocus
            />
          </div>
          <div className="field">
            <label>Owner name</label>
            <input
              value={ownerName}
              onChange={(e) => setOwnerName(e.target.value)}
              placeholder="e.g. Ramesh Patel"
            />
          </div>
          <div className="row-2">
            <div className="field">
              <label>Phone</label>
              <input
                value={shopPhone}
                onChange={(e) => setShopPhone(e.target.value)}
                placeholder="9876543210"
              />
            </div>
            <div className="field">
              <label>GSTIN (optional)</label>
              <input
                value={shopGstin}
                onChange={(e) => setShopGstin(e.target.value)}
                placeholder="22AAAAA0000A1Z5"
              />
            </div>
          </div>
          <div className="field">
            <label>Address</label>
            <input
              value={shopAddress}
              onChange={(e) => setShopAddress(e.target.value)}
              placeholder="Shop address"
            />
          </div>

          <div className="wizard-nav">
            <button className="btn btn-sm btn-secondary" onClick={back}>← Back</button>
            <button
              className="btn btn-sm"
              onClick={() => { if (validateStep3()) next(); }}
            >
              Next →
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Step 3 — Counter setup
  if (step === 3) {
    return (
      <div className="wizard-wrap">
        <div className="wizard-card" style={{ maxWidth: 600 }}>
          <StepDots total={TOTAL_STEPS} current={3} />
          <div className="wizard-title">Set up billing counters</div>
          <div className="wizard-sub">
            Is this PC the main server, or is it joining an existing setup?
          </div>

          {/* Setup mode toggle */}
          <div style={{ display: 'flex', gap: 10, marginBottom: 20 }}>
            {[
              { v: 'main' as SetupMode, label: '🖥️ This is the main PC', desc: 'Create all counters here' },
              { v: 'join' as SetupMode, label: '🔗 Join existing setup', desc: 'Connect to an already-running server' },
            ].map(({ v, label, desc }) => (
              <div
                key={v}
                className={`biz-option ${setupMode === v ? 'selected' : ''}`}
                style={{ flex: 1, cursor: 'pointer' }}
                onClick={() => { setSetupMode(v); setError(''); }}
              >
                <div>
                  <div className="biz-option-title" style={{ fontSize: 13 }}>{label}</div>
                  <div className="biz-option-desc">{desc}</div>
                </div>
              </div>
            ))}
          </div>

          {/* Server address (always shown) */}
          <div className="field">
            <label>Server address</label>
            <input
              value={serverAddress}
              onChange={(e) => setServerAddress(e.target.value)}
              placeholder="http://localhost:4000"
            />
          </div>

          {/* Main PC mode — define all counters */}
          {setupMode === 'main' && (
            <>
              <div className="field">
                <label>Number of billing counters</label>
                <select
                  className="input-sm"
                  style={{ width: 120 }}
                  value={counterCount}
                  onChange={(e) => syncCounterDrafts(Number(e.target.value))}
                >
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </select>
              </div>

              <div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 100px', gap: 8, marginBottom: 6 }}>
                  <span className="muted" style={{ fontSize: 12 }}>Counter name</span>
                  <span className="muted" style={{ fontSize: 12 }}>Bill prefix</span>
                </div>
                {counters.map((c, i) => (
                  <div
                    key={i}
                    style={{ display: 'grid', gridTemplateColumns: '1fr 100px', gap: 8, marginBottom: 8 }}
                  >
                    <input
                      className="input-sm"
                      value={c.name}
                      onChange={(e) => updateCounter(i, { name: e.target.value })}
                      placeholder={`Counter ${i + 1}`}
                    />
                    <input
                      className="input-sm"
                      value={c.billPrefix}
                      onChange={(e) => updateCounter(i, { billPrefix: e.target.value })}
                      placeholder={`C${i + 1}`}
                    />
                  </div>
                ))}
                <p className="muted" style={{ fontSize: 11, marginTop: 4 }}>
                  Bill prefix is the code used in bill numbers (e.g. C1-0001, C2-0001).
                  This PC will be registered as: <strong>{counters[0]?.name}</strong>
                </p>
              </div>
            </>
          )}

          {/* Join mode — pick which counter this PC is */}
          {setupMode === 'join' && (
            <>
              <button
                type="button"
                className="btn btn-sm btn-secondary"
                style={{ marginBottom: 12 }}
                onClick={fetchExistingCounters}
                disabled={fetchingCounters}
              >
                {fetchingCounters ? 'Connecting…' : '🔄 Fetch counters from server'}
              </button>

              {existingCounters.length > 0 && (
                <div className="field">
                  <label>This PC is:</label>
                  <select
                    value={selectedCounterId}
                    onChange={(e) => setSelectedCounterId(Number(e.target.value))}
                  >
                    {existingCounters.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </div>
              )}
            </>
          )}

          {error && <div className="error">{error}</div>}

          <div className="wizard-nav">
            <button className="btn btn-sm btn-secondary" onClick={back}>← Back</button>
            <button
              className="btn btn-sm"
              onClick={validateAndProceedStep4}
              disabled={fetchingCounters}
            >
              Next →
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Step 4 — Create owner account (main PC only)
  if (step === 4) {
    // Skip this step for counter-only PCs (they don't need an account)
    if (setupMode === 'join') {
      void completeSetup();
      return <div className="wizard-wrap"><div className="wizard-card"><p className="muted">Joining counter…</p></div></div>;
    }
    return (
      <div className="wizard-wrap">
        <div className="wizard-card">
          <StepDots total={TOTAL_STEPS} current={4} />
          <div className="wizard-title">Create your owner account</div>
          <div className="wizard-sub">
            This is the master login for your shop. Keep this password safe.
            You can create cashier accounts after setup.
          </div>

          {/* Server status indicator */}
          <ServerReadyGate serverAddress={serverAddress} />

          {error && <div className="error">{error}</div>}

          <div className="field">
            <label>Username</label>
            <input
              value={ownerUsername}
              onChange={(e) => setOwnerUsername(e.target.value)}
              placeholder="e.g. owner"
              autoFocus
            />
          </div>
          <div className="field">
            <label>Password</label>
            <input
              type="password"
              value={ownerPassword}
              onChange={(e) => setOwnerPassword(e.target.value)}
              placeholder="Minimum 4 characters"
            />
          </div>
          <div className="field">
            <label>Confirm password</label>
            <input
              type="password"
              value={ownerPasswordConfirm}
              onChange={(e) => setOwnerPasswordConfirm(e.target.value)}
              placeholder="Re-enter password"
            />
          </div>

          <div className="wizard-nav">
            <button className="btn btn-sm btn-secondary" onClick={back}>← Back</button>
            <button
              className="btn btn-sm"
              disabled={loading}
              onClick={() => {
                setError('');
                if (!ownerUsername.trim()) { setError('Username is required'); return; }
                if (ownerPassword.length < 4) { setError('Password must be at least 4 characters'); return; }
                if (ownerPassword !== ownerPasswordConfirm) { setError('Passwords do not match'); return; }
                void completeSetup();
              }}
            >
              {loading ? 'Creating account…' : '✓ Finish Setup'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Step 5 — Confirm + finish (kept as summary before account creation for join mode, or success screen)
  if (step === 5) {
    const selectedCounter =
      setupMode === 'join'
        ? existingCounters.find((c) => c.id === Number(selectedCounterId))
        : null;

    return (
      <div className="wizard-wrap">
        <div className="wizard-card">
          <StepDots total={TOTAL_STEPS} current={5} />
          <div className="wizard-title">Almost done!</div>
          <div className="wizard-sub">Review your setup and click Finish.</div>

          <div className="wizard-summary">
            <div className="wizard-summary-row">
              <span className="muted">Business type</span>
              <span>
                {BIZ_OPTIONS.find((b) => b.value === bizType)?.icon}{' '}
                {BIZ_OPTIONS.find((b) => b.value === bizType)?.label}
              </span>
            </div>
            <div className="wizard-summary-row">
              <span className="muted">Shop name</span>
              <span>{shopName}</span>
            </div>
            {shopPhone && (
              <div className="wizard-summary-row">
                <span className="muted">Phone</span>
                <span>{shopPhone}</span>
              </div>
            )}
            <div className="wizard-summary-row">
              <span className="muted">Server</span>
              <span>{serverAddress}</span>
            </div>
            {setupMode === 'main' ? (
              <div className="wizard-summary-row">
                <span className="muted">Counters to create</span>
                <span>{counters.map((c) => c.name).join(', ')}</span>
              </div>
            ) : (
              <div className="wizard-summary-row">
                <span className="muted">This PC is</span>
                <span>{selectedCounter?.name ?? '—'}</span>
              </div>
            )}
            <div className="wizard-summary-row">
              <span className="muted">This PC identifier</span>
              <span className="muted" style={{ fontSize: 12 }}>{pcIdentifier}</span>
            </div>
          </div>

          {error && <div className="error">{error}</div>}

          <div className="wizard-nav">
            <button className="btn btn-sm btn-secondary" onClick={back} disabled={loading}>
              ← Back
            </button>
            <button className="btn btn-sm" onClick={completeSetup} disabled={loading}>
              {loading ? 'Setting up…' : '✓ Finish Setup'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Step 6 — Success
  return (
    <div className="wizard-wrap">
      <div className="wizard-card" style={{ textAlign: 'center' }}>
        <StepDots total={TOTAL_STEPS} current={6} />
        <div className="wizard-success-icon">🎉</div>
        <div className="wizard-title">Setup complete!</div>
        <div className="wizard-sub" style={{ marginBottom: 24 }}>
          SFOUR is ready to use. Sign in with your owner credentials to continue.
          {setupMode === 'main' && (
            <><br /><br />
            <strong>Important:</strong> Other counter PCs can now run the wizard and join as Counter 2, 3, etc.
            Enter the server address: <strong>{serverAddress}</strong>
            </>
          )}
        </div>
        <button
          className="btn"
          style={{ maxWidth: 240, margin: '0 auto' }}
          onClick={() => navigate('/login')}
        >
          Go to Login →
        </button>
      </div>
    </div>
  );
}
