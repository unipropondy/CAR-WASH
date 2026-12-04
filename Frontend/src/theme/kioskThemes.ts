import { useEffect, useState } from 'react';
import {
  getCachedCompanySettings,
  subscribeCompanySettings,
} from '../services/companySettingsApi';

export interface KioskThemePreset {
  id: string;
  name: string;
  tagline: string;
  primary: string;
  primaryDark: string;
  primaryLight: string;
  gradStart: string;
  gradMid: string;
  gradEnd: string;
  darkStart: string;
  darkMid: string;
  darkEnd: string;
  canvasBg: string;
}

export const KIOSK_THEME_PRESETS: KioskThemePreset[] = [
  {
    id: 'REDBAY_RED',
    name: 'Red Signature',
    tagline: 'Bold Crimson & Pitch Charcoal',
    primary: '#E90617',
    primaryDark: '#B30512',
    primaryLight: '#FFF1F2',
    gradStart: '#B30512',
    gradMid: '#E90617',
    gradEnd: '#F43F5E',
    darkStart: '#0B0F19',
    darkMid: '#1E293B',
    darkEnd: '#090D16',
    canvasBg: '#F8FAFC',
  },
  {
    id: 'OCEAN_BLUE',
    name: 'Ocean Racing Blue',
    tagline: 'Electric Cobalt & Deep Navy',
    primary: '#2563EB',
    primaryDark: '#1D4ED8',
    primaryLight: '#EFF6FF',
    gradStart: '#1E40AF',
    gradMid: '#2563EB',
    gradEnd: '#38BDF8',
    darkStart: '#091124',
    darkMid: '#172554',
    darkEnd: '#070D1C',
    canvasBg: '#F8FAFC',
  },
  {
    id: 'EMERALD_PRO',
    name: 'Eco Emerald',
    tagline: 'Fresh Emerald & Midnight Slate',
    primary: '#059669',
    primaryDark: '#047857',
    primaryLight: '#ECFDF5',
    gradStart: '#065F46',
    gradMid: '#059669',
    gradEnd: '#34D399',
    darkStart: '#071713',
    darkMid: '#0F2922',
    darkEnd: '#05120E',
    canvasBg: '#F7FDF9',
  },
  {
    id: 'ROYAL_PURPLE',
    name: 'Midnight Violet',
    tagline: 'Royal Violet & Deep Indigo',
    primary: '#7C3AED',
    primaryDark: '#5B21B6',
    primaryLight: '#F5F3FF',
    gradStart: '#5B21B6',
    gradMid: '#7C3AED',
    gradEnd: '#A78BFA',
    darkStart: '#120C24',
    darkMid: '#1E1B4B',
    darkEnd: '#0D081C',
    canvasBg: '#FAF8FF',
  },
  {
    id: 'AMBER_GOLD',
    name: 'Luxury Gold',
    tagline: 'Warm Amber & Obsidian Black',
    primary: '#D97706',
    primaryDark: '#B45309',
    primaryLight: '#FFFBEB',
    gradStart: '#B45309',
    gradMid: '#D97706',
    gradEnd: '#FBBF24',
    darkStart: '#12100C',
    darkMid: '#272017',
    darkEnd: '#0C0A08',
    canvasBg: '#FFFDF7',
  },
  {
    id: 'CARBON_SLATE',
    name: 'Stealth Carbon',
    tagline: 'Graphite Steel & Deep Onyx',
    primary: '#334155',
    primaryDark: '#1E293B',
    primaryLight: '#F1F5F9',
    gradStart: '#1E293B',
    gradMid: '#334155',
    gradEnd: '#64748B',
    darkStart: '#090D16',
    darkMid: '#1E293B',
    darkEnd: '#05070C',
    canvasBg: '#F8FAFC',
  },
  {
    id: 'ARCTIC_CYAN',
    name: 'Arctic Cyan',
    tagline: 'Glacier Teal & Deep Ocean',
    primary: '#0891B2',
    primaryDark: '#0E7490',
    primaryLight: '#ECFEFF',
    gradStart: '#0E7490',
    gradMid: '#0891B2',
    gradEnd: '#22D3EE',
    darkStart: '#071921',
    darkMid: '#0F2938',
    darkEnd: '#051218',
    canvasBg: '#F6FEFF',
  },
  {
    id: 'ROSE_TITANIUM',
    name: 'Rose Titanium',
    tagline: 'Burnished Rose & Espresso',
    primary: '#E11D48',
    primaryDark: '#9F1239',
    primaryLight: '#FFF1F2',
    gradStart: '#9F1239',
    gradMid: '#E11D48',
    gradEnd: '#FB7185',
    darkStart: '#1D0A10',
    darkMid: '#2D121B',
    darkEnd: '#14060B',
    canvasBg: '#FFF9FA',
  },
  {
    id: 'COPPER_BRONZE',
    name: 'Copper Bronze',
    tagline: 'Metallic Bronze & Matte Espresso',
    primary: '#C2410C',
    primaryDark: '#9A3412',
    primaryLight: '#FFF7ED',
    gradStart: '#9A3412',
    gradMid: '#C2410C',
    gradEnd: '#FB923C',
    darkStart: '#180E0A',
    darkMid: '#291710',
    darkEnd: '#100906',
    canvasBg: '#FFFBF7',
  },
  {
    id: 'COBALT_SAPPHIRE',
    name: 'Cobalt Sapphire',
    tagline: 'Deep Indigo & Midnight Titanium',
    primary: '#4F46E5',
    primaryDark: '#3730A3',
    primaryLight: '#EEF2FF',
    gradStart: '#3730A3',
    gradMid: '#4F46E5',
    gradEnd: '#818CF8',
    darkStart: '#0D0E24',
    darkMid: '#191B3D',
    darkEnd: '#08091A',
    canvasBg: '#F8F9FF',
  },
];

function darkenHex(hex: string, factor = 0.72): string {
  const clean = hex.replace('#', '');
  const r = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(0, 2), 16) * factor)));
  const g = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(2, 4), 16) * factor)));
  const b = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(4, 6), 16) * factor)));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

export function isValidHexColor(hex?: string | null): boolean {
  return Boolean(hex && /^#[0-9A-Fa-f]{6}$/.test(hex.trim()));
}

export function buildCustomKioskTheme(
  primary: string = '#E90617',
  gradEnd: string = '#F43F5E',
  darkMid: string = '#1E293B'
): KioskThemePreset {
  const p = isValidHexColor(primary) ? primary.trim() : '#E90617';
  const g = isValidHexColor(gradEnd) ? gradEnd.trim() : '#F43F5E';
  const d = isValidHexColor(darkMid) ? darkMid.trim() : '#1E293B';
  return {
    id: `CUSTOM:${p}|${g}|${d}`,
    name: 'Custom Theme',
    tagline: `${p} • ${g} • ${d}`,
    primary: p,
    primaryDark: darkenHex(p, 0.72),
    primaryLight: `${p}18`,
    gradStart: p,
    gradMid: p,
    gradEnd: g,
    darkStart: d,
    darkMid: d,
    darkEnd: d,
    canvasBg: '#F8FAFC',
  };
}

export function getKioskTheme(themeId?: string | null): KioskThemePreset {
  if (!themeId) return KIOSK_THEME_PRESETS[0];
  if (themeId.startsWith('CUSTOM:')) {
    const parts = themeId.slice(7).split('|');
    return buildCustomKioskTheme(parts[0], parts[1], parts[2]);
  }
  return KIOSK_THEME_PRESETS.find((t) => t.id === themeId) || KIOSK_THEME_PRESETS[0];
}

export function useKioskTheme(): KioskThemePreset {
  const [themeId, setThemeId] = useState<string | null | undefined>(
    () => getCachedCompanySettings()?.KioskTheme
  );

  useEffect(() => {
    const unsub = subscribeCompanySettings((s) => {
      setThemeId(s?.KioskTheme);
    });
    return unsub;
  }, []);

  return getKioskTheme(themeId);
}
