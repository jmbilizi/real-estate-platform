'use client';

import React, { ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { Provider } from 'react-redux';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { accountKeys } from '@/lib/query/account';
import { useAppDispatch, useAppSelector } from '@/lib/store/hooks';
import {
  AuthError,
  completeSignup,
  CompleteSignupOutcome,
  type DeviceSignInResult,
  getProfile,
  getSession,
  loginAccount,
  loginWithGoogle,
  logoutAccount,
  verifyDeviceSignIn,
  verifyGoogleDeviceSignIn,
} from '@/lib/api/account';
import { store } from '@/lib/store/store';
import { openAuthModal } from '@/lib/auth-modal';
import {
  selectActiveTab,
  selectHeaderExpanded,
  selectListingTab,
  selectListingType,
  selectMobileSearchOpen,
  selectSearchListingType,
  selectSearchLocation,
  selectSearchPriceIdx,
  selectSearchSuggestion,
  selectSessionChecked,
  selectShowHeaderPill,
  selectUser,
} from '@/lib/store/selectors';
import {
  login,
  logout,
  setSessionChecked,
  setShowOnboarding,
  updateProfile,
} from '@/lib/store/slices/authSlice';
import {
  addEntry,
  getSavedEntries,
  type SavedEntry,
  savedHomesOptions,
  savedKeys,
} from '@/lib/query/saved-homes';
import { useToggleSaved } from '@/lib/query/useToggleSaved';
import { syncSavedHomes } from '@/lib/saved-sync';
import {
  accountMarker,
  SAVED_CHANNEL,
  type SavedTabSync,
  startSavedTabSync,
} from '@/lib/query/saved-tab-sync';
import { startAuthTabSync } from '@/lib/auth-tab-sync';
import { trackEvent } from '@/lib/analytics';
import { recordFeedItem } from '@/lib/feed-profile';
import { addToast } from '@/lib/store/slices/toastSlice';

// useLayoutEffect on the client (fires before first paint), useEffect on the server (no-op)
const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;
import {
  type SearchListingType,
  setSearchListingType,
  setSearchLocation,
  setSearchPriceIdx,
  setSearchSuggestion,
} from '@/lib/store/slices/searchSlice';
import {
  setActiveTab,
  setHeaderExpanded,
  setListingTab,
  setListingType,
  setMobileSearchOpen,
  setShowHeaderPill,
} from '@/lib/store/slices/uiSlice';
import { ListingTab, ListingType, NavTab, SearchSuggestion, User } from '@/lib/store/types';

interface AppContextValue {
  user: User | null;
  sessionLoading: boolean;
  /** Saved homes, keyed on property id (#25). */
  savedHomes: SavedEntry[];
  savedPropertyIds: Set<string>;
  login: (email: string, password: string, remember?: boolean) => Promise<void>;
  /** Signs in, or signs up, with a Google ID token (#1049). `created` marks a new account. */
  loginWithGoogle: (credential: string, remember?: boolean) => Promise<{ created: boolean }>;
  /** Finishes a Google sign-in from a new device with the emailed code. */
  completeGoogleDeviceLogin: (
    credential: string,
    code: string,
    remember?: boolean,
  ) => Promise<DeviceSignInResult>;
  completeSignup: (
    email: string,
    signupProof: string,
    password: string,
  ) => Promise<CompleteSignupOutcome>;
  /** Finishes a sign-in that asked for an emailed code on a new device (#818). */
  completeDeviceLogin: (
    email: string,
    password: string,
    code: string,
    remember?: boolean,
  ) => Promise<DeviceSignInResult>;
  logout: () => void;
  /** Flips the home of a listing, so every listing of that home flips together. */
  toggleSave: (listing: { id: string; propertyId: string; city?: string; state?: string }) => void;
  /** Removes a saved home by property id, for a home with no listing to flip. */
  removeSaved: (propertyId: string) => void;
  /** Adds homes the server reports as saved. Never removes one. */
  adoptSaved: (entries: SavedEntry[]) => void;
  isSaved: (propertyId: string) => boolean;
  listingTab: ListingTab;
  setListingTab: (tab: ListingTab) => void;
  activeTab: NavTab;
  setActiveTab: (tab: NavTab) => void;
  listingType: ListingType;
  setListingType: (type: ListingType) => void;
  showHeaderPill: boolean;
  setShowHeaderPill: (v: boolean) => void;
  headerExpanded: boolean;
  setHeaderExpanded: (v: boolean) => void;
  mobileSearchOpen: boolean;
  setMobileSearchOpen: (v: boolean) => void;
  searchLocation: string;
  setSearchLocation: (v: string) => void;
  searchSuggestion: SearchSuggestion;
  setSearchSuggestion: (v: SearchSuggestion) => void;
  searchPriceIdx: number;
  setSearchPriceIdx: (v: number) => void;
  searchListingType: SearchListingType;
  setSearchListingType: (v: SearchListingType) => void;
}

export function AppProvider({ children }: { children: ReactNode }) {
  return (
    <Provider store={store}>
      <SessionVerifier />
      <AccountQuerySync />
      <SavedHomesTabSync />
      {children}
    </Provider>
  );
}

/**
 * Keeps the Query cache in step with the signed-in account.
 * - A user switch or a sign-out clears the cache, so no query shows the previous user's data.
 * - An `AuthError` (401) from an account query signs the user out. Query does not retry it.
 * - A sign-out or a switch in another tab clears the cache and reloads this tab.
 */
function AccountQuerySync() {
  const dispatch = useAppDispatch();
  const queryClient = useQueryClient();
  const email = useAppSelector(selectUser)?.email ?? null;
  const previous = useRef(email);

  useEffect(() => {
    if (previous.current !== null && previous.current !== email) queryClient.clear();
    previous.current = email;
  }, [email, queryClient]);

  useEffect(
    () =>
      queryClient.getQueryCache().subscribe((event) => {
        if (event.type !== 'updated' || event.action.type !== 'error') return;
        if (event.query.queryKey[0] !== accountKeys.all[0]) return;
        if (!(event.action.error instanceof AuthError)) return;
        dispatch(logout());
      }),
    [queryClient, dispatch],
  );

  useEffect(
    () =>
      startAuthTabSync({
        win: window,
        currentEmail: () => store.getState().auth.user?.email ?? null,
        onStale: () => {
          queryClient.clear();
          window.location.reload();
        },
      }),
    [queryClient],
  );

  return null;
}

/** Syncs saved homes with the other tabs of the signed-in user. Effects only, so SSR is safe. */
function SavedHomesTabSync() {
  const queryClient = useQueryClient();
  const email = useAppSelector(selectUser)?.email ?? null;
  const sync = useRef<SavedTabSync | null>(null);

  useEffect(() => {
    // The user changed. Tell the old user's other tabs only on a sign-out, then stop.
    if (sync.current) {
      if (!email) sync.current.announceLogout();
      sync.current.stop();
      sync.current = null;
    }
    if (!email) return;
    let cancelled = false;
    void accountMarker(email).then((marker) => {
      if (cancelled || !marker) return;
      sync.current = startSavedTabSync({
        client: queryClient,
        marker,
        channel:
          typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(SAVED_CHANNEL),
        win: window,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [email, queryClient]);

  // An unmount is not a sign-out. Stop without a logout message.
  useEffect(
    () => () => {
      sync.current?.stop();
      sync.current = null;
    },
    [],
  );

  return null;
}

const EMPTY_SAVED: SavedEntry[] = [];

function notifyError(dispatch: (action: ReturnType<typeof addToast>) => unknown) {
  return (message: string) =>
    dispatch(addToast({ id: `saved-${Date.now()}`, message, type: 'error', duration: 5000 }));
}

/**
 * Runs once inside AppProvider to verify the cached session against the server.
 * Extracted from useApp() to prevent duplicate calls (every useApp() consumer
 * would otherwise fire its own session check).
 */
function SessionVerifier() {
  const dispatch = useAppDispatch();
  const queryClient = useQueryClient();

  // The store is already initialized from localStorage via preloadedState in store.ts.
  // This effect only handles the edge case where preloadedState didn't find a cached user.
  useIsomorphicLayoutEffect(() => {
    if (!store.getState().auth.sessionChecked) {
      dispatch(setSessionChecked());
    }
  }, [dispatch]);

  // Background verification: confirm the cached state is still valid.
  // Only dispatches when something actually changed to avoid a needless re-render.
  // Ref guard prevents React StrictMode from running this twice.
  const sessionVerified = useRef(false);
  useEffect(() => {
    if (sessionVerified.current) return;
    sessionVerified.current = true;

    getSession().then(async (session) => {
      const currentUser = store.getState().auth.user;
      if (session.authenticated && session.email) {
        if (currentUser?.email !== session.email) {
          dispatch(login({ email: session.email }));
        } else {
          dispatch(setSessionChecked());
        }
        void syncSavedHomes(queryClient, notifyError(dispatch));
        // Only fetch profile from API if we don't already have it cached
        const needsProfile = !currentUser?.profileComplete;
        if (needsProfile) {
          try {
            const profile = await getProfile();
            if (profile.firstName) {
              dispatch(
                updateProfile({
                  firstName: profile.firstName,
                  lastName: profile.lastName,
                  displayName: profile.displayName,
                  bio: profile.bio,
                  dateOfBirth: profile.dateOfBirth,
                  emailNotificationsEnabled: profile.emailNotificationsEnabled,
                  smsNotificationsEnabled: profile.smsNotificationsEnabled,
                  pushNotificationsEnabled: profile.pushNotificationsEnabled,
                  marketingOptIn: profile.marketingOptIn,
                  profileComplete: true,
                }),
              );
            } else {
              dispatch(setShowOnboarding(true));
            }
          } catch (err) {
            if (err instanceof AuthError) {
              // Token expired/invalid — force re-login
              dispatch(logout());
            }
            // Other errors: non-blocking — display name will just show email
          }
        }
      } else {
        if (currentUser) {
          // Session expired — clear local state
          dispatch(logout());
        } else {
          dispatch(setSessionChecked());
        }
      }
    });
  }, [dispatch, queryClient]);

  return null;
}

export function useApp(): AppContextValue {
  const dispatch = useAppDispatch();
  const queryClient = useQueryClient();
  const { mutate: toggleSaved } = useToggleSaved();

  const user = useAppSelector(selectUser);
  const sessionChecked = useAppSelector(selectSessionChecked);
  const savedHomes = useQuery(savedHomesOptions(user !== null)).data ?? EMPTY_SAVED;
  const listingTab = useAppSelector(selectListingTab);
  const activeTab = useAppSelector(selectActiveTab);
  const listingType = useAppSelector(selectListingType);
  const showHeaderPill = useAppSelector(selectShowHeaderPill);
  const headerExpanded = useAppSelector(selectHeaderExpanded);
  const mobileSearchOpen = useAppSelector(selectMobileSearchOpen);
  const searchLocation = useAppSelector(selectSearchLocation);
  const searchSuggestion = useAppSelector(selectSearchSuggestion);
  const searchPriceIdx = useAppSelector(selectSearchPriceIdx);
  const searchListingType = useAppSelector(selectSearchListingType);

  const savedPropertyIds = useMemo(
    () => new Set(savedHomes.map((h) => h.propertyId)),
    [savedHomes],
  );

  const startSession = useCallback(
    async (email: string, res: { email?: string; accessToken?: string }) => {
      dispatch(login({ email: res.email ?? email, accessToken: res.accessToken }));
      // The server resolves homes saved while signed out, then its list replaces the local one.
      void syncSavedHomes(queryClient, notifyError(dispatch));
      void queryClient.invalidateQueries({ queryKey: accountKeys.all });

      // Check if profile is complete — show onboarding if not
      try {
        const profile = await getProfile();
        if (profile.firstName) {
          dispatch(
            updateProfile({
              firstName: profile.firstName,
              lastName: profile.lastName,
              displayName: profile.displayName,
              bio: profile.bio,
              dateOfBirth: profile.dateOfBirth,
              emailNotificationsEnabled: profile.emailNotificationsEnabled,
              smsNotificationsEnabled: profile.smsNotificationsEnabled,
              pushNotificationsEnabled: profile.pushNotificationsEnabled,
              marketingOptIn: profile.marketingOptIn,
              profileComplete: true,
            }),
          );
        } else {
          dispatch(setShowOnboarding(true));
        }
      } catch {
        // Non-blocking — user can still use the app
      }
    },
    [dispatch, queryClient],
  );

  const loginUser = useCallback(
    async (email: string, password: string, remember?: boolean) => {
      const res = await loginAccount({ email, password, remember });
      await startSession(email, res);
    },
    [startSession],
  );

  const loginWithGoogleUser = useCallback(
    async (credential: string, remember?: boolean) => {
      const res = await loginWithGoogle(credential, remember);
      await startSession(res.email, res);
      return { created: res.created === true };
    },
    [startSession],
  );

  const completeGoogleDeviceLoginUser = useCallback(
    async (credential: string, code: string, remember?: boolean) => {
      const outcome = await verifyGoogleDeviceSignIn({ credential, code, remember });
      if (outcome.ok) await startSession(outcome.session.email, outcome.session);
      return outcome;
    },
    [startSession],
  );

  const completeDeviceLoginUser = useCallback(
    async (email: string, password: string, code: string, remember?: boolean) => {
      const outcome = await verifyDeviceSignIn({ email, password, code, remember });
      if (outcome.ok) await startSession(email, outcome.session);
      return outcome;
    },
    [startSession],
  );

  // Completing sign-up signs the consumer in: the email code already proved the address.
  const completeSignupUser = useCallback(
    async (email: string, signupProof: string, password: string) => {
      const outcome = await completeSignup({ email, signupProof, password });
      if (outcome.ok) await startSession(email, outcome.session);
      return outcome;
    },
    [startSession],
  );

  const logoutUser = useCallback(async () => {
    await logoutAccount().catch(() => {}); // clear server cookies
    dispatch(logout());
    dispatch(
      addToast({
        id: `signout-${Date.now()}`,
        message: "You've been signed out.",
        type: 'success',
        duration: 3000,
      }),
    );
  }, [dispatch]);

  const toggleSavedListing = useCallback(
    (listing: {
      id: string;
      propertyId: string;
      listingType?: string;
      city?: string;
      state?: string;
    }) => {
      const signedIn = store.getState().auth.user !== null;
      const alreadySaved = getSavedEntries(queryClient).some(
        (h) => h.propertyId === listing.propertyId,
      );
      // A save needs an account (stakeholder decision 2026-11-24). A signed-out visitor gets the
      // sign-in modal with the reason, and nothing is saved. An unsave still works, for a home
      // that was saved on this device before this rule.
      if (!signedIn && !alreadySaved) {
        openAuthModal('login', { reason: 'save' });
        return;
      }
      if (!alreadySaved) {
        trackEvent('listing_save', { listingId: listing.id });
        recordFeedItem(
          listing.id,
          'save',
          listing.listingType === 'rent' ? 'rent' : 'sale',
          Date.now(),
          listing,
        );
      } else {
        trackEvent('listing_unsave', { listingId: listing.id });
      }
      toggleSaved({
        entry: { propertyId: listing.propertyId, listingId: listing.id },
        save: !alreadySaved,
        signedIn,
      });
    },
    [queryClient, toggleSaved],
  );

  const removeSaved = useCallback(
    (propertyId: string) => {
      const signedIn = store.getState().auth.user !== null;
      toggleSaved({ entry: { propertyId, listingId: null }, save: false, signedIn });
    },
    [toggleSaved],
  );

  const adoptSaved = useCallback(
    (entries: SavedEntry[]) => {
      queryClient.setQueryData<SavedEntry[]>(savedKeys.ids, (old) =>
        entries.reduce(addEntry, old ?? []),
      );
    },
    [queryClient],
  );

  const isSaved = useCallback(
    (propertyId: string) => savedPropertyIds.has(propertyId),
    [savedPropertyIds],
  );

  const setTab = useCallback(
    (tab: ListingTab) => {
      dispatch(setListingTab(tab));
    },
    [dispatch],
  );

  const setNavTab = useCallback(
    (tab: NavTab) => {
      dispatch(setActiveTab(tab));
    },
    [dispatch],
  );

  const setType = useCallback(
    (type: ListingType) => {
      dispatch(setListingType(type));
    },
    [dispatch],
  );

  const setPill = useCallback(
    (v: boolean) => {
      dispatch(setShowHeaderPill(v));
    },
    [dispatch],
  );

  const setExpanded = useCallback(
    (v: boolean) => {
      dispatch(setHeaderExpanded(v));
    },
    [dispatch],
  );

  const setMobileOpen = useCallback(
    (v: boolean) => {
      dispatch(setMobileSearchOpen(v));
    },
    [dispatch],
  );

  const setLocation = useCallback(
    (v: string) => {
      dispatch(setSearchLocation(v));
    },
    [dispatch],
  );

  const setSuggestion = useCallback(
    (v: SearchSuggestion) => {
      dispatch(setSearchSuggestion(v));
    },
    [dispatch],
  );

  const setPriceIdx = useCallback(
    (v: number) => {
      dispatch(setSearchPriceIdx(v));
    },
    [dispatch],
  );

  const setSearchListingTypeCtx = useCallback(
    (v: SearchListingType) => {
      dispatch(setSearchListingType(v));
    },
    [dispatch],
  );

  return {
    user,
    sessionLoading: !sessionChecked,
    savedHomes,
    savedPropertyIds,
    login: loginUser,
    loginWithGoogle: loginWithGoogleUser,
    completeGoogleDeviceLogin: completeGoogleDeviceLoginUser,
    completeSignup: completeSignupUser,
    completeDeviceLogin: completeDeviceLoginUser,
    logout: logoutUser,
    toggleSave: toggleSavedListing,
    removeSaved,
    adoptSaved,
    isSaved,
    listingTab,
    setListingTab: setTab,
    activeTab,
    setActiveTab: setNavTab,
    listingType,
    setListingType: setType,
    showHeaderPill,
    setShowHeaderPill: setPill,
    headerExpanded,
    setHeaderExpanded: setExpanded,
    mobileSearchOpen,
    setMobileSearchOpen: setMobileOpen,
    searchLocation,
    setSearchLocation: setLocation,
    searchSuggestion,
    setSearchSuggestion: setSuggestion,
    searchPriceIdx,
    setSearchPriceIdx: setPriceIdx,
    searchListingType,
    setSearchListingType: setSearchListingTypeCtx,
  };
}
