import React, { useEffect, useState, useMemo } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Image,
  ActivityIndicator,
  Modal,
  Platform,
  Alert,
  useWindowDimensions,
  Animated,
  Easing,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { KioskTopHeader } from '../components/KioskTopHeader';
import { KioskBackground } from '../components/KioskBackground';
import { KioskPopularRibbon } from '../components/KioskPopularRibbon';
import { ServiceCategory, ServicePackage, DealerOption, VehicleOption } from '../types/kiosk.types';
import { fetchServiceCategories, getCachedServiceCategories } from '../../../services/categoryApi';
import { fetchPackagesByCategory, getCachedPackages, fetchAllPackageVehicleTypePrices, getVehicleSpecificPrice, VehicleTypePrice } from '../../../services/packageApi';
import { getCachedGstRate } from '../../../services/companySettingsApi';
import { useKioskLanguageStore } from '../store/kioskLanguageStore';
import { KIOSK_TRANSLATIONS } from '../data/kioskTranslations';
import { RED_BAY_COLORS } from '../../../theme/colors';
import { makeShadow } from '../../../theme/shadows';
import { getCategoryVisualMeta } from '../data/kioskCategoryAssets';
import { useKioskResponsive } from '../utils/useKioskResponsive';
import { resolveApiUrl } from '../../../services/apiConfig';
import { fetchAllAddons, AddonPackageStatus } from '../../../services/masterApi';

export interface ALaCarteServiceOption {
  id: string;
  addonId?: number;
  name: string;
  customerPrice: number;
  dealerPrice: number;
  category: string;
  icon: string;
  description: string;
  packageStatus?: AddonPackageStatus;
  packageIds?: number[];
  packageNames?: string[];
  packageCodes?: string[];
}

export const ALL_A_LA_CARTE_SERVICES: ALaCarteServiceOption[] = [];

export const getAddonCategoryMeta = (category?: string) => {
  const cat = (category || '').toUpperCase();
  if (cat === 'RECOMMENDED') {
    return {
      title: 'Recommended Services',
      subtitle: 'Popular upgrades, premium add-ons & best-value enhancements',
      icon: 'star' as const,
      color: '#D97706',
      chipBg: '#FEF3C7',
      chipBorder: '#FDE68A',
      badgeBg: '#FFFBEB',
      badgeBorder: '#FDE68A',
      iconBoxBg: '#FEF3C7',
    };
  }
  if (cat === 'INTERIOR') {
    return {
      title: 'Interior Services',
      subtitle: 'Deep cabin vacuuming, sanitization, leather conditioning & freshness',
      icon: 'sparkles' as const,
      color: '#7C3AED',
      chipBg: '#F5F3FF',
      chipBorder: '#DDD6FE',
      badgeBg: '#FAF5FF',
      badgeBorder: '#E9D5FF',
      iconBoxBg: '#F5F3FF',
    };
  }
  if (cat === 'OPTIONAL') {
    return {
      title: 'Optional Services',
      subtitle: 'Specialty treatments, flexible add-ons & optional enhancements',
      icon: 'options' as const,
      color: '#0D9488',
      chipBg: '#CCFBF1',
      chipBorder: '#99F6E4',
      badgeBg: '#F0FDFA',
      badgeBorder: '#99F6E4',
      iconBoxBg: '#CCFBF1',
    };
  }
  if (cat === 'ALREADY_INCLUDED') {
    return {
      title: 'Already Included Services',
      subtitle: 'Included in your selected package at no extra charge',
      icon: 'checkmark-done-circle' as const,
      color: '#059669',
      chipBg: '#D1FAE5',
      chipBorder: '#6EE7B7',
      badgeBg: '#ECFDF5',
      badgeBorder: '#A7F3D0',
      iconBoxBg: '#D1FAE5',
    };
  }
  if (cat === 'EXTERIOR') {
    return {
      title: 'Exterior Services',
      subtitle: 'Snow foam wash, wheel detailing, wax & paint protection',
      icon: 'car-sport' as const,
      color: '#2563EB',
      chipBg: '#EFF6FF',
      chipBorder: '#BFDBFE',
      badgeBg: '#F0F9FF',
      badgeBorder: '#BAE6FD',
      iconBoxBg: '#EFF6FF',
    };
  }
  return {
    title: `${category || 'Other'} Services`,
    subtitle: 'Additional services & optional care',
    icon: 'pricetag' as const,
    color: '#64748B',
    chipBg: '#F1F5F9',
    chipBorder: '#CBD5E1',
    badgeBg: '#F8FAFC',
    badgeBorder: '#E2E8F0',
    iconBoxBg: '#F1F5F9',
  };
};

const getCategorySortPriority = (cat?: string): number => {
  const c = (cat || '').toUpperCase();
  if (c === 'RECOMMENDED') return 0;
  if (c === 'INTERIOR') return 1;
  if (c === 'EXTERIOR') return 2;
  if (c === 'OPTIONAL') return 3;
  return 4;
};

/**
 * Filter à la carte services strictly based on the database package mapping (dbo.ServicePackageAddonMapping).
 * If a service is not mapped to the selected package, it is strictly excluded.
 * Recommended items appear first, followed by Interior items, then Exterior items.
 */
export function getAvailableALaCarteForPackage(pkg?: ServicePackage, customList?: ALaCarteServiceOption[]): ALaCarteServiceOption[] {
  if (!pkg) {
    const list = customList || [];
    return [...list].sort((a, b) => {
      const pA = getCategorySortPriority(a.category);
      const pB = getCategorySortPriority(b.category);
      return pA - pB;
    });
  }

  const list = customList && customList.length > 0 ? customList : [];
  if (list.length === 0) {
    return [];
  }

  const pkgId = pkg.packageId;
  const pkgCode = (pkg.packageCode || pkg.name || '').toUpperCase();

  // Filter strictly by explicit package mapping status (RECOMMENDED, OPTIONAL, EXTERIOR, INTERIOR, ALREADY_INCLUDED).
  // Exclude NOT_AVAILABLE and unconfigured/null statuses.
  const filtered = list.filter((item) => {
    if (
      item.packageStatus === 'RECOMMENDED' ||
      item.packageStatus === 'OPTIONAL' ||
      item.packageStatus === 'EXTERIOR' ||
      item.packageStatus === 'INTERIOR' ||
      item.packageStatus === 'ALREADY_INCLUDED'
    ) {
      return true;
    }
    return false;
  });

  const statusPriority = (status?: AddonPackageStatus): number => {
    if (status === 'RECOMMENDED') return 0;
    if (status === 'INTERIOR') return 1;
    if (status === 'EXTERIOR') return 2;
    if (status === 'OPTIONAL') return 3;
    if (status === 'ALREADY_INCLUDED') return 4;
    return 5;
  };

  // Sort by package status (Recommended -> Optional -> Already Included), then category priority
  return [...filtered].sort((a, b) => {
    const sA = statusPriority(a.packageStatus);
    const sB = statusPriority(b.packageStatus);
    if (sA !== sB) return sA - sB;
    return getCategorySortPriority(a.category) - getCategorySortPriority(b.category);
  });
}

export interface AddonDisplaySection {
  key: string;
  items: ALaCarteServiceOption[];
}

/**
 * Partition package add-ons into mutually exclusive status-based sections
 * based on ServicePackageAddonMapping.Status:
 * 1. RECOMMENDED (packageStatus === 'RECOMMENDED')
 * 2. OPTIONAL (packageStatus === 'OPTIONAL')
 * 3. EXTERIOR (packageStatus === 'EXTERIOR')
 * 4. INTERIOR (packageStatus === 'INTERIOR')
 * 5. ALREADY_INCLUDED (packageStatus === 'ALREADY_INCLUDED')
 *
 * Excludes NOT_AVAILABLE and unconfigured items, and guarantees each service appears at most once.
 * Original EXTERIOR / INTERIOR category values are preserved on each item for card badges.
 */
export function groupPackageAddonsIntoSections(addons: ALaCarteServiceOption[]): AddonDisplaySection[] {
  const seenIds = new Set<string>();
  const recommended: ALaCarteServiceOption[] = [];
  const optional: ALaCarteServiceOption[] = [];
  const exterior: ALaCarteServiceOption[] = [];
  const interior: ALaCarteServiceOption[] = [];
  const alreadyIncluded: ALaCarteServiceOption[] = [];

  for (const item of addons) {
    if (!item || item.packageStatus === 'NOT_AVAILABLE') continue;
    if (seenIds.has(item.id)) continue;
    seenIds.add(item.id);

    if (item.packageStatus === 'RECOMMENDED') {
      recommended.push(item);
    } else if (item.packageStatus === 'OPTIONAL') {
      optional.push(item);
    } else if (item.packageStatus === 'EXTERIOR') {
      exterior.push(item);
    } else if (item.packageStatus === 'INTERIOR') {
      interior.push(item);
    } else if (item.packageStatus === 'ALREADY_INCLUDED') {
      alreadyIncluded.push(item);
    }
    // Unconfigured / NOT_AVAILABLE items are strictly excluded
  }

  const sections: AddonDisplaySection[] = [];
  if (recommended.length > 0) sections.push({ key: 'RECOMMENDED', items: recommended });
  if (interior.length > 0) sections.push({ key: 'INTERIOR', items: interior });
  if (exterior.length > 0) sections.push({ key: 'EXTERIOR', items: exterior });
  if (optional.length > 0) sections.push({ key: 'OPTIONAL', items: optional });
  if (alreadyIncluded.length > 0) sections.push({ key: 'ALREADY_INCLUDED', items: alreadyIncluded });

  return sections;
}

// Retain backward-compatible alias
export type DealerAddonOption = ALaCarteServiceOption;
export const DEALER_ADDONS = ALL_A_LA_CARTE_SERVICES;

interface Page3ServiceScreenProps {
  initialCategory?: ServiceCategory;
  initialPackage?: ServicePackage;
  initialStep?: 'CATEGORIES' | 'PACKAGES';
  isDealer?: boolean;
  dealer?: DealerOption;
  vehicleNumber?: string;
  vehicle?: VehicleOption;
  onContinue: (
    category: ServiceCategory,
    pkg: ServicePackage,
    serviceCategoryId?: number,
    additionalServices?: string,
    additionalAmount?: number
  ) => void;
  onBack: () => void;
  onExitToPos?: () => void;
}

function getPackageFeatures(pkg: ServicePackage): string[] {
  // 1. Prioritize database description from ServicePackageMaster
  const desc = (pkg.description || '').trim();
  if (desc) {
    if (desc.includes('•')) {
      const parts = desc.split('•').map((s) => s.trim()).filter(Boolean);
      if (parts.length > 0) return parts;
    }
    if (desc.includes('\n')) {
      const parts = desc.split('\n').map((s) => s.replace(/^[•\-\*]\s*/, '').trim()).filter(Boolean);
      if (parts.length > 0) return parts;
    }
    if (desc.includes(';')) {
      const parts = desc.split(';').map((s) => s.trim()).filter(Boolean);
      if (parts.length > 0) return parts;
    }
    if (desc.includes(',')) {
      const parts = desc.split(',').map((s) => s.trim()).filter(Boolean);
      if (parts.length >= 2) return parts;
    }
    return [desc];
  }

  // 2. Fallback to package features array
  if (Array.isArray(pkg.features) && pkg.features.length > 0) {
    return pkg.features;
  }

  // 3. Fallback package presets by code/name
  const code = (pkg.packageCode || pkg.name || '').toUpperCase();
  if (code.includes('FOAM') || code.includes('EXPRESS')) {
    return ['High-density snow foam shampoo', 'Wheel face degreasing', 'Clean soft chamois hand dry'];
  }
  if (code.includes('DELUXE') || code.includes('VACUUM')) {
    return ['Premium exterior snow foam wash', 'Complete interior cabin vacuum', 'Soft chamois dry & wipe down'];
  }
  if (code.includes('HYDRO') || code.includes('WAX') || code.includes('PREMIUM')) {
    return ['Hydrophobic protective wax coat', 'Deep exterior foam wash', 'Tire shine & wheel degreasing'];
  }
  return ['Professional express wash', 'Hand chamois dry', 'Quality satisfaction guaranteed'];
}

function getCategoryBullets(description?: string | null): string[] {
  if (!description) return [];
  const raw = description.trim();
  if (!raw || raw === '-') return [];

  if (raw.includes('•')) {
    const parts = raw.split('•').map((s) => s.trim()).filter((s) => s.length > 0 && s !== '-');
    if (parts.length > 0) return parts;
  }
  if (raw.includes('\n')) {
    const parts = raw.split('\n').map((s) => s.replace(/^[•\-\*]\s*/, '').trim()).filter((s) => s.length > 0 && s !== '-');
    if (parts.length > 0) return parts;
  }
  if (raw.includes(';')) {
    const parts = raw.split(';').map((s) => s.trim()).filter((s) => s.length > 0 && s !== '-');
    if (parts.length > 0) return parts;
  }
  if (raw.includes(',')) {
    const parts = raw.split(',').map((s) => s.trim()).filter((s) => s.length > 0 && s !== '-');
    if (parts.length > 0) return parts;
  }

  return [raw];
}

export const Page3ServiceScreen: React.FC<Page3ServiceScreenProps> = ({
  initialCategory,
  initialPackage,
  initialStep,
  isDealer = false,
  dealer,
  vehicleNumber = '',
  vehicle,
  onContinue,
  onBack,
  onExitToPos,
}) => {
  const { language } = useKioskLanguageStore();
  const t = KIOSK_TRANSLATIONS[language] || KIOSK_TRANSLATIONS.EN;

  // Screen dimensions — used for dynamic responsive bottom-sheet & 2-column grid layout
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const isPhoneVeryNarrow = screenWidth < 360;
  const modalCols = isPhoneVeryNarrow ? 1 : 2; // Strictly 2 cards per row on all kiosk/tablet/desktop resolutions
  const modalHorizontalPad = screenWidth >= 1024 ? 24 : screenWidth >= 600 ? 18 : 12;
  const modalGridGap = screenWidth >= 1024 ? 14 : screenWidth >= 600 ? 12 : 10;
  const modalInnerWidth = Math.max(240, screenWidth - modalHorizontalPad * 2);
  const modalAddonCardWidth =
    modalCols === 2
      ? Math.floor((modalInnerWidth - modalGridGap) / 2)
      : modalInnerWidth;
  const footerIsStacked = screenWidth < 520;

  // Dynamic card & typography scale derived from available kiosk viewport
  const isLargeKiosk = screenWidth >= 900;
  const isMediumKiosk = screenWidth >= 600 && screenWidth < 900;
  const sheetCardPad = isLargeKiosk ? 14 : isMediumKiosk ? 12 : 10;
  const sheetCardMinHeight = isLargeKiosk ? 104 : isMediumKiosk ? 98 : 92;
  const sheetCheckboxSize = isLargeKiosk ? 22 : 20;
  const sheetIconBoxSize = isLargeKiosk ? 40 : isMediumKiosk ? 38 : 34;
  const sheetTitleSize = isLargeKiosk ? 15 : isMediumKiosk ? 14 : 13;
  const sheetDescSize = isLargeKiosk ? 12.5 : 11.5;
  const sheetPriceSize = isLargeKiosk ? 15 : isMediumKiosk ? 14 : 13;

  const {
    isTallKiosk,
    isLandscape,
    isLandscapeShort,
    contentMaxWidth,
    horizontalPadding,
    categoryCols,
    packageCols,
    scale,
    scaleFont,
    scaleSize,
    clamp,
    width,
  } = useKioskResponsive();

  const gstRate = getCachedGstRate();
  const isVeryNarrow = width < 480;
  // Always display Service Categories in a 2-per-row grid (with odd cards centered on the next row)
  const categoryCardWidth = isVeryNarrow ? '47.5%' : '48%';
  const packageCardWidth = packageCols === 3 ? '31%' : (isVeryNarrow ? '47.5%' : '48%');

  const dynamicCategoryImgHeight = scaleSize(160, 125, 220);
  const dynamicPackageMinHeight = scaleSize(260, 210, 420);

  const initialCategoriesList = getCachedServiceCategories();
  const [categories, setCategories] = useState<ServiceCategory[]>(initialCategoriesList);
  const [loadingCategories, setLoadingCategories] = useState<boolean>(initialCategoriesList.length === 0);
  const [categoryError, setCategoryError] = useState<string>('');

  const targetInitialCatId = initialCategory?.serviceCategoryId || (isDealer && initialCategoriesList.length > 0 ? initialCategoriesList[0].serviceCategoryId : 1);
  const initialPackagesList = getCachedPackages(targetInitialCatId);
  const [packages, setPackages] = useState<ServicePackage[]>(initialPackagesList);
  const [loadingPackages, setLoadingPackages] = useState<boolean>(false);
  const [packageError, setPackageError] = useState<string>('');

  const use3ColCategories = false;
  const use3ColPackages = packageCols === 3;

  const [selectedCategory, setSelectedCategory] = useState<ServiceCategory | undefined>(() => {
    if (initialCategory) return initialCategory;
    if (isDealer && initialCategoriesList.length > 0) return initialCategoriesList[0];
    return undefined;
  });
  const [selectedServiceCategoryId, setSelectedServiceCategoryId] = useState<number | undefined>(() => {
    if (initialCategory?.serviceCategoryId) return initialCategory.serviceCategoryId;
    if (isDealer && initialCategoriesList.length > 0) return initialCategoriesList[0].serviceCategoryId;
    return undefined;
  });
  const [selectedPackage, setSelectedPackage] = useState<ServicePackage | undefined>(initialPackage);

  const isALaCarteCategory = Boolean(
    selectedCategory && (
      selectedCategory.title.toLowerCase().includes('carte') ||
      selectedCategory.title.toLowerCase().includes('a la') ||
      selectedCategory.title.toLowerCase().includes('alacarte') ||
      selectedCategory.title.toLowerCase().includes('alcare')
    )
  );

  const [viewStep, setViewStep] = useState<'CATEGORIES' | 'PACKAGES'>(
    isDealer ? 'PACKAGES' : (initialStep === 'PACKAGES' && initialCategory ? 'PACKAGES' : 'CATEGORIES')
  );

  useEffect(() => {
    if (isDealer) {
      setViewStep('PACKAGES');
    } else if (initialStep === 'PACKAGES' && initialCategory) {
      setViewStep('PACKAGES');
    } else {
      setViewStep('CATEGORIES');
    }
  }, [initialStep, isDealer, initialCategory]);

  useEffect(() => {
    setSelectedCategory(initialCategory);
    setSelectedServiceCategoryId(initialCategory?.serviceCategoryId);
  }, [initialCategory]);

  useEffect(() => {
    setSelectedPackage(initialPackage);
  }, [initialPackage]);

  // Committed selected add-ons (after clicking Confirm in the modal)
  const [selectedAddonIds, setSelectedAddonIds] = useState<string[]>([]);
  const [addonsList, setAddonsList] = useState<ALaCarteServiceOption[]>([]);
  const [packageAddonsList, setPackageAddonsList] = useState<ALaCarteServiceOption[] | null>(null);

  // À La Carte popup modal state & bottom-sheet animation
  const [showALaCarteModal, setShowALaCarteModal] = useState(false);
  const [modalMounted, setModalMounted] = useState(false);
  const sheetSlideAnim = React.useRef(new Animated.Value(0)).current;
  const backdropFadeAnim = React.useRef(new Animated.Value(0)).current;
  const sheetMaxHeight = Math.round(screenHeight * 0.93);

  useEffect(() => {
    if (showALaCarteModal) {
      setModalMounted(true);
      sheetSlideAnim.setValue(0);
      backdropFadeAnim.setValue(0);
      Animated.parallel([
        Animated.timing(backdropFadeAnim, {
          toValue: 1,
          duration: 240,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(sheetSlideAnim, {
          toValue: 1,
          duration: 320,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ]).start();
    } else if (modalMounted) {
      Animated.parallel([
        Animated.timing(backdropFadeAnim, {
          toValue: 0,
          duration: 220,
          easing: Easing.in(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(sheetSlideAnim, {
          toValue: 0,
          duration: 260,
          easing: Easing.in(Easing.cubic),
          useNativeDriver: true,
        }),
      ]).start(({ finished }) => {
        if (finished) {
          setModalMounted(false);
        }
      });
    }
  }, [showALaCarteModal]);
  // Pending selections inside the modal (not committed until Confirm)
  const [pendingAddonIds, setPendingAddonIds] = useState<string[]>([]);
  // Active category filter tab in modal: 'ALL' or any dynamic category
  const [activeAddonTab, setActiveAddonTab] = useState<string>('ALL');

  // Fetch dynamic add-ons from database
  useEffect(() => {
    let active = true;
    fetchAllAddons(true)
      .then((records) => {
        if (!active) return;
        const mapped: ALaCarteServiceOption[] = (records || []).map((r) => {
          const cat = (r.category || 'EXTERIOR').toUpperCase();
          const meta = getAddonCategoryMeta(cat);
          return {
            id: r.addonCode.toLowerCase(),
            addonId: r.addonId,
            name: r.addonName,
            customerPrice: r.customerPrice,
            dealerPrice: r.dealerPrice,
            category: cat,
            icon: r.icon || `${meta.icon}-outline`,
            description: r.description || '',
            packageIds: r.packageIds || [],
            packageNames: r.packageNames || [],
            packageCodes: r.packageCodes || [],
          };
        });
        // Sort Recommended first, Interior next, Exterior last
        const sorted = [...mapped].sort((a, b) => {
          return getCategorySortPriority(a.category) - getCategorySortPriority(b.category);
        });
        setAddonsList(sorted);
      })
      .catch((err) => {
        console.warn('[Page3ServiceScreen] Could not load dynamic add-ons from DB:', err);
        setAddonsList([]);
      });
    return () => {
      active = false;
    };
  }, []);

  // ── Vehicle-Type Pricing: load all vehicle type prices on mount ──────────
  const [allVehicleTypePrices, setAllVehicleTypePrices] = useState<Record<number, VehicleTypePrice[]>>({});
  useEffect(() => {
    let active = true;
    fetchAllPackageVehicleTypePrices()
      .then((map) => { if (active) setAllVehicleTypePrices(map); })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  /**
   * Returns the display price for a package card, taking into account:
   * 1. Vehicle-type-specific pricing (from ServicePackageVehicleTypePrice)
   * 2. Dealer discount (dealerPrice)
   * 3. Fallback to package base price
   */
  const getPkgDisplayPrice = (pkg: ServicePackage): number => {
    const vtPrices = allVehicleTypePrices[pkg.packageId ?? -1] || pkg.vehicleTypePrices;
    const vtPrice = getVehicleSpecificPrice(vtPrices, vehicle?.vehicleTypeId, vehicle?.vehicleTypeCode || vehicle?.name);
    if (vtPrice) {
      return isDealer ? vtPrice.dealerPrice : vtPrice.customerPrice;
    }
    return isDealer && pkg.dealerPrice != null ? pkg.dealerPrice : pkg.price;
  };

  /**
   * Returns the VehicleTypePrice row for a given package (for order total calculation).
   */
  const getPkgVehicleTypePrice = (pkg?: ServicePackage): VehicleTypePrice | undefined => {
    if (!pkg) return undefined;
    const vtPrices = allVehicleTypePrices[pkg.packageId ?? -1] || pkg.vehicleTypePrices;
    return getVehicleSpecificPrice(vtPrices, vehicle?.vehicleTypeId, vehicle?.vehicleTypeCode || vehicle?.name);
  };

  const togglePendingAddon = (id: string) => {
    const target = aLaCarteAvailableAddons.find((a) => a.id === id);
    if (!isALaCarteCategory && target?.packageStatus === 'ALREADY_INCLUDED') {
      return;
    }
    setPendingAddonIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const loadCategories = async () => {
    try {
      if (categories.length === 0) {
        setLoadingCategories(true);
      }
      setCategoryError('');
      const data = await fetchServiceCategories();
      if (data && data.length > 0) {
        setCategories(data);

        if (initialCategory) {
          const found = data.find(
            (c) => c.serviceCategoryId === initialCategory.serviceCategoryId || c.id === initialCategory.id
          );
          if (found) {
            setSelectedCategory(found);
            setSelectedServiceCategoryId(found.serviceCategoryId);
            loadPackagesForCategory(found.serviceCategoryId);
          }
        } else if (isDealer && data.length > 0) {
          const defaultCat = data[0];
          setSelectedCategory(defaultCat);
          setSelectedServiceCategoryId(defaultCat.serviceCategoryId);
          setViewStep('PACKAGES');
          loadPackagesForCategory(defaultCat.serviceCategoryId);
        }
      }
    } catch (err: any) {
      if (categories.length === 0) {
        setCategoryError(err?.message || 'Failed to load service categories.');
      }
    } finally {
      setLoadingCategories(false);
    }
  };

  const loadPackagesForCategory = async (categoryId?: number) => {
    if (!categoryId) return;
    try {
      const cached = getCachedPackages(categoryId);
      if (cached && cached.length > 0) {
        setPackages(cached);
      } else if (packages.length === 0) {
        setLoadingPackages(true);
      }

      setPackageError('');
      const data = await fetchPackagesByCategory(categoryId);
      if (data && data.length > 0) {
        setPackages(data);

        if (initialPackage) {
          const found = data.find(
            (p) => p.packageId === initialPackage.packageId || p.id === initialPackage.id
          );
          if (found) {
            setSelectedPackage(found);
          }
        } else if (isDealer && data.length > 0 && !selectedPackage) {
          setSelectedPackage(data[0]);
        }
      }
    } catch (err: any) {
      if (packages.length === 0) {
        setPackageError(err?.message || 'Failed to load service packages.');
      }
    } finally {
      setLoadingPackages(false);
    }
  };

  useEffect(() => {
    loadCategories();
  }, []);

  const [isNavigating, setIsNavigating] = useState(false);

  const handleSelectCategory = (cat: ServiceCategory) => {
    setIsNavigating(false);
    setSelectedCategory(cat);
    setSelectedServiceCategoryId(cat.serviceCategoryId);
    setSelectedPackage(undefined);
    setSelectedAddonIds([]);
    setViewStep('PACKAGES');
    loadPackagesForCategory(cat.serviceCategoryId);
  };

  /**
   * When a package card is tapped:
   * 1. Query the database mapping table (dbo.ServicePackageAddonMapping) for this package
   * 2. Filter strictly by package assignment from the DB
   * 3. Clean any stale addon selections that are not assigned to this package
   * 4. Open the À La Carte popup modal
   */
  const handleSelectPackage = async (pkg: ServicePackage) => {
    setSelectedPackage(pkg);
    setActiveAddonTab('ALL');

    let currentAddons = addonsList;
    if (pkg.packageId) {
      try {
        const records = await fetchAllAddons(true, pkg.packageId);
        if (records) {
          const mapped: ALaCarteServiceOption[] = records.map((r) => {
            const pIds = (r.packageIds && r.packageIds.length > 0) ? r.packageIds : (pkg.packageId ? [pkg.packageId] : []);
            const cat = (r.category || 'EXTERIOR').toUpperCase();
            const meta = getAddonCategoryMeta(cat);
            return {
              id: r.addonCode.toLowerCase(),
              addonId: r.addonId,
              name: r.addonName,
              customerPrice: r.customerPrice,
              dealerPrice: r.dealerPrice,
              category: cat,
              icon: r.icon || `${meta.icon}-outline`,
              description: r.description || '',
              packageStatus: r.packageStatus,
              packageIds: pIds,
              packageNames: r.packageNames || [],
              packageCodes: r.packageCodes || [],
            };
          });
          currentAddons = mapped;
          setPackageAddonsList(mapped);
        }
      } catch (err) {
        console.warn('[Page3ServiceScreen] Failed to fetch package addons from DB:', err);
      }
    } else {
      setPackageAddonsList(null);
    }

    const available = getAvailableALaCarteForPackage(pkg, currentAddons);
    const selectableIdSet = new Set(
      available
        .filter((a) => a.packageStatus !== 'ALREADY_INCLUDED' && a.packageStatus !== 'NOT_AVAILABLE')
        .map((a) => a.id)
    );
    const cleanedAddons = selectedAddonIds.filter((id) => selectableIdSet.has(id));

    setSelectedAddonIds(cleanedAddons);
    setPendingAddonIds(cleanedAddons);

    // If the package does NOT have any à la carte add-ons in the DB, skip popup and continue directly
    if (available.length === 0) {
      setShowALaCarteModal(false);
      const cat = selectedCategory || initialCategory || (categories.length > 0 ? categories[0] : undefined);
      if (cat) {
        // Apply vehicle-type-specific price to the package before passing forward
        const vtPrice = getPkgVehicleTypePrice(pkg);
        const pkgWithVtPrice: ServicePackage = vtPrice
          ? { ...pkg, price: vtPrice.customerPrice, dealerPrice: vtPrice.dealerPrice }
          : pkg;
        onContinue(
          cat,
          pkgWithVtPrice,
          selectedServiceCategoryId || cat.serviceCategoryId,
          undefined,
          0
        );
      }
      return;
    }

    setShowALaCarteModal(true);
  };

  /** Cancel / close the À La Carte modal without committing */
  const handleALaCarteClose = () => {
    setShowALaCarteModal(false);
  };

  /** Confirm: commit pending addon selections and proceed to next screen */
  const handleALaCarteConfirm = () => {
    if (!selectedPackage || !selectedCategory) return;

    // Commit the pending addon selections
    setSelectedAddonIds(pendingAddonIds);
    setShowALaCarteModal(false);

    const available = getAvailableALaCarteForPackage(selectedPackage, packageAddonsList ?? addonsList);
    const activeAddons = available.filter(
      (a) =>
        pendingAddonIds.includes(a.id) &&
        a.packageStatus !== 'ALREADY_INCLUDED' &&
        a.packageStatus !== 'NOT_AVAILABLE'
    );
    const addonsStr = activeAddons
      .map((a) => {
        const itemPrice = isDealer ? a.dealerPrice : a.customerPrice;
        return `${a.name} ($${itemPrice.toFixed(2)})`;
      })
      .join(', ');
    const addonsTotal = activeAddons.reduce(
      (sum, a) => sum + (isDealer ? a.dealerPrice : a.customerPrice),
      0
    );

    // Apply vehicle-type-specific price to the package before passing forward
    const vtPrice = getPkgVehicleTypePrice(selectedPackage);
    const pkgWithVtPrice: ServicePackage = vtPrice
      ? { ...selectedPackage, price: vtPrice.customerPrice, dealerPrice: vtPrice.dealerPrice }
      : selectedPackage;

    onContinue(
      selectedCategory,
      pkgWithVtPrice,
      selectedServiceCategoryId,
      addonsStr || undefined,
      addonsTotal
    );
  };

  const handleBackNavigation = () => {
    setIsNavigating(false);
    if (viewStep === 'PACKAGES' && !isDealer) {
      setViewStep('CATEGORIES');
    } else {
      onBack();
    }
  };

  // ---- Modal computed values ----
  const aLaCarteAvailableAddons = isALaCarteCategory
    ? addonsList
    : selectedPackage
    ? getAvailableALaCarteForPackage(selectedPackage, packageAddonsList ?? addonsList)
    : [];
  const aLaCarteActiveAddons = aLaCarteAvailableAddons.filter((a) => pendingAddonIds.includes(a.id));

  // Distinct available categories dynamically derived from current addons (used in standalone À La Carte mode)
  const availableCategories = useMemo(() => {
    const cats: string[] = [];
    const preferred = ['RECOMMENDED', 'INTERIOR', 'EXTERIOR', 'OPTIONAL'];
    for (const p of preferred) {
      if (aLaCarteAvailableAddons.some((a) => (a.category || '').toUpperCase() === p)) {
        cats.push(p);
      }
    }
    for (const a of aLaCarteAvailableAddons) {
      const cat = (a.category || 'EXTERIOR').toUpperCase();
      if (!cats.includes(cat)) cats.push(cat);
    }
    return cats;
  }, [aLaCarteAvailableAddons]);

  // Four-section grouping for package add-on modal: RECOMMENDED -> OPTIONAL -> EXTERIOR -> INTERIOR
  const modalAddonSections = useMemo(
    () => groupPackageAddonsIntoSections(aLaCarteAvailableAddons),
    [aLaCarteAvailableAddons]
  );

  const aLaCarteBasePkgPrice = !isALaCarteCategory && selectedPackage
    ? getPkgDisplayPrice(selectedPackage)
    : 0;
  const aLaCarteAddonsTotal = aLaCarteActiveAddons.reduce(
    (sum, a) => sum + (isDealer ? a.dealerPrice : a.customerPrice),
    0
  );
  const aLaCarteGrandTotal = Number((aLaCarteBasePkgPrice + aLaCarteAddonsTotal).toFixed(2));

  const addonBreakdownText = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const id of pendingAddonIds) {
      const item = aLaCarteAvailableAddons.find((a) => a.id === id);
      if (item) {
        const cat = (item.category || 'EXTERIOR').toUpperCase();
        counts[cat] = (counts[cat] || 0) + 1;
      }
    }
    return Object.entries(counts)
      .map(([cat, count]) => {
        const meta = getAddonCategoryMeta(cat);
        const name = meta.title.replace(/\s*Services\s*/i, '').trim();
        return `${count} ${name}`;
      })
      .join(' • ');
  }, [pendingAddonIds, aLaCarteAvailableAddons]);

  /** Continue directly from À La Carte screen when user clicks Continue */
  const handleDirectALaCarteContinue = () => {
    if (!selectedCategory) return;
    if (pendingAddonIds.length === 0) {
      Alert.alert('Selection Required', 'Please choose at least one à la carte service to continue.');
      return;
    }

    const activeAddons = addonsList.filter((a) => pendingAddonIds.includes(a.id));
    const addonsStr = activeAddons
      .map((a) => {
        const itemPrice = isDealer ? a.dealerPrice : a.customerPrice;
        return `${a.name} ($${itemPrice.toFixed(2)})`;
      })
      .join(', ');
    const addonsTotal = activeAddons.reduce(
      (sum, a) => sum + (isDealer ? a.dealerPrice : a.customerPrice),
      0
    );

    // Find the A_LA_CARTE zero base package or fall back to dummy base
    const basePkg: ServicePackage = packages.find(
      (p) =>
        p.packageCode === 'A_LA_CARTE' ||
        p.name.toLowerCase().includes('carte') ||
        p.price === 0
    ) || {
      id: 'a_la_carte',
      packageId: 13,
      packageCode: 'A_LA_CARTE',
      categoryId: 'ALCARE_CARE',
      name: 'A La Carte Services',
      description: 'Custom À La Carte Services & Add-ons',
      price: 0,
      dealerPrice: 0,
      serviceCategoryId: selectedCategory.serviceCategoryId || selectedServiceCategoryId || 4,
      currencyCode: 'SGD',
      isActive: true,
      features: [],
    };

    setSelectedPackage(basePkg);
    setSelectedAddonIds(pendingAddonIds);

    onContinue(
      selectedCategory,
      basePkg,
      selectedServiceCategoryId || selectedCategory.serviceCategoryId,
      addonsStr || undefined,
      addonsTotal
    );
  };

  const renderAddonCard = (addon: ALaCarteServiceOption) => {
    const pkgStatus = !isALaCarteCategory ? addon.packageStatus : undefined;
    const isAlreadyIncluded = pkgStatus === 'ALREADY_INCLUDED';
    const isRecommended = pkgStatus === 'RECOMMENDED';
    const isOptional = pkgStatus === 'OPTIONAL';
    const isAdded = !isAlreadyIncluded && pendingAddonIds.includes(addon.id);
    const itemPrice = isDealer ? addon.dealerPrice : addon.customerPrice;
    const meta = getAddonCategoryMeta(addon.category);
    const originalCategory = (addon.category || 'EXTERIOR').toUpperCase();

    return (
      <TouchableOpacity
        key={addon.id}
        style={[
          styles.aLaCarteAddonCard,
          {
            width: modalAddonCardWidth,
            padding: sheetCardPad,
            minHeight: sheetCardMinHeight,
          },
          isRecommended && !isAdded && { borderColor: '#FCA5A5', backgroundColor: '#FFFBFB' },
          isAdded && styles.aLaCarteAddonCardSelected,
          isAlreadyIncluded && {
            borderColor: '#10B981',
            backgroundColor: '#ECFDF5',
            opacity: 0.92,
          },
        ]}
        onPress={() => {
          if (!isAlreadyIncluded) togglePendingAddon(addon.id);
        }}
        disabled={isAlreadyIncluded}
        activeOpacity={isAlreadyIncluded ? 1 : 0.85}
      >
        {/* Top row: Checkbox, Status/Category Chips, Price Tag */}
        <View style={styles.addonTopRow}>
          <View style={[styles.addonCheckAndCat, { flexWrap: 'wrap', flex: 1, marginRight: 6 }]}>
            {isAlreadyIncluded ? (
              <View style={[styles.addonCheckbox, { width: sheetCheckboxSize, height: sheetCheckboxSize, backgroundColor: '#10B981', borderColor: '#10B981' }]}>
                <Ionicons name="checkmark-done" size={13} color="#FFFFFF" />
              </View>
            ) : (
              <View style={[styles.addonCheckbox, { width: sheetCheckboxSize, height: sheetCheckboxSize }, isAdded && styles.addonCheckboxSelected]}>
                {isAdded && <Ionicons name="checkmark" size={14} color="#FFFFFF" />}
              </View>
            )}

            {isRecommended && (
              <View
                style={[
                  styles.addonCatChip,
                  { backgroundColor: '#EF4444', borderColor: '#EF4444', flexDirection: 'row', alignItems: 'center', gap: 3 },
                ]}
              >
                <Ionicons name="star" size={10} color="#FFFFFF" />
                <Text style={[styles.addonCatChipText, { color: '#FFFFFF' }]}>RECOMMENDED</Text>
              </View>
            )}

            {isOptional && (
              <View
                style={[
                  styles.addonCatChip,
                  { backgroundColor: '#FEF3C7', borderColor: '#FDE68A', flexDirection: 'row', alignItems: 'center', gap: 3 },
                ]}
              >
                <Ionicons name="options" size={10} color="#D97706" />
                <Text style={[styles.addonCatChipText, { color: '#B45309' }]}>OPTIONAL</Text>
              </View>
            )}

            {isAlreadyIncluded && (
              <View
                style={[
                  styles.addonCatChip,
                  { backgroundColor: '#D1FAE5', borderColor: '#34D399' },
                ]}
              >
                <Text style={[styles.addonCatChipText, { color: '#047857' }]}>ALREADY INCLUDED</Text>
              </View>
            )}

            {!(isRecommended && originalCategory === 'RECOMMENDED') &&
              !(isOptional && originalCategory === 'OPTIONAL') && (
              <View
                style={[
                  styles.addonCatChip,
                  { backgroundColor: meta.chipBg, borderColor: meta.chipBorder },
                ]}
              >
                <Text
                  style={[
                    styles.addonCatChipText,
                    { color: meta.color },
                  ]}
                >
                  {originalCategory}
                </Text>
              </View>
            )}
          </View>

          {isAlreadyIncluded ? (
            <View
              style={[
                styles.addonPriceTag,
                { backgroundColor: '#D1FAE5', borderColor: '#6EE7B7' },
              ]}
            >
              <Text style={[styles.addonPriceTagText, { color: '#047857', fontSize: sheetPriceSize - 2 }]}>INCLUDED</Text>
            </View>
          ) : (
            <View style={[styles.addonPriceTag, isAdded && styles.addonPriceTagSelected]}>
              <Text style={[styles.addonPriceTagText, { fontSize: sheetPriceSize }, isAdded && { color: RED_BAY_COLORS.primary }]}>
                +${itemPrice.toFixed(2)}
              </Text>
              {isDealer && (
                <Text style={styles.dealerDiscountTag}>-25%</Text>
              )}
            </View>
          )}
        </View>

        {/* Body: Icon + Title + Description */}
        <View style={styles.addonContent}>
          <View
            style={[
              styles.addonIconBox,
              {
                width: sheetIconBoxSize,
                height: sheetIconBoxSize,
                borderRadius: Math.round(sheetIconBoxSize * 0.25),
                backgroundColor: isAlreadyIncluded ? '#D1FAE5' : meta.iconBoxBg,
              },
              isAdded && styles.addonIconBoxSelected,
            ]}
          >
            <Ionicons
              name={addon.icon as any}
              size={Math.round(sheetIconBoxSize * 0.5)}
              color={isAlreadyIncluded ? '#059669' : isAdded ? RED_BAY_COLORS.primary : meta.color}
            />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text
              style={[
                styles.addonName,
                { fontSize: sheetTitleSize },
                isAdded && styles.addonNameSelected,
                isAlreadyIncluded && { color: '#065F46' },
              ]}
              numberOfLines={2}
            >
              {addon.name}
            </Text>
            <Text style={[styles.addonDesc, { fontSize: sheetDescSize }]} numberOfLines={2}>
              {isAlreadyIncluded
                ? addon.description
                  ? `Included in package • ${addon.description}`
                  : 'Already included in your selected package at no extra charge.'
                : addon.description}
            </Text>
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <View style={styles.container}>
      {/* Background Canvas */}
      <KioskBackground />

      {/* Top Header */}
      <KioskTopHeader
        onBack={handleBackNavigation}
        onExitToPos={onExitToPos}
        subtitle={
          isDealer
            ? 'Dealer Package'
            : viewStep === 'CATEGORIES'
            ? 'Category Selection'
            : isALaCarteCategory
            ? 'À La Carte Services'
            : 'Package Selection'
        }
      />

      {/* Page Title */}
      <View style={styles.promptHeader}>
        <Text style={styles.mainTitle}>
          {isDealer
            ? 'Choose Package & Additional Services'
            : viewStep === 'CATEGORIES'
            ? 'Select a Service Category'
            : isALaCarteCategory
            ? 'Pick Your À La Carte Services'
            : 'Choose Your Package'}
        </Text>
        <Text style={styles.subtitle}>
          {isDealer
            ? 'Select service package and optional commercial add-ons. Order will be billed automatically to credit.'
            : viewStep === 'CATEGORIES'
            ? 'Choose between exterior wash, paint polishing, or AlCare interior sanitization.'
            : isALaCarteCategory
            ? 'Select individual interior or exterior services and tap Continue.'
            : 'Tap a package to select it and pick optional upgrades.'}
        </Text>
        <View style={styles.titleUnderlineAccent} />
      </View>

      {/* ===== À LA CARTE FULL-WIDTH BOTTOM SHEET MODAL ===== */}
      <Modal
        visible={modalMounted}
        animationType="none"
        transparent
        statusBarTranslucent
        onRequestClose={handleALaCarteClose}
      >
        <View style={styles.aLaCarteOverlay}>
          <Animated.View
            pointerEvents="none"
            style={[
              styles.aLaCarteBackdrop,
              { opacity: backdropFadeAnim },
            ]}
          />
          <Animated.View
            style={[
              styles.aLaCarteModalContainer,
              {
                maxHeight: sheetMaxHeight,
                transform: [
                  {
                    translateY: sheetSlideAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [sheetMaxHeight, 0],
                    }),
                  },
                ],
              },
            ]}
          >
            {/* Modal Header */}
            <View style={[styles.aLaCarteModalHeader, { paddingHorizontal: modalHorizontalPad }]}>
              <View style={styles.aLaCarteBadgeIcon}>
                <Ionicons name="sparkles" size={18} color="#EF4444" />
              </View>
              <View style={styles.aLaCarteHeaderTextCol}>
                <Text style={styles.aLaCarteModalTitle} numberOfLines={1}>
                  À La Carte Services & Upgrades
                </Text>
                <Text style={styles.aLaCarteModalSub} numberOfLines={2}>
                  {isDealer
                    ? `Recommended add-ons for ${selectedPackage?.name ?? ''} (25% dealer discount).`
                    : `Recommended add-ons for ${selectedPackage?.name ?? ''}. Pick any upgrades or continue directly.`}
                </Text>
              </View>
              <TouchableOpacity
                style={styles.aLaCarteCloseBtn}
                onPress={handleALaCarteClose}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              >
                <Ionicons name="close" size={20} color="#475569" />
              </TouchableOpacity>
            </View>

            {/* Addon Cards Scrollable Area */}
            <ScrollView
              style={styles.aLaCarteScrollBody}
              contentContainerStyle={[
                styles.aLaCarteScrollContent,
                { paddingHorizontal: modalHorizontalPad, paddingTop: 14, paddingBottom: 18 },
              ]}
              showsVerticalScrollIndicator={false}
            >
              {aLaCarteAvailableAddons.length === 0 ? (
                <View style={styles.aLaCarteEmptyState}>
                  <Ionicons name="sparkles-outline" size={48} color="#9CA3AF" />
                  <Text style={styles.aLaCarteEmptyTitle}>No Add-ons Configured</Text>
                  <Text style={styles.aLaCarteEmptySubtitle}>
                    There are no additional à la carte services assigned to {selectedPackage?.name ?? 'this package'}.
                  </Text>
                </View>
              ) : (
                <>
                  {modalAddonSections
                    .filter((sec) => activeAddonTab === 'ALL' || activeAddonTab.toUpperCase() === sec.key.toUpperCase())
                    .map((sec, idx) => {
                      const items = sec.items;
                      if (items.length === 0) return null;
                      const meta = getAddonCategoryMeta(sec.key);
                      const pendingCount = items.filter((a) => pendingAddonIds.includes(a.id)).length;
                      const isRecSection = sec.key === 'RECOMMENDED';
                      const isOptSection = sec.key === 'OPTIONAL';
                      const isExtSection = sec.key === 'EXTERIOR';
                      const isIntSection = sec.key === 'INTERIOR';
                      const isIncSection = sec.key === 'ALREADY_INCLUDED';
                      const bannerBg = isRecSection
                        ? '#FFF1F2'
                        : isOptSection
                        ? '#FFFBEB'
                        : isExtSection
                        ? '#EFF6FF'
                        : isIntSection
                        ? '#F5F3FF'
                        : isIncSection
                        ? '#ECFDF5'
                        : meta.badgeBg;
                      const bannerBorder = isRecSection
                        ? '#FECDD3'
                        : isOptSection
                        ? '#FDE68A'
                        : isExtSection
                        ? '#BFDBFE'
                        : isIntSection
                        ? '#DDD6FE'
                        : isIncSection
                        ? '#A7F3D0'
                        : meta.badgeBorder;
                      const iconBoxBg = isRecSection
                        ? '#EF4444'
                        : isOptSection
                        ? '#F59E0B'
                        : isExtSection
                        ? '#2563EB'
                        : isIntSection
                        ? '#7C3AED'
                        : isIncSection
                        ? '#10B981'
                        : meta.chipBg;
                      const iconColor =
                        isRecSection || isOptSection || isExtSection || isIntSection || isIncSection
                          ? '#FFFFFF'
                          : meta.color;

                      return (
                        <View key={sec.key} style={[styles.categorySectionWrapper, idx > 0 && { marginTop: 14 }]}>
                          <View
                            style={[
                              styles.categorySectionHeader,
                              {
                                backgroundColor: bannerBg,
                                borderColor: bannerBorder,
                              },
                            ]}
                          >
                            <View style={styles.categoryHeaderLeft}>
                              <View
                                style={[
                                  styles.categorySectionIconBadge,
                                  {
                                    backgroundColor: iconBoxBg,
                                    borderColor: isRecSection || isOptSection ? iconBoxBg : meta.chipBorder,
                                  },
                                ]}
                              >
                                <Ionicons name={meta.icon} size={16} color={iconColor} />
                              </View>
                              <View style={{ flex: 1, minWidth: 0 }}>
                                <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                                  <Text style={styles.categorySectionTitle}>{meta.title}</Text>
                                  <View
                                    style={[
                                      styles.categoryCountBadge,
                                      {
                                        backgroundColor: isRecSection
                                          ? '#FFE4E6'
                                          : isOptSection
                                          ? '#FEF3C7'
                                          : isExtSection
                                          ? '#DBEAFE'
                                          : isIntSection
                                          ? '#EDE9FE'
                                          : isIncSection
                                          ? '#D1FAE5'
                                          : meta.chipBg,
                                        borderColor: bannerBorder,
                                      },
                                    ]}
                                  >
                                    <Text
                                      style={[
                                        styles.categoryCountBadgeText,
                                        {
                                          color: isRecSection
                                            ? '#DC2626'
                                            : isOptSection
                                            ? '#B45309'
                                            : isExtSection
                                            ? '#1D4ED8'
                                            : isIntSection
                                            ? '#6D28D9'
                                            : isIncSection
                                            ? '#047857'
                                            : meta.color,
                                        },
                                      ]}
                                    >
                                      {items.length} options
                                    </Text>
                                  </View>
                                  {pendingCount > 0 && (
                                    <View style={styles.categorySelectedPill}>
                                      <Ionicons name="checkmark-circle" size={12} color="#FFFFFF" />
                                      <Text style={styles.categorySelectedPillText}>
                                        {pendingCount} selected
                                      </Text>
                                    </View>
                                  )}
                                </View>
                                <Text style={styles.categorySectionSubtitle} numberOfLines={1}>
                                  {meta.subtitle}
                                </Text>
                              </View>
                            </View>
                          </View>

                          <View style={[styles.aLaCarteAddonsGrid, { gap: modalGridGap }]}>
                            {items.map(renderAddonCard)}
                          </View>
                        </View>
                      );
                    })}
                </>
              )}
            </ScrollView>

            {/* Modal Footer — Single horizontal row on kiosk/tablet/desktop, stacked only on very narrow phones */}
            <View style={[
              styles.aLaCarteModalFooter,
              { paddingHorizontal: modalHorizontalPad },
              !footerIsStacked && styles.aLaCarteModalFooterWide,
            ]}>
              {footerIsStacked ? (
                <>
                  {/* Row 1: Price breakdown banner */}
                  <View style={styles.footerPriceBanner}>
                    <View style={styles.footerPriceDetails}>
                      <Text style={styles.footerBaseText}>
                        Base Package: <Text style={styles.footerBaseAmount}>${aLaCarteBasePkgPrice.toFixed(2)}</Text>
                      </Text>
                      {aLaCarteAddonsTotal > 0 && (
                        <View style={{ marginTop: 2 }}>
                          <Text style={styles.footerUpgradesText}>
                            + Upgrades ({aLaCarteActiveAddons.length}):{' '}
                            <Text style={styles.footerUpgradesAmount}>+${aLaCarteAddonsTotal.toFixed(2)}</Text>
                          </Text>
                          {addonBreakdownText ? (
                            <Text style={styles.footerBreakdownSub}>
                              {addonBreakdownText}
                            </Text>
                          ) : null}
                        </View>
                      )}
                    </View>
                    <View style={styles.footerTotalPill}>
                      <Text style={styles.footerTotalPillLabel}>TOTAL</Text>
                      <Text style={styles.footerTotalPillVal}>${aLaCarteGrandTotal.toFixed(2)}</Text>
                    </View>
                  </View>

                  {/* Row 2: Action buttons side by side */}
                  <View style={styles.footerStackedBtnRow}>
                    <TouchableOpacity style={styles.footerStackedCancelBtn} onPress={handleALaCarteClose}>
                      <Text style={styles.aLaCarteSkipBtnText}>Cancel</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.footerStackedConfirmBtn} onPress={handleALaCarteConfirm}>
                      <Ionicons name="checkmark-circle" size={18} color="#FFFFFF" />
                      <Text style={styles.aLaCarteConfirmBtnText}>Confirm & Continue</Text>
                    </TouchableOpacity>
                  </View>
                </>
              ) : (
                <>
                  {/* Single Horizontal Row: Left Base Package (+Upgrades), Center TOTAL, Right Action Buttons */}
                  <View style={styles.aLaCarteFooterLeft}>
                    <Text style={styles.aLaCartePriceLabel}>
                      Base Package: <Text style={styles.aLaCartePriceVal}>${aLaCarteBasePkgPrice.toFixed(2)}</Text>
                    </Text>
                    {aLaCarteAddonsTotal > 0 && (
                      <Text style={[styles.aLaCartePriceLabel, { color: RED_BAY_COLORS.primary, marginTop: 2 }]}>
                        + Upgrades ({aLaCarteActiveAddons.length}):{' '}
                        <Text style={[styles.aLaCartePriceVal, { color: RED_BAY_COLORS.primary }]}>
                          +${aLaCarteAddonsTotal.toFixed(2)}
                        </Text>
                        {addonBreakdownText ? `  (${addonBreakdownText})` : ''}
                      </Text>
                    )}
                  </View>

                  <View style={styles.aLaCarteFooterDivider} />

                  <View style={styles.aLaCarteFooterTotalGroup}>
                    <Text style={styles.aLaCarteTotalLabel}>TOTAL:</Text>
                    <Text style={styles.aLaCarteTotalVal}>${aLaCarteGrandTotal.toFixed(2)}</Text>
                  </View>

                  <View style={styles.aLaCarteFooterBtns}>
                    <TouchableOpacity style={styles.aLaCarteSkipBtn} onPress={handleALaCarteClose}>
                      <Text style={styles.aLaCarteSkipBtnText}>Cancel</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.aLaCarteConfirmBtn} onPress={handleALaCarteConfirm}>
                      <Ionicons name="checkmark-circle" size={18} color="#FFFFFF" />
                      <Text style={styles.aLaCarteConfirmBtnText}>Confirm & Continue</Text>
                    </TouchableOpacity>
                  </View>
                </>
              )}
            </View>
          </Animated.View>
        </View>
      </Modal>

      {/* Main Content Area */}
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingHorizontal: horizontalPadding },
          isTallKiosk && styles.scrollContentTall,
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={[styles.portraitContainer, { maxWidth: contentMaxWidth, width: '100%' }]}>

          {/* ================= STEP 1: CATEGORY SELECTION ================= */}
          {viewStep === 'CATEGORIES' && (
            loadingCategories && categories.length === 0 ? (
              <View style={styles.centerContainer}>
                <ActivityIndicator size="large" color={RED_BAY_COLORS.primary} />
                <Text style={styles.loadingText}>Loading categories...</Text>
              </View>
            ) : categoryError && categories.length === 0 ? (
              <View style={styles.centerContainer}>
                <Ionicons name="alert-circle-outline" size={44} color="#EF4444" />
                <Text style={styles.errorText}>{categoryError}</Text>
                <TouchableOpacity style={styles.retryBtn} onPress={loadCategories} activeOpacity={0.8}>
                  <Text style={styles.retryBtnText}>Retry</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <View style={styles.categoriesGrid}>
                {categories.map((cat) => {
                  const meta = getCategoryVisualMeta(cat.title);
                  const categoryBullets = getCategoryBullets(cat.description);

                  return (
                    <TouchableOpacity
                      key={cat.serviceCategoryId || cat.id}
                      style={[
                        styles.categoryCard,
                        { width: categoryCardWidth },
                        use3ColCategories && styles.categoryCard3Col,
                        isTallKiosk && styles.categoryCardTall,
                        { borderColor: meta.cardBorderColor },
                      ]}
                      onPress={() => handleSelectCategory(cat)}
                      activeOpacity={0.9}
                    >
                      <View style={[
                        styles.cardImageBox,
                        { height: dynamicCategoryImgHeight },
                        isTallKiosk && styles.cardImageBoxTall,
                        isLandscapeShort && styles.cardImageBoxShort,
                      ]}>
                        <Image
                          source={cat.imageUrl ? { uri: resolveApiUrl(cat.imageUrl) } : meta.image}
                          style={styles.cardImage}
                          resizeMode="cover"
                        />
                      </View>

                      <View style={styles.cardBody}>
                        <View style={styles.cardTopInfoRow}>
                          <View style={[
                            styles.cardEmblemBox,
                            { backgroundColor: '#FFFFFF', borderColor: meta.cardBorderColor },
                          ]}>
                            {cat.iconUrl ? (
                              <Image
                                source={{ uri: resolveApiUrl(cat.iconUrl) }}
                                style={styles.cardEmblemImage}
                                resizeMode="contain"
                              />
                            ) : (
                              <Ionicons name={meta.iconName} size={22} color={meta.accentColor} />
                            )}
                          </View>
                          <View style={[styles.cardTitleCol, styles.cardTitleColCentered]}>
                            <Text style={styles.cardTitle} numberOfLines={1}>
                              {cat.title.toUpperCase()}
                            </Text>
                          </View>
                        </View>

                        {categoryBullets.length > 0 && (
                          <View style={styles.cardBulletList}>
                            {categoryBullets.map((bullet, idx) => (
                              <View key={idx} style={styles.cardBulletRow}>
                                <Ionicons name="checkmark-circle" size={17} color={meta.accentColor} />
                                <Text style={styles.cardBulletText} numberOfLines={1}>
                                  {bullet}
                                </Text>
                              </View>
                            ))}
                          </View>
                        )}

                        <View style={[styles.cardActionBtn, { backgroundColor: meta.btnColor }]}>
                          <Text style={styles.cardActionBtnText}>View Packages</Text>
                          <Ionicons name="chevron-forward" size={18} color="#FFFFFF" />
                        </View>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )
          )}

          {/* ================= STEP 2: PACKAGE SELECTION ================= */}
          {viewStep === 'PACKAGES' && (
            <View style={{ width: '100%' }}>
              {/* Category Switcher Banner */}
              <TouchableOpacity
                style={styles.categorySwitcherPill}
                onPress={() => setViewStep('CATEGORIES')}
                activeOpacity={0.8}
              >
                <View style={styles.switchCatLeft}>
                  <View style={[
                    styles.switchCatIconBox,
                    {
                      borderColor: selectedCategory?.title
                        ? getCategoryVisualMeta(selectedCategory.title).accentColor
                        : RED_BAY_COLORS.primary,
                      backgroundColor: '#FFFFFF',
                    },
                  ]}>
                    {selectedCategory?.iconUrl ? (
                      <Image
                        source={{ uri: resolveApiUrl(selectedCategory.iconUrl) }}
                        style={styles.switchCatImage}
                        resizeMode="contain"
                      />
                    ) : (
                      <Ionicons
                        name="car-sport"
                        size={20}
                        color={selectedCategory?.title
                          ? getCategoryVisualMeta(selectedCategory.title).accentColor
                          : RED_BAY_COLORS.primary}
                      />
                    )}
                  </View>
                  <View style={styles.switchCatTextCol}>
                    <Text style={styles.switchCatKicker}>CURRENT CATEGORY</Text>
                    <Text style={styles.switchCatTitle}>
                      {selectedCategory?.title || 'CAR WASH'}
                    </Text>
                  </View>
                </View>
                <View style={styles.changePill}>
                  <Ionicons name="swap-horizontal" size={15} color="#FFFFFF" />
                  <Text style={styles.changePillText}>Change Category</Text>
                </View>
              </TouchableOpacity>

              {/* À La Carte Mode vs Standard Package Mode */}
              {isALaCarteCategory ? (
                <View style={{ width: '100%' }}>
                  {/* Category Filter Tabs Bar */}
                  <View style={[styles.modalFilterBar, { borderRadius: 16, marginBottom: 16 }]}>
                    <View style={styles.modalTabsList}>
                      <TouchableOpacity
                        style={[
                          styles.modalTabPill,
                          activeAddonTab === 'ALL' && styles.modalTabPillActive,
                        ]}
                        onPress={() => setActiveAddonTab('ALL')}
                        activeOpacity={0.8}
                      >
                        <Text
                          style={[
                            styles.modalTabPillText,
                            activeAddonTab === 'ALL' && styles.modalTabPillTextActive,
                          ]}
                        >
                          All Services
                        </Text>
                        <View
                          style={[
                            styles.modalTabPillBadge,
                            activeAddonTab === 'ALL' && styles.modalTabPillBadgeActive,
                          ]}
                        >
                          <Text
                            style={[
                              styles.modalTabPillBadgeText,
                              activeAddonTab === 'ALL' && styles.modalTabPillBadgeTextActive,
                            ]}
                          >
                            {aLaCarteAvailableAddons.length}
                          </Text>
                        </View>
                        {pendingAddonIds.length > 0 && (
                          <View style={styles.modalTabSelectionIndicator}>
                            <Text style={styles.modalTabSelectionIndicatorText}>
                              {pendingAddonIds.length}
                            </Text>
                          </View>
                        )}
                      </TouchableOpacity>

                      {/* Dynamic Category Tabs */}
                      {availableCategories.map((cat) => {
                        const items = aLaCarteAvailableAddons.filter(
                          (a) => (a.category || '').toUpperCase() === cat.toUpperCase()
                        );
                        if (items.length === 0) return null;
                        const meta = getAddonCategoryMeta(cat);
                        const isSelected = activeAddonTab === cat;
                        const pendingCount = items.filter((a) => pendingAddonIds.includes(a.id)).length;

                        return (
                          <TouchableOpacity
                            key={cat}
                            style={[
                              styles.modalTabPill,
                              isSelected && styles.modalTabPillActive,
                            ]}
                            onPress={() => setActiveAddonTab(cat)}
                            activeOpacity={0.8}
                          >
                            <Ionicons
                              name={meta.icon}
                              size={14}
                              color={isSelected ? '#FFFFFF' : meta.color}
                            />
                            <Text
                              style={[
                                styles.modalTabPillText,
                                isSelected && styles.modalTabPillTextActive,
                              ]}
                            >
                              {meta.title.replace(/\s*Services\s*/i, '').trim()}
                            </Text>
                            <View
                              style={[
                                styles.modalTabPillBadge,
                                isSelected && styles.modalTabPillBadgeActive,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.modalTabPillBadgeText,
                                  isSelected && styles.modalTabPillBadgeTextActive,
                                ]}
                              >
                                {items.length}
                              </Text>
                            </View>
                            {pendingCount > 0 && (
                              <View style={styles.modalTabSelectionIndicator}>
                                <Text style={styles.modalTabSelectionIndicatorText}>
                                  {pendingCount}
                                </Text>
                              </View>
                            )}
                          </TouchableOpacity>
                        );
                      })}
                    </View>

                    {pendingAddonIds.length > 0 && (
                      <TouchableOpacity
                        style={styles.aLaCarteClearBtn}
                        onPress={() => setPendingAddonIds([])}
                        activeOpacity={0.7}
                      >
                        <Ionicons name="trash-outline" size={14} color="#EF4444" />
                        <Text style={styles.aLaCarteClearText}>Clear All</Text>
                      </TouchableOpacity>
                    )}
                  </View>

                  {/* Addons Grid */}
                  {aLaCarteAvailableAddons.length === 0 ? (
                    <View style={styles.aLaCarteEmptyState}>
                      <Ionicons name="sparkles-outline" size={48} color="#9CA3AF" />
                      <Text style={styles.aLaCarteEmptyTitle}>No Services Found</Text>
                      <Text style={styles.aLaCarteEmptySubtitle}>
                        Loading or no à la carte services available at this time.
                      </Text>
                    </View>
                  ) : (
                    <>
                      {availableCategories
                        .filter((cat) => activeAddonTab === 'ALL' || activeAddonTab.toUpperCase() === cat.toUpperCase())
                        .map((cat, idx) => {
                          const items = aLaCarteAvailableAddons.filter(
                            (a) => (a.category || '').toUpperCase() === cat.toUpperCase()
                          );
                          if (items.length === 0) return null;
                          const meta = getAddonCategoryMeta(cat);
                          const pendingCount = items.filter((a) => pendingAddonIds.includes(a.id)).length;

                          return (
                            <View key={cat} style={[styles.categorySectionWrapper, idx > 0 && { marginTop: 18 }]}>
                              <View style={styles.categorySectionHeader}>
                                <View style={styles.categoryHeaderLeft}>
                                  <View
                                    style={[
                                      styles.categorySectionIconBadge,
                                      { backgroundColor: meta.chipBg, borderColor: meta.chipBorder },
                                    ]}
                                  >
                                    <Ionicons name={meta.icon} size={16} color={meta.color} />
                                  </View>
                                  <View>
                                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                                      <Text style={styles.categorySectionTitle}>{meta.title}</Text>
                                      <View
                                        style={[
                                          styles.categoryCountBadge,
                                          { backgroundColor: meta.badgeBg, borderColor: meta.badgeBorder },
                                        ]}
                                      >
                                        <Text style={[styles.categoryCountBadgeText, { color: meta.color }]}>
                                          {items.length} options
                                        </Text>
                                      </View>
                                      {pendingCount > 0 && (
                                        <View style={styles.categorySelectedPill}>
                                          <Ionicons name="checkmark-circle" size={12} color="#FFFFFF" />
                                          <Text style={styles.categorySelectedPillText}>
                                            {pendingCount} selected
                                          </Text>
                                        </View>
                                      )}
                                    </View>
                                    <Text style={styles.categorySectionSubtitle}>{meta.subtitle}</Text>
                                  </View>
                                </View>
                              </View>

                              <View style={styles.aLaCarteAddonsGrid}>
                                {items.map(renderAddonCard)}
                              </View>
                            </View>
                          );
                        })}
                    </>
                  )}

                  {/* Sticky / Inline Summary & Continue Bar */}
                  <View style={[
                    styles.aLaCarteModalFooter,
                    { borderRadius: 20, marginTop: 24, marginBottom: 20 },
                    !footerIsStacked && styles.aLaCarteModalFooterWide,
                  ]}>
                    {footerIsStacked ? (
                      <>
                        <View style={styles.footerPriceBanner}>
                          <View style={styles.footerPriceDetails}>
                            <Text style={styles.footerBaseText}>
                              Selected Services: <Text style={styles.footerBaseAmount}>{pendingAddonIds.length} item(s)</Text>
                            </Text>
                            {aLaCarteAddonsTotal > 0 && (
                              <View style={{ marginTop: 2 }}>
                                {addonBreakdownText ? (
                                  <Text style={styles.footerBreakdownSub}>
                                    {addonBreakdownText}
                                  </Text>
                                ) : null}
                              </View>
                            )}
                          </View>
                          <View style={styles.footerTotalPill}>
                            <Text style={styles.footerTotalPillLabel}>TOTAL</Text>
                            <Text style={styles.footerTotalPillVal}>${aLaCarteAddonsTotal.toFixed(2)}</Text>
                          </View>
                        </View>

                        <View style={styles.footerStackedBtnRow}>
                          <TouchableOpacity
                            style={styles.footerStackedCancelBtn}
                            onPress={() => setViewStep('CATEGORIES')}
                          >
                            <Text style={styles.aLaCarteSkipBtnText}>Back to Categories</Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={[
                              styles.footerStackedConfirmBtn,
                              pendingAddonIds.length === 0 && { opacity: 0.6 },
                            ]}
                            onPress={handleDirectALaCarteContinue}
                          >
                            <Ionicons name="checkmark-circle" size={18} color="#FFFFFF" />
                            <Text style={styles.aLaCarteConfirmBtnText}>
                              {pendingAddonIds.length === 0 ? 'Select Services to Continue' : 'Continue to Payment'}
                            </Text>
                          </TouchableOpacity>
                        </View>
                      </>
                    ) : (
                      <>
                        <View style={styles.aLaCartePriceCol}>
                          <View style={styles.aLaCartePriceRow}>
                            <Text style={styles.aLaCartePriceLabel}>
                              Selected Services ({pendingAddonIds.length}):
                            </Text>
                            <Text style={styles.aLaCartePriceVal}>${aLaCarteAddonsTotal.toFixed(2)}</Text>
                          </View>
                          {pendingAddonIds.length > 0 && addonBreakdownText ? (
                            <Text style={styles.footerBreakdownSub}>
                              {addonBreakdownText}
                            </Text>
                          ) : null}
                          <View style={[styles.aLaCartePriceRow, styles.aLaCarteTotalRow]}>
                            <Text style={styles.aLaCarteTotalLabel}>TOTAL:</Text>
                            <Text style={styles.aLaCarteTotalVal}>${aLaCarteAddonsTotal.toFixed(2)}</Text>
                          </View>
                        </View>

                        <View style={styles.aLaCarteFooterBtns}>
                          <TouchableOpacity
                            style={styles.aLaCarteSkipBtn}
                            onPress={() => setViewStep('CATEGORIES')}
                          >
                            <Text style={styles.aLaCarteSkipBtnText}>Back to Categories</Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={[
                              styles.aLaCarteConfirmBtn,
                              pendingAddonIds.length === 0 && { opacity: 0.6 },
                            ]}
                            onPress={handleDirectALaCarteContinue}
                          >
                            <Ionicons name="checkmark-circle" size={18} color="#FFFFFF" />
                            <Text style={styles.aLaCarteConfirmBtnText}>
                              {pendingAddonIds.length === 0 ? 'Select Services to Continue' : 'Continue to Payment'}
                            </Text>
                          </TouchableOpacity>
                        </View>
                      </>
                    )}
                  </View>
                </View>
              ) : (
                <>
                  {loadingPackages && packages.length === 0 ? (
                    <View style={styles.centerContainer}>
                      <ActivityIndicator size="large" color={RED_BAY_COLORS.primary} />
                      <Text style={styles.loadingText}>Loading packages...</Text>
                    </View>
                  ) : packageError && packages.length === 0 ? (
                    <View style={styles.centerContainer}>
                      <Ionicons name="alert-circle-outline" size={44} color="#EF4444" />
                      <Text style={styles.errorText}>{packageError}</Text>
                      <TouchableOpacity
                        style={styles.retryBtn}
                        onPress={() => loadPackagesForCategory(selectedServiceCategoryId)}
                        activeOpacity={0.8}
                      >
                        <Text style={styles.retryBtnText}>Retry</Text>
                      </TouchableOpacity>
                    </View>
                  ) : packages.length === 0 ? (
                    <View style={styles.centerContainer}>
                      <Ionicons name="car-outline" size={48} color="#94A3B8" />
                      <Text style={styles.emptyTitle}>No Packages Configured</Text>
                      <TouchableOpacity
                        style={styles.retryBtn}
                        onPress={() => setViewStep('CATEGORIES')}
                        activeOpacity={0.8}
                      >
                        <Text style={styles.retryBtnText}>Choose Another Category</Text>
                      </TouchableOpacity>
                    </View>
                  ) : (
                    <View style={styles.packagesGrid}>
                      {packages.map((pkg) => {
                        const isSelected =
                          selectedPackage?.packageId === pkg.packageId ||
                          selectedPackage?.id === pkg.id;
                        const features = getPackageFeatures(pkg);
                        const pkgDisplayPrice = getPkgDisplayPrice(pkg);
                        const hasDealerDiscount =
                          isDealer && pkg.dealerPrice != null && pkg.dealerPrice < pkg.price;
                        const rawName = pkg.name || (pkg as any).packageName || '';
                        const isPopular = Boolean(
                          pkg.isPopular ||
                          (rawName && /most popular/i.test(rawName))
                        );
                        const cleanPkgName = rawName.replace(/\s*\(Most Popular\)\s*/i, '').trim();

                        return (
                          <TouchableOpacity
                            key={pkg.packageId || pkg.id}
                            style={[
                              styles.packageCard,
                              { width: packageCardWidth, minHeight: dynamicPackageMinHeight },
                              use3ColPackages && styles.packageCard3Col,
                              isTallKiosk && styles.packageCardTall,
                              isLandscapeShort && styles.packageCardShort,
                              isPopular && !isSelected && styles.packageCardPopular,
                              isSelected && styles.packageCardSelected,
                            ]}
                            onPress={() => handleSelectPackage(pkg)}
                            activeOpacity={0.88}
                            accessibilityRole="radio"
                            accessibilityState={{ selected: isSelected }}
                          >
                            {isSelected && <View style={styles.pkgSelectedStrip} />}

                            {/* 3D Corner Ribbon for Most Popular Package (matching exact reference design) */}
                            {isPopular && <KioskPopularRibbon />}

                            {/* Package Name & Price */}
                            <View style={[styles.pkgHeaderBlock, isPopular && { paddingRight: 64 }]}>
                              <Text
                                style={[styles.packageName, isSelected && styles.packageNameSelected]}
                                numberOfLines={2}
                              >
                                {cleanPkgName}
                              </Text>
                              <View style={styles.priceRow}>
                                <Text style={[styles.priceAmount, isSelected && styles.priceAmountSelected]}>
                                  ${pkgDisplayPrice.toFixed(2)}
                                </Text>
                                {vehicle?.name ? (
                                  <View style={[styles.dealerDiscountBadge, { backgroundColor: 'rgba(239,68,68,0.12)', borderColor: 'rgba(239,68,68,0.3)', borderWidth: 1 }]}>
                                    <Text style={[styles.dealerDiscountBadgeText, { color: RED_BAY_COLORS.primary }]}>
                                      {vehicle.name.toUpperCase()}
                                    </Text>
                                  </View>
                                ) : null}
                                {hasDealerDiscount && (
                                  <View style={styles.dealerDiscountBadge}>
                                    <Text style={styles.dealerDiscountBadgeText}>DEALER (20% OFF)</Text>
                                  </View>
                                )}
                              </View>
                            </View>

                            <View style={styles.pkgDivider} />

                            {/* Features list */}
                            <View style={styles.pkgFeatureList}>
                              {features.map((feat, fIdx) => (
                                <View key={fIdx} style={styles.pkgFeatureItem}>
                                  <Ionicons
                                    name="checkmark-circle"
                                    size={14}
                                    color={isSelected ? RED_BAY_COLORS.primary : '#10B981'}
                                    style={{ marginTop: 2 }}
                                  />
                                  <Text
                                    style={[styles.pkgFeatureText, isSelected && styles.pkgFeatureTextSelected]}
                                    numberOfLines={3}
                                  >
                                    {feat}
                                  </Text>
                                </View>
                              ))}
                            </View>

                            {/* CTA Button */}
                            <View style={[styles.pkgActionBtn, isSelected && styles.pkgActionBtnSelected]}>
                              <Text style={[styles.pkgActionBtnText, isSelected && styles.pkgActionBtnTextSelected]}>
                                Select
                              </Text>
                            </View>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  )}
                </>
              )}
            </View>
          )}

        </View>
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  promptHeader: {
    alignItems: 'center',
    paddingTop: 8,
    paddingBottom: 10,
    paddingHorizontal: 20,
    backgroundColor: 'transparent',
    width: '100%',
  },
  mainTitle: {
    fontSize: 27,
    fontWeight: '900',
    color: '#0F172A',
    letterSpacing: 0.2,
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 13.5,
    color: '#64748B',
    marginTop: 6,
    fontWeight: '500',
    textAlign: 'center',
    paddingHorizontal: 16,
    maxWidth: 520,
    lineHeight: 19,
  },
  titleUnderlineAccent: {
    width: 44,
    height: 4,
    backgroundColor: '#E60012',
    borderRadius: 2,
    marginTop: 10,
  },
  centerContainer: {
    padding: 30,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  loadingText: {
    fontSize: 14,
    color: '#64748B',
    fontWeight: '600',
  },
  errorText: {
    fontSize: 14,
    color: '#EF4444',
    fontWeight: '700',
    textAlign: 'center',
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#64748B',
  },
  retryBtn: {
    backgroundColor: RED_BAY_COLORS.primary,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 10,
  },
  retryBtnText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 13,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingVertical: 14,
    paddingHorizontal: 16,
    alignItems: 'center',
    flexGrow: 1,
  },
  scrollContentTall: {
    paddingVertical: 28,
    paddingHorizontal: 24,
  },
  portraitContainer: {
    width: '100%',
    alignItems: 'center',
  },

  /* ---- Categories Grid ---- */
  categoriesGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 16,
    rowGap: 18,
    width: '100%',
    alignSelf: 'center',
    paddingVertical: 10,
  },
  categoryCard: {
    width: '48%',
    maxWidth: 360,
    minWidth: 155,
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    borderWidth: 2,
    position: 'relative',
    overflow: 'hidden',
    ...makeShadow('#000000', { width: 0, height: 6 }, 0.08, 14, 2),
  },
  categoryCard3Col: {
    width: '31%',
    maxWidth: 320,
    minWidth: 150,
  },
  categoryCardTall: {
    borderRadius: 26,
  },
  cardImageBox: {
    width: '100%',
    height: 160,
    position: 'relative',
    backgroundColor: '#F1F5F9',
    overflow: 'hidden',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
  },
  cardImageBoxTall: {
    height: 195,
  },
  cardImageBoxShort: {
    height: 120,
  },
  cardImage: {
    width: '100%',
    height: '100%',
  },
  cardBody: {
    padding: 14,
    gap: 12,
    flex: 1,
    justifyContent: 'space-between',
  },
  cardTopInfoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 44,
  },
  cardEmblemBox: {
    width: 44,
    height: 44,
    borderRadius: 12,
    borderWidth: 1.5,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    padding: 3,
    ...makeShadow('#000000', { width: 0, height: 2 }, 0.05, 4, 1),
  },
  cardEmblemImage: {
    width: '100%',
    height: '100%',
    borderRadius: 10,
  },
  cardTitleCol: {
    flex: 1,
    justifyContent: 'center',
  },
  cardTitleColCentered: {
    justifyContent: 'center',
    alignSelf: 'center',
  },
  cardTitle: {
    fontSize: 18,
    fontWeight: '900',
    color: '#0F172A',
    letterSpacing: 0.5,
  },
  cardSubtitle: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
    lineHeight: 14.5,
    fontWeight: '500',
  },
  cardBulletList: {
    gap: 8,
    marginVertical: 4,
  },
  cardBulletRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cardBulletText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#1E293B',
    flex: 1,
  },
  cardActionBtn: {
    width: '100%',
    height: 46,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 6,
    ...makeShadow('#000000', { width: 0, height: 3 }, 0.18, 6, 2),
  },
  cardActionBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '900',
    letterSpacing: 0.4,
  },

  /* ---- Category Switcher ---- */
  categorySwitcherPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 12,
    marginBottom: 16,
    ...makeShadow('#000000', { width: 0, height: 4 }, 0.05, 10, 2),
  },
  switchCatLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  switchCatIconBox: {
    width: 44,
    height: 44,
    borderRadius: 13,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: RED_BAY_COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    padding: 3,
    ...makeShadow('#000000', { width: 0, height: 2 }, 0.05, 4, 1),
  },
  switchCatImage: {
    width: '100%',
    height: '100%',
    borderRadius: 10,
  },
  switchCatTextCol: {
    justifyContent: 'center',
    gap: 2,
  },
  switchCatKicker: {
    fontSize: 10,
    fontWeight: '800',
    color: '#64748B',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
  },
  switchCatTitle: {
    fontSize: 16,
    fontWeight: '900',
    color: '#0F172A',
    letterSpacing: 0.3,
  },
  changePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#0F172A',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 12,
    ...makeShadow('#0F172A', { width: 0, height: 2 }, 0.2, 4, 1),
  },
  changePillText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.3,
  },

  /* ---- Packages Grid ---- */
  packagesGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 14,
    columnGap: 12,
    width: '100%',
    paddingVertical: 4,
  },
  packageCard: {
    width: '48.5%',
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    padding: 16,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    position: 'relative',
    overflow: 'hidden',
    justifyContent: 'space-between',
    gap: 8,
    ...makeShadow('#000000', { width: 0, height: 6 }, 0.06, 14, 3),
  },
  packageCard3Col: {
    width: '31.8%',
  },
  packageCardTall: {
    padding: 22,
    borderRadius: 26,
    gap: 12,
  },
  packageCardShort: {
    padding: 12,
    borderRadius: 16,
    gap: 6,
  },
  packageCardPopular: {
    borderColor: '#EF4444',
    borderWidth: 2,
    ...makeShadow('#DC2626', { width: 0, height: 6 }, 0.18, 14, 3),
  },
  packageCardSelected: {
    borderColor: RED_BAY_COLORS.primary,
    backgroundColor: '#FFFDFD',
    borderWidth: 2.5,
    ...makeShadow(RED_BAY_COLORS.primary, { width: 0, height: 8 }, 0.22, 16, 5),
  },
  pkgSelectedStrip: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 4,
    backgroundColor: RED_BAY_COLORS.primary,
  },
  pkgHeaderBlock: {
    gap: 4,
  },
  packageName: {
    fontSize: 16,
    fontWeight: '900',
    color: '#0F172A',
    lineHeight: 20,
    letterSpacing: 0.2,
  },
  packageNameSelected: {
    color: RED_BAY_COLORS.primary,
  },
  priceRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
    marginTop: 2,
  },
  priceAmount: {
    fontSize: 20,
    fontWeight: '900',
    color: '#0F172A',
    letterSpacing: 0.3,
  },
  priceAmountSelected: {
    color: RED_BAY_COLORS.primary,
  },
  pkgDivider: {
    height: 1,
    backgroundColor: '#F1F5F9',
    marginVertical: 2,
  },
  pkgFeatureList: {
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 12,
    gap: 8,
    borderWidth: 1,
    borderColor: '#EDF2F7',
    marginVertical: 4,
  },
  pkgFeatureItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  pkgFeatureText: {
    fontSize: 12,
    color: '#334155',
    fontWeight: '600',
    flex: 1,
    lineHeight: 16,
  },
  pkgFeatureTextSelected: {
    color: '#0F172A',
    fontWeight: '700',
  },
  pkgActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 42,
    borderRadius: 12,
    backgroundColor: RED_BAY_COLORS.primary,
    marginTop: 6,
    ...makeShadow(RED_BAY_COLORS.primary, { width: 0, height: 3 }, 0.22, 6, 2),
  },
  pkgActionBtnSelected: {
    backgroundColor: '#0F172A',
    ...makeShadow('#0F172A', { width: 0, height: 3 }, 0.25, 6, 2),
  },
  pkgActionBtnText: {
    fontSize: 14,
    fontWeight: '900',
    color: '#FFFFFF',
    letterSpacing: 0.3,
  },
  pkgActionBtnTextSelected: {
    color: '#FFFFFF',
  },
  dealerDiscountBadge: {
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#86EFAC',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    marginLeft: 4,
  },
  dealerDiscountBadgeText: {
    fontSize: 9.5,
    fontWeight: '800',
    color: '#166534',
    letterSpacing: 0.2,
  },

  /* ---- Addon card shared styles ---- */
  addonTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  addonCheckAndCat: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  addonCheckbox: {
    width: 24,
    height: 24,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
  },
  addonCheckboxSelected: {
    backgroundColor: RED_BAY_COLORS.primary,
    borderColor: RED_BAY_COLORS.primary,
  },
  addonCatChip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
  },
  addonCatChipRecommended: {
    backgroundColor: '#FEF3C7',
    borderColor: '#FDE68A',
  },
  addonCatChipInterior: {
    backgroundColor: '#F5F3FF',
    borderColor: '#DDD6FE',
  },
  addonCatChipExterior: {
    backgroundColor: '#EFF6FF',
    borderColor: '#BFDBFE',
  },
  addonCatChipText: {
    fontSize: 9.5,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  addonCatChipTextRecommended: {
    color: '#D97706',
  },
  addonCatChipTextInterior: {
    color: '#7C3AED',
  },
  addonCatChipTextExterior: {
    color: '#2563EB',
  },
  addonPriceTag: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    flexDirection: 'row',
    alignItems: 'center',
  },
  addonPriceTagSelected: {
    backgroundColor: '#FEE2E2',
    borderColor: '#FECACA',
  },
  addonPriceTagText: {
    fontSize: 14,
    fontWeight: '900',
    color: '#0F172A',
  },
  dealerDiscountTag: {
    fontSize: 11,
    fontWeight: '800',
    color: '#16A34A',
    marginLeft: 4,
  },
  addonContent: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'flex-start',
  },
  addonIconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  addonIconBoxRecommended: {
    backgroundColor: '#FEF3C7',
  },
  addonIconBoxInterior: {
    backgroundColor: '#F5F3FF',
  },
  addonIconBoxExterior: {
    backgroundColor: '#EFF6FF',
  },
  addonIconBoxSelected: {
    backgroundColor: '#FEE2E2',
  },
  addonName: {
    fontSize: 14.5,
    fontWeight: '800',
    color: '#1E293B',
    lineHeight: 18,
  },
  addonNameSelected: {
    color: RED_BAY_COLORS.primary,
    fontWeight: '900',
  },
  addonDesc: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 3,
    lineHeight: 15,
  },

  /* ===== À LA CARTE BOTTOM SHEET STYLES ===== */
  aLaCarteOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
    alignItems: 'stretch',
    padding: 0,
    margin: 0,
  },
  aLaCarteBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(8, 8, 8, 0.72)',
  },
  aLaCarteModalContainer: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
    width: '100%',
    overflow: 'hidden',
    display: 'flex',
    flexDirection: 'column',
    ...makeShadow('#000000', { width: 0, height: -8 }, 0.25, 24, 16),
  },
  aLaCarteModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
  },
  aLaCarteBadgeIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#FECACA',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  aLaCarteHeaderTextCol: {
    flex: 1,
    marginHorizontal: 14,
    justifyContent: 'center',
  },
  aLaCarteModalTitle: {
    fontSize: 19,
    fontWeight: '900',
    color: '#0F172A',
    letterSpacing: 0.2,
  },
  aLaCarteModalSub: {
    fontSize: 13,
    color: '#64748B',
    marginTop: 2,
    lineHeight: 17,
    fontWeight: '500',
  },
  aLaCarteCloseBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },

  /* Category Filter Tabs Bar */
  modalFilterBar: {
    backgroundColor: '#F8FAFC',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    paddingHorizontal: 16,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  modalTabsList: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  modalTabPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 22,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
  },
  modalTabPillActive: {
    backgroundColor: '#0F172A',
    borderColor: '#0F172A',
  },
  modalTabPillText: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#475569',
  },
  modalTabPillTextActive: {
    color: '#FFFFFF',
  },
  modalTabPillBadge: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
  },
  modalTabPillBadgeActive: {
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
  },
  modalTabPillBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#64748B',
  },
  modalTabPillBadgeTextActive: {
    color: '#FFFFFF',
  },
  modalTabSelectionIndicator: {
    backgroundColor: RED_BAY_COLORS.primary,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 10,
    marginLeft: 1,
  },
  modalTabSelectionIndicatorText: {
    color: '#FFFFFF',
    fontSize: 9.5,
    fontWeight: '900',
  },

  aLaCarteScrollBody: {
    flexGrow: 0,
    flexShrink: 1,
    width: '100%',
  },
  aLaCarteScrollContent: {
    padding: 16,
    paddingBottom: 24,
    flexGrow: 1,
  },
  aLaCarteClearBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  aLaCarteClearText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#DC2626',
  },

  /* Section Headers inside Modal */
  categorySectionWrapper: {
    marginBottom: 6,
  },
  categorySectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    paddingHorizontal: 14,
    marginBottom: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
  },
  categoryHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  categorySectionIconBadge: {
    width: 32,
    height: 32,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  categorySectionIconBadgeRecommended: {
    backgroundColor: '#FEF3C7',
    borderColor: '#FDE68A',
  },
  categorySectionIconBadgeInterior: {
    backgroundColor: '#F5F3FF',
    borderColor: '#DDD6FE',
  },
  categorySectionIconBadgeExterior: {
    backgroundColor: '#EFF6FF',
    borderColor: '#BFDBFE',
  },
  categorySectionTitle: {
    fontSize: 16,
    fontWeight: '900',
    color: '#0F172A',
    letterSpacing: 0.2,
  },
  categorySectionSubtitle: {
    fontSize: 12.5,
    color: '#64748B',
    marginTop: 2,
    fontWeight: '500',
  },
  categoryCountBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
  },
  categoryCountBadgeRecommended: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
  },
  categoryCountBadgeInterior: {
    backgroundColor: '#FAF5FF',
    borderColor: '#E9D5FF',
  },
  categoryCountBadgeExterior: {
    backgroundColor: '#F0F9FF',
    borderColor: '#BAE6FD',
  },
  categoryCountBadgeText: {
    fontSize: 10,
    fontWeight: '700',
  },
  categorySelectedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: '#10B981',
  },
  categorySelectedPillText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#FFFFFF',
  },

  aLaCarteAddonsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-start',
    gap: 12,
  },
  aLaCarteAddonCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    padding: 12,
    justifyContent: 'space-between',
    minHeight: 100,
    ...makeShadow('#000000', { width: 0, height: 2 }, 0.04, 6, 1),
  },
  aLaCarteAddonCardSelected: {
    borderColor: RED_BAY_COLORS.primary,
    backgroundColor: '#FFF7F7',
    ...makeShadow(RED_BAY_COLORS.primary, { width: 0, height: 3 }, 0.12, 8, 2),
  },
  aLaCarteEmptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 40,
    gap: 10,
  },
  aLaCarteEmptyTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
  },
  aLaCarteEmptySubtitle: {
    fontSize: 13,
    color: '#64748B',
    textAlign: 'center',
  },
  aLaCarteEmptyCategoryState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 36,
    gap: 8,
  },
  aLaCarteEmptyCategoryTitle: {
    fontSize: 14.5,
    fontWeight: '800',
    color: '#0F172A',
  },
  aLaCarteEmptyCategorySub: {
    fontSize: 12,
    color: '#64748B',
    textAlign: 'center',
  },

  /* Footer styles */
  aLaCarteModalFooter: {
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 16,
    width: '100%',
    flexShrink: 0,
  },
  aLaCarteModalFooterWide: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 16,
    paddingVertical: 14,
  },

  /* Stacked (Narrow/Mobile/Portrait Kiosk) Footer */
  footerPriceBanner: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 10,
  },
  footerPriceDetails: {
    justifyContent: 'center',
    gap: 2,
  },
  footerBaseText: {
    fontSize: 12.5,
    color: '#64748B',
    fontWeight: '600',
  },
  footerBaseAmount: {
    color: '#0F172A',
    fontWeight: '800',
  },
  footerUpgradesText: {
    fontSize: 12,
    color: RED_BAY_COLORS.primary,
    fontWeight: '700',
  },
  footerUpgradesAmount: {
    fontWeight: '800',
  },
  footerBreakdownSub: {
    fontSize: 10.5,
    color: '#64748B',
    fontWeight: '600',
    marginTop: 1,
  },
  footerTotalPill: {
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  footerTotalPillLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: '#64748B',
    letterSpacing: 0.5,
  },
  footerTotalPillVal: {
    fontSize: 24,
    fontWeight: '900',
    color: RED_BAY_COLORS.primary,
    letterSpacing: 0.3,
  },
  footerStackedBtnRow: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
    width: '100%',
  },
  footerStackedCancelBtn: {
    flex: 1,
    paddingVertical: 15,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerStackedConfirmBtn: {
    flex: 2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: RED_BAY_COLORS.primary,
    paddingVertical: 15,
    borderRadius: 14,
    ...makeShadow(RED_BAY_COLORS.primary, { width: 0, height: 4 }, 0.3, 8, 3),
  },

  /* Wide (Single Horizontal Row) Footer */
  aLaCarteFooterLeft: {
    flex: 1,
    justifyContent: 'center',
    minWidth: 0,
  },
  aLaCarteFooterDivider: {
    width: 1,
    height: 34,
    backgroundColor: '#E2E8F0',
    marginHorizontal: 8,
  },
  aLaCarteFooterTotalGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginRight: 8,
  },
  aLaCartePriceCol: {
    gap: 3,
    flex: 1,
  },
  aLaCartePriceRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  aLaCarteTotalRow: {
    marginTop: 4,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  aLaCartePriceLabel: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '600',
  },
  aLaCartePriceVal: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0F172A',
  },
  aLaCarteTotalLabel: {
    fontSize: 14,
    fontWeight: '900',
    color: '#0F172A',
  },
  aLaCarteTotalVal: {
    fontSize: 24,
    fontWeight: '900',
    color: RED_BAY_COLORS.primary,
  },
  aLaCarteFooterBtns: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
  },
  aLaCarteSkipBtn: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
  },
  aLaCarteSkipBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#475569',
  },
  aLaCarteConfirmBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: RED_BAY_COLORS.primary,
    paddingHorizontal: 20,
    paddingVertical: 13,
    borderRadius: 12,
    ...makeShadow(RED_BAY_COLORS.primary, { width: 0, height: 4 }, 0.3, 8, 3),
  },
  aLaCarteConfirmBtnText: {
    fontSize: 14,
    fontWeight: '900',
    color: '#FFFFFF',
    letterSpacing: 0.3,
  },
});
