import { useState } from 'react';
import { LogOut } from 'lucide-react';
import { signOut, type User } from 'firebase/auth';
import { auth, signInWithGoogleSmart } from '../firebase.ts';
import { useLanguage } from '../i18n/LanguageContext.tsx';

export interface CachedAuthUserHint {
  uid: string;
  displayName?: string;
  email?: string;
  photoURL?: string;
}

interface AuthButtonProps {
  user: User | null;
  authReady: boolean;
  cachedUser?: CachedAuthUserHint | null;
  profileDisplayName?: string;
  showSignOutButton?: boolean;
  onAuthError?: (message: string) => void;
  onSignedIn?: (user: User) => void;
  onSignedOut?: () => void;
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M12 10.2v3.9h5.5c-.2 1.2-1.4 3.5-5.5 3.5-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.9 1.5l2.6-2.5C16.8 3 14.6 2 12 2 6.5 2 2 6.5 2 12s4.5 10 10 10c5.8 0 9.6-4.1 9.6-9.8 0-.7-.1-1.2-.2-1.8H12z"
      />
      <path
        fill="#34A853"
        d="M3.5 7.4l3.2 2.3C7.6 7.5 9.6 6 12 6c1.9 0 3.1.8 3.9 1.5l2.6-2.5C16.8 3 14.6 2 12 2 8.2 2 4.9 4.2 3.5 7.4z"
      />
      <path
        fill="#FBBC05"
        d="M12 22c2.6 0 4.8-.9 6.4-2.4l-3-2.5c-.8.6-1.9 1-3.4 1-2.6 0-4.8-1.7-5.6-4.1l-3.2 2.5C4.7 19.7 8.1 22 12 22z"
      />
      <path
        fill="#4285F4"
        d="M21.6 12.2c0-.7-.1-1.2-.2-1.8H12v3.9h5.5c-.3 1.4-1.1 2.5-2.1 3.2l3 2.5c1.8-1.6 3.2-4.2 3.2-7.8z"
      />
    </svg>
  );
}

export function AuthButton({
  user,
  authReady,
  cachedUser = null,
  profileDisplayName,
  showSignOutButton = true,
  onAuthError,
  onSignedIn,
  onSignedOut,
}: AuthButtonProps) {
  const { isAr } = useLanguage();
  const [busy, setBusy] = useState(false);

  const handleSignIn = async () => {
    setBusy(true);
    try {
      const res = await signInWithGoogleSmart();
      if (res.status === 'signed_in' && res.credential.user) {
        onSignedIn?.(res.credential.user);
      }
    } catch (err: any) {
      const code = String(err?.code || '');
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        return;
      }
      if (code === 'auth/popup-blocked') {
        onAuthError?.(
          isAr
            ? 'المتصفح منع نافذة تسجيل الدخول بـ Google. اسمح بالنوافذ المنبثقة أو افتح الموقع في Chrome/Safari.'
            : 'Browser blocked the Google Sign-In popup. Allow popups or open the site in Chrome/Safari.'
        );
        return;
      }
      onAuthError?.(
        isAr
          ? 'تعذر تسجيل الدخول بـ Google. تأكد من فتح الموقع في متصفح خارجي والمحاولة مرة أخرى.'
          : 'Unable to sign in with Google. Open the site in an external browser and try again.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSignOut = async () => {
    setBusy(true);
    try {
      await signOut(auth);
      onSignedOut?.();
    } catch {
      onAuthError?.(isAr ? 'تعذر تسجيل الخروج حالياً.' : 'Unable to sign out right now.');
    } finally {
      setBusy(false);
    }
  };

  const activeUser = user || cachedUser;

  if (!authReady && !activeUser) {
    return (
      <div className="h-9 w-24 rounded-xl bg-white/5 border border-white/10 animate-pulse shrink-0" />
    );
  }

  if (activeUser) {
    const cleanProfileName =
      profileDisplayName &&
      profileDisplayName !== 'لاعب ضيف' &&
      profileDisplayName !== 'Player Guest'
        ? profileDisplayName
        : '';
    const displayLabel =
      cleanProfileName || activeUser.displayName || activeUser.email || (isAr ? 'لاعب' : 'Player');

    return (
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 max-w-[115px] sm:max-w-[185px] bg-[#0E1222]/90 border border-white/10 rounded-xl px-2 py-1">
          {activeUser.photoURL ? (
            <img
              src={activeUser.photoURL}
              alt={displayLabel}
              referrerPolicy="no-referrer"
              className="w-6 h-6 sm:w-7 sm:h-7 rounded-full object-cover border border-[#D4FF00]/40 shrink-0"
            />
          ) : (
            <div className="w-6 h-6 sm:w-7 sm:h-7 rounded-full bg-[#7C3AED]/25 border border-[#F02E97]/50 text-[#D4FF00] text-[11px] font-bold flex items-center justify-center shrink-0">
              {displayLabel.charAt(0)}
            </div>
          )}
          <span className="text-[11px] sm:text-xs font-bold text-white truncate">
            {displayLabel}
          </span>
        </div>

        {showSignOutButton && (
          <button
            type="button"
            disabled={busy}
            onClick={handleSignOut}
            className="min-h-[38px] sm:min-h-[40px] px-2.5 sm:px-3 py-1.5 rounded-xl border border-white/15 hover:border-[#F02E97]/60 bg-[#0E1222] text-xs font-semibold text-slate-200 hover:text-pink-200 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>{isAr ? 'خروج' : 'Sign Out'}</span>
          </button>
        )}
      </div>
    );
  }

  return (
    <button
      type="button"
      disabled={busy}
      onClick={handleSignIn}
      className="min-h-[38px] sm:min-h-[40px] px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-xl bg-white hover:bg-slate-100 disabled:bg-slate-700 text-[#070811] text-xs font-extrabold flex items-center gap-1.5 sm:gap-2 whitespace-nowrap shrink-0 transition-colors arena-google-btn"
    >
      <GoogleIcon />
      <span className="sm:hidden">
        {busy ? (isAr ? 'دخول...' : '...') : isAr ? 'دخول' : 'Sign In'}
      </span>
      <span className="hidden sm:inline">
        {busy
          ? isAr
            ? 'جاري الدخول...'
            : 'Signing in...'
          : isAr
          ? 'دخول بـ Google'
          : 'Google Sign In'}
      </span>
    </button>
  );
}
