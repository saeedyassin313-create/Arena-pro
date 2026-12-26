import { useEffect, useState } from 'react';
import { auth } from '../firebase.ts';
import { lookupDirectoryInFirestore } from './firestoreSync.ts';

export interface VerifiedPlayerMatch {
  uid?: string;
  handle: string;
  playerCode: string;
  displayName: string;
  isOnline?: boolean;
  lastActiveAt?: string;
}

export interface PlayerLookupState {
  status: 'idle' | 'checking' | 'valid' | 'invalid';
  user?: VerifiedPlayerMatch;
}

export function usePlayerLookup(rawQuery: string, enabled = true): PlayerLookupState {
  const cleanQuery = rawQuery.trim().replace(/^@+/, '');
  const [state, setState] = useState<PlayerLookupState>({ status: 'idle' });

  useEffect(() => {
    if (!enabled || !cleanQuery) {
      setState({ status: 'idle' });
      return;
    }

    let cancelled = false;
    setState((prev) => ({
      status: 'checking',
      user: prev.user,
    }));

    const timer = window.setTimeout(async () => {
      try {
        if (auth.currentUser) {
          const cloudMatch = await lookupDirectoryInFirestore(cleanQuery);
          if (!cancelled && cloudMatch) {
            setState({
              status: 'valid',
              user: {
                uid: cloudMatch.uid,
                handle: cloudMatch.handle,
                playerCode: cloudMatch.playerCode,
                displayName: cloudMatch.displayName,
                isOnline: true,
              },
            });
            return;
          }
        }

        if (!cancelled) {
          setState({ status: 'invalid' });
        }
      } catch {
        if (!cancelled) {
          setState({ status: 'invalid' });
        }
      }
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [cleanQuery, enabled]);

  return state;
}
