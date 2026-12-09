import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Image,
  ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Path, Defs, LinearGradient, Stop } from 'react-native-svg';
import { useKioskLanguageStore } from '../store/kioskLanguageStore';
import { KIOSK_TRANSLATIONS } from '../data/kioskTranslations';
import { RED_BAY_COLORS } from '../../../theme/colors';
import { useKioskTheme } from '../../../theme/kioskThemes';
import { makeShadow } from '../../../theme/shadows';
import { RedBayAlertModal } from '../../../components/common/RedBayAlertModal';
import { KioskBackground } from '../components/KioskBackground';
import { useKioskResponsive } from '../utils/useKioskResponsive';
import {
  fetchAccountTypes,
  getCachedAccountTypes,
  AccountTypeOption,
  FALLBACK_ACCOUNT_TYPES,
} from '../../../services/accountTypeApi';
import { resolveApiUrl } from '../../../services/apiConfig';
import {
  CompanySettings,
  getCachedCompanySettings,
  fetchCompanySettings,
  subscribeCompanySettings,
} from '../../../services/companySettingsApi';
import { KioskTopHeader } from '../components/KioskTopHeader';
import { fetchVehicleTypes } from '../../../services/vehicleApi';
import { fetchServiceCategories } from '../../../services/categoryApi';
import { fetchPaymodes } from '../../../services/carwashOrderApi';
import { preloadKioskImageUrls, getCachedImageUri } from '../../../services/kioskImageCache';

// Fallback high-resolution local card images extracted from the exact kiosk reference UI
const defaultCustomerImage = require('../../../../assets/images/kiosk_customer_card.png');
const defaultDealerImage = require('../../../../assets/images/kiosk_dealer_card.png');

interface Page1UserTypeScreenProps {
  onSelectCustomer: () => void;
  onSelectDealer: () => void;
  onExitToPos?: () => void;
}

// Exact vibrant RedBay racing red matching reference design (#E90617)
const RACING_RED = '#E90617';

export const Page1UserTypeScreen: React.FC<Page1UserTypeScreenProps> = ({
  onSelectCustomer,
  onSelectDealer,
  onExitToPos,
}) => {
  const {
    width,
    isCompact,
    isVeryNarrow,
    isTallKiosk,
    isLandscapeShort,
    contentMaxWidth,
    horizontalPadding,
    clamp,
  } = useKioskResponsive();

  const { language } = useKioskLanguageStore();
  const kioskTheme = useKioskTheme();
  const t = KIOSK_TRANSLATIONS[language] || KIOSK_TRANSLATIONS.EN;
  const [showHelpModal, setShowHelpModal] = useState(false);
  const [accountTypes, setAccountTypes] = useState<AccountTypeOption[]>(() => {
    return getCachedAccountTypes() || [];
  });
  const [isInitialLoading, setIsInitialLoading] = useState<boolean>(() => !getCachedAccountTypes());
  const [, setCompanySettings] = useState<CompanySettings | null>(() => getCachedCompanySettings());

  const [customerImgError, setCustomerImgError] = useState(false);
  const [dealerImgError, setDealerImgError] = useState(false);

  useEffect(() => {
    const unsub = subscribeCompanySettings((s) => { if (s) setCompanySettings(s); });
    fetchCompanySettings().then(setCompanySettings).catch(() => { });
    // Pre-warm Kiosk data & images in the background while user is on welcome screen
    fetchVehicleTypes()
      .then((vehicles) => preloadKioskImageUrls(vehicles.map((v) => v.imageUrl)))
      .catch(() => {});
    fetchServiceCategories()
      .then((cats) =>
        preloadKioskImageUrls(
          cats.flatMap((c) => [
            c.imageUrl ? resolveApiUrl(c.imageUrl) : null,
            c.iconUrl ? resolveApiUrl(c.iconUrl) : null,
          ])
        )
      )
      .catch(() => {});
    fetchPaymodes()
      .then((pms) =>
        preloadKioskImageUrls(pms.map((p) => (p.paymodeImage ? resolveApiUrl(p.paymodeImage) : null)))
      )
      .catch(() => {});
    return unsub;
  }, []);

  useEffect(() => {
    let isMounted = true;
    fetchAccountTypes()
      .then((types) => {
        if (isMounted && types && types.length > 0) {
          setAccountTypes(types);
          preloadKioskImageUrls(types.map((t) => (t.imageUrl ? resolveApiUrl(t.imageUrl) : null))).catch(() => {});
        }
      })
      .catch((err) => {
        console.warn('[Page1UserTypeScreen] fetchAccountTypes error:', err);
        if (isMounted) {
          setAccountTypes((prev) => (prev.length > 0 ? prev : FALLBACK_ACCOUNT_TYPES));
        }
      })
      .finally(() => {
        if (isMounted) {
          setIsInitialLoading(false);
        }
      });

    return () => {
      isMounted = false;
    };
  }, []);

  // Separate Customer and Dealer options
  const customerOption = accountTypes.find((a) => a.code === 'CUSTOMER') || FALLBACK_ACCOUNT_TYPES[0];
  const dealerOption = accountTypes.find((a) => a.code === 'DEALER') || FALLBACK_ACCOUNT_TYPES[1];
  const extraAccountTypes = accountTypes.filter((a) => a.code !== 'CUSTOMER' && a.code !== 'DEALER');

  const customerTitle = t.customerTitle || customerOption.name || 'CUSTOMER';
  const customerDesc = (customerOption.description &&
    customerOption.description !== 'Standard customer wash & detailing packages' &&
    customerOption.description !== '-')
    ? customerOption.description
    : (t.customerDesc || 'Standard Walk In Wash Packages');

  const dealerTitle = t.dealerTitle || dealerOption.name || 'DEALER';
  const dealerDesc = (dealerOption.description &&
    dealerOption.description !== 'Commercial corporate dealer account billing' &&
    dealerOption.description !== '-')
    ? dealerOption.description
    : (t.dealerDesc || 'Commercial Dealer Packages');

  // Customer Card image source
  const customerImgSource = (customerOption.imageUrl && !customerImgError)
    ? { uri: getCachedImageUri(resolveApiUrl(customerOption.imageUrl)) || resolveApiUrl(customerOption.imageUrl) }
    : defaultCustomerImage;

  // Dealer Card image source
  const dealerImgSource = (dealerOption.imageUrl && !dealerImgError)
    ? { uri: getCachedImageUri(resolveApiUrl(dealerOption.imageUrl)) || resolveApiUrl(dealerOption.imageUrl) }
    : defaultDealerImage;

  // Responsive max width so it has generous equal spacing on left & right and never touches screen edges
  const maxCardContainerWidth = clamp(contentMaxWidth, 360, isTallKiosk ? 820 : 700);

  return (
    <View style={styles.container}>
      {/* Background Canvas with Top Red Swoosh & Bottom Racing Waves */}
      <KioskBackground />

      {/* Top Header: Full-Width Kiosk Header Image + Separate Full-Width Red Bar */}
      <KioskTopHeader
        onExitToPos={onExitToPos}
        showExitPos={Boolean(onExitToPos)}
      />

      {/* Main Content Area */}
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingHorizontal: horizontalPadding },
          isTallKiosk && styles.scrollContentTall,
          isLandscapeShort && styles.scrollContentShort,
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={[
          styles.contentWrapper,
          { maxWidth: maxCardContainerWidth, width: '100%' },
          isTallKiosk && styles.contentWrapperTall,
          isLandscapeShort && styles.contentWrapperShort,
        ]}>
          {/* Header Title Section */}
          <View style={[styles.heroSection, isTallKiosk && styles.heroSectionTall, isLandscapeShort && styles.heroSectionShort]}>
            <View style={[styles.taglineBadge, { backgroundColor: kioskTheme.primaryLight }, isTallKiosk && styles.taglineBadgeTall]}>
              <Text style={[styles.taglineText, { color: kioskTheme.primary }, isTallKiosk && styles.taglineTextTall]}>
                {t.driveInShineOut}
              </Text>
            </View>

            <Text style={[
              styles.heroTitle,
              isTallKiosk && styles.heroTitleTall,
              isCompact && styles.heroTitleCompact,
              isLandscapeShort && styles.heroTitleShort,
            ]}>
              {t.selectAccountPrompt}
            </Text>
          </View>

          {/* Loading Indicator */}
          {accountTypes.length === 0 && isInitialLoading ? (
            <View style={styles.loadingContainer}>
              <ActivityIndicator size="large" color={kioskTheme.primary} />
            </View>
          ) : (
            <View style={styles.cardsStack}>
              {/* 1. CUSTOMER CARD (Large Horizontal Rectangular Card) */}
              <TouchableOpacity
                style={[
                  styles.customerCard,
                  { borderColor: kioskTheme.primary },
                  isTallKiosk && styles.customerCardTall,
                  isLandscapeShort && styles.customerCardShort,
                  isCompact && styles.customerCardVeryNarrow,
                ]}
                onPress={onSelectCustomer}
                activeOpacity={0.92}
                accessibilityRole="button"
                accessibilityLabel="Select Customer Account"
              >
                {/* Decorative Bottom-Right Racing Wave Accent */}
                <View style={styles.cornerAccent} pointerEvents="none">
                  <Svg width={110} height={75} viewBox="0 0 110 75">
                    <Defs>
                      <LinearGradient id="customerCornerGrad" x1="0%" y1="100%" x2="100%" y2="0%">
                        <Stop offset="0%" stopColor={kioskTheme.gradStart} />
                        <Stop offset="100%" stopColor={kioskTheme.primary} />
                      </LinearGradient>
                    </Defs>
                    {/* Red swoosh wave */}
                    <Path
                      d="M 15,75 Q 68,74 88,38 Q 98,16 110,0 L 110,75 Z"
                      fill="url(#customerCornerGrad)"
                    />
                    {/* White racing accent curve */}
                    <Path
                      d="M 32,75 Q 74,72 91,42 Q 100,22 110,8"
                      stroke="#FFFFFF"
                      strokeWidth={3}
                      fill="none"
                    />
                  </Svg>
                </View>

                {/* Left: Customer Car Image */}
                <View style={[
                  styles.customerImageBox,
                  isTallKiosk && styles.customerImageBoxTall,
                  isLandscapeShort && styles.customerImageBoxShort,
                  isCompact && styles.customerImageBoxVeryNarrow,
                ]}>
                  <Image
                    source={customerImgSource}
                    style={styles.fullImage}
                    resizeMode="cover"
                    onError={() => setCustomerImgError(true)}
                  />
                </View>

                {/* Right: Customer Title, Description and START button */}
                <View style={[
                  styles.customerInfoBlock,
                  isTallKiosk && styles.customerInfoBlockTall,
                  isLandscapeShort && styles.customerInfoBlockShort,
                  isCompact && styles.customerInfoBlockCompact,
                ]}>
                  <Text style={[
                    styles.customerTitleText,
                    isTallKiosk && styles.customerTitleTextTall,
                    isLandscapeShort && styles.customerTitleTextShort,
                    isCompact && styles.customerTextCentered,
                  ]}>
                    {customerTitle}
                  </Text>

                  <Text style={[
                    styles.customerDescText,
                    isTallKiosk && styles.customerDescTextTall,
                    isLandscapeShort && styles.customerDescTextShort,
                    isCompact && styles.customerTextCentered,
                  ]}>
                    {customerDesc}
                  </Text>

                  <TouchableOpacity
                    style={[
                      styles.customerStartBtn,
                      { backgroundColor: kioskTheme.primary },
                      isTallKiosk && styles.customerStartBtnTall,
                      isLandscapeShort && styles.customerStartBtnShort,
                    ]}
                    onPress={onSelectCustomer}
                    activeOpacity={0.88}
                  >
                    <Text style={[
                      styles.startBtnText,
                      isTallKiosk && styles.startBtnTextTall,
                      isLandscapeShort && styles.startBtnTextShort,
                    ]}>
                      START
                    </Text>
                    <Ionicons
                      name="arrow-forward"
                      size={isTallKiosk ? 22 : (isLandscapeShort ? 15 : 18)}
                      color="#FFFFFF"
                      style={styles.btnArrow}
                    />
                  </TouchableOpacity>
                </View>
              </TouchableOpacity>

              {/* 2. DEALER CARD (Smaller Square-Style Card, Centered Horizontally Below) */}
              <TouchableOpacity
                style={[
                  styles.dealerCard,
                  isTallKiosk && styles.dealerCardTall,
                  isLandscapeShort && styles.dealerCardShort,
                ]}
                onPress={onSelectDealer}
                activeOpacity={0.92}
                accessibilityRole="button"
                accessibilityLabel="Select Dealer Account"
              >
                {/* Top: Dealer Image */}
                <View style={[
                  styles.dealerImageBox,
                  isTallKiosk && styles.dealerImageBoxTall,
                  isLandscapeShort && styles.dealerImageBoxShort,
                ]}>
                  <Image
                    source={dealerImgSource}
                    style={styles.fullImage}
                    resizeMode="cover"
                    onError={() => setDealerImgError(true)}
                  />
                </View>

                {/* Below Image: Title and Description */}
                <Text style={[
                  styles.dealerTitleText,
                  isTallKiosk && styles.dealerTitleTextTall,
                  isLandscapeShort && styles.dealerTitleTextShort,
                ]}>
                  {dealerTitle}
                </Text>

                <Text style={[
                  styles.dealerDescText,
                  isTallKiosk && styles.dealerDescTextTall,
                  isLandscapeShort && styles.dealerDescTextShort,
                ]}>
                  {dealerDesc}
                </Text>

                {/* Bottom: Dark Navy START Button */}
                <TouchableOpacity
                  style={[
                    styles.dealerStartBtn,
                    isTallKiosk && styles.dealerStartBtnTall,
                    isLandscapeShort && styles.dealerStartBtnShort,
                  ]}
                  onPress={onSelectDealer}
                  activeOpacity={0.88}
                >
                  <Text style={[
                    styles.startBtnText,
                    isTallKiosk && styles.startBtnTextTall,
                    isLandscapeShort && styles.startBtnTextShort,
                  ]}>
                    START
                  </Text>
                  <Ionicons
                    name="arrow-forward"
                    size={isTallKiosk ? 20 : (isLandscapeShort ? 14 : 17)}
                    color="#FFFFFF"
                    style={styles.btnArrow}
                  />
                </TouchableOpacity>
              </TouchableOpacity>

              {/* Any additional account types if configured in database */}
              {extraAccountTypes.map((item) => (
                <TouchableOpacity
                  key={String(item.id || item.accountTypeId || item.code)}
                  style={[styles.dealerCard, { marginTop: 16 }]}
                  onPress={() => onSelectCustomer()}
                  activeOpacity={0.92}
                >
                  <Text style={styles.dealerTitleText}>{item.name}</Text>
                  {item.description ? (
                    <Text style={styles.dealerDescText}>{item.description}</Text>
                  ) : null}
                  <TouchableOpacity
                    style={styles.customerStartBtn}
                    onPress={() => onSelectCustomer()}
                  >
                    <Text style={styles.startBtnText}>START</Text>
                    <Ionicons name="arrow-forward" size={17} color="#FFFFFF" style={styles.btnArrow} />
                  </TouchableOpacity>
                </TouchableOpacity>
              ))}
            </View>
          )}
        </View>
      </ScrollView>

      {/* Red Bay Branded Alert Modal */}
      <RedBayAlertModal
        visible={showHelpModal}
        title="Staff Alerted"
        message="Assistance requested! A staff member has been notified on the POS screen and is on their way."
        type="alert"
        buttonText="OK, Understood"
        onClose={() => setShowHelpModal(false)}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: 'transparent',
    width: '100%',
    height: '100%',
  },
  scrollView: {
    flex: 1,
    width: '100%',
  },
  scrollContent: {
    paddingTop: 14,
    paddingBottom: 36,
    alignItems: 'center',
    justifyContent: 'flex-start',
    flexGrow: 1,
  },
  scrollContentTall: {
    paddingTop: 24,
    paddingBottom: 50,
  },
  scrollContentShort: {
    paddingTop: 8,
    paddingBottom: 20,
  },
  contentWrapper: {
    width: '100%',
    alignItems: 'center',
    alignSelf: 'center',
  },
  contentWrapperTall: {
    paddingTop: 10,
  },
  contentWrapperShort: {},

  /* HERO HEADER SECTION */
  heroSection: {
    alignItems: 'center',
    marginTop: 4,
    marginBottom: 20,
    width: '100%',
  },
  heroSectionTall: {
    marginTop: 10,
    marginBottom: 28,
  },
  heroSectionShort: {
    marginTop: 2,
    marginBottom: 10,
  },
  taglineBadge: {
    backgroundColor: '#FEF2F2',
    paddingHorizontal: 16,
    paddingVertical: 5,
    borderRadius: 20,
    borderWidth: 1.2,
    borderColor: '#FFCDD2',
    marginBottom: 10,
    alignSelf: 'center',
  },
  taglineBadgeTall: {
    paddingHorizontal: 22,
    paddingVertical: 7,
    borderRadius: 24,
    marginBottom: 14,
  },
  taglineText: {
    fontSize: 12,
    fontWeight: '900',
    color: RACING_RED,
    letterSpacing: 2.2,
  },
  taglineTextTall: {
    fontSize: 14.5,
    letterSpacing: 2.5,
  },
  heroTitle: {
    fontSize: 24,
    fontWeight: '900',
    color: '#0F172A',
    textAlign: 'center',
    letterSpacing: 0.2,
    lineHeight: 32,
    maxWidth: 520,
  },
  heroTitleTall: {
    fontSize: 32,
    lineHeight: 42,
    maxWidth: 640,
    letterSpacing: 0.3,
  },
  heroTitleCompact: {
    fontSize: 20,
    lineHeight: 28,
  },
  heroTitleShort: {
    fontSize: 18,
    lineHeight: 24,
  },

  loadingContainer: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 60,
  },

  /* CARDS VERTICAL STACK */
  cardsStack: {
    width: '100%',
    alignItems: 'center',
  },

  /* 1. CUSTOMER CARD: LARGE HORIZONTAL RECTANGULAR CARD */
  customerCard: {
    width: '100%',
    minHeight: 230,
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    borderWidth: 2.5,
    borderColor: RACING_RED,
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 30,
    paddingHorizontal: 26,
    position: 'relative',
    overflow: 'hidden',
    ...makeShadow('#000000', { width: 0, height: 6 }, 0.08, 16, 4),
  },
  customerCardTall: {
    minHeight: 290,
    borderRadius: 28,
    borderWidth: 3,
    paddingVertical: 40,
    paddingHorizontal: 34,
    ...makeShadow('#000000', { width: 0, height: 8 }, 0.10, 20, 5),
  },
  customerCardShort: {
    minHeight: 0,
    borderRadius: 18,
    borderWidth: 2,
    padding: 12,
  },
  customerCardVeryNarrow: {
    flexDirection: 'column',
    alignItems: 'center',
    textAlign: 'center',
    padding: 16,
  },

  /* Decorative Bottom-Right Wave */
  cornerAccent: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    zIndex: 1,
  },

  customerImageBox: {
    width: 164,
    height: 164,
    borderRadius: 22,
    overflow: 'hidden',
    backgroundColor: '#FEF2F2',
    ...makeShadow('#000000', { width: 0, height: 3 }, 0.12, 6, 2),
  },
  customerImageBoxTall: {
    width: 205,
    height: 205,
    borderRadius: 26,
  },
  customerImageBoxShort: {
    width: 100,
    height: 100,
    borderRadius: 16,
  },
  customerImageBoxVeryNarrow: {
    width: 130,
    height: 130,
    marginBottom: 14,
  },
  fullImage: {
    width: '100%',
    height: '100%',
  },

  customerInfoBlock: {
    flex: 1,
    marginLeft: 24,
    justifyContent: 'center',
    zIndex: 2,
  },
  customerInfoBlockTall: {
    marginLeft: 32,
  },
  customerInfoBlockCompact: {
    marginLeft: 0,
    alignItems: 'center',
    width: '100%',
  },
  customerTextCentered: {
    textAlign: 'center',
  },
  customerInfoBlockShort: {
    marginLeft: 14,
  },
  customerTitleText: {
    fontSize: 30,
    fontWeight: '900',
    color: '#0F172A',
    letterSpacing: 0.6,
  },
  customerTitleTextTall: {
    fontSize: 38,
    letterSpacing: 0.8,
  },
  customerTitleTextShort: {
    fontSize: 20,
  },
  customerDescText: {
    fontSize: 16,
    color: '#64748B',
    fontWeight: '600',
    marginTop: 6,
    marginBottom: 18,
    lineHeight: 22,
    maxWidth: 360,
  },
  customerDescTextTall: {
    fontSize: 19,
    lineHeight: 26,
    marginTop: 8,
    marginBottom: 22,
    maxWidth: 440,
  },
  customerDescTextShort: {
    fontSize: 12.5,
    lineHeight: 16,
    marginTop: 3,
    marginBottom: 10,
  },

  customerStartBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: RACING_RED,
    paddingVertical: 13,
    paddingHorizontal: 34,
    borderRadius: 28,
    alignSelf: 'flex-start',
    ...makeShadow(RACING_RED, { width: 0, height: 4 }, 0.40, 10, 3),
  },
  customerStartBtnTall: {
    paddingVertical: 16,
    paddingHorizontal: 42,
    borderRadius: 32,
  },
  customerStartBtnShort: {
    paddingVertical: 8,
    paddingHorizontal: 20,
    borderRadius: 20,
  },

  startBtnText: {
    color: '#FFFFFF',
    fontSize: 17.5,
    fontWeight: '900',
    letterSpacing: 0.8,
  },
  startBtnTextTall: {
    fontSize: 22,
    letterSpacing: 1,
  },
  startBtnTextShort: {
    fontSize: 13,
  },
  btnArrow: {
    marginLeft: 8,
  },

  /* 2. DEALER CARD: SMALLER SQUARE-STYLE CARD CENTERED BELOW */
  dealerCard: {
    marginTop: 26,
    width: 350,
    maxWidth: '88%',
    minHeight: 330,
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    borderWidth: 2.5,
    borderColor: '#0F172A',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 28,
    paddingHorizontal: 24,
    alignSelf: 'center',
    ...makeShadow('#000000', { width: 0, height: 6 }, 0.08, 16, 4),
  },
  dealerCardTall: {
    marginTop: 34,
    width: 440,
    minHeight: 410,
    borderRadius: 28,
    borderWidth: 3,
    paddingVertical: 36,
    paddingHorizontal: 32,
    ...makeShadow('#000000', { width: 0, height: 8 }, 0.10, 20, 5),
  },
  dealerCardShort: {
    marginTop: 14,
    width: 240,
    minHeight: 0,
    borderRadius: 18,
    borderWidth: 2,
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  dealerImageBox: {
    width: 148,
    height: 148,
    borderRadius: 20,
    overflow: 'hidden',
    backgroundColor: '#F1F5F9',
    ...makeShadow('#000000', { width: 0, height: 3 }, 0.10, 6, 2),
  },
  dealerImageBoxTall: {
    width: 184,
    height: 184,
    borderRadius: 24,
  },
  dealerImageBoxShort: {
    width: 90,
    height: 90,
    borderRadius: 14,
  },
  dealerTitleText: {
    fontSize: 25,
    fontWeight: '900',
    color: '#0F172A',
    letterSpacing: 0.6,
    marginTop: 16,
    textAlign: 'center',
  },
  dealerTitleTextTall: {
    fontSize: 32,
    letterSpacing: 0.8,
    marginTop: 22,
  },
  dealerTitleTextShort: {
    fontSize: 17,
    marginTop: 8,
  },
  dealerDescText: {
    fontSize: 15,
    color: '#64748B',
    fontWeight: '600',
    marginTop: 6,
    marginBottom: 20,
    textAlign: 'center',
    lineHeight: 20,
  },
  dealerDescTextTall: {
    fontSize: 17.5,
    marginTop: 10,
    marginBottom: 26,
    lineHeight: 24,
  },
  dealerDescTextShort: {
    fontSize: 11.5,
    marginTop: 3,
    marginBottom: 10,
    lineHeight: 15,
  },
  dealerStartBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0F172A',
    paddingVertical: 13,
    paddingHorizontal: 36,
    borderRadius: 28,
    minWidth: 170,
    ...makeShadow('#000000', { width: 0, height: 4 }, 0.25, 8, 2),
  },
  dealerStartBtnTall: {
    paddingVertical: 16,
    paddingHorizontal: 44,
    borderRadius: 32,
    minWidth: 210,
  },
  dealerStartBtnShort: {
    paddingVertical: 7,
    paddingHorizontal: 20,
    borderRadius: 20,
    minWidth: 120,
  },
});
