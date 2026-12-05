import React, { useState, useEffect } from 'react';
import { View, Text, Image, TouchableOpacity, StyleSheet, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Path, Defs, LinearGradient, Stop } from 'react-native-svg';
import { RED_BAY_COLORS } from '../../../theme/colors';
import { useKioskTheme } from '../../../theme/kioskThemes';
import { makeShadow } from '../../../theme/shadows';
import { useKioskLanguageStore } from '../store/kioskLanguageStore';
import { KIOSK_TRANSLATIONS } from '../data/kioskTranslations';
import { sendKioskHelpRequest } from '../../../services/helpNotificationService';
import { RedBayAlertModal } from '../../../components/common/RedBayAlertModal';
import { useKioskResponsive } from '../utils/useKioskResponsive';
import { useCachedImageUri } from '../../../services/kioskImageCache';
import {
  CompanySettings,
  getCachedCompanySettings,
  fetchCompanySettings,
  subscribeCompanySettings,
  getCompanyBannerUrl,
  getKioskHeaderImageUrl,
} from '../../../services/companySettingsApi';

export interface KioskTopHeaderProps {
  subtitle?: string;
  screenName?: string;
  onExitToPos?: () => void;
  showExitPos?: boolean;
  onBack?: () => void;
  backLabel?: string;
}

const headerAspectRatioCache = new Map<string, number>();

export const KioskTopHeader: React.FC<KioskTopHeaderProps> = ({
  subtitle,
  screenName,
  onExitToPos,
  showExitPos,
  onBack,
  backLabel = 'Back',
}) => {
  const { language } = useKioskLanguageStore();
  const kioskTheme = useKioskTheme();
  const t = KIOSK_TRANSLATIONS[language] || KIOSK_TRANSLATIONS.EN;
  const { isTallKiosk, isLandscape, isLandscapeShort, contentMaxWidth, horizontalPadding, scaleSize } = useKioskResponsive();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();

  const [isHelpRequested, setIsHelpRequested] = useState<boolean>(false);
  const [showHelpModal, setShowHelpModal] = useState<boolean>(false);
  const [companySettings, setCompanySettings] = useState<CompanySettings | null>(() => getCachedCompanySettings());
  const kioskHeaderImageUrl = getKioskHeaderImageUrl(companySettings);
  const cachedHeaderImageUrl = useCachedImageUri(kioskHeaderImageUrl);
  const hasCustomHeader = Boolean(cachedHeaderImageUrl);
  // Default to 3.6 (the exact aspect ratio of the RedBay kiosk header banner: 8794x2445)
  const [aspectRatio, setAspectRatio] = useState<number>(
    () => (kioskHeaderImageUrl ? headerAspectRatioCache.get(kioskHeaderImageUrl) : undefined) || 3.6
  );

  const shouldShowExitPos = showExitPos === true;

  useEffect(() => {
    const unsub = subscribeCompanySettings((s) => { if (s) setCompanySettings(s); });
    fetchCompanySettings().then(setCompanySettings).catch(() => { });
    return unsub;
  }, []);

  // Dynamically detect true image aspect ratio to prevent stretching or distortion
  useEffect(() => {
    if (!kioskHeaderImageUrl) return;
    const cachedRatio = headerAspectRatioCache.get(kioskHeaderImageUrl);
    if (cachedRatio) {
      setAspectRatio(cachedRatio);
      return;
    }
    if (typeof window !== 'undefined' && typeof (window as any).Image !== 'undefined') {
      const img = new (window as any).Image();
      img.onload = () => {
        if (img.naturalWidth && img.naturalHeight) {
          const ratio = img.naturalWidth / img.naturalHeight;
          headerAspectRatioCache.set(kioskHeaderImageUrl, ratio);
          setAspectRatio(ratio);
        }
      };
      img.src = kioskHeaderImageUrl;
    } else {
      Image.getSize(
        kioskHeaderImageUrl,
        (w, h) => {
          if (w > 0 && h > 0) {
            const ratio = w / h;
            headerAspectRatioCache.set(kioskHeaderImageUrl, ratio);
            setAspectRatio(ratio);
          }
        },
        () => {}
      );
    }
  }, [kioskHeaderImageUrl]);

  const handleRequestHelp = async () => {
    setIsHelpRequested(true);
    setShowHelpModal(true);
    try {
      await sendKioskHelpRequest(subtitle || 'Kiosk Screen', 'Station #01');
    } catch (err) {
      console.warn('Help request error:', err);
    }

    setTimeout(() => {
      setIsHelpRequested(false);
    }, 20000);
  };

  // Responsive full-width banner height that scales perfectly with screen width
  const calculatedHeight = Math.round(screenWidth / (aspectRatio || 3.6));
  const bannerHeight = isLandscape
    ? Math.min(calculatedHeight, Math.round(screenHeight * (isLandscapeShort ? 0.22 : 0.28)))
    : calculatedHeight;

  // Height for the curved racing wave red section - enlarged for comfortable 48px touch targets
  const sectionHeight = isLandscapeShort ? 68 : isTallKiosk ? 84 : 76;

  const dynamicLogoWidth = scaleSize(160, 130, 210);
  const dynamicLogoHeight = scaleSize(40, 32, 52);

  return (
    <View style={styles.headerWrapper} pointerEvents="box-none">
      {/* 1. Full-Width Kiosk Header Image: Edge-to-edge from left to right */}
      {cachedHeaderImageUrl ? (
        <View style={[styles.fullWidthBannerContainer, { height: bannerHeight }]}>
          <Image
            source={{ uri: cachedHeaderImageUrl }}
            style={[styles.fullWidthBannerImage, { width: '100%', height: '100%' }]}
            resizeMode="cover"
            accessibilityLabel="Kiosk Header Banner"
          />
        </View>
      ) : null}

      {/* 2. Directly below image: Full-width RED section styled like the bottom racing UI */}
      <View style={[styles.redSectionContainer, { height: sectionHeight }]} pointerEvents="box-none">
        {/* Layered Racing Wave SVG: Charcoal under-layer, Red gradient swoosh, White racing stripe */}
        <Svg
          width={screenWidth}
          height={sectionHeight}
          style={StyleSheet.absoluteFillObject}
          pointerEvents="none"
        >
          <Defs>
            <LinearGradient id="kioskHeaderRedGrad" x1="0%" y1="0%" x2="100%" y2="0%">
              <Stop offset="0%" stopColor={kioskTheme.gradStart} stopOpacity="1" />
              <Stop offset="45%" stopColor={kioskTheme.gradMid} stopOpacity="1" />
              <Stop offset="100%" stopColor={kioskTheme.gradEnd} stopOpacity="1" />
            </LinearGradient>
            <LinearGradient id="kioskHeaderDarkGrad" x1="0%" y1="0%" x2="100%" y2="50%">
              <Stop offset="0%" stopColor={kioskTheme.darkStart} stopOpacity="0.95" />
              <Stop offset="50%" stopColor={kioskTheme.darkMid} stopOpacity="0.98" />
              <Stop offset="100%" stopColor={kioskTheme.darkEnd} stopOpacity="0.95" />
            </LinearGradient>
          </Defs>

          {/* Charcoal / Asphalt Wave Accent Layer (referring to bottom UI) */}
          <Path
            d={`M -20,-5 L ${screenWidth + 20},-5 L ${screenWidth + 20},${sectionHeight * 0.84} Q ${screenWidth * 0.38},${sectionHeight * 1.05} -20,${sectionHeight * 0.88} Z`}
            fill="url(#kioskHeaderDarkGrad)"
          />

          {/* Dynamic Racing Red Swoosh Wave (referring to bottom UI) */}
          <Path
            d={`M -20,-5 L ${screenWidth + 20},-5 L ${screenWidth + 20},${sectionHeight * 0.72} Q ${screenWidth * 0.52},${sectionHeight * 0.98} -20,${sectionHeight * 0.78} Z`}
            fill="url(#kioskHeaderRedGrad)"
          />

          {/* White Accent Highlight Racing Stripe (referring to bottom UI) */}
          <Path
            d={`M -20,${sectionHeight * 0.78} Q ${screenWidth * 0.52},${sectionHeight * 0.98} ${screenWidth + 20},${sectionHeight * 0.72}`}
            stroke="#FFFFFF"
            strokeWidth="2.5"
            strokeOpacity="0.9"
            fill="none"
          />
        </Svg>

        {/* Foreground Content: Staff POS on Left, Clean Center (no step badge), ? Help on Right */}
        <View
          style={[styles.redSectionContent, { maxWidth: contentMaxWidth, paddingHorizontal: horizontalPadding }]}
          pointerEvents="box-none"
        >
          {/* Left: Back Button & Staff POS (Staff POS shown ONLY on customer login) */}
          <View style={styles.leftCol} pointerEvents="box-none">
            {onBack && (
              <TouchableOpacity
                style={styles.backBtnRed}
                onPress={onBack}
                activeOpacity={0.7}
                hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
                accessibilityRole="button"
                accessibilityLabel={backLabel || "Go back"}
              >
                <Ionicons name="arrow-back" size={26} color="#FFFFFF" />
              </TouchableOpacity>
            )}

            {shouldShowExitPos && onExitToPos && (
              <TouchableOpacity
                style={styles.staffBtnRed}
                onPress={onExitToPos}
                activeOpacity={0.7}
                hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
                accessibilityRole="button"
                accessibilityLabel="Exit to Staff"
              >
                <Ionicons name="apps-outline" size={18} color="#FFFFFF" style={styles.staffIcon} />
                <Text style={styles.staffBtnTextRed}>{t.staffPos || 'Staff'}</Text>
              </TouchableOpacity>
            )}
          </View>

          {/* Center: Clean spacing - Step buttons/badges removed as requested */}
          <View style={styles.centerCol} pointerEvents="box-none">
            {!hasCustomHeader ? (
              <TouchableOpacity
                style={styles.defaultLogoPill}
                activeOpacity={onExitToPos ? 0.85 : 1}
                onLongPress={onExitToPos}
                delayLongPress={1800}
              >
                <Image
                  source={{ uri: getCompanyBannerUrl(companySettings) }}
                  style={[styles.defaultLogoImage, { width: dynamicLogoWidth, height: dynamicLogoHeight }]}
                  resizeMode="contain"
                />
              </TouchableOpacity>
            ) : null}
          </View>

          {/* Right: Help Button with stable dimensions and consistent icon alignment */}
          <View style={styles.rightCol} pointerEvents="box-none">
            <TouchableOpacity
              style={[
                styles.helpBtnRed,
                isHelpRequested && [styles.helpBtnRedActive, { backgroundColor: kioskTheme.primaryLight, borderColor: `${kioskTheme.primary}55` }],
              ]}
              onPress={handleRequestHelp}
              activeOpacity={0.7}
              hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
              accessibilityRole="button"
              accessibilityLabel="Request staff help"
            >
              <Ionicons
                name={isHelpRequested ? "checkmark-circle" : "help-circle"}
                size={22}
                color={kioskTheme.primary}
                style={styles.helpIcon}
              />
              <Text style={[styles.helpBtnTextRed, { color: kioskTheme.primary }, isHelpRequested && { color: kioskTheme.primaryDark }]}>
                {isHelpRequested ? 'Help Sent' : 'Help'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>

      {/* Staff Alerted Modal */}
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
  headerWrapper: {
    width: '100%',
    zIndex: 20,
    backgroundColor: 'transparent',
    overflow: 'visible',
  },
  fullWidthBannerContainer: {
    width: '100%',
    backgroundColor: '#000000',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  fullWidthBannerImage: {
    width: '100%',
    height: '100%',
  },
  redSectionContainer: {
    width: '100%',
    position: 'relative',
    overflow: 'visible',
    justifyContent: 'center',
    zIndex: 20,
  },
  redSectionContent: {
    width: '100%',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    zIndex: 30,
    paddingTop: 6,
    paddingBottom: 16,
  },
  leftCol: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minWidth: 120,
    zIndex: 40,
  },
  centerCol: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
    zIndex: 30,
  },
  rightCol: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    minWidth: 120,
    zIndex: 40,
  },
  backBtnRed: {
    width: 48,
    height: 48,
    borderRadius: 14,
    backgroundColor: 'rgba(0, 0, 0, 0.35)',
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.5)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 50,
    ...makeShadow('#000000', { width: 0, height: 2 }, 0.25, 4, 2),
  },
  staffBtnRed: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 48,
    backgroundColor: 'rgba(0, 0, 0, 0.35)',
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.5)',
    paddingHorizontal: 16,
    borderRadius: 14,
    zIndex: 50,
    ...makeShadow('#000000', { width: 0, height: 2 }, 0.25, 4, 2),
  },
  staffIcon: {
    marginRight: 6,
  },
  staffBtnTextRed: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  defaultLogoPill: {
    backgroundColor: '#000000',
    borderRadius: 20,
    borderWidth: 1.5,
    borderColor: '#1E293B',
    paddingHorizontal: 16,
    paddingVertical: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  defaultLogoImage: {
    width: 160,
    height: 38,
  },
  helpBtnRed: {
    height: 48,
    minWidth: 124,
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 50,
    ...makeShadow('#000000', { width: 0, height: 2 }, 0.25, 6, 2),
  },
  helpBtnRedActive: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1.5,
    borderColor: '#FECACA',
  },
  helpIcon: {
    marginRight: 6,
  },
  helpBtnTextRed: {
    color: RED_BAY_COLORS.primary,
    fontSize: 14,
    fontWeight: '900',
    letterSpacing: 0.3,
  },
  helpBtnTextRedActive: {
    color: '#DC2626',
    fontWeight: '800',
  },
});
