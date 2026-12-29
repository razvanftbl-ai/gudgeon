/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type RobotLanguageCode = 'de' | 'en' | 'es' | 'it' | 'ru' | 'pt';

export type GeminiVoiceId =
  | 'Kore'
  | 'Zephyr'
  | 'Aoede'
  | 'Puck'
  | 'Charon'
  | 'Fenrir';

export interface VoiceOption {
  id: GeminiVoiceId;
  name: string;
  gender: 'Female' | 'Male';
  tone: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
}

export interface CountryCodeOption {
  code: string;
  label: string;
  country: string;
}

export const COUNTRY_CODES: readonly CountryCodeOption[] = [
  { code: '+40', label: 'RO (+40)', country: 'Romania' },
  { code: '+1', label: 'US/CA (+1)', country: 'United States / Canada' },
  { code: '+44', label: 'UK (+44)', country: 'United Kingdom' },
  { code: '+49', label: 'DE (+49)', country: 'Germany' },
  { code: '+34', label: 'ES (+34)', country: 'Spain' },
  { code: '+39', label: 'IT (+39)', country: 'Italy' },
  { code: '+351', label: 'PT (+351)', country: 'Portugal' },
  { code: '+7', label: 'RU (+7)', country: 'Russia' },
  { code: '+33', label: 'FR (+33)', country: 'France' },
  { code: '+31', label: 'NL (+31)', country: 'Netherlands' },
  { code: '+41', label: 'CH (+41)', country: 'Switzerland' },
  { code: '+43', label: 'AT (+43)', country: 'Austria' },
  { code: '+48', label: 'PL (+48)', country: 'Poland' },
  { code: '+32', label: 'BE (+32)', country: 'Belgium' },
  { code: '+46', label: 'SE (+46)', country: 'Sweden' },
  { code: '+47', label: 'NO (+47)', country: 'Norway' },
  { code: '+45', label: 'DK (+45)', country: 'Denmark' },
  { code: '+353', label: 'IE (+353)', country: 'Ireland' },
  { code: '+30', label: 'GR (+30)', country: 'Greece' },
  { code: '+90', label: 'TR (+90)', country: 'Turkey' },
  { code: '+55', label: 'BR (+55)', country: 'Brazil' },
  { code: '+52', label: 'MX (+52)', country: 'Mexico' },
  { code: '+61', label: 'AU (+61)', country: 'Australia' },
  { code: '+81', label: 'JP (+81)', country: 'Japan' },
  { code: '+971', label: 'AE (+971)', country: 'United Arab Emirates' },
];

export const GEMINI_VOICE_IDS: readonly GeminiVoiceId[] = [
  'Kore',
  'Zephyr',
  'Aoede',
  'Puck',
  'Charon',
  'Fenrir',
];

export const GEMINI_VOICES: readonly VoiceOption[] = [
  { id: 'Kore', name: 'Kore', gender: 'Female', tone: 'Warm & clear' },
  { id: 'Zephyr', name: 'Zephyr', gender: 'Female', tone: 'Bright & friendly' },
  { id: 'Aoede', name: 'Aoede', gender: 'Female', tone: 'Calm & reassuring' },
  { id: 'Puck', name: 'Puck', gender: 'Male', tone: 'Upbeat & natural' },
  { id: 'Charon', name: 'Charon', gender: 'Male', tone: 'Steady & professional' },
  { id: 'Fenrir', name: 'Fenrir', gender: 'Male', tone: 'Confident & resonant' },
];

export const LANGUAGE_LABELS: Record<RobotLanguageCode, string> = {
  de: 'German',
  en: 'English',
  es: 'Spanish',
  it: 'Italian',
  ru: 'Russian',
  pt: 'Portuguese',
};

export const LANGUAGE_BCP47: Record<RobotLanguageCode, string> = {
  de: 'de-DE',
  en: 'en-US',
  es: 'es-ES',
  it: 'it-IT',
  ru: 'ru-RU',
  pt: 'pt-PT',
};

export const DEFAULT_COUNTRY_BY_LANGUAGE: Record<RobotLanguageCode, string> = {
  de: '+49',
  en: '+1',
  es: '+34',
  it: '+39',
  ru: '+7',
  pt: '+351',
};

export const VOICE_SAMPLE_TEXT: Record<RobotLanguageCode, string> = {
  de: 'Hallo und willkommen! Wie kann ich Ihnen heute weiterhelfen?',
  en: 'Hello and welcome! How can I help you today?',
  es: '¡Hola y bienvenido! ¿En qué puedo ayudarte hoy?',
  it: 'Ciao e benvenuto! Come posso aiutarti oggi?',
  ru: 'Здравствуйте и добро пожаловать! Чем я могу вам помочь сегодня?',
  pt: 'Olá e bem-vindo! Como posso ajudar você hoje?',
};

export function isValidLanguageCode(value: unknown): value is RobotLanguageCode {
  return (
    typeof value === 'string' &&
    (value === 'de' ||
      value === 'en' ||
      value === 'es' ||
      value === 'it' ||
      value === 'ru' ||
      value === 'pt')
  );
}

export function isValidVoiceId(value: unknown): value is GeminiVoiceId {
  return (
    typeof value === 'string' &&
    (GEMINI_VOICE_IDS as readonly string[]).includes(value)
  );
}

export function getVoiceById(id: string): VoiceOption {
  return GEMINI_VOICES.find((v) => v.id === id) ?? GEMINI_VOICES[0];
}

export function isValidCountryCode(value: unknown): value is string {
  return typeof value === 'string' && /^\+[0-9]{1,5}$/.test(value.trim());
}

export function normalizePhoneDigits(raw: string): string {
  return raw.replace(/[\s().-]/g, '');
}

export function isValidPhoneNumber(raw: string): boolean {
  const digits = normalizePhoneDigits(raw.trim());
  return /^[0-9]{6,15}$/.test(digits);
}

export function formatPhoneDisplay(countryCode: string, localNumber: string): string {
  const trimmedNum = localNumber.trim();
  if (!trimmedNum) {
    return '';
  }
  return `${countryCode.trim()} ${trimmedNum}`.trim();
}
