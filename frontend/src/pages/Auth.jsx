import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight, Eye, EyeOff, ShieldCheck, LockKeyhole } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export default function Auth({ mode = 'login' }) {
  const [registering, setRegistering] = useState(mode === 'register');
  const settingUp = mode === 'setup';
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [setupKey, setSetupKey] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { user, login, register, setupAdmin, loading } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  if (loading) return <div className="loading-state">Checking session…</div>;
  if (user) return <Navigate to={user.role === 'admin' ? '/admin' : (location.state?.from || '/account')} replace/>;

  async function submit(e) {
    e.preventDefault(); setError(''); setBusy(true);
    try {
      const account = settingUp
        ? await setupAdmin({ name, email, password, setupKey })
        : registering ? await register({ name, email, password }) : await login({ email, password });
      navigate(account.role === 'admin' ? '/admin' : (location.state?.from || '/account'), { replace: true });
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }

  const heading = settingUp ? 'Set up the first admin' : registering ? 'Create your account' : 'Sign in to CityLens';
  return <div className="auth-page">
    <div className="auth-aside"><div className="auth-brand"><span className="brand-mark"><i/></span>CityLens</div><p className="eyebrow">Community-powered civic intelligence</p><h1>Good streets<br/><em>start with</em><br/>good records.</h1><p>Sign in to follow the issues you report, contribute observations and help build a more accountable public record.</p><div className="auth-aside-foot"><ShieldCheck size={16}/> Your account is protected with hashed passwords and signed sessions.</div></div>
    <div className="auth-panel"><div className="auth-form-wrap">
      <p className="eyebrow">{settingUp ? 'Owner-only first-time setup' : registering ? 'Join CityLens' : 'Welcome back'}</p>
      <h2>{heading}</h2>
      <p className="muted-copy">{settingUp ? 'Create the first administrator account. This setup can be used only once.' : registering ? 'Create a citizen account to track your submissions.' : 'Access your reports and community activity.'}</p>
      <form onSubmit={submit} className="auth-form">
        {(registering || settingUp) && <label className="form-label">Full name<input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" autoComplete="name"/></label>}
        <label className="form-label">Email address<input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email"/></label>
        <label className="form-label">Password<div className="password-field"><input required minLength={settingUp ? 12 : registering ? 8 : 1} type={show ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} placeholder={settingUp ? 'At least 12 characters' : registering ? 'At least 8 characters' : 'Your password'} autoComplete={registering || settingUp ? 'new-password' : 'current-password'}/><button type="button" onClick={() => setShow(!show)} aria-label="Toggle password visibility">{show ? <EyeOff size={16}/> : <Eye size={16}/>}</button></div></label>
        {settingUp && <label className="form-label">Private setup key<input required type="password" value={setupKey} onChange={(e) => setSetupKey(e.target.value)} placeholder="Paste ADMIN_SETUP_KEY from backend/.env" autoComplete="off"/></label>}
        {error && <div className="notice notice-error">{error}</div>}
        <button className="button button-dark auth-submit" disabled={busy}>{busy ? 'Please wait…' : settingUp ? 'Create admin account' : registering ? 'Create account' : 'Sign in'} <ArrowRight size={16}/></button>
      </form>
      {!settingUp && <p className="auth-switch">{registering ? 'Already have an account?' : 'New to CityLens?'} <button onClick={() => { setRegistering(!registering); setError(''); }}>{registering ? 'Sign in' : 'Create an account'}</button></p>}
      {settingUp ? <p className="auth-footnote"><LockKeyhole size={12}/> The setup key stays on your local server. After the first admin is created, this setup is permanently locked in this database.</p> : <p className="auth-footnote">Admin accounts are never created through public citizen registration.</p>}
      {!settingUp && <p className="auth-switch"><Link to="/admin-setup">First-time administrator setup</Link></p>}
      <Link to="/" className="auth-home">← Back to CityLens</Link>
    </div></div>
  </div>;
}
