import { useEffect, useRef, useState } from 'react';
import { useMatchSocket } from './hooks/useMatchSocket';

function ballBadgeStyle(b) {
  if (b.is_wicket) return { bg: '#dc2626', color: '#fff', label: 'W' };
  if (b.extra_type === 'wide') return { bg: '#475569', color: '#f8fafc', label: 'WD' };
  if (b.runs === 6) return { bg: '#d97706', color: '#fff', label: '6' };
  if (b.runs === 4) return { bg: '#2563eb', color: '#fff', label: '4' };
  return { bg: '#334155', color: '#e2e8f0', label: String(b.runs) };
}

export default function App() {
  const { balls, chat, connected, leaderboardTick } = useMatchSocket('demo');
  const [scorecard, setScorecard] = useState(null);
  const [leaderboard, setLeaderboard] = useState([]);
  const [token, setToken] = useState(localStorage.getItem('kb_token') || '');
  const [user, setUser] = useState(() => JSON.parse(localStorage.getItem('kb_user') || 'null'));
  const [theme, setTheme] = useState(() => localStorage.getItem('kb_theme') || 'dark');

  const [showAuth, setShowAuth] = useState(false);
  const [authMode, setAuthMode] = useState('login');
  const [authForm, setAuthForm] = useState({ name: '', email: '', password: '' });
  const [authError, setAuthError] = useState('');
  const [authLoading, setAuthLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const [chatText, setChatText] = useState('');
  const [chatError, setChatError] = useState('');
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [listening, setListening] = useState(false);
  const [predStatus, setPredStatus] = useState({ text: '', isError: false });
  const [alertsEnabled, setAlertsEnabled] = useState(false);
  const [wicketToast, setWicketToast] = useState('');
  const lastWicketSeqRef = useRef(0);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('kb_theme', theme);
  }, [theme]);

  useEffect(() => {
    fetch('/api/matches/demo/scorecard')
      .then((r) => r.json())
      .then((d) => setScorecard(d.scorecard))
      .catch(() => {});
  }, [balls.length]);

  useEffect(() => {
    fetch('/api/matches/demo/leaderboard')
      .then((r) => r.json())
      .then((d) => setLeaderboard(d.leaderboard || []))
      .catch(() => {});
  }, [leaderboardTick]);

  // Close auth modal on Escape key
  useEffect(() => {
    if (!showAuth) return;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setShowAuth(false);
        setAuthError('');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showAuth]);

  // Trigger live wicket banner + optional browser notification
  useEffect(() => {
    const latest = balls[balls.length - 1];
    if (!latest || !latest.is_wicket || latest.seq === lastWicketSeqRef.current) return;
    lastWicketSeqRef.current = latest.seq;
    const text = `WICKET! ${latest.batter} departs — ${latest.bowler} strikes (Over ${latest.over_num}.${latest.ball_in_over})`;
    setWicketToast(text);

    if (alertsEnabled && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      new Notification('Krikbuzz Live · Wicket!', { body: text });
    }
  }, [balls, alertsEnabled]);

  useEffect(() => {
    if (!wicketToast) return;
    const t = setTimeout(() => setWicketToast(''), 4000);
    return () => clearTimeout(t);
  }, [wicketToast]);

  const inn = scorecard?.currentInnings === 2 ? scorecard.innings2 : scorecard?.innings1;
  const nextOver = inn ? Math.floor(inn.legalBalls / 6) + 2 : 2;
  const maxOvers = 5;
  const canPredict = nextOver <= maxOvers;
  const recentBalls = balls.slice(-6);
  const topBowl = inn?.bowlers?.[0] || null;

  async function toggleAlerts() {
    if (typeof Notification === 'undefined') return alert('Notifications are not supported in this browser.');
    if (Notification.permission === 'granted') {
      setAlertsEnabled((v) => !v);
      return;
    }
    const perm = await Notification.requestPermission();
    setAlertsEnabled(perm === 'granted');
  }

  async function handleAuth(e) {
    e.preventDefault();
    setAuthError('');

    const name = authForm.name.trim();
    const email = authForm.email.trim().toLowerCase();
    const password = authForm.password;

    if (authMode === 'signup' && name.length < 2) {
      return setAuthError('Name must be at least 2 characters.');
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return setAuthError('Please enter a valid email address.');
    }
    if (authMode === 'signup') {
      const strongPass = /^(?=.*[a-zA-Z])(?=.*\d).{8,}$/;
      if (!strongPass.test(password)) {
        return setAuthError('Password must be at least 8 characters and include a letter and a number.');
      }
    } else if (password.length < 6) {
      return setAuthError('Password must be at least 6 characters.');
    }

    setAuthLoading(true);
    try {
      const res = await fetch(`/api/auth/${authMode}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, password }),
      });
      const data = await res.json();
      if (!res.ok) return setAuthError(data.error || 'Authentication failed');
      localStorage.setItem('kb_token', data.token);
      localStorage.setItem('kb_user', JSON.stringify(data.user));
      setToken(data.token);
      setUser(data.user);
      setShowAuth(false);
      setAuthForm({ name: '', email: '', password: '' });
      setShowPassword(false);
    } catch {
      setAuthError('Network error. Please try again.');
    } finally {
      setAuthLoading(false);
    }
  }

  function logout() {
    if (!window.confirm(`Log out of ${user?.name || 'your account'}?`)) return;
    localStorage.removeItem('kb_token');
    localStorage.removeItem('kb_user');
    setToken('');
    setUser(null);
  }

  async function sendPrediction(bucket) {
    if (!user) return setShowAuth(true);
    if (!canPredict) return;
    setPredStatus({ text: '', isError: false });
    const res = await fetch('/api/matches/demo/predictions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ innings: scorecard?.currentInnings || 1, over: nextOver, bucket }),
    });
    const data = await res.json();
    setPredStatus({
      text: res.ok ? `Locked "${bucket}" for Over ${nextOver}` : data.error,
      isError: !res.ok,
    });
  }

  async function sendChat(e) {
    e.preventDefault();
    if (!user) return setShowAuth(true);
    setChatError('');
    const res = await fetch('/api/matches/demo/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ text: chatText }),
    });
    const data = await res.json();
    if (!res.ok) return setChatError(data.error);
    setChatText('');
  }

  async function askMatch(e, customQuestion) {
    if (e) e.preventDefault();
    const q = (customQuestion ?? question).trim();
    if (!q) return;
    setQuestion(q);
    setAnswer('Checking match data...');
    const res = await fetch('/api/matches/demo/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: q }),
    });
    const data = await res.json();
    setAnswer(data.answer || data.error);
  }

  function startVoiceAsk() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) return alert('Voice input is not supported in this browser. Try Chrome or Edge.');
    const rec = new SpeechRec();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    setListening(true);
    rec.onresult = (event) => askMatch(null, event.results[0][0].transcript);
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    rec.start();
  }

  const inputStyle = {
    width: '100%',
    padding: '10px 12px',
    borderRadius: 8,
    border: '1px solid var(--border)',
    background: 'var(--surface-alt)',
    color: 'var(--text)',
    fontSize: 14,
  };

  const btnPrimary = {
    padding: '9px 14px',
    borderRadius: 8,
    border: 'none',
    background: 'var(--accent)',
    color: 'var(--accent-text)',
    fontWeight: 700,
    cursor: 'pointer',
    fontSize: 13,
    minHeight: 38,
  };

  const btnGhost = {
    padding: '6px 10px',
    borderRadius: 8,
    border: '1px solid var(--border)',
    background: 'var(--surface)',
    color: 'var(--text-subtle)',
    fontWeight: 600,
    cursor: 'pointer',
    fontSize: 12,
    minHeight: 34,
  };

  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg)', color: 'var(--text)' }}>
      <div className="kb-container">
        {/* Header */}
        <header style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 14 }}>
          <div>
            <h1 style={{ fontSize: 22, fontWeight: 800, margin: 0, color: 'var(--text)', letterSpacing: '-0.02em' }}>
              Krikbuzz <span style={{ color: 'var(--accent)' }}>Live</span>
            </h1>
            <div style={{ fontSize: 11, color: connected ? 'var(--accent-bright)' : 'var(--danger)', fontWeight: 600, marginTop: 2, display: 'flex', alignItems: 'center' }}>
              <span
                className={connected ? 'kb-live-dot' : ''}
                style={!connected ? { display: 'inline-block', width: 7, height: 7, borderRadius: 999, background: 'var(--danger)', marginRight: 6 } : undefined}
              />
              {connected ? 'LIVE WEBSOCKET' : 'RECONNECTING...'}
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <button onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} style={btnGhost} title="Toggle theme">
              {theme === 'dark' ? '☀ Light' : '☾ Dark'}
            </button>
            <button onClick={toggleAlerts} style={btnGhost}>
              {alertsEnabled ? 'Alerts ON' : 'Alerts'}
            </button>
            {user ? (
              <button onClick={logout} style={btnGhost}>{user.name} · Logout</button>
            ) : (
              <button onClick={() => setShowAuth(true)} style={btnPrimary}>Sign in</button>
            )}
          </div>
        </header>

        {/* Wicket Toast */}
        {wicketToast && (
          <div role="alert" style={{ background: '#991b1b', color: '#fff', padding: '10px 14px', borderRadius: 10, marginBottom: 14, fontSize: 13, fontWeight: 700, border: '1px solid #ef4444' }}>
            {wicketToast}
          </div>
        )}

        {/* Mobile-first single-column -> 2-column desktop grid */}
        <div className="kb-grid">
          {/* LEFT COLUMN: Scoreboard + Ball-by-Ball Feed */}
          <div style={{ display: 'grid', gap: 14 }}>
            <section aria-label="Live scoreboard" className="kb-scorecard">
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--text-muted)', marginBottom: 6 }}>
                <span>IND vs AUS · Demo T5</span>
                <span>Innings {scorecard?.currentInnings || 1}</span>
              </div>

              {inn ? (
                <>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 10 }}>
                    <span style={{ fontSize: 32, fontWeight: 800, color: 'var(--text)' }}>
                      {inn.team} {inn.runs}/{inn.wickets}
                    </span>
                    <span style={{ fontSize: 14, color: 'var(--text-subtle)' }}>
                      ({inn.overs} ov · RR {inn.runRate})
                    </span>
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, fontSize: 13, color: 'var(--text-subtle)', marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
                    <span>Top: <b>{inn.topScorer ? `${inn.topScorer.name} ${inn.topScorer.runs}(${inn.topScorer.balls})` : '—'}</b></span>
                    <span>Bowl: <b>{topBowl ? `${topBowl.name} ${topBowl.wickets}/${topBowl.runs}` : '—'}</b></span>
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 12, alignItems: 'center' }}>
                    <span style={{ fontSize: 11, color: 'var(--text-muted)', marginRight: 4 }}>Recent:</span>
                    {recentBalls.map((b) => {
                      const st = ballBadgeStyle(b);
                      return (
                        <span
                          key={b.seq}
                          style={{
                            minWidth: 28,
                            height: 28,
                            padding: '0 6px',
                            borderRadius: 999,
                            background: st.bg,
                            color: st.color,
                            fontSize: 11,
                            fontWeight: 800,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          {st.label}
                        </span>
                      );
                    })}
                  </div>
                </>
              ) : (
                <div style={{ color: 'var(--text-muted)', fontSize: 14 }}>Loading live scoreboard...</div>
              )}
            </section>

            {/* Ball-by-ball Feed */}
            <section className="kb-card">
              <h2 style={{ fontSize: 15, margin: '0 0 12px', color: 'var(--text)' }}>Ball-by-Ball Commentary</h2>
              <div className="kb-feed-list">
                {balls.length === 0 ? (
                  <p style={{ color: 'var(--text-muted)', fontSize: 13, margin: 0 }}>Waiting for the first delivery...</p>
                ) : (
                  [...balls].reverse().slice(0, 25).map((b) => {
                    const st = ballBadgeStyle(b);
                    return (
                      <article key={b.seq} style={{ background: 'var(--surface-alt)', border: '1px solid var(--border)', padding: 12, borderRadius: 10, display: 'flex', gap: 12, alignItems: 'center' }}>
                        <div style={{ minWidth: 36, height: 36, borderRadius: 999, background: st.bg, color: st.color, fontWeight: 800, fontSize: 13, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                          {st.label}
                        </div>
                        <div style={{ flex: 1 }}>
                          <div style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 600 }}>
                            Over {b.over_num}.{b.ball_in_over} · #{b.seq} · {b.batter} vs {b.bowler}
                          </div>
                          <div style={{ fontSize: 13, color: 'var(--text)', marginTop: 2 }}>{b.commentary}</div>
                        </div>
                      </article>
                    );
                  })
                )}
              </div>
            </section>
          </div>

          {/* RIGHT COLUMN: Predict + Ask the Match + Fan Chat */}
          <div style={{ display: 'grid', gap: 14 }}>
            {/* Predict & Leaderboard */}
            <section className="kb-card">
              <h2 style={{ fontSize: 15, margin: '0 0 4px', color: 'var(--text)' }}>
                {canPredict ? `Predict runs in Over ${nextOver}` : 'Innings complete'}
              </h2>
              <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: '0 0 12px' }}>
                {canPredict
                  ? 'Exact bucket: 10 pts · Adjacent: 3 pts · Locks at first ball.'
                  : 'Predictions resume when the next innings starts.'}
              </p>
              <div style={{ display: 'flex', gap: 8 }}>
                {['0-5', '6-10', '11+'].map((bucket) => (
                  <button
                    key={bucket}
                    disabled={!canPredict}
                    onClick={() => sendPrediction(bucket)}
                    style={{ ...btnGhost, flex: 1, padding: '10px 0', fontSize: 14, background: 'var(--surface-alt)', opacity: canPredict ? 1 : 0.5 }}
                  >
                    {bucket}
                  </button>
                ))}
              </div>
              {predStatus.text && (
                <p style={{ fontSize: 13, color: predStatus.isError ? 'var(--warn)' : 'var(--accent-bright)', marginTop: 10, marginBottom: 0 }}>
                  {predStatus.text}
                </p>
              )}

              <h3 style={{ fontSize: 12, margin: '16px 0 8px', color: 'var(--text-subtle)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                Live Leaderboard
              </h3>
              {leaderboard.length === 0 ? (
                <p style={{ fontSize: 13, color: 'var(--text-muted)', margin: 0 }}>No predictions scored yet.</p>
              ) : (
                leaderboard.map((row, idx) => (
                  <div key={row.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '6px 0', borderBottom: '1px solid var(--border)' }}>
                    <span>#{idx + 1} <b>{row.name}</b></span>
                    <span style={{ color: 'var(--accent-bright)', fontWeight: 700 }}>{row.points} pts</span>
                  </div>
                ))
              )}
            </section>

            {/* Ask the Match */}
            <section className="kb-card">
              <h2 style={{ fontSize: 15, margin: '0 0 8px', color: 'var(--text)' }}>Ask the Match (AI · Grounded)</h2>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
                {['Who is the top scorer?', 'What is the current score?', 'Leading bowler?'].map((q) => (
                  <button key={q} onClick={() => askMatch(null, q)} style={{ ...btnGhost, fontSize: 11 }}>{q}</button>
                ))}
              </div>
              <form onSubmit={askMatch} style={{ display: 'flex', gap: 6 }}>
                <input className="kb-input" style={inputStyle} placeholder="Ask about live match stats..." value={question} onChange={(e) => setQuestion(e.target.value)} />
                <button type="button" onClick={startVoiceAsk} style={{ ...btnGhost, background: listening ? '#dc2626' : 'var(--surface-alt)', color: listening ? '#fff' : 'var(--text)' }} title="Voice ask">
                  {listening ? '...' : 'Mic'}
                </button>
                <button type="submit" style={btnPrimary}>Ask</button>
              </form>
              {answer && (
                <div style={{ marginTop: 10, background: 'var(--surface-alt)', border: '1px solid var(--border)', padding: 10, borderRadius: 8, fontSize: 13, color: 'var(--text)', lineHeight: 1.45 }}>
                  {answer}
                </div>
              )}
            </section>

            {/* Live Fan Chat */}
            <section className="kb-card">
              <h2 style={{ fontSize: 15, margin: '0 0 10px', color: 'var(--text)' }}>Live Fan Chat</h2>
              <div style={{ maxHeight: 180, overflowY: 'auto', marginBottom: 10, display: 'grid', gap: 6 }}>
                {chat.length === 0 ? (
                  <p style={{ fontSize: 13, color: 'var(--text-muted)', margin: 0 }}>No messages yet. Say hello!</p>
                ) : (
                  chat.map((m, i) => (
                    <div key={m.id || i} style={{ fontSize: 13, background: 'var(--surface-alt)', border: '1px solid var(--border)', padding: '7px 10px', borderRadius: 8 }}>
                      <b style={{ color: 'var(--accent-bright)' }}>{m.user_name}:</b> {m.text}
                    </div>
                  ))
                )}
              </div>
              <form onSubmit={sendChat} style={{ display: 'flex', gap: 6 }}>
                <input className="kb-input" style={inputStyle} placeholder={user ? 'Send a message...' : 'Sign in to chat'} value={chatText} onChange={(e) => setChatText(e.target.value)} />
                <button type="submit" style={btnPrimary}>Send</button>
              </form>
              {chatError && <p style={{ color: 'var(--danger)', fontSize: 12, marginTop: 8, marginBottom: 0 }}>{chatError}</p>}
            </section>
          </div>
        </div>
      </div>

      {/* Responsive Auth Modal */}
      {showAuth && (
        <div
          className="kb-modal-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setShowAuth(false);
              setAuthError('');
            }
          }}
        >
          <form onSubmit={handleAuth} noValidate className="kb-modal">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 style={{ margin: 0, fontSize: 19, color: 'var(--text)' }}>
                {authMode === 'login' ? 'Sign in' : 'Create account'}
              </h2>
              <button type="button" onClick={() => { setShowAuth(false); setAuthError(''); }} style={btnGhost}>
                Close
              </button>
            </div>

            {authMode === 'signup' && (
              <label style={{ display: 'grid', gap: 4, fontSize: 12, color: 'var(--text-muted)' }}>
                Name
                <input
                  className="kb-input"
                  style={inputStyle}
                  placeholder="Your name (min 2 chars)"
                  value={authForm.name}
                  onChange={(e) => { setAuthForm({ ...authForm, name: e.target.value }); setAuthError(''); }}
                />
              </label>
            )}

            <label style={{ display: 'grid', gap: 4, fontSize: 12, color: 'var(--text-muted)' }}>
              Email
              <input
                className="kb-input"
                style={inputStyle}
                type="email"
                placeholder="you@example.com"
                value={authForm.email}
                onChange={(e) => { setAuthForm({ ...authForm, email: e.target.value }); setAuthError(''); }}
              />
            </label>

            <label style={{ display: 'grid', gap: 4, fontSize: 12, color: 'var(--text-muted)' }}>
              Password
              <div style={{ position: 'relative' }}>
                <input
                  className="kb-input"
                  style={{ ...inputStyle, paddingRight: 60 }}
                  type={showPassword ? 'text' : 'password'}
                  placeholder={authMode === 'signup' ? 'Min 8 chars (letter + number)' : 'Enter your password'}
                  value={authForm.password}
                  onChange={(e) => { setAuthForm({ ...authForm, password: e.target.value }); setAuthError(''); }}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', background: 'transparent', border: 'none', color: 'var(--text-muted)', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
            </label>

            {authError && (
              <div role="alert" style={{ color: 'var(--danger)', fontSize: 12, background: 'rgba(220,38,38,0.12)', border: '1px solid #dc2626', padding: '8px 10px', borderRadius: 8 }}>
                {authError}
              </div>
            )}

            <button type="submit" disabled={authLoading} style={{ ...btnPrimary, padding: '11px 14px', fontSize: 14, opacity: authLoading ? 0.7 : 1 }}>
              {authLoading ? 'Please wait...' : authMode === 'login' ? 'Log in' : 'Sign up'}
            </button>

            <button
              type="button"
              onClick={() => { setAuthMode(authMode === 'login' ? 'signup' : 'login'); setAuthError(''); }}
              style={{ ...btnGhost, background: 'transparent', border: 'none', color: 'var(--text-muted)' }}
            >
              {authMode === 'login' ? 'New here? Create an account' : 'Already have an account? Log in'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}