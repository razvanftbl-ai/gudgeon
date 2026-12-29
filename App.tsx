/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import {
  SquarePen,
  Bot,
  Settings,
  CircleHelp,
  X,
  LogIn,
  LogOut,
  Eye,
  EyeOff,
  Building2,
  Crown,
  Briefcase,
  Megaphone,
  Headphones,
  MoreHorizontal,
} from 'lucide-react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  type User,
} from 'firebase/auth';
import { auth, googleProvider } from './firebase';
import {
  ensureUserProfileDoc,
  getUserProfile,
  saveUserName,
  saveUserRole,
  completeUserOnboarding,
  updateUserSettings,
  NAME_MAX_LENGTH,
  type UserRoleValue,
  type BusinessLanguageValue,
} from './services/userProfile';
import {
  listUserRobots,
  createUserRobot,
  updateUserRobot,
  saveRobotSlug,
  deleteUserRobot,
  type SavedRobot,
} from './services/robots';
import {
  DEFAULT_COUNTRY_BY_LANGUAGE,
  LANGUAGE_LABELS,
  formatPhoneDisplay,
  getVoiceById,
  type ChatMessage,
  type GeminiVoiceId,
} from './shared/voices';
import {
  RobotBuilderChat,
  createInitialBuilderDraft,
  type RobotBuilderDraft,
  type SavedRobotPatch,
} from './components/RobotBuilderChat';
import { TestCallView } from './components/TestCallView';
import {
  MyRobotsView,
  SettingsView,
  HelpView,
} from './components/AppViews';
import { DeleteRobotDialog } from './components/RobotControls';
import { RobotPublicLinkCard } from './components/RobotPublicLinkCard';

// Exact collapse-sidebar icon matching the screenshot (rectangle with a vertical divider line)
function SidebarCollapseIcon({ className = '' }: { className?: string }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <rect width="18" height="18" x="3" y="3" rx="2" />
      <path d="M9 3v18" />
    </svg>
  );
}

function RailTooltip({ label }: { label: string }) {
  return (
    <span
      role="tooltip"
      className="motion-tooltip pointer-events-none absolute left-full top-1/2 z-50 ml-2 whitespace-nowrap rounded-md bg-[#1d1c1c] px-2.5 py-1.5 text-[12px] font-normal leading-none text-white shadow-sm"
    >
      {label}
    </span>
  );
}

// Official multicolor Google "G" logo SVG following Google's branding guidelines
function GoogleLogo() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
      />
    </svg>
  );
}

type Screen = 'chat' | 'signup-email' | 'signup-password' | 'name' | 'role' | 'language';
type NavTab = 'new-robot' | 'my-robots' | 'settings' | 'help' | 'test-call';

type RoleOption = {
  id: UserRoleValue;
  label: string;
  icon: React.ComponentType<{ size?: number; strokeWidth?: number; className?: string }>;
};

const ROLE_OPTIONS: RoleOption[] = [
  { id: 'founder_owner', label: 'Founder / Owner', icon: Building2 },
  { id: 'ceo', label: 'CEO', icon: Crown },
  { id: 'manager', label: 'Manager', icon: Briefcase },
  { id: 'sales_marketing', label: 'Sales / Marketing', icon: Megaphone },
  { id: 'customer_support', label: 'Customer support', icon: Headphones },
  { id: 'other', label: 'Other', icon: MoreHorizontal },
];

type BusinessLanguage = {
  code: BusinessLanguageValue;
  label: string;
};

const BUSINESS_LANGUAGES: BusinessLanguage[] = [
  { code: 'de', label: 'German' },
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Spanish' },
  { code: 'it', label: 'Italian' },
  { code: 'ru', label: 'Russian' },
  { code: 'pt', label: 'Portuguese' },
];

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const EXIT_DURATION_MS = 200;

function CountryFlag({ code }: { code: BusinessLanguage['code'] }) {
  const wrapperClass =
    'inline-flex shrink-0 overflow-hidden rounded-[2px] border border-black/10';

  switch (code) {
    case 'de':
      return (
        <span className={wrapperClass} aria-hidden="true">
          <svg width="24" height="16" viewBox="0 0 3 2">
            <rect width="3" height="2" fill="#000000" />
            <rect y="0.6667" width="3" height="0.6667" fill="#DD0000" />
            <rect y="1.3333" width="3" height="0.6667" fill="#FFCE00" />
          </svg>
        </span>
      );
    case 'en':
      return (
        <span className={wrapperClass} aria-hidden="true">
          <svg width="24" height="16" viewBox="0 0 60 40" preserveAspectRatio="xMidYMid slice">
            <clipPath id="uk-flag-clip">
              <rect width="60" height="40" />
            </clipPath>
            <g clipPath="url(#uk-flag-clip)">
              <rect width="60" height="40" fill="#012169" />
              <path d="M0,0 L60,40 M60,0 L0,40" stroke="#FFFFFF" strokeWidth="8" />
              <path d="M0,0 L60,40 M60,0 L0,40" stroke="#C8102E" strokeWidth="4" />
              <path d="M30,0 V40 M0,20 H60" stroke="#FFFFFF" strokeWidth="12" />
              <path d="M30,0 V40 M0,20 H60" stroke="#C8102E" strokeWidth="7" />
            </g>
          </svg>
        </span>
      );
    case 'es':
      return (
        <span className={wrapperClass} aria-hidden="true">
          <svg width="24" height="16" viewBox="0 0 30 20">
            <rect width="30" height="20" fill="#AA151B" />
            <rect y="5" width="30" height="10" fill="#F1BF00" />
            <g transform="translate(8.5, 10)">
              <rect x="-2.4" y="-2.2" width="0.7" height="4.4" fill="#FFFFFF" stroke="#AA151B" strokeWidth="0.2" />
              <rect x="1.7" y="-2.2" width="0.7" height="4.4" fill="#FFFFFF" stroke="#AA151B" strokeWidth="0.2" />
              <path
                d="M-1.4,-1.8 H1.4 V0.6 C1.4,1.6 0.7,2.2 0,2.4 C-0.7,2.2 -1.4,1.6 -1.4,0.6 Z"
                fill="#FFFFFF"
                stroke="#AA151B"
                strokeWidth="0.25"
              />
              <rect x="-1.2" y="-1.6" width="1.2" height="1.4" fill="#AA151B" />
              <rect x="0" y="0" width="1.2" height="1.4" fill="#F1BF00" />
              <circle cx="0" cy="0" r="0.55" fill="#0039A6" />
              <path d="M-1.3,-2.3 H1.3 L1.1,-3.1 H-1.1 Z" fill="#C89B00" />
            </g>
          </svg>
        </span>
      );
    case 'it':
      return (
        <span className={wrapperClass} aria-hidden="true">
          <svg width="24" height="16" viewBox="0 0 3 2">
            <rect width="1" height="2" x="0" fill="#009246" />
            <rect width="1" height="2" x="1" fill="#FFFFFF" />
            <rect width="1" height="2" x="2" fill="#CE2B37" />
          </svg>
        </span>
      );
    case 'ru':
      return (
        <span className={wrapperClass} aria-hidden="true">
          <svg width="24" height="16" viewBox="0 0 3 2">
            <rect width="3" height="0.6667" y="0" fill="#FFFFFF" />
            <rect width="3" height="0.6667" y="0.6667" fill="#0039A6" />
            <rect width="3" height="0.6667" y="1.3333" fill="#D52B1E" />
          </svg>
        </span>
      );
    case 'pt':
      return (
        <span className={wrapperClass} aria-hidden="true">
          <svg width="24" height="16" viewBox="0 0 30 20">
            <rect width="12" height="20" x="0" fill="#006600" />
            <rect width="18" height="20" x="12" fill="#FF0000" />
            <circle cx="12" cy="10" r="3.6" fill="none" stroke="#FFCC00" strokeWidth="1" />
            <line x1="8.6" y1="10" x2="15.4" y2="10" stroke="#FFCC00" strokeWidth="0.6" />
            <line x1="12" y1="6.6" x2="12" y2="13.4" stroke="#FFCC00" strokeWidth="0.6" />
            <path
              d="M10.4,8.2 H13.6 V10.3 C13.6,11.5 12.8,12.2 12,12.5 C11.2,12.2 10.4,11.5 10.4,10.3 Z"
              fill="#FFFFFF"
              stroke="#DA291C"
              strokeWidth="0.9"
            />
            <circle cx="12" cy="9.9" r="0.35" fill="#003399" />
            <circle cx="11.2" cy="9.9" r="0.3" fill="#003399" />
            <circle cx="12.8" cy="9.9" r="0.3" fill="#003399" />
            <circle cx="12" cy="9.1" r="0.3" fill="#003399" />
            <circle cx="12" cy="10.7" r="0.3" fill="#003399" />
          </svg>
        </span>
      );
  }
}

export default function App() {
  // On phones the sidebar is hidden by default (< 768px)
  const [isSidebarOpen, setIsSidebarOpen] = useState(() => {
    if (typeof window !== 'undefined') {
      return window.innerWidth >= 768;
    }
    return false;
  });

  const [inputValue, setInputValue] = useState('');
  const [isSignInOpen, setIsSignInOpen] = useState(false);
  const [isSignInClosing, setIsSignInClosing] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [signInError, setSignInError] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [signupEmailError, setSignupEmailError] = useState('');
  const [signupPassword, setSignupPassword] = useState('');
  const [showSignupPassword, setShowSignupPassword] = useState(false);
  const [signupPasswordError, setSignupPasswordError] = useState('');
  const [isEmailAlreadyInUse, setIsEmailAlreadyInUse] = useState(false);
  const [onboardingError, setOnboardingError] = useState('');
  const [isAuthBusy, setIsAuthBusy] = useState(false);
  const [screen, setScreen] = useState<Screen>('chat');
  const [isScreenExiting, setIsScreenExiting] = useState(false);
  const [activeTab, setActiveTab] = useState<NavTab>('new-robot');
  const [isTabExiting, setIsTabExiting] = useState(false);
  const [robots, setRobots] = useState<SavedRobot[]>([]);
  const [isLoadingRobots, setIsLoadingRobots] = useState(false);
  const [builderDraft, setBuilderDraft] = useState<RobotBuilderDraft>(() =>
    createInitialBuilderDraft('en'),
  );
  const [selectedRobotId, setSelectedRobotId] = useState<string | null>(null);
  const [activeCallRobot, setActiveCallRobot] = useState<SavedRobot | null>(null);
  const [togglingRobotId, setTogglingRobotId] = useState<string | null>(null);
  const [robotPendingDelete, setRobotPendingDelete] = useState<SavedRobot | null>(null);
  const [isDeletingRobot, setIsDeletingRobot] = useState(false);
  const [deleteRobotError, setDeleteRobotError] = useState('');
  const modalTimerRef = useRef<number | undefined>(undefined);
  const screenTimerRef = useRef<number | undefined>(undefined);
  const tabTimerRef = useRef<number | undefined>(undefined);
  const isHandlingAuthActionRef = useRef(false);

  const [nameInput, setNameInput] = useState('');
  const [selectedRole, setSelectedRole] = useState<RoleOption['id'] | null>(null);
  const [selectedLanguage, setSelectedLanguage] = useState<BusinessLanguage['code'] | null>(null);

  const isSignedIn = Boolean(firebaseUser);
  const savedEmail = firebaseUser?.email ?? '';

  const openSignIn = () => {
    window.clearTimeout(modalTimerRef.current);
    setSignInError('');
    setIsSignInClosing(false);
    setIsSignInOpen(true);
  };

  const closeSignIn = () => {
    if (!isSignInOpen || isSignInClosing) {
      return;
    }
    setIsSignInClosing(true);
    window.clearTimeout(modalTimerRef.current);
    modalTimerRef.current = window.setTimeout(() => {
      setIsSignInOpen(false);
      setIsSignInClosing(false);
    }, EXIT_DURATION_MS);
  };

  const navigateToScreen = (nextScreen: Screen) => {
    if (isScreenExiting || screen === nextScreen) {
      return;
    }
    setIsScreenExiting(true);
    window.clearTimeout(screenTimerRef.current);
    screenTimerRef.current = window.setTimeout(() => {
      setScreen(nextScreen);
      setIsScreenExiting(false);
    }, EXIT_DURATION_MS);
  };

  const navigateToTab = (nextTab: NavTab) => {
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      setIsSidebarOpen(false);
    }
    if (!isSignedIn) {
      openSignIn();
      return;
    }
    if (isTabExiting || activeTab === nextTab) {
      return;
    }
    setIsTabExiting(true);
    window.clearTimeout(tabTimerRef.current);
    tabTimerRef.current = window.setTimeout(() => {
      setActiveTab(nextTab);
      setIsTabExiting(false);
    }, EXIT_DURATION_MS);
  };

  useEffect(() => {
    return () => {
      window.clearTimeout(modalTimerRef.current);
      window.clearTimeout(screenTimerRef.current);
      window.clearTimeout(tabTimerRef.current);
    };
  }, []);

  // Sync default robot language from onboarding when no active chat has started
  useEffect(() => {
    if (selectedLanguage && !selectedRobotId) {
      setBuilderDraft((prev) =>
        prev.messages.length === 0
          ? {
              ...prev,
              languageCode: selectedLanguage,
              phoneCountryCode:
                DEFAULT_COUNTRY_BY_LANGUAGE[selectedLanguage] ?? '+1',
            }
          : prev,
      );
    }
  }, [selectedLanguage, selectedRobotId]);

  // Listen for Firebase Authentication state changes and hydrate profile + robots from Firestore
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);

      if (!user) {
        setNameInput('');
        setSelectedRole(null);
        setSelectedLanguage(null);
        setRobots([]);
        setSelectedRobotId(null);
        setActiveCallRobot(null);
        setBuilderDraft(createInitialBuilderDraft('en'));
        setOnboardingError('');
        setScreen((current) =>
          current === 'name' || current === 'role' || current === 'language'
            ? 'chat'
            : current,
        );
        return;
      }

      setIsLoadingRobots(true);
      void listUserRobots(user.uid)
        .then((items) => setRobots(items))
        .catch(() => setRobots([]))
        .finally(() => setIsLoadingRobots(false));

      if (isHandlingAuthActionRef.current) {
        return;
      }

      try {
        const profile = await getUserProfile(user.uid);
        if (!profile) {
          setNameInput('');
          setSelectedRole(null);
          setSelectedLanguage(null);
          setScreen((current) =>
            current === 'signup-email' || current === 'signup-password'
              ? current
              : 'name',
          );
          return;
        }
        setNameInput(profile.name ?? '');
        setSelectedRole(profile.role ?? null);
        setSelectedLanguage(profile.businessLanguage ?? null);

        if (!profile.onboardingComplete) {
          const nextStep: Screen = !profile.name
            ? 'name'
            : !profile.role
              ? 'role'
              : 'language';
          setScreen((current) =>
            current === 'signup-email' || current === 'signup-password'
              ? current
              : nextStep,
          );
        }
      } catch {
        // Keep current UI state; ErrorBoundary or next user action will surface issues
      }
    });

    return () => unsubscribe();
  }, []);

  // Close modal on Escape key press
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isSignInOpen && !isSignInClosing) {
        closeSignIn();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isSignInOpen, isSignInClosing]);

  const hasName = nameInput.trim().length > 0;

  const handleGenerateRobot = async (robotInput: {
    name: string;
    description: string;
    languageCode: BusinessLanguage['code'];
    voiceId: GeminiVoiceId;
    phoneCountryCode: string;
    phoneNumber: string;
    sourceUrl?: string;
    conversation: ChatMessage[];
  }) => {
    if (!firebaseUser) {
      openSignIn();
      throw new Error('Please sign in to save your robot.');
    }
    const saved = await createUserRobot(firebaseUser.uid, robotInput);
    setRobots((prev) => [saved, ...prev]);
    setActiveCallRobot(saved);
    setInputValue('');
    // Open the robot's own page so the owner immediately sees the suggested public link, QR code, and Active/Paused switch
    handleOpenRobotConversation(saved);
  };

  const handleToggleRobotActive = async (
    robot: SavedRobot,
    nextActive: boolean,
  ) => {
    if (!firebaseUser || togglingRobotId) {
      return;
    }
    setTogglingRobotId(robot.id);
    try {
      await updateUserRobot(
        firebaseUser.uid,
        robot.id,
        { isActive: nextActive },
        robot.slug,
      );
      const nowIso = new Date().toISOString();
      setRobots((prev) =>
        prev.map((r) =>
          r.id === robot.id ? { ...r, isActive: nextActive, updatedAt: nowIso } : r,
        ),
      );
      setActiveCallRobot((prev) =>
        prev && prev.id === robot.id
          ? { ...prev, isActive: nextActive, updatedAt: nowIso }
          : prev,
      );
    } finally {
      setTogglingRobotId((curr) => (curr === robot.id ? null : curr));
    }
  };

  const handleRequestDeleteRobot = (robot: SavedRobot) => {
    setDeleteRobotError('');
    setRobotPendingDelete(robot);
  };

  const handleCancelDeleteRobot = () => {
    if (isDeletingRobot) {
      return;
    }
    setRobotPendingDelete(null);
    setDeleteRobotError('');
  };

  const handleConfirmDeleteRobot = async () => {
    if (!firebaseUser || !robotPendingDelete || isDeletingRobot) {
      return;
    }
    const targetId = robotPendingDelete.id;
    const targetSlug = robotPendingDelete.slug;
    const wasViewingTarget =
      (activeTab === 'new-robot' && selectedRobotId === targetId) ||
      (activeTab === 'test-call' && activeCallRobot?.id === targetId);

    setDeleteRobotError('');
    setIsDeletingRobot(true);
    try {
      await deleteUserRobot(firebaseUser.uid, targetId, targetSlug);
      setRobots((prev) => prev.filter((robot) => robot.id !== targetId));
      if (activeCallRobot?.id === targetId) {
        setActiveCallRobot(null);
      }
      if (selectedRobotId === targetId) {
        setSelectedRobotId(null);
        setBuilderDraft(createInitialBuilderDraft(selectedLanguage ?? 'en'));
      }
      setRobotPendingDelete(null);
      if (wasViewingTarget) {
        navigateToTab('my-robots');
      }
    } catch {
      setDeleteRobotError('Could not delete this robot. Please try again.');
    } finally {
      setIsDeletingRobot(false);
    }
  };

  const handleOpenTestCall = (robot: SavedRobot) => {
    if (!robot.isActive) {
      return;
    }
    setActiveCallRobot(robot);
    navigateToTab('test-call');
  };

  const handleOpenRobotConversation = (robot: SavedRobot) => {
    const voice = getVoiceById(robot.voiceId);
    const defaultCountryCode =
      robot.phoneCountryCode || DEFAULT_COUNTRY_BY_LANGUAGE[robot.languageCode] || '+1';
    const fallbackMessages: ChatMessage[] = [
      {
        id: `${robot.id}_desc`,
        role: 'user',
        text: robot.description,
      },
      {
        id: `${robot.id}_lang`,
        role: 'assistant',
        text: `Language: ${LANGUAGE_LABELS[robot.languageCode]}. Voice: ${voice.name} (${voice.gender}).`,
      },
    ];
    if (robot.phoneNumber) {
      fallbackMessages.push({
        id: `${robot.id}_phone`,
        role: 'user',
        text: formatPhoneDisplay(defaultCountryCode, robot.phoneNumber),
      });
    }
    fallbackMessages.push({
      id: `${robot.id}_sum`,
      role: 'assistant',
      text: 'Here is a summary of your saved robot. You can edit any row or start a test call.',
    });

    setSelectedRobotId(robot.id);
    setActiveCallRobot(robot);
    setBuilderDraft({
      messages:
        robot.conversation && robot.conversation.length > 0
          ? robot.conversation
          : fallbackMessages,
      combinedDescription: robot.description,
      suggestedName: robot.name,
      step: 'summary',
      languageCode: robot.languageCode,
      voiceId: robot.voiceId,
      phoneCountryCode: defaultCountryCode,
      phoneNumber: robot.phoneNumber ?? '',
      sourceUrl: robot.sourceUrl,
    });
    setInputValue('');
    navigateToTab('new-robot');
  };

  const handleUpdateSavedRobot = async (patch: SavedRobotPatch) => {
    if (!firebaseUser || !selectedRobotId) {
      return;
    }
    const currentRobot = robots.find((r) => r.id === selectedRobotId);
    await updateUserRobot(
      firebaseUser.uid,
      selectedRobotId,
      patch,
      currentRobot?.slug,
    );
    const nextVoiceName = patch.voiceId ? getVoiceById(patch.voiceId).name : undefined;
    setRobots((prev) =>
      prev.map((r) =>
        r.id === selectedRobotId
          ? {
              ...r,
              ...patch,
              ...(nextVoiceName ? { voiceName: nextVoiceName } : {}),
              updatedAt: new Date().toISOString(),
            }
          : r,
      ),
    );
    setActiveCallRobot((prev) =>
      prev && prev.id === selectedRobotId
        ? {
            ...prev,
            ...patch,
            ...(nextVoiceName ? { voiceName: nextVoiceName } : {}),
            updatedAt: new Date().toISOString(),
          }
        : prev,
    );
  };

  const handleSaveRobotSlug = async (robot: SavedRobot, nextSlug: string) => {
    if (!firebaseUser) {
      return;
    }
    const savedSlug = await saveRobotSlug(firebaseUser.uid, robot, nextSlug);
    const nowIso = new Date().toISOString();
    setRobots((prev) =>
      prev.map((r) =>
        r.id === robot.id ? { ...r, slug: savedSlug, updatedAt: nowIso } : r,
      ),
    );
    setActiveCallRobot((prev) =>
      prev && prev.id === robot.id
        ? { ...prev, slug: savedSlug, updatedAt: nowIso }
        : prev,
    );
  };

  const handleTestPublicLink = (slug: string) => {
    window.history.pushState({ fromOwner: true }, '', `/call/${encodeURIComponent(slug)}`);
    window.dispatchEvent(new CustomEvent('gudgeon:open-public-call', { detail: slug }));
  };

  const handleStartNewRobot = () => {
    setSelectedRobotId(null);
    setBuilderDraft(createInitialBuilderDraft(selectedLanguage ?? 'en'));
    setInputValue('');
    navigateToTab('new-robot');
  };

  const handleResetBuilder = () => {
    setSelectedRobotId(null);
    setBuilderDraft(createInitialBuilderDraft(selectedLanguage ?? 'en'));
    setInputValue('');
  };

  const transitionToScreen = (nextScreen: Screen, closeModal = false) => {
    if (closeModal) {
      setIsSignInClosing(true);
    }
    setIsScreenExiting(true);
    window.clearTimeout(modalTimerRef.current);
    window.clearTimeout(screenTimerRef.current);
    screenTimerRef.current = window.setTimeout(() => {
      if (closeModal) {
        setIsSignInOpen(false);
        setIsSignInClosing(false);
      }
      setScreen(nextScreen);
      setIsScreenExiting(false);
    }, EXIT_DURATION_MS);
  };

  const transitionToSignInModal = (prefillEmail?: string) => {
    if (prefillEmail !== undefined) {
      setEmail(prefillEmail);
    }
    setPassword('');
    setSignInError('');
    setSignupEmailError('');
    setSignupPassword('');
    setSignupPasswordError('');
    setIsEmailAlreadyInUse(false);
    if (screen === 'chat') {
      openSignIn();
      return;
    }
    setIsScreenExiting(true);
    window.clearTimeout(modalTimerRef.current);
    window.clearTimeout(screenTimerRef.current);
    screenTimerRef.current = window.setTimeout(() => {
      setScreen('chat');
      setIsScreenExiting(false);
      setIsSignInClosing(false);
      setIsSignInOpen(true);
    }, EXIT_DURATION_MS);
  };

  const routeAfterAuth = async (uid: string) => {
    const profile = await ensureUserProfileDoc(uid);
    setNameInput(profile.name ?? '');
    setSelectedRole(profile.role ?? null);
    setSelectedLanguage(profile.businessLanguage ?? null);
    setOnboardingError('');

    if (profile.onboardingComplete) {
      setInputValue('');
      setActiveTab('new-robot');
      transitionToScreen('chat', true);
      return;
    }

    const nextStep: Screen = !profile.name
      ? 'name'
      : !profile.role
        ? 'role'
        : 'language';
    transitionToScreen(nextStep, true);
  };

  const handleSaveSettings = async (data: {
    name: string;
    role: string | null;
    language: string | null;
  }) => {
    if (!firebaseUser) {
      throw new Error('You must be signed in to save settings.');
    }
    const validRole = ROLE_OPTIONS.some((r) => r.id === data.role)
      ? (data.role as RoleOption['id'])
      : null;
    const validLang = BUSINESS_LANGUAGES.some((l) => l.code === data.language)
      ? (data.language as BusinessLanguage['code'])
      : null;

    await updateUserSettings(firebaseUser.uid, {
      name: data.name,
      role: validRole,
      businessLanguage: validLang,
    });

    setNameInput(data.name.trim());
    setSelectedRole(validRole);
    setSelectedLanguage(validLang);
  };

  const handleSignOut = async () => {
    setIsAuthBusy(true);
    try {
      await signOut(auth);
      setEmail('');
      setPassword('');
      setSignInError('');
      setInputValue('');
      setNameInput('');
      setSelectedRole(null);
      setSelectedLanguage(null);
      setOnboardingError('');
      if (typeof window !== 'undefined' && window.innerWidth < 768) {
        setIsSidebarOpen(false);
      }
      if (screen !== 'chat') {
        transitionToScreen('chat');
      }
      if (activeTab === 'new-robot') {
        return;
      }
      setIsTabExiting(true);
      window.clearTimeout(tabTimerRef.current);
      tabTimerRef.current = window.setTimeout(() => {
        setActiveTab('new-robot');
        setIsTabExiting(false);
      }, EXIT_DURATION_MS);
    } finally {
      setIsAuthBusy(false);
    }
  };

  const handleGoogleSignIn = async () => {
    if (isAuthBusy || isScreenExiting) {
      return;
    }
    setSignInError('');
    setIsAuthBusy(true);
    isHandlingAuthActionRef.current = true;
    try {
      const credential = await signInWithPopup(auth, googleProvider);
      await routeAfterAuth(credential.user.uid);
    } catch (error) {
      const code = (error as { code?: string })?.code ?? '';
      if (
        code !== 'auth/popup-closed-by-user' &&
        code !== 'auth/cancelled-by-popup-request'
      ) {
        setSignInError('Could not sign in with Google. Please try again.');
      }
    } finally {
      isHandlingAuthActionRef.current = false;
      setIsAuthBusy(false);
    }
  };

  const handleSignInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isAuthBusy || isScreenExiting) {
      return;
    }
    const trimmedEmail = email.trim();
    if (!EMAIL_PATTERN.test(trimmedEmail) || password.length === 0) {
      setSignInError('Incorrect email or password.');
      return;
    }
    setSignInError('');
    setIsAuthBusy(true);
    isHandlingAuthActionRef.current = true;
    try {
      const credential = await signInWithEmailAndPassword(auth, trimmedEmail, password);
      setPassword('');
      await routeAfterAuth(credential.user.uid);
    } catch (error) {
      const code = (error as { code?: string })?.code ?? '';
      if (
        code === 'auth/invalid-credential' ||
        code === 'auth/user-not-found' ||
        code === 'auth/wrong-password' ||
        code === 'auth/invalid-email'
      ) {
        setSignInError('Incorrect email or password.');
      } else if (
        code === 'auth/operation-not-allowed' ||
        code === 'auth/admin-restricted-operation'
      ) {
        setSignInError(
          'Email/password sign-in is not enabled yet in Firebase Console.',
        );
      } else if (code === 'auth/too-many-requests') {
        setSignInError('Too many attempts. Please try again later.');
      } else if (code === 'auth/network-request-failed') {
        setSignInError('Network error. Please check your connection and try again.');
      } else {
        setSignInError('Could not sign in. Please try again.');
      }
    } finally {
      isHandlingAuthActionRef.current = false;
      setIsAuthBusy(false);
    }
  };

  const handleOpenSignUp = () => {
    if (isAuthBusy || isScreenExiting) {
      return;
    }
    setSignupEmail(email.trim());
    setSignupEmailError('');
    setSignupPassword('');
    setShowSignupPassword(false);
    setSignupPasswordError('');
    setIsEmailAlreadyInUse(false);
    setSignInError('');
    transitionToScreen('signup-email', true);
  };

  const handleSignupEmailSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = signupEmail.trim();
    if (!EMAIL_PATTERN.test(trimmed)) {
      setSignupEmailError('Please enter a valid email address.');
      return;
    }
    setSignupEmail(trimmed);
    setSignupEmailError('');
    setSignupPasswordError('');
    setIsEmailAlreadyInUse(false);
    navigateToScreen('signup-password');
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isAuthBusy || isScreenExiting) {
      return;
    }
    if (signupPassword.length < 8) {
      setSignupPasswordError('Password must be at least 8 characters.');
      return;
    }
    const trimmedEmail = signupEmail.trim();
    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      setSignupEmailError('Please enter a valid email address.');
      navigateToScreen('signup-email');
      return;
    }
    setSignupPasswordError('');
    setIsEmailAlreadyInUse(false);
    setIsAuthBusy(true);
    isHandlingAuthActionRef.current = true;
    try {
      const credential = await createUserWithEmailAndPassword(
        auth,
        trimmedEmail,
        signupPassword,
      );
      setSignupPassword('');
      setNameInput('');
      setSelectedRole(null);
      setSelectedLanguage(null);
      setOnboardingError('');

      // Ensure the profile document exists, without blocking navigation if a transient
      // Firestore error happens (saveUserName will also create the doc on the next step).
      try {
        await ensureUserProfileDoc(credential.user.uid);
      } catch (profileError) {
        console.error('Could not initialize user profile document:', profileError);
      }

      navigateToScreen('name');
    } catch (error) {
      const code = (error as { code?: string })?.code ?? '';
      if (code === 'auth/email-already-in-use') {
        setIsEmailAlreadyInUse(true);
        setSignupPasswordError('This email is already registered.');
      } else if (code === 'auth/weak-password') {
        setSignupPasswordError('Password must be at least 8 characters.');
      } else if (code === 'auth/invalid-email') {
        setSignupPasswordError('Please enter a valid email address.');
      } else if (
        code === 'auth/operation-not-allowed' ||
        code === 'auth/admin-restricted-operation'
      ) {
        setSignupPasswordError(
          'Email/password sign-up is not enabled yet in Firebase Console. Enable Email/Password under Authentication → Sign-in method.',
        );
      } else if (code === 'auth/too-many-requests') {
        setSignupPasswordError('Too many attempts. Please try again later.');
      } else if (code === 'auth/network-request-failed') {
        setSignupPasswordError(
          'Network error. Please check your connection and try again.',
        );
      } else {
        setSignupPasswordError('Could not create account. Please try again.');
      }
    } finally {
      isHandlingAuthActionRef.current = false;
      setIsAuthBusy(false);
    }
  };

  const handleNameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = nameInput.trim();
    if (!trimmedName || !firebaseUser || isAuthBusy) {
      return;
    }
    setOnboardingError('');
    setIsAuthBusy(true);
    try {
      const saved = await saveUserName(firebaseUser.uid, trimmedName);
      setNameInput(saved);
      navigateToScreen('role');
    } catch {
      setOnboardingError('Could not save your name. Please try again.');
    } finally {
      setIsAuthBusy(false);
    }
  };

  const handleRoleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRole || !firebaseUser || isAuthBusy) {
      return;
    }
    setOnboardingError('');
    setIsAuthBusy(true);
    try {
      await saveUserRole(firebaseUser.uid, selectedRole);
      navigateToScreen('language');
    } catch {
      setOnboardingError('Could not save your role. Please try again.');
    } finally {
      setIsAuthBusy(false);
    }
  };

  const handleLanguageSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedLanguage || !firebaseUser || isAuthBusy) {
      return;
    }
    const trimmedName = nameInput.trim();
    if (!trimmedName) {
      navigateToScreen('name');
      return;
    }
    if (!selectedRole) {
      navigateToScreen('role');
      return;
    }
    setOnboardingError('');
    setIsAuthBusy(true);
    try {
      await completeUserOnboarding(firebaseUser.uid, {
        name: trimmedName,
        role: selectedRole,
        businessLanguage: selectedLanguage,
      });
      setInputValue('');
      setActiveTab('new-robot');
      navigateToScreen('chat');
    } catch {
      setOnboardingError('Could not save your language. Please try again.');
    } finally {
      setIsAuthBusy(false);
    }
  };

  const screenMotionClass = isScreenExiting ? 'motion-screen-exit' : 'motion-screen-enter';
  const tabMotionClass = isTabExiting ? 'motion-screen-exit' : 'motion-screen-enter';

  if (screen === 'signup-email') {
    const trimmedSignupEmail = signupEmail.trim();
    return (
      <div
        key="screen-signup-email"
        className={`flex min-h-screen w-screen items-center justify-center bg-[#f5f5f5] px-4 py-8 text-[#1d1c1c] font-normal ${screenMotionClass}`}
      >
        <form
          onSubmit={handleSignupEmailSubmit}
          noValidate
          className="flex w-full max-w-[360px] flex-col items-center"
        >
          <h1 className="mb-6 text-center text-[22px] font-normal leading-snug text-[#1d1c1c]">
            What&apos;s your email?
          </h1>

          <input
            id="signup-email"
            name="signup-email"
            type="email"
            value={signupEmail}
            onChange={(e) => {
              setSignupEmail(e.target.value);
              if (signupEmailError) setSignupEmailError('');
            }}
            placeholder="Email"
            autoComplete="email"
            autoFocus
            className="motion-ui h-11 w-full rounded-lg border border-[#e2e2e2] bg-white px-3.5 text-[14px] font-normal text-[#1d1c1c] placeholder-[#8e8c8c] shadow-[0_2px_10px_rgba(0,0,0,0.03)] focus:border-[#1d1c1c] focus:outline-none"
          />

          {signupEmailError && (
            <p
              role="alert"
              className="mt-2 w-full text-left text-[13px] font-normal text-[#b91c1c]"
            >
              {signupEmailError}
            </p>
          )}

          <button
            type="submit"
            disabled={trimmedSignupEmail.length === 0}
            className={`motion-ui mt-4 h-10 w-full rounded-lg text-[14px] font-normal ${
              trimmedSignupEmail.length > 0
                ? 'bg-[#1d1c1c] text-white hover:bg-black active:scale-[0.985] cursor-pointer'
                : 'bg-[#e2e2e2] text-[#8e8c8c] cursor-not-allowed'
            }`}
          >
            Continue
          </button>

          <button
            type="button"
            onClick={() => transitionToSignInModal(trimmedSignupEmail)}
            className="motion-ui mt-3 h-9 rounded-lg px-4 text-[14px] font-normal text-[#444242] hover:text-[#1d1c1c] cursor-pointer"
          >
            Back
          </button>
        </form>
      </div>
    );
  }

  if (screen === 'signup-password') {
    const canCreateAccount = signupPassword.length >= 8 && !isAuthBusy;
    return (
      <div
        key="screen-signup-password"
        className={`flex min-h-screen w-screen items-center justify-center bg-[#f5f5f5] px-4 py-8 text-[#1d1c1c] font-normal ${screenMotionClass}`}
      >
        <form
          onSubmit={handleCreateAccount}
          noValidate
          className="flex w-full max-w-[360px] flex-col items-center"
        >
          <h1 className="mb-6 text-center text-[22px] font-normal leading-snug text-[#1d1c1c]">
            Create a password
          </h1>

          <div className="relative w-full">
            <input
              id="signup-password"
              name="new-password"
              type={showSignupPassword ? 'text' : 'password'}
              value={signupPassword}
              onChange={(e) => {
                setSignupPassword(e.target.value);
                if (signupPasswordError) {
                  setSignupPasswordError('');
                  setIsEmailAlreadyInUse(false);
                }
              }}
              placeholder="Password"
              autoComplete="new-password"
              autoFocus
              className="motion-ui h-11 w-full rounded-lg border border-[#e2e2e2] bg-white pl-3.5 pr-11 text-[14px] font-normal text-[#1d1c1c] placeholder-[#8e8c8c] shadow-[0_2px_10px_rgba(0,0,0,0.03)] focus:border-[#1d1c1c] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setShowSignupPassword((prev) => !prev)}
              aria-label={showSignupPassword ? 'Hide password' : 'Show password'}
              className="motion-ui absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-[#444242] hover:bg-black/[0.04] hover:text-[#1d1c1c] cursor-pointer"
            >
              {showSignupPassword ? (
                <EyeOff size={17} strokeWidth={1.5} />
              ) : (
                <Eye size={17} strokeWidth={1.5} />
              )}
            </button>
          </div>

          <p className="mt-2 w-full text-left text-[12px] font-normal text-[#71717a]">
            Minimum 8 characters
          </p>

          {signupPasswordError && (
            <p
              role="alert"
              className="mt-2 w-full text-left text-[13px] font-normal text-[#b91c1c]"
            >
              {signupPasswordError}{' '}
              {isEmailAlreadyInUse && (
                <button
                  type="button"
                  onClick={() => transitionToSignInModal(signupEmail.trim())}
                  className="text-[#1d1c1c] underline decoration-[#1d1c1c] underline-offset-2 hover:opacity-75 cursor-pointer"
                >
                  Sign in
                </button>
              )}
            </p>
          )}

          <button
            type="submit"
            disabled={!canCreateAccount}
            className={`motion-ui mt-4 h-10 w-full rounded-lg text-[14px] font-normal ${
              canCreateAccount
                ? 'bg-[#1d1c1c] text-white hover:bg-black active:scale-[0.985] cursor-pointer'
                : 'bg-[#e2e2e2] text-[#8e8c8c] cursor-not-allowed'
            }`}
          >
            {isAuthBusy ? 'Creating account...' : 'Create account'}
          </button>

          <button
            type="button"
            disabled={isAuthBusy}
            onClick={() => {
              setSignupPasswordError('');
              setIsEmailAlreadyInUse(false);
              navigateToScreen('signup-email');
            }}
            className="motion-ui mt-3 h-9 rounded-lg px-4 text-[14px] font-normal text-[#444242] hover:text-[#1d1c1c] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
          >
            Back
          </button>
        </form>
      </div>
    );
  }

  if (screen === 'name') {
    return (
      <div
        key="screen-name"
        className={`flex min-h-screen w-screen items-center justify-center bg-[#f5f5f5] px-4 py-8 text-[#1d1c1c] font-normal ${screenMotionClass}`}
      >
        <form
          onSubmit={handleNameSubmit}
          className="flex w-full max-w-[360px] flex-col items-center"
        >
          <h1 className="mb-6 text-center text-[22px] font-normal leading-snug text-[#1d1c1c]">
            What&apos;s your name?
          </h1>

          <input
            id="onboarding-name"
            name="name"
            type="text"
            value={nameInput}
            maxLength={NAME_MAX_LENGTH}
            onChange={(e) => {
              setNameInput(e.target.value);
              if (onboardingError) setOnboardingError('');
            }}
            placeholder="Your name"
            autoFocus
            className="motion-ui h-11 w-full rounded-lg border border-[#e2e2e2] bg-white px-3.5 text-[14px] font-normal text-[#1d1c1c] placeholder-[#8e8c8c] shadow-[0_2px_10px_rgba(0,0,0,0.03)] focus:border-[#1d1c1c] focus:outline-none"
          />

          {onboardingError && (
            <p
              role="alert"
              className="mt-2 w-full text-left text-[13px] font-normal text-[#b91c1c]"
            >
              {onboardingError}
            </p>
          )}

          <button
            type="submit"
            disabled={!hasName || isAuthBusy}
            className={`motion-ui mt-4 h-10 w-full rounded-lg text-[14px] font-normal ${
              hasName && !isAuthBusy
                ? 'bg-[#1d1c1c] text-white hover:bg-black active:scale-[0.985] cursor-pointer'
                : 'bg-[#e2e2e2] text-[#8e8c8c] cursor-not-allowed'
            }`}
          >
            Continue
          </button>
        </form>
      </div>
    );
  }

  if (screen === 'role') {
    return (
      <div
        key="screen-role"
        className={`flex min-h-screen w-screen items-center justify-center bg-[#f5f5f5] px-4 py-8 text-[#1d1c1c] font-normal ${screenMotionClass}`}
      >
        <form
          onSubmit={handleRoleSubmit}
          className="flex w-full max-w-[440px] flex-col items-center"
        >
          <h1 className="mb-6 text-center text-[22px] font-normal leading-snug text-[#1d1c1c]">
            What&apos;s your role?
          </h1>

          <div
            role="radiogroup"
            aria-label="Your role"
            className="grid w-full grid-cols-2 gap-3"
          >
            {ROLE_OPTIONS.map((role) => {
              const Icon = role.icon;
              const isSelected = selectedRole === role.id;
              return (
                <button
                  key={role.id}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  onClick={() => {
                    setSelectedRole(role.id);
                    if (onboardingError) setOnboardingError('');
                  }}
                  className={`motion-ui flex min-h-12 w-full items-center gap-2.5 rounded-lg border-[1.5px] bg-white px-3.5 py-2.5 text-left text-[14px] font-normal leading-tight text-[#1d1c1c] active:scale-[0.985] cursor-pointer ${
                    isSelected
                      ? 'border-[#1d1c1c]'
                      : 'border-[#e5e5e5] hover:border-[#c8c8c8]'
                  }`}
                >
                  <Icon
                    size={17}
                    strokeWidth={1.5}
                    className={`motion-ui shrink-0 ${
                      isSelected ? 'text-[#1d1c1c]' : 'text-[#444242]'
                    }`}
                  />
                  <span className="font-normal">{role.label}</span>
                </button>
              );
            })}
          </div>

          {onboardingError && (
            <p
              role="alert"
              className="mt-3 w-full text-center text-[13px] font-normal text-[#b91c1c]"
            >
              {onboardingError}
            </p>
          )}

          <button
            type="submit"
            disabled={!selectedRole || isAuthBusy}
            className={`motion-ui mt-6 h-10 w-full max-w-[360px] rounded-lg text-[14px] font-normal ${
              selectedRole && !isAuthBusy
                ? 'bg-[#1d1c1c] text-white hover:bg-black active:scale-[0.985] cursor-pointer'
                : 'bg-[#e2e2e2] text-[#8e8c8c] cursor-not-allowed'
            }`}
          >
            Continue
          </button>
        </form>
      </div>
    );
  }

  if (screen === 'language') {
    return (
      <div
        key="screen-language"
        className={`flex min-h-screen w-screen items-center justify-center bg-[#f5f5f5] px-4 py-8 text-[#1d1c1c] font-normal ${screenMotionClass}`}
      >
        <form
          onSubmit={handleLanguageSubmit}
          className="flex w-full max-w-[460px] flex-col items-center"
        >
          <h1 className="mb-6 text-center text-[22px] font-normal leading-snug text-[#1d1c1c]">
            What language does your business use?
          </h1>

          <div
            role="radiogroup"
            aria-label="Business language"
            className="grid w-full grid-cols-2 gap-3 sm:grid-cols-3"
          >
            {BUSINESS_LANGUAGES.map((lang) => {
              const isSelected = selectedLanguage === lang.code;
              return (
                <button
                  key={lang.code}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  onClick={() => {
                    setSelectedLanguage(lang.code);
                    if (onboardingError) setOnboardingError('');
                  }}
                  className={`motion-ui flex h-12 w-full items-center gap-2.5 rounded-lg border-[1.5px] bg-white px-3.5 text-[14px] font-normal text-[#1d1c1c] active:scale-[0.985] cursor-pointer ${
                    isSelected
                      ? 'border-[#1d1c1c]'
                      : 'border-[#e5e5e5] hover:border-[#c8c8c8]'
                  }`}
                >
                  <CountryFlag code={lang.code} />
                  <span className="truncate font-normal">{lang.label}</span>
                </button>
              );
            })}
          </div>

          {onboardingError && (
            <p
              role="alert"
              className="mt-3 w-full text-center text-[13px] font-normal text-[#b91c1c]"
            >
              {onboardingError}
            </p>
          )}

          <button
            type="submit"
            disabled={!selectedLanguage || isAuthBusy}
            className={`motion-ui mt-6 h-10 w-full max-w-[360px] rounded-lg text-[14px] font-normal ${
              selectedLanguage && !isAuthBusy
                ? 'bg-[#1d1c1c] text-white hover:bg-black active:scale-[0.985] cursor-pointer'
                : 'bg-[#e2e2e2] text-[#8e8c8c] cursor-not-allowed'
            }`}
          >
            Continue
          </button>
        </form>
      </div>
    );
  }

  return (
    <div
      key="screen-chat"
      className={`flex h-screen w-screen overflow-hidden bg-[#f5f5f5] text-[#1d1c1c] font-normal select-none ${screenMotionClass}`}
    >
      {/* Mobile Dimmed Backdrop when sidebar is open */}
      <div
        className={`motion-ui fixed inset-0 z-40 bg-black/20 backdrop-blur-[1px] md:hidden ${
          isSidebarOpen
            ? 'pointer-events-auto opacity-100'
            : 'pointer-events-none opacity-0'
        }`}
        onClick={() => setIsSidebarOpen(false)}
        aria-hidden="true"
      />

      {/* Mobile spacer to prevent main content shift when drawer opens */}
      {isSidebarOpen && <div className="w-[56px] shrink-0 md:hidden" aria-hidden="true" />}

      {/* Left Sidebar: 230px open, 56px closed vertical rail */}
      <aside
        className={`motion-sidebar inset-y-0 left-0 z-50 flex shrink-0 flex-col justify-between border-r border-[#e5e5e5] bg-[#f5f5f5] px-2 py-3 ${
          isSidebarOpen
            ? 'fixed w-[230px] md:static'
            : 'relative w-[56px]'
        }`}
      >
        {/* Top area */}
        <div className="flex flex-col gap-3">
          {/* Top header: logo when closed (opens sidebar), "Gudgeon" + collapse button when open */}
          <div className="flex h-8 items-center justify-between">
            {isSidebarOpen ? (
              <>
                <span className="motion-ui overflow-hidden whitespace-nowrap pl-[11px] text-[18px] font-bold tracking-tight text-[#1d1c1c]">
                  Gudgeon
                </span>
                <button
                  type="button"
                  onClick={() => setIsSidebarOpen(false)}
                  className="motion-ui group relative flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[#444242] hover:bg-black/[0.04] hover:text-[#1d1c1c] active:scale-[0.94]"
                  aria-label="Collapse sidebar"
                >
                  <SidebarCollapseIcon />
                  <RailTooltip label="Collapse sidebar" />
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setIsSidebarOpen(true)}
                className="motion-ui group relative flex h-8 w-full items-center justify-center rounded-lg text-[#444242] hover:bg-black/[0.06] hover:text-[#1d1c1c] active:scale-[0.94]"
                aria-label="Open sidebar"
              >
                <img
                  src="/assets/aistudio/1000034481_93edaf8d.png"
                  alt="Gudgeon logo"
                  className="motion-ui h-8 w-8 scale-100 object-contain mix-blend-multiply opacity-100 group-hover:scale-90 group-hover:opacity-0 group-focus-visible:scale-90 group-focus-visible:opacity-0"
                />
                <span className="motion-ui pointer-events-none absolute inset-0 flex scale-90 items-center justify-center opacity-0 group-hover:scale-100 group-hover:opacity-100 group-focus-visible:scale-100 group-focus-visible:opacity-100">
                  <SidebarCollapseIcon />
                </span>
                <RailTooltip label="Open sidebar" />
              </button>
            )}
          </div>

          {/* Sidebar Menu items at top */}
          <nav className="flex flex-col gap-1">
            <button
              type="button"
              onClick={handleStartNewRobot}
              aria-label="New robot"
              aria-current={activeTab === 'new-robot' ? 'page' : undefined}
              className={`motion-ui group relative flex h-9 w-full items-center rounded-lg pl-[11px] text-left text-[14px] active:scale-[0.985] cursor-pointer ${
                isSidebarOpen ? 'gap-3 pr-3' : ''
              } ${
                activeTab === 'new-robot'
                  ? 'bg-black/[0.06] text-[#1d1c1c] hover:bg-black/[0.09]'
                  : 'text-[#444242] hover:bg-black/[0.04] hover:text-[#1d1c1c]'
              }`}
            >
              <SquarePen
                size={17}
                strokeWidth={1.5}
                className={`motion-ui shrink-0 ${
                  activeTab === 'new-robot'
                    ? 'text-[#1d1c1c]'
                    : 'text-[#444242] group-hover:text-[#1d1c1c]'
                }`}
              />
              {isSidebarOpen ? (
                <span className="truncate font-normal">New robot</span>
              ) : (
                <RailTooltip label="New robot" />
              )}
            </button>

            <button
              type="button"
              onClick={() => navigateToTab('my-robots')}
              aria-label="My robots"
              aria-current={activeTab === 'my-robots' ? 'page' : undefined}
              className={`motion-ui group relative flex h-9 w-full items-center rounded-lg pl-[11px] text-left text-[14px] active:scale-[0.985] cursor-pointer ${
                isSidebarOpen ? 'gap-3 pr-3' : ''
              } ${
                activeTab === 'my-robots'
                  ? 'bg-black/[0.06] text-[#1d1c1c] hover:bg-black/[0.09]'
                  : 'text-[#444242] hover:bg-black/[0.04] hover:text-[#1d1c1c]'
              }`}
            >
              <Bot
                size={17}
                strokeWidth={1.5}
                className={`motion-ui shrink-0 ${
                  activeTab === 'my-robots'
                    ? 'text-[#1d1c1c]'
                    : 'text-[#444242] group-hover:text-[#1d1c1c]'
                }`}
              />
              {isSidebarOpen ? (
                <span className="truncate font-normal">My robots</span>
              ) : (
                <RailTooltip label="My robots" />
              )}
            </button>
          </nav>
        </div>

        {/* Sidebar Menu items at bottom */}
        <div
          className={`flex flex-col gap-1 pt-2 ${
            isSidebarOpen ? 'border-t border-[#e5e5e5]/60' : ''
          }`}
        >
          <button
            type="button"
            onClick={() => navigateToTab('settings')}
            aria-label="Settings"
            aria-current={activeTab === 'settings' ? 'page' : undefined}
            className={`motion-ui group relative flex h-9 w-full items-center rounded-lg pl-[11px] text-left text-[14px] active:scale-[0.985] cursor-pointer ${
              isSidebarOpen ? 'gap-3 pr-3' : ''
            } ${
              activeTab === 'settings'
                ? 'bg-black/[0.06] text-[#1d1c1c] hover:bg-black/[0.09]'
                : 'text-[#444242] hover:bg-black/[0.04] hover:text-[#1d1c1c]'
            }`}
          >
            <Settings
              size={17}
              strokeWidth={1.5}
              className={`motion-ui shrink-0 ${
                activeTab === 'settings'
                  ? 'text-[#1d1c1c]'
                  : 'text-[#444242] group-hover:text-[#1d1c1c]'
              }`}
            />
            {isSidebarOpen ? (
              <span className="truncate font-normal">Settings</span>
            ) : (
              <RailTooltip label="Settings" />
            )}
          </button>

          <button
            type="button"
            onClick={() => navigateToTab('help')}
            aria-label="Help"
            aria-current={activeTab === 'help' ? 'page' : undefined}
            className={`motion-ui group relative flex h-9 w-full items-center rounded-lg pl-[11px] text-left text-[14px] active:scale-[0.985] cursor-pointer ${
              isSidebarOpen ? 'gap-3 pr-3' : ''
            } ${
              activeTab === 'help'
                ? 'bg-black/[0.06] text-[#1d1c1c] hover:bg-black/[0.09]'
                : 'text-[#444242] hover:bg-black/[0.04] hover:text-[#1d1c1c]'
            }`}
          >
            <CircleHelp
              size={17}
              strokeWidth={1.5}
              className={`motion-ui shrink-0 ${
                activeTab === 'help'
                  ? 'text-[#1d1c1c]'
                  : 'text-[#444242] group-hover:text-[#1d1c1c]'
              }`}
            />
            {isSidebarOpen ? (
              <span className="truncate font-normal">Help</span>
            ) : (
              <RailTooltip label="Help" />
            )}
          </button>

          {!isSidebarOpen && !isSignedIn && (
            <button
              type="button"
              onClick={openSignIn}
              aria-label="Sign in"
              className="motion-ui group relative flex h-9 w-full items-center rounded-lg pl-[11px] text-left text-[14px] text-[#444242] hover:bg-black/[0.04] hover:text-[#1d1c1c] active:scale-[0.985] cursor-pointer"
            >
              <LogIn
                size={17}
                strokeWidth={1.5}
                className="motion-ui shrink-0 text-[#444242] group-hover:text-[#1d1c1c]"
              />
              <RailTooltip label="Sign in" />
            </button>
          )}

          {isSignedIn && (
            <button
              type="button"
              onClick={handleSignOut}
              disabled={isAuthBusy}
              aria-label="Sign out"
              className={`motion-ui group relative flex h-9 w-full items-center rounded-lg pl-[11px] text-left text-[14px] text-[#444242] hover:bg-black/[0.04] hover:text-[#1d1c1c] active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${
                isSidebarOpen ? 'gap-3 pr-3' : ''
              }`}
            >
              <LogOut
                size={17}
                strokeWidth={1.5}
                className="motion-ui shrink-0 text-[#444242] group-hover:text-[#1d1c1c]"
              />
              {isSidebarOpen ? (
                <span className="truncate font-normal">Sign out</span>
              ) : (
                <RailTooltip label="Sign out" />
              )}
            </button>
          )}
        </div>
      </aside>

      {/* Main Area */}
      <main className="relative flex flex-1 flex-col overflow-y-auto bg-[#f5f5f5]">
        {/* Top Bar Area: Sign In button at top right (hidden once signed in) */}
        <div className="flex min-h-[64px] w-full shrink-0 items-center justify-end p-3.5 z-20">
          {!isSignedIn && (
            <button
              type="button"
              onClick={openSignIn}
              className="motion-ui h-9 px-4 rounded-lg bg-[#1d1c1c] text-white text-[14px] font-normal hover:bg-black active:scale-[0.97] cursor-pointer"
            >
              Sign in
            </button>
          )}
        </div>

        {/* Active View Content */}
        <div
          key={`tab-${activeTab}`}
          className={`flex flex-1 flex-col ${tabMotionClass}`}
        >
          {activeTab === 'new-robot' && (() => {
            const savedRobot = selectedRobotId
              ? robots.find((r) => r.id === selectedRobotId) ?? null
              : null;
            return (
              <RobotBuilderChat
                draft={builderDraft}
                onDraftChange={setBuilderDraft}
                inputValue={inputValue}
                onInputChange={setInputValue}
                isSignedIn={isSignedIn}
                onRequireSignIn={openSignIn}
                languages={BUSINESS_LANGUAGES}
                renderFlag={(code) => <CountryFlag code={code} />}
                mode={savedRobot ? 'saved' : 'create'}
                savedIsActive={savedRobot?.isActive ?? false}
                isTogglingActive={
                  savedRobot ? togglingRobotId === savedRobot.id : false
                }
                onToggleActive={
                  savedRobot
                    ? (nextActive) => {
                        void handleToggleRobotActive(savedRobot, nextActive);
                      }
                    : undefined
                }
                onRequestDeleteSaved={
                  savedRobot ? () => handleRequestDeleteRobot(savedRobot) : undefined
                }
                publicLinkSlot={
                  savedRobot ? (
                    <RobotPublicLinkCard
                      robot={savedRobot}
                      onSaveSlug={(nextSlug) =>
                        handleSaveRobotSlug(savedRobot, nextSlug)
                      }
                      onTestLink={handleTestPublicLink}
                    />
                  ) : undefined
                }
                onGenerateRobot={handleGenerateRobot}
                onSaveEdit={savedRobot ? handleUpdateSavedRobot : undefined}
                onTestCallSaved={
                  savedRobot ? () => handleOpenTestCall(savedRobot) : undefined
                }
                onReset={handleResetBuilder}
              />
            );
          })()}

          {activeTab === 'my-robots' && (
            <MyRobotsView
              robots={robots}
              isLoading={isLoadingRobots}
              togglingRobotId={togglingRobotId}
              languages={BUSINESS_LANGUAGES}
              onCreateNew={handleStartNewRobot}
              onOpenRobot={handleOpenRobotConversation}
              onToggleActive={(robot, nextActive) => {
                void handleToggleRobotActive(robot, nextActive);
              }}
              onRequestDelete={handleRequestDeleteRobot}
              onTestCall={handleOpenTestCall}
            />
          )}

          {activeTab === 'test-call' && activeCallRobot && (
            <TestCallView
              robot={activeCallRobot}
              renderFlag={(code) => <CountryFlag code={code} />}
              isTogglingActive={togglingRobotId === activeCallRobot.id}
              onToggleActive={(nextActive) => {
                void handleToggleRobotActive(activeCallRobot, nextActive);
              }}
              onBack={() => navigateToTab('my-robots')}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              name={nameInput}
              role={selectedRole}
              language={selectedLanguage}
              email={savedEmail}
              isSignedIn={isSignedIn}
              roles={ROLE_OPTIONS.map(({ id, label }) => ({ id, label }))}
              languages={BUSINESS_LANGUAGES}
              renderFlag={(code) => (
                <CountryFlag code={code as BusinessLanguage['code']} />
              )}
              onSave={handleSaveSettings}
              onSignOut={handleSignOut}
            />
          )}

          {activeTab === 'help' && <HelpView />}
        </div>
      </main>

      {/* SIGN-IN PANEL: 9:16 aspect ratio vertical rectangle over dimmed background */}
      {isSignInOpen && (
        <div
          className={`fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-[2px] p-4 ${
            isSignInClosing ? 'motion-backdrop-exit' : 'motion-backdrop-enter'
          }`}
          onClick={closeSignIn}
        >
          {/* Panel Container: Centered, 9:16 aspect ratio, max 90% of viewport height */}
          <div
            className={`relative flex flex-col justify-between aspect-[9/16] w-[min(350px,90vw,calc(90vh*9/16))] max-h-[90vh] bg-white rounded-2xl p-6 sm:p-7 shadow-2xl border border-[#e5e5e5] overflow-y-auto ${
              isSignInClosing ? 'motion-modal-exit' : 'motion-modal-enter'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Close (X) button */}
            <button
              type="button"
              onClick={closeSignIn}
              className="motion-ui absolute top-4 right-4 flex h-8 w-8 items-center justify-center rounded-md text-[#444242] hover:bg-black/[0.04] hover:text-[#1d1c1c] active:scale-[0.94]"
              aria-label="Close sign in dialog"
            >
              <X size={18} strokeWidth={1.5} />
            </button>

            {/* Inner Content Area */}
            <div className="flex flex-col flex-1 justify-center my-auto pt-4">
              {/* Title & Subtitle */}
              <div className="text-center mb-6">
                <h2 className="text-[22px] font-normal text-[#1d1c1c] leading-snug">
                  Sign up or sign in
                </h2>
                <p className="mt-1.5 text-[14px] text-[#444242] font-normal leading-relaxed">
                  Create voice assistants, manage your robots, and more.
                </p>
              </div>

              {/* Continue with Google button */}
              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={isAuthBusy}
                className="motion-ui flex w-full items-center justify-center gap-3 h-10 px-4 rounded-lg border border-[#dadce0] bg-white text-[14px] font-normal text-[#1d1c1c] hover:bg-[#f8f9fa] active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
              >
                <GoogleLogo />
                <span>Continue with Google</span>
              </button>

              {/* Divider "or" */}
              <div className="relative flex items-center justify-center my-5">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-[#e5e5e5]" />
                </div>
                <span className="relative bg-white px-3 text-[14px] font-normal text-[#71717a]">
                  or
                </span>
              </div>

              {/* Email and Password fields */}
              <form
                onSubmit={handleSignInSubmit}
                noValidate
                className="flex flex-col gap-3"
              >
                <div>
                  <input
                    id="signin-email"
                    name="email"
                    type="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (signInError) setSignInError('');
                    }}
                    placeholder="Email"
                    autoComplete="email"
                    className="motion-ui w-full h-10 px-3 rounded-lg border border-[#e5e5e5] bg-white text-[14px] font-normal text-[#1d1c1c] placeholder-[#8e8c8c] focus:outline-none focus:border-[#1d1c1c]"
                  />
                </div>
                <div>
                  <input
                    id="signin-password"
                    name="password"
                    type="password"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (signInError) setSignInError('');
                    }}
                    placeholder="Password"
                    autoComplete="current-password"
                    className="motion-ui w-full h-10 px-3 rounded-lg border border-[#e5e5e5] bg-white text-[14px] font-normal text-[#1d1c1c] placeholder-[#8e8c8c] focus:outline-none focus:border-[#1d1c1c]"
                  />
                </div>
                {signInError && (
                  <p
                    role="alert"
                    className="text-[13px] font-normal text-[#b91c1c]"
                  >
                    {signInError}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={isAuthBusy}
                  className="motion-ui w-full h-10 mt-1 rounded-lg bg-[#1d1c1c] text-white text-[14px] font-normal hover:bg-black active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
                >
                  {isAuthBusy ? 'Signing in...' : 'Sign in'}
                </button>
              </form>

              {/* Terms & Privacy Policy disclaimer */}
              <p className="mt-5 text-center text-[12px] text-[#71717a] font-normal leading-relaxed">
                By continuing, you agree to our{' '}
                <span className="motion-ui underline cursor-pointer hover:text-[#1d1c1c]">Terms</span>
                {' '}and{' '}
                <span className="motion-ui underline cursor-pointer hover:text-[#1d1c1c]">Privacy Policy</span>.
              </p>

              {/* Sign up link */}
              <p className="mt-4 text-center text-[14px] text-[#444242] font-normal">
                Don&apos;t have an account?{' '}
                <button
                  type="button"
                  onClick={handleOpenSignUp}
                  disabled={isAuthBusy}
                  className="motion-ui text-[#1d1c1c] font-normal underline-offset-2 hover:underline hover:decoration-[#1d1c1c] disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
                >
                  Sign up
                </button>
              </p>
            </div>
          </div>
        </div>
      )}

      <DeleteRobotDialog
        robotName={robotPendingDelete?.name ?? null}
        isDeleting={isDeletingRobot}
        error={deleteRobotError}
        onCancel={handleCancelDeleteRobot}
        onConfirm={() => {
          void handleConfirmDeleteRobot();
        }}
      />
    </div>
  );
}
