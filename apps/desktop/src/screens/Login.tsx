import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { login } from '../api/endpoints';
import { useAuth } from '../store/auth';
import { useBusiness } from '../store/business';
import type { LocalConfig } from '../global';

/**
 * Login screen. Reads the locally-registered counter so the cashier sees which
 * counter they are logging into, then authenticates against the server.
 */
export default function Login() {
  const navigate = useNavigate();
  const setAuth = useAuth((s) => s.setAuth);

  const [config, setConfig] = useState<LocalConfig>({});
  const [username, setUsername] = useState('');
  const [credential, setCredential] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    void (async () => {
      const cfg = await window.desktop.getConfig();
      if (!cfg.counterId) {
        navigate('/setup');
        return;
      }
      setConfig(cfg);
    })();
  }, [navigate]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    if (!config.counterId) return;
    setError('');
    setLoading(true);
    try {
      const result = await login(username.trim(), credential, config.counterId);
      setAuth(result.user, result.token, result.refreshToken);
      void useBusiness.getState().load();
      navigate('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="center-screen">
      <form className="card" onSubmit={handleLogin}>
        <h1>Sign in</h1>
        <p className="subtitle">
          <span className="badge">{config.counterName ?? 'This counter'}</span>
        </p>

        {error && <div className="error">{error}</div>}

        <div className="field">
          <label>Username</label>
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="owner or cashier1"
            autoFocus
            required
          />
        </div>

        <div className="field">
          <label>PIN or password</label>
          <input
            type="password"
            value={credential}
            onChange={(e) => setCredential(e.target.value)}
            placeholder="Cashier PIN or owner password"
            required
          />
        </div>

        <button className="btn" type="submit" disabled={loading}>
          {loading ? 'Signing in…' : 'Sign in'}
        </button>

        <div style={{ marginTop: 16, textAlign: 'center' }}>
          <button
            type="button"
            className="link-btn"
            onClick={() => navigate('/setup')}
          >
            Re-configure this counter
          </button>
        </div>
      </form>
    </div>
  );
}
