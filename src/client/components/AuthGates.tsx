import { useState, type FormEvent } from 'react';
import { api, type AuthState } from '../api';
import { LanguageToggle, useI18n } from '../i18n';
import { GoogleSignInButton } from './GoogleSignInButton';
import { IsometricBookStarIllustration } from './StudioIllustrations';

export function StudentPinGate({
  onAuthenticated,
  onGoAdmin,
  localDevPinEnabled = false,
  initialError = '',
  initialNotice = '',
}: {
  onAuthenticated: (auth: AuthState) => void;
  onGoAdmin: () => void;
  localDevPinEnabled?: boolean;
  initialError?: string;
  initialNotice?: string;
}) {
  const { t } = useI18n();
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const displayError = error || initialError;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!pin.trim()) {
      setError(t('auth.pinRequired'));
      return;
    }
    setLoading(true);
    setError('');
    try {
      const authState = await api.studentLogin(pin.trim());
      onAuthenticated(authState);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.signInError'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="min-h-screen flex flex-col items-center justify-center px-5 py-10 bg-shell">
      <div className="w-full max-w-[440px] bg-white border border-line rounded-[18px] p-8 shadow-[0_2px_8px_rgba(31,30,29,0.04)]">
        <div className="flex items-start justify-between gap-4 mb-5">
          <div>
            <div className="font-serif-display font-extrabold text-[22px] tracking-[-0.02em] text-ink">
              {t('app.name')}
            </div>
            <h1 className="mt-3 font-serif-display font-normal text-[32px] leading-[38px] tracking-[-0.01em] text-ink">
              {t('auth.welcomeBack')}
            </h1>
          </div>
          <div className="flex flex-col items-end gap-2 shrink-0">
            <LanguageToggle compact />
            <IsometricBookStarIllustration className="w-20 h-16 shrink-0" />
          </div>
        </div>

        <p className="text-sm text-ink-soft leading-relaxed mb-6">
          {t('auth.studentIntro')}
        </p>

        {initialNotice && !displayError && (
          <p
            role="status"
            className="mb-4 text-xs font-medium text-ink bg-select border border-line px-3.5 py-2.5 rounded-[10px] leading-relaxed"
          >
            {initialNotice}
          </p>
        )}

        <GoogleSignInButton
          admin={false}
          localDevPinEnabled={localDevPinEnabled}
          disabled={loading}
          onBusyChange={setGoogleLoading}
          onAuthenticated={onAuthenticated}
        />

        {!localDevPinEnabled && displayError && (
          <p
            role="alert"
            className="mt-4 text-xs font-medium text-[var(--status-error)] bg-[var(--status-error-bg)] px-3.5 py-2.5 rounded-[10px]"
          >
            {displayError}
          </p>
        )}

        {localDevPinEnabled && (
          <>
            <div className="my-5 flex items-center gap-3 text-xs text-ink-muted">
              <div className="flex-1 h-px bg-line" />
              <span>{t('auth.orPin')}</span>
              <div className="flex-1 h-px bg-line" />
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="student-pin-input"
                  className="block text-xs font-sans-display font-semibold text-ink-soft mb-1.5"
                >
                  {t('auth.studentPinLabel')}
                </label>
                <input
                  id="student-pin-input"
                  type="password"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={pin}
                  onChange={(e) => setPin(e.target.value)}
                  placeholder={t('auth.studentPinPlaceholder')}
                  className="w-full h-11 px-3.5 rounded-[10px] border border-line-strong bg-canvas text-ink tabular-nums text-base focus:outline-none focus:border-ink focus:bg-white transition-colors"
                />
              </div>

              {displayError && (
                <p
                  role="alert"
                  className="text-xs font-medium text-[var(--status-error)] bg-[var(--status-error-bg)] px-3.5 py-2.5 rounded-[10px]"
                >
                  {displayError}
                </p>
              )}

              <button
                type="submit"
                disabled={loading || googleLoading}
                className="w-full min-h-11 px-4 rounded-[10px] bg-ink hover:bg-ink-hover text-white font-sans-display font-semibold text-sm transition-tactile disabled:opacity-60 cursor-pointer"
              >
                {loading ? t('auth.checkingPin') : t('auth.continuePin')}
              </button>
            </form>
          </>
        )}

        <div className="mt-6 pt-4 border-t border-line flex items-center justify-between gap-2 text-xs text-ink-muted">
          <span>{t('auth.savedAuto')}</span>
          {localDevPinEnabled && (
            <button
              type="button"
              onClick={onGoAdmin}
              className="inline-flex min-h-11 items-center text-ink-soft hover:text-ink font-medium underline underline-offset-2 cursor-pointer whitespace-nowrap"
            >
              {t('auth.parentAdmin')}
            </button>
          )}
        </div>
      </div>
    </main>
  );
}

export function AdminPasswordGate({
  onAuthenticated,
  onBackHome,
  localDevPinEnabled = false,
  initialError = '',
  initialNotice = '',
  embedded = false,
}: {
  onAuthenticated: (auth: AuthState) => void;
  onBackHome: () => void;
  localDevPinEnabled?: boolean;
  initialError?: string;
  initialNotice?: string;
  embedded?: boolean;
}) {
  const { t } = useI18n();
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const displayError = error || initialError;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!password) {
      setError(t('auth.adminPwdRequired'));
      return;
    }
    setLoading(true);
    setError('');
    try {
      const authState = await api.adminLogin(password);
      onAuthenticated(authState);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.adminPwdInvalid'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <main
      className={`${
        embedded ? 'py-16 px-6' : 'min-h-screen px-5 py-10 bg-shell'
      } flex flex-col items-center justify-center`}
    >
      <div className="w-full max-w-[440px] bg-white border border-line rounded-[18px] p-8 shadow-[0_2px_8px_rgba(31,30,29,0.04)]">
        <div className="flex items-start justify-between gap-3">
          <div className="font-serif-display font-extrabold text-[20px] tracking-[-0.02em] text-ink">
            {t('app.name')}
          </div>
          <LanguageToggle compact />
        </div>
        <h1 className="mt-3 font-serif-display font-normal text-[32px] leading-[38px] tracking-[-0.01em] text-ink mb-2">
          {t('auth.adminTitle')}
        </h1>
        <p className="text-sm text-ink-soft leading-relaxed mb-6">
          {t('auth.adminIntro')}
        </p>

        {initialNotice && !displayError && (
          <p
            role="status"
            className="mb-4 text-xs font-medium text-ink bg-select border border-line px-3.5 py-2.5 rounded-[10px] leading-relaxed"
          >
            {initialNotice}
          </p>
        )}

        <GoogleSignInButton
          admin={true}
          localDevPinEnabled={localDevPinEnabled}
          disabled={loading}
          onBusyChange={setGoogleLoading}
          onAuthenticated={onAuthenticated}
        />

        {!localDevPinEnabled && (
          <div className="mt-4 space-y-3">
            {displayError && (
              <p
                role="alert"
                className="text-xs font-medium text-[var(--status-error)] bg-[var(--status-error-bg)] px-3.5 py-2.5 rounded-[10px]"
              >
                {displayError}
              </p>
            )}
            <button
              type="button"
              onClick={onBackHome}
              className="w-full min-h-11 px-4 rounded-[10px] border border-line-strong text-sm font-sans-display font-medium text-ink-soft hover:text-ink cursor-pointer"
            >
              {t('auth.backToStudio')}
            </button>
          </div>
        )}

        {localDevPinEnabled && (
          <>
            <div className="my-5 flex items-center gap-3 text-xs text-ink-muted">
              <div className="flex-1 h-px bg-line" />
              <span>{t('auth.orPassword')}</span>
              <div className="flex-1 h-px bg-line" />
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="admin-password-input"
                  className="block text-xs font-sans-display font-semibold text-ink-soft mb-1.5"
                >
                  {t('auth.adminPwdLabel')}
                </label>
                <input
                  id="admin-password-input"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={t('auth.adminPwdPlaceholder')}
                  className="w-full h-11 px-3.5 rounded-[10px] border border-line-strong bg-canvas text-ink text-sm focus:outline-none focus:border-ink focus:bg-white transition-colors"
                />
              </div>

              {displayError && (
                <p
                  role="alert"
                  className="text-xs font-medium text-[var(--status-error)] bg-[var(--status-error-bg)] px-3.5 py-2.5 rounded-[10px]"
                >
                  {displayError}
                </p>
              )}

              <div className="flex items-center gap-3">
                <button
                  type="submit"
                  disabled={loading || googleLoading}
                  className="flex-1 min-h-11 px-4 rounded-[10px] bg-ink hover:bg-ink-hover text-white font-sans-display font-semibold text-sm transition-tactile disabled:opacity-60 cursor-pointer"
                >
                  {loading ? t('auth.signingIn') : t('auth.openAdminConsole')}
                </button>
                <button
                  type="button"
                  onClick={onBackHome}
                  className="min-h-11 px-4 rounded-[10px] border border-line-strong text-sm font-sans-display font-medium text-ink-soft hover:text-ink hover:bg-canvas cursor-pointer"
                >
                  {t('auth.back')}
                </button>
              </div>
            </form>
          </>
        )}
      </div>
    </main>
  );
}
