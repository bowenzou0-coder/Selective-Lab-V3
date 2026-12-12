import { useState, type FormEvent } from 'react';
import { api, type AuthState } from '../api';
import { LanguageToggle, useI18n } from '../i18n';
import { GoogleSignInButton } from './GoogleSignInButton';
import { IsometricBookStarIllustration } from './StudioIllustrations';

export function AuthGate({
  admin, onAuthenticated, onSwitch, localDevPinEnabled, initialError, initialNotice,
}: {
  admin: boolean;
  onAuthenticated: (auth: AuthState) => void;
  onSwitch: () => void;
  localDevPinEnabled: boolean;
  initialError: string;
  initialNotice: string;
}) {
  const { t } = useI18n();
  const [credential, setCredential] = useState('');
  const inputId = admin ? 'admin-password-input' : 'student-pin-input';
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const displayError = error || initialError;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const value = admin ? credential : credential.trim();
    if (!value) {
      setError(t(admin ? 'auth.adminPwdRequired' : 'auth.pinRequired'));
      return;
    }
    setLoading(true);
    setError('');
    try {
      const authState = await (admin ? api.adminLogin(value) : api.studentLogin(value));
      onAuthenticated(authState);
    } catch (err) {
      setError(err instanceof Error ? err.message : t(admin ? 'auth.adminPwdInvalid' : 'auth.signInError'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="min-h-screen flex flex-col items-center justify-center px-5 py-10 bg-shell">
      <div className="w-full max-w-[440px] bg-white border border-line rounded-[20px] p-6 sm:p-8 shadow-[0_2px_8px_rgba(31,30,29,0.04)]">
        <div className="flex items-center justify-between gap-3">
          <div className="font-serif-display font-bold text-[20px] tracking-[-0.02em]">{t('app.name')}</div>
          <LanguageToggle compact />
        </div>
        <div className="mt-6 mb-2 flex items-center justify-between gap-2">
          <h1 className="font-serif-display text-[32px] leading-[38px]">
            {t(admin ? 'auth.adminTitle' : 'auth.welcomeBack')}
          </h1>
          {!admin && <IsometricBookStarIllustration className="w-20 h-16 shrink-0" />}
        </div>
        <p className="mb-6 text-[15px] leading-relaxed text-ink-soft">
          {t(admin ? 'auth.adminIntro' : 'auth.studentIntro')}
        </p>

        {initialNotice && !displayError && (
          <p
            role="status"
            className="mb-4 text-sm font-medium text-ink bg-select border border-line px-3.5 py-2.5 rounded-[10px] leading-relaxed"
          >
            {initialNotice}
          </p>
        )}

        <GoogleSignInButton
          admin={admin}
          localDevPinEnabled={localDevPinEnabled}
          disabled={loading}
          onBusyChange={setGoogleLoading}
          onAuthenticated={onAuthenticated}
        />

        {displayError && (
          <p
            role="alert"
            className="mt-4 text-sm font-medium text-[var(--status-error)] bg-[var(--status-error-bg)] px-3.5 py-2.5 rounded-[10px]"
          >
            {displayError}
          </p>
        )}

        {localDevPinEnabled && (
          <>
            <div className="my-5 flex items-center gap-3 text-sm text-ink-muted">
              <div className="flex-1 h-px bg-line" />
              <span>{t(admin ? 'auth.orPassword' : 'auth.orPin')}</span>
              <div className="flex-1 h-px bg-line" />
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor={inputId}
                  className="block text-sm font-sans-display font-semibold text-ink-soft mb-1.5"
                >
                  {t(admin ? 'auth.adminPwdLabel' : 'auth.studentPinLabel')}
                </label>
                <input
                  id={inputId}
                  type="password"
                  inputMode={admin ? undefined : 'numeric'}
                  autoComplete={admin ? 'current-password' : 'one-time-code'}
                  value={credential}
                  onChange={(e) => setCredential(e.target.value)}
                  placeholder={t(admin ? 'auth.adminPwdPlaceholder' : 'auth.studentPinPlaceholder')}
                  className="w-full h-11 px-3.5 rounded-[10px] border border-line-strong bg-canvas text-ink tabular-nums text-base focus:outline-none focus:border-ink focus:bg-white transition-colors"
                />
              </div>

              <button
                type="submit"
                disabled={loading || googleLoading}
                className="w-full min-h-11 px-4 rounded-[10px] bg-ink hover:bg-ink-hover text-white font-sans-display font-semibold text-sm transition-tactile disabled:opacity-60 cursor-pointer"
              >
                {loading ? t(admin ? 'auth.signingIn' : 'auth.checkingPin') : t(admin ? 'auth.openAdminConsole' : 'auth.continuePin')}
              </button>
            </form>
          </>
        )}

        <div className="mt-6 pt-4 border-t border-line flex items-center justify-between gap-2 text-sm text-ink-soft">
          {!admin && <span>{t('auth.savedAuto')}</span>}
          {(admin || localDevPinEnabled) && (
            <button type="button" onClick={onSwitch} className="min-h-11 shrink-0 cursor-pointer font-medium text-ink underline underline-offset-4">
              {admin ? t(localDevPinEnabled ? 'auth.back' : 'auth.backToStudio') : t('auth.parentAdmin')}
            </button>
          )}
        </div>
      </div>
    </main>
  );
}
