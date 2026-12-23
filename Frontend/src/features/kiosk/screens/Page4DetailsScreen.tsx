import React, { useState, useEffect } from 'react';
import { 
  View, 
  Text, 
  TextInput, 
  TouchableOpacity, 
  StyleSheet, 
  ScrollView, 
  Platform, 
  Image, 
  ActivityIndicator,
  useWindowDimensions, 
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { KioskTopHeader } from '../components/KioskTopHeader';
import { KioskBackground } from '../components/KioskBackground';
import { KioskOnScreenKeyboard } from '../components/KioskOnScreenKeyboard';
import { CustomerDetails, DealerOption, VehicleOption, ServicePackage } from '../types/kiosk.types';
import { getCachedGstRate } from '../../../services/companySettingsApi';
import { validatePromoCodeApi, PromoValidationResult } from '../../../services/promoCodeApi';
import { getVehicleImageSource } from './Page2VehicleScreen';
import { RED_BAY_COLORS } from '../../../theme/colors';
import { useKioskTheme } from '../../../theme/kioskThemes';
import { makeShadow } from '../../../theme/shadows';
import { useKioskResponsive } from '../utils/useKioskResponsive';

interface Page4DetailsScreenProps {
  initialDetails?: CustomerDetails;
  isDealer?: boolean;
  dealer?: DealerOption;
  selectedVehicle?: VehicleOption;
  selectedPackage?: ServicePackage;
  additionalServices?: string;
  additionalAmount?: number;
  onContinue: (details: CustomerDetails) => Promise<void> | void;
  onSkip?: () => Promise<void> | void;
  onBack: () => void;
  onExitToPos?: () => void;
}

export const Page4DetailsScreen: React.FC<Page4DetailsScreenProps> = ({
  initialDetails,
  isDealer = false,
  dealer,
  selectedVehicle,
  selectedPackage,
  additionalServices,
  additionalAmount = 0,
  onContinue,
  onSkip,
  onBack,
  onExitToPos,
}) => {
  const { 
    isTallKiosk, 
    isLandscape, 
    isLandscapeShort, 
    contentMaxWidth, 
    horizontalPadding, 
    scale, 
    scaleFont, 
    scaleSize, 
    clamp, 
    width 
  } = useKioskResponsive();
  const kioskTheme = useKioskTheme();
  const gstRate = getCachedGstRate();
  const isSideBySide = isLandscape && width >= 850;

  const dynamicInputHeight = scaleSize(52, 46, 68);
  const dynamicInputFontSize = scaleFont(14.5, 13, 19);

  const [customerName, setCustomerName] = useState((initialDetails?.customerName === 'Walk-in Customer' || initialDetails?.customerName === 'Walk-in') ? '' : (initialDetails?.customerName || ''));
  const [mobileNumber, setMobileNumber] = useState(initialDetails?.mobileNumber || '');
  const [vehicleNumber, setVehicleNumber] = useState(initialDetails?.vehicleNumber === 'WALK-IN' ? '' : (initialDetails?.vehicleNumber || ''));

  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [activeField, setActiveField] = useState<'name' | 'mobile' | 'plate' | 'promo' | null>(isDealer ? 'plate' : null);

  // Promo Code state (Optional)
  const [promoInput, setPromoInput] = useState(initialDetails?.promoCode || '');
  const [appliedPromo, setAppliedPromo] = useState<PromoValidationResult | null>(
    initialDetails?.promoCode && initialDetails?.promoDiscountAmount != null
      ? {
          valid: true,
          promoCode: initialDetails.promoCode,
          promoCodeId: initialDetails.promoCodeId,
          discountType: initialDetails.promoDiscountType,
          discountValue: initialDetails.promoDiscountValue,
          discountAmount: initialDetails.promoDiscountAmount,
          originalAmount: initialDetails.originalAmount,
          message: `Promo code ${initialDetails.promoCode} applied!`,
        }
      : null
  );
  const [promoLoading, setPromoLoading] = useState(false);
  const [promoError, setPromoError] = useState<string | null>(null);
  const [promoSuccess, setPromoSuccess] = useState<string | null>(
    initialDetails?.promoCode && initialDetails?.promoDiscountAmount != null
      ? `Promo code ${initialDetails.promoCode} applied! (-$${Number(initialDetails.promoDiscountAmount).toFixed(2)})`
      : null
  );

  // Field validation
  const hasName = customerName.trim().length > 0;
  const cleanMobile = mobileNumber.replace(/\D/g, '');
  const isMobileValid = cleanMobile.length >= 8 && cleanMobile.length <= 10;
  const hasPlate = vehicleNumber.trim().length > 0;

  const handleMobileChange = (text: string) => {
    // Only numbers allowed, capped at 10 digits
    const digitsOnly = text.replace(/\D/g, '').slice(0, 10);
    setMobileNumber(digitsOnly);
    if (hasAttemptedSubmit) setHasAttemptedSubmit(false);
  };

  const handleVehiclePlateChange = (text: string) => {
    setVehicleNumber(text.toUpperCase());
    if (hasAttemptedSubmit) setHasAttemptedSubmit(false);
  };

  const mobileError = !isDealer && hasAttemptedSubmit && !isMobileValid
    ? (cleanMobile.length === 0
        ? 'Mobile number is required'
        : cleanMobile.length < 8
          ? 'Mobile number must be at least 8 digits'
          : 'Mobile number cannot exceed 10 digits')
    : null;

  const plateError = hasAttemptedSubmit && !hasPlate
    ? 'Vehicle registration number is required'
    : null;

  const handleContinue = async () => {
    if (isSubmitting) return;
    setHasAttemptedSubmit(true);

    if (!isDealer) {
      if (!isMobileValid || !hasPlate) {
        return;
      }
    } else {
      if (!hasPlate) {
        return;
      }
    }

    setIsSubmitting(true);
    try {
      if (isDealer) {
        const finalPlate = vehicleNumber.trim().toUpperCase();
        const finalName = dealer ? dealer.name : 'Authorized Dealer Rep';
        const finalMobile = dealer?.phone ? dealer.phone : '-';

        await onContinue({
          vehicleNumber: finalPlate,
          customerName: finalName,
          mobileNumber: finalMobile,
          ...(appliedPromo?.valid && appliedPromo.promoCode
            ? {
                promoCode: appliedPromo.promoCode,
                promoCodeId: appliedPromo.promoCodeId,
                promoDiscountType: appliedPromo.discountType,
                promoDiscountValue: appliedPromo.discountValue,
                promoDiscountAmount: appliedPromo.discountAmount,
                originalAmount: originalGrandTotal,
              }
            : {}),
        });
      } else {
        const finalPlate = vehicleNumber.trim().toUpperCase();
        const finalName = customerName.trim() || 'Walk-in';
        const finalMobile = cleanMobile;

        await onContinue({
          vehicleNumber: finalPlate,
          customerName: finalName,
          mobileNumber: finalMobile,
          ...(appliedPromo?.valid && appliedPromo.promoCode
            ? {
                promoCode: appliedPromo.promoCode,
                promoCodeId: appliedPromo.promoCodeId,
                promoDiscountType: appliedPromo.discountType,
                promoDiscountValue: appliedPromo.discountValue,
                promoDiscountAmount: appliedPromo.discountAmount,
                originalAmount: originalGrandTotal,
              }
            : {}),
        });
      }
    } catch (err: any) {
      console.warn('[Page4DetailsScreen] Continue action failed:', err?.message || err);
    } finally {
      setIsSubmitting(false);
    }
  };

  const basePrice = selectedPackage 
    ? (isDealer && selectedPackage.dealerPrice != null ? selectedPackage.dealerPrice : selectedPackage.price)
    : 0;
  const subTotal = Number((basePrice + (additionalAmount || 0)).toFixed(2));
  const gstAmt = Number((subTotal * (gstRate / 100)).toFixed(2));
  const originalGrandTotal = Number((subTotal + gstAmt).toFixed(2));
  const discountAmount = appliedPromo?.valid ? Number(appliedPromo.discountAmount || 0) : 0;
  const grandTotal = Math.max(0, Number((originalGrandTotal - discountAmount).toFixed(2)));
  const priceFormatted = `$${grandTotal.toFixed(2)}`;

  // Revalidate applied promo code automatically if order amount changes
  useEffect(() => {
    if (!appliedPromo?.promoCode) return;
    let cancelled = false;
    validatePromoCodeApi({ promoCode: appliedPromo.promoCode, orderAmount: originalGrandTotal })
      .then((res) => {
        if (cancelled) return;
        if (!res.valid) {
          setAppliedPromo(null);
          setPromoSuccess(null);
          setPromoError(res.message || 'Promo code is no longer valid for the updated order amount.');
        } else {
          setAppliedPromo(res);
          setPromoError(null);
          setPromoSuccess(res.message);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [originalGrandTotal]);

  const handleApplyPromo = async () => {
    const code = promoInput.trim().toUpperCase();
    if (!code) {
      setPromoError('Please enter a promo code.');
      setPromoSuccess(null);
      return;
    }
    setPromoLoading(true);
    setPromoError(null);
    setPromoSuccess(null);
    try {
      const res = await validatePromoCodeApi({
        promoCode: code,
        orderAmount: originalGrandTotal,
      });
      if (!res.valid) {
        setAppliedPromo(null);
        setPromoError(res.message || 'Invalid promo code.');
      } else {
        setAppliedPromo(res);
        setPromoInput(res.promoCode || code);
        setPromoError(null);
        setPromoSuccess(res.message);
        if (activeField === 'promo') setActiveField(null);
      }
    } catch (err: any) {
      setAppliedPromo(null);
      setPromoError(err?.message || 'Unable to validate promo code right now.');
    } finally {
      setPromoLoading(false);
    }
  };

  const handleRemovePromo = () => {
    setAppliedPromo(null);
    setPromoInput('');
    setPromoError(null);
    setPromoSuccess(null);
  };

  const vehicleImgSource = getVehicleImageSource(selectedVehicle);

  return (
    <View style={styles.container}>
      <KioskBackground />
      {/* Top Center Logo & Header */}
      <KioskTopHeader
        subtitle={isDealer ? "DEALER STEP 4 OF 5: VEHICLE REGISTRATION" : "STEP 4 OF 5: CUSTOMER DETAILS"}
        screenName="Page4DetailsScreen.tsx"
        onExitToPos={onExitToPos}
        onBack={onBack}
        backLabel="Packages"
      />

      {/* Main Title & Prompt Header */}
      <View style={styles.promptHeader}>
        <Text style={styles.mainTitle}>
          {isDealer ? "Dealer Vehicle Registration" : "Customer & Contact Details"}
        </Text>
        <View style={[styles.titleUnderlineAccent, { backgroundColor: kioskTheme.primary }]} />
      </View>

      {/* Main Content Area - RESPONSIVE & BALANCED */}
      <ScrollView 
        style={styles.scrollView} 
        contentContainerStyle={[
          styles.scrollContent, 
          { paddingHorizontal: horizontalPadding }, 
          isTallKiosk && styles.scrollContentTall,
          activeField !== null && { paddingBottom: activeField === 'mobile' ? 300 : 340 },
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={[
          styles.portraitContainer, 
          { maxWidth: contentMaxWidth, width: '100%' }, 
          isSideBySide && { flexDirection: 'row', alignItems: 'flex-start', gap: 20 }
        ]}>
          {/* ================= DETAILS FORM CARD ================= */}
          <View style={[
            styles.formCard, 
            isSideBySide && { flex: 1.25, width: undefined }, 
            isTallKiosk && styles.formCardTall
          ]}>
            <View style={[styles.formAccentStrip, { backgroundColor: kioskTheme.primary }]} />

            {/* Dealer Verified Account Card (Automatic From Database) */}
            {isDealer && (
              <View style={styles.dealerProfileCard}>
                <View style={styles.dealerProfileTopRow}>
                  <View style={[styles.dealerAvatarCircle, { backgroundColor: kioskTheme.primaryLight }]}>
                    <Ionicons name="business" size={24} color={kioskTheme.primary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <View style={styles.dealerBadgeRow}>
                      <Text style={[styles.dealerCodeTag, { color: kioskTheme.primary, backgroundColor: kioskTheme.primaryLight }]}>{dealer?.code || 'DEALER'}</Text>
                      <View style={styles.dealerVerifiedPill}>
                        <Ionicons name="checkmark-circle" size={12} color="#16A34A" />
                        <Text style={styles.dealerVerifiedText}>Dealer Master Record</Text>
                      </View>
                    </View>
                    <Text style={styles.dealerNameDisplay}>{dealer?.name || 'Authorized Dealer'}</Text>
                    <View style={styles.dealerPhoneRow}>
                      <Ionicons name="call-outline" size={13} color="#475569" />
                      <Text style={styles.dealerPhoneDisplay}>
                        {dealer?.phone && dealer.phone !== '-' ? dealer.phone : 'Contact on file'}
                      </Text>
                      {dealer?.contactPerson ? (
                        <Text style={styles.dealerContactPersonDisplay}>
                          • {dealer.contactPerson}
                        </Text>
                      ) : null}
                    </View>
                  </View>
                </View>
              </View>
            )}

            {/* Section Header */}
            <View style={styles.cardHeaderRow}>
              <View style={styles.cardHeaderLeft}>
                <View style={[styles.sectionIconBadge, { backgroundColor: kioskTheme.primaryLight }]}>
                  <Ionicons name={isDealer ? "car-sport-outline" : "id-card-outline"} size={20} color={kioskTheme.primary} />
                </View>
                <View>
                  <Text style={styles.cardSectionTitle}>
                    {isDealer ? "Vehicle Registration Plate" : "Customer & Contact Details"}
                  </Text>
                  <Text style={styles.cardSectionSubtitle}>
                    {isDealer ? "Mandatory for fleet logging & wash queue" : "Required fields marked with (*)"}
                  </Text>
                </View>
              </View>
              <View style={[styles.secureBadge, isDealer && { backgroundColor: '#FEF3C7', borderColor: '#FDE68A' }]}>
                <Ionicons name="shield-checkmark" size={12} color={isDealer ? "#D97706" : "#16A34A"} />
                <Text style={[styles.secureBadgeText, isDealer && { color: '#B45309' }]}>
                  {isDealer ? "Commercial Dealer" : "Fast Checkout"}
                </Text>
              </View>
            </View>

            {/* CUSTOMER ONLY: Customer Name (OPTIONAL) */}
            {!isDealer && (
              <>
                <View style={styles.fieldGroup}>
                  <View style={styles.labelRow}>
                    <View style={styles.labelWithIcon}>
                      <Text style={styles.fieldLabel}>Customer Name</Text>
                      <Text style={styles.fieldOptionalHint}>(Optional)</Text>
                    </View>
                    <View style={[styles.badgePill, hasName ? styles.badgePillSuccess : styles.badgePillOptional]}>
                      <Ionicons 
                        name={hasName ? "checkmark-circle" : "information-circle-outline"} 
                        size={11} 
                        color={hasName ? "#16A34A" : "#64748B"} 
                      />
                      <Text style={[styles.badgeText, hasName ? styles.badgeTextSuccess : styles.badgeTextOptional]}>
                        {hasName ? 'Name Added' : 'Optional'}
                      </Text>
                    </View>
                  </View>

                  <TouchableOpacity
                    activeOpacity={0.88}
                    onPress={() => setActiveField('name')}
                    style={[
                      styles.modernInputBox, 
                      isTallKiosk && styles.modernInputBoxTall,
                      hasName && styles.modernInputBoxFilled,
                      activeField === 'name' && [styles.modernInputBoxActive, { borderColor: kioskTheme.primary }],
                    ]}
                  >
                    <Ionicons 
                      name="person-outline" 
                      size={isTallKiosk ? 22 : 19} 
                      color={activeField === 'name' || hasName ? kioskTheme.primary : "#64748B"} 
                      style={styles.fieldInputIcon}
                    />
                    <TextInput
                      style={[styles.modernTextInput, isTallKiosk && styles.modernTextInputTall]}
                      value={customerName}
                      onChangeText={setCustomerName}
                      onFocus={() => setActiveField('name')}
                      onTouchStart={() => setActiveField('name')}
                      pointerEvents="none"
                      showSoftInputOnFocus={false}
                      placeholder="Enter customer name (optional)"
                      placeholderTextColor="#94A3B8"
                      autoCapitalize="words"
                    />
                    {customerName.length > 0 && (
                      <TouchableOpacity 
                        onPress={(e) => {
                          (e as any)?.stopPropagation?.();
                          setCustomerName('');
                        }} 
                        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                      >
                        <Ionicons name="close-circle" size={18} color="#94A3B8" />
                      </TouchableOpacity>
                    )}
                  </TouchableOpacity>
                </View>

                {/* Divider */}
                <View style={styles.fieldSectionDivider} />

                {/* CUSTOMER ONLY: Mobile Number (Required: Min 8, Max 10 digits) */}
                <View style={styles.fieldGroup}>
                  <View style={styles.labelRow}>
                    <View style={styles.labelWithIcon}>
                      <Text style={styles.fieldLabel}>Mobile Number</Text>
                      <Text style={styles.requiredAsterisk}>*</Text>
                    </View>
                    <View style={[
                      styles.badgePill, 
                      isMobileValid ? styles.badgePillSuccess : (hasAttemptedSubmit ? styles.badgePillError : styles.badgePillRequired)
                    ]}>
                      <Ionicons 
                        name={isMobileValid ? "checkmark-circle" : (hasAttemptedSubmit ? "alert-circle" : "ellipse")} 
                        size={11} 
                        color={isMobileValid ? "#16A34A" : "#DC2626"} 
                      />
                      <Text style={[
                        styles.badgeText, 
                        isMobileValid ? styles.badgeTextSuccess : (hasAttemptedSubmit ? styles.badgeTextError : styles.badgeTextRequired)
                      ]}>
                        {isMobileValid ? 'Valid' : 'Required'}
                      </Text>
                    </View>
                  </View>

                  <TouchableOpacity
                    activeOpacity={0.88}
                    onPress={() => setActiveField('mobile')}
                    style={[
                      styles.modernInputBox, 
                      isTallKiosk && styles.modernInputBoxTall,
                      isMobileValid && styles.modernInputBoxFilled,
                      activeField === 'mobile' && [styles.modernInputBoxActive, { borderColor: kioskTheme.primary }],
                      mobileError && styles.modernInputBoxError,
                    ]}
                  >
                    <Ionicons 
                      name="call-outline" 
                      size={isTallKiosk ? 22 : 19} 
                      color={mobileError ? "#EF4444" : (activeField === 'mobile' || isMobileValid ? kioskTheme.primary : "#64748B")} 
                      style={styles.fieldInputIcon}
                    />
                    <TextInput
                      style={[styles.modernTextInput, isTallKiosk && styles.modernTextInputTall]}
                      value={mobileNumber}
                      onChangeText={handleMobileChange}
                      onFocus={() => setActiveField('mobile')}
                      onTouchStart={() => setActiveField('mobile')}
                      pointerEvents="none"
                      showSoftInputOnFocus={false}
                      placeholder="Enter 8–10 digit mobile number"
                      placeholderTextColor="#94A3B8"
                      keyboardType="number-pad"
                      maxLength={10}
                    />
                    {mobileNumber.length > 0 && (
                      <TouchableOpacity 
                        onPress={(e) => {
                          (e as any)?.stopPropagation?.();
                          handleMobileChange('');
                        }} 
                        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                      >
                        <Ionicons name="close-circle" size={18} color="#94A3B8" />
                      </TouchableOpacity>
                    )}
                  </TouchableOpacity>
                  {mobileError && (
                    <View style={styles.errorRow}>
                      <Ionicons name="warning" size={13} color="#EF4444" />
                      <Text style={styles.errorText}>{mobileError}</Text>
                    </View>
                  )}
                </View>

                {/* Divider */}
                <View style={styles.fieldSectionDivider} />
              </>
            )}

            {/* BOTH CUSTOMER & DEALER: Vehicle Registration Number (MANDATORY) */}
            <View style={styles.fieldGroup}>
              <View style={styles.labelRow}>
                <View style={styles.labelWithIcon}>
                  <Text style={styles.fieldLabel}>Vehicle Registration Number</Text>
                  <Text style={styles.requiredAsterisk}>*</Text>
                </View>
                <View style={[
                  styles.badgePill, 
                  hasPlate ? styles.badgePillSuccess : (hasAttemptedSubmit ? styles.badgePillError : styles.badgePillRequired)
                ]}>
                  <Ionicons 
                    name={hasPlate ? "checkmark-circle" : (hasAttemptedSubmit ? "alert-circle" : "ellipse")} 
                    size={11} 
                    color={hasPlate ? "#16A34A" : "#DC2626"} 
                  />
                  <Text style={[
                    styles.badgeText, 
                    hasPlate ? styles.badgeTextSuccess : (hasAttemptedSubmit ? styles.badgeTextError : styles.badgeTextRequired)
                  ]}>
                    {hasPlate ? 'Plate Entered' : 'Required'}
                  </Text>
                </View>
              </View>

              <TouchableOpacity
                activeOpacity={0.88}
                onPress={() => setActiveField('plate')}
                style={[
                  styles.modernInputBox, 
                  isTallKiosk && styles.modernInputBoxTall,
                  hasPlate && styles.modernPlateBoxFilled,
                  activeField === 'plate' && [styles.modernInputBoxActive, { borderColor: kioskTheme.primary }],
                  plateError && styles.modernInputBoxError,
                ]}
              >
                <Ionicons 
                  name="car-outline" 
                  size={isTallKiosk ? 22 : 19} 
                  color={plateError ? "#EF4444" : (activeField === 'plate' || hasPlate ? kioskTheme.primary : "#64748B")} 
                  style={styles.fieldInputIcon}
                />
                <TextInput
                  style={[styles.modernTextInput, isTallKiosk && styles.modernTextInputTall, { textTransform: 'uppercase' }]}
                  value={vehicleNumber}
                  onChangeText={handleVehiclePlateChange}
                  onFocus={() => setActiveField('plate')}
                  onTouchStart={() => setActiveField('plate')}
                  pointerEvents="none"
                  showSoftInputOnFocus={false}
                  placeholder="e.g. SBA 1234 A"
                  placeholderTextColor="#94A3B8"
                  autoCapitalize="characters"
                  maxLength={12}
                />
                {hasPlate && (
                  <TouchableOpacity 
                    onPress={(e) => {
                      (e as any)?.stopPropagation?.();
                      handleVehiclePlateChange('');
                    }} 
                    style={styles.clearBtn}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  >
                    <Ionicons name="close-circle" size={18} color="#94A3B8" />
                  </TouchableOpacity>
                )}
              </TouchableOpacity>
              {plateError && (
                <View style={styles.errorRow}>
                  <Ionicons name="warning" size={13} color="#EF4444" />
                  <Text style={styles.errorText}>{plateError}</Text>
                </View>
              )}
            </View>

            {/* Divider */}
            <View style={styles.fieldSectionDivider} />

            {/* OPTIONAL: Promo Code Section */}
            <View style={styles.fieldGroup}>
              <View style={styles.labelRow}>
                <View style={styles.labelWithIcon}>
                  <Text style={styles.fieldLabel}>Have a Promo Code?</Text>
                  <Text style={styles.fieldOptionalHint}>(Optional)</Text>
                </View>
                <View style={[styles.badgePill, appliedPromo?.valid ? styles.badgePillSuccess : styles.badgePillOptional]}>
                  <Ionicons
                    name={appliedPromo?.valid ? 'checkmark-circle' : 'pricetag-outline'}
                    size={11}
                    color={appliedPromo?.valid ? '#16A34A' : '#64748B'}
                  />
                  <Text style={[styles.badgeText, appliedPromo?.valid ? styles.badgeTextSuccess : styles.badgeTextOptional]}>
                    {appliedPromo?.valid ? `${appliedPromo.promoCode} Applied` : 'Optional'}
                  </Text>
                </View>
              </View>

              <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
                <TouchableOpacity
                  activeOpacity={0.88}
                  onPress={() => !appliedPromo?.valid && setActiveField('promo')}
                  style={[
                    styles.modernInputBox,
                    { flex: 1 },
                    isTallKiosk && styles.modernInputBoxTall,
                    appliedPromo?.valid && styles.modernInputBoxFilled,
                    activeField === 'promo' && [styles.modernInputBoxActive, { borderColor: kioskTheme.primary }],
                    Boolean(promoError) && styles.modernInputBoxError,
                  ]}
                >
                  <Ionicons
                    name="pricetag-outline"
                    size={isTallKiosk ? 22 : 19}
                    color={appliedPromo?.valid ? '#16A34A' : (promoError ? '#EF4444' : '#64748B')}
                    style={styles.fieldInputIcon}
                  />
                  <TextInput
                    style={[styles.modernTextInput, isTallKiosk && styles.modernTextInputTall, { textTransform: 'uppercase' }]}
                    value={promoInput}
                    onChangeText={(t) => {
                      setPromoInput(t.toUpperCase());
                      if (promoError) setPromoError(null);
                    }}
                    onFocus={() => setActiveField('promo')}
                    pointerEvents={appliedPromo?.valid ? 'none' : 'auto'}
                    editable={!appliedPromo?.valid && !promoLoading}
                    showSoftInputOnFocus={false}
                    placeholder="ENTER PROMO CODE"
                    placeholderTextColor="#94A3B8"
                    autoCapitalize="characters"
                    maxLength={30}
                  />
                </TouchableOpacity>

                {appliedPromo?.valid ? (
                  <TouchableOpacity
                    onPress={handleRemovePromo}
                    activeOpacity={0.85}
                    style={{
                      height: isTallKiosk ? 60 : 52,
                      paddingHorizontal: 18,
                      borderRadius: 14,
                      backgroundColor: '#FEE2E2',
                      borderWidth: 1.5,
                      borderColor: '#FCA5A5',
                      justifyContent: 'center',
                      alignItems: 'center',
                      flexDirection: 'row',
                      gap: 6,
                    }}
                  >
                    <Ionicons name="close-circle" size={18} color="#B91C1C" />
                    <Text style={{ fontSize: 14, fontWeight: '800', color: '#B91C1C' }}>Remove</Text>
                  </TouchableOpacity>
                ) : (
                  <TouchableOpacity
                    onPress={handleApplyPromo}
                    disabled={promoLoading}
                    activeOpacity={0.85}
                    style={{
                      height: isTallKiosk ? 60 : 52,
                      paddingHorizontal: 22,
                      borderRadius: 14,
                      backgroundColor: kioskTheme.primary,
                      justifyContent: 'center',
                      alignItems: 'center',
                      minWidth: 100,
                    }}
                  >
                    {promoLoading ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <Text style={{ fontSize: 14.5, fontWeight: '800', color: '#FFFFFF' }}>Apply</Text>
                    )}
                  </TouchableOpacity>
                )}
              </View>

              {promoSuccess ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8, backgroundColor: '#F0FDF4', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: '#BBF7D0' }}>
                  <Ionicons name="checkmark-circle" size={16} color="#16A34A" />
                  <Text style={{ flex: 1, fontSize: 13, fontWeight: '700', color: '#15803D' }}>{promoSuccess}</Text>
                </View>
              ) : null}

              {promoError ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8, backgroundColor: '#FEF2F2', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: '#FECACA' }}>
                  <Ionicons name="alert-circle" size={16} color="#DC2626" />
                  <Text style={{ flex: 1, fontSize: 13, fontWeight: '700', color: '#B91C1C' }}>{promoError}</Text>
                </View>
              ) : null}
            </View>
          </View>

          {/* ================= RIGHT COLUMN: ORDER SUMMARY + ACTION BUTTON ================= */}
          <View style={[
            styles.sideBySideRightCol,
            isSideBySide ? { flex: 1, width: undefined } : { width: '100%' }
          ]}>
            {/* ORDER SUMMARY CARD */}
            <View style={[styles.summaryCard, isTallKiosk && styles.summaryCardTall]}>
              <View style={[styles.summaryTopStrip, { backgroundColor: kioskTheme.primary }]} />

              <View style={styles.summaryHeaderRow}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <View style={[styles.summaryReceiptBadge, { backgroundColor: kioskTheme.primaryLight }]}>
                    <Ionicons name="receipt-outline" size={15} color={kioskTheme.primary} />
                  </View>
                  <Text style={styles.summaryTitle}>ORDER SUMMARY</Text>
                </View>
              </View>

              {/* Vehicle Chosen Row */}
              <View style={styles.summaryItemRow}>
                <View style={styles.summaryVehicleImageBox}>
                  {vehicleImgSource ? (
                    <Image
                      source={vehicleImgSource}
                      style={styles.summaryVehicleImage}
                      resizeMode="contain"
                    />
                  ) : (
                    <Ionicons name="car-sport" size={24} color={kioskTheme.primary} />
                  )}
                </View>
                <View style={styles.summaryItemInfo}>
                  <Text style={styles.summaryItemLabel}>VEHICLE TYPE</Text>
                  <Text style={styles.summaryItemValue}>
                    {selectedVehicle?.name || 'Standard Vehicle'}
                  </Text>
                  <Text style={styles.summaryItemSub}>
                    {selectedVehicle?.description || 'Selected Category'}
                  </Text>
                </View>
              </View>

              {/* Divider Line */}
              <View style={styles.summaryDivider} />

              {/* Package Chosen Row */}
              <View style={styles.summaryItemRow}>
                <View style={[styles.summaryPackageIconBox, { backgroundColor: kioskTheme.primaryLight }]}>
                  <Ionicons name="sparkles" size={22} color={kioskTheme.primary} />
                </View>
                <View style={styles.summaryItemInfo}>
                  <Text style={styles.summaryItemLabel}>SERVICE PACKAGE</Text>
                  <Text style={styles.summaryItemValue}>
                    {selectedPackage?.name || 'Selected Package'}
                  </Text>
                  <Text style={styles.summaryItemSub}>
                    {selectedPackage?.durationMinutes 
                      ? `${selectedPackage.durationMinutes} mins service` 
                      : 'Complete car care'}
                  </Text>
                </View>
                {selectedPackage && !selectedPackage.name?.toLowerCase().includes('a la carte') && (
                  <View style={[styles.summaryPriceBox, { backgroundColor: kioskTheme.primaryLight }]}>
                    <Text style={[styles.summaryPriceText, { color: kioskTheme.primary }]}>
                      ${(isDealer && selectedPackage.dealerPrice != null ? selectedPackage.dealerPrice : selectedPackage.price).toFixed(2)}
                    </Text>
                  </View>
                )}
              </View>

              {additionalServices ? (
                <>
                  <View style={styles.summaryDivider} />
                  <View style={[styles.summaryItemRow, { alignItems: 'flex-start' }]}>
                    <View style={[styles.summaryPackageIconBox, { backgroundColor: '#FEF3C7', borderColor: '#FDE68A' }]}>
                      <Ionicons name="sparkles" size={18} color="#D97706" />
                    </View>
                    <View style={styles.summaryItemInfo}>
                      <Text style={styles.summaryItemLabel}>À LA CARTE SERVICES</Text>
                      {additionalServices.split(/,\s*/).filter(Boolean).map((svc, idx) => {
                        const match = svc.match(/^(.*?)\s*\(\$([0-9.]+)\)$/);
                        return (
                          <View key={idx} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: idx === 0 ? 3 : 4, gap: 8 }}>
                            <Text style={[styles.summaryItemValue, { fontSize: 13, fontWeight: '700', flex: 1 }]}>
                              • {match ? match[1].trim() : svc}
                            </Text>
                            {match && (
                              <Text style={{ fontSize: 13, fontWeight: '800', color: '#D97706' }}>
                                +${Number(match[2]).toFixed(2)}
                              </Text>
                            )}
                          </View>
                        );
                      })}
                    </View>
                  </View>
                </>
              ) : null}

              <View style={styles.summaryDivider} />
              <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#0F172A', marginBottom: 4 }}>
                Payment Summary
              </Text>

              {Math.abs(originalGrandTotal - subTotal) < 0.01 ? (
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 2 }}>
                  <Text style={{ fontSize: 12.5, fontWeight: '700', color: '#334155' }}>
                    Subtotal
                  </Text>
                  <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#0F172A' }}>
                    ${subTotal.toFixed(2)}
                  </Text>
                </View>
              ) : (
                <>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 2 }}>
                    <Text style={{ fontSize: 12.5, fontWeight: '600', color: '#64748B' }}>
                      Session Charge
                    </Text>
                    <Text style={{ fontSize: 13.5, fontWeight: '700', color: '#0F172A' }}>
                      ${subTotal.toFixed(2)}
                    </Text>
                  </View>

                  {gstRate > 0 || gstAmt > 0 ? (
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 2 }}>
                      <Text style={{ fontSize: 12.5, fontWeight: '600', color: '#64748B' }}>
                        {gstRate > 0 ? `GST (${gstRate}%)` : 'GST'}
                      </Text>
                      <Text style={{ fontSize: 13.5, fontWeight: '700', color: '#334155' }}>
                        ${gstAmt.toFixed(2)}
                      </Text>
                    </View>
                  ) : null}

                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 3 }}>
                    <Text style={{ fontSize: 12.5, fontWeight: '700', color: '#334155' }}>
                      Total Before Discount
                    </Text>
                    <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#0F172A' }}>
                      ${originalGrandTotal.toFixed(2)}
                    </Text>
                  </View>
                </>
              )}

              {appliedPromo?.valid && discountAmount > 0 ? (
                <View style={{ paddingVertical: 2, gap: 1 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Text style={{ fontSize: 12.5, fontWeight: '700', color: '#15803D' }}>
                      {appliedPromo.discountType === 'PERCENTAGE' && appliedPromo.discountValue != null
                        ? `Promo Discount (${appliedPromo.discountValue}%)`
                        : 'Promo Discount'}
                    </Text>
                    <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#15803D' }}>
                      −${discountAmount.toFixed(2)}
                    </Text>
                  </View>
                  {appliedPromo.promoCode ? (
                    <Text style={{ fontSize: 11.5, fontWeight: '600', color: '#16A34A' }}>
                      Promo Code: {appliedPromo.promoCode}
                    </Text>
                  ) : null}
                </View>
              ) : null}

              <View
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  backgroundColor: '#F0FDF4',
                  borderWidth: 1,
                  borderColor: '#BBF7D0',
                  borderRadius: 10,
                  paddingHorizontal: 14,
                  paddingVertical: 10,
                  marginTop: 6,
                }}
              >
                <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#14532D' }}>
                  Total to Pay
                </Text>
                <Text style={{ fontSize: 18, fontWeight: '900', color: '#15803D' }}>
                  {priceFormatted}
                </Text>
              </View>

              {discountAmount > 0 ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, paddingTop: 4 }}>
                  <Ionicons name="checkmark-circle" size={14} color="#16A34A" />
                  <Text style={{ fontSize: 12, fontWeight: '700', color: '#15803D' }}>
                    You saved ${discountAmount.toFixed(2)}!
                  </Text>
                </View>
              ) : null}
            </View>

            {/* In-flow Action Button: Always immediately visible right below Order Summary */}
            <View style={styles.inlineActionWrapper}>
              <TouchableOpacity
                style={[
                  styles.inlineProceedBtn,
                  { backgroundColor: kioskTheme.primary },
                  isSubmitting && styles.inlineProceedBtnDisabled,
                ]}
                onPress={handleContinue}
                disabled={isSubmitting}
                activeOpacity={0.88}
                accessibilityRole="button"
                accessibilityLabel={
                  selectedPackage
                    ? `Proceed to Payment (${priceFormatted})`
                    : 'Proceed to Payment'
                }
              >
                {isSubmitting ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <View style={styles.inlineProceedInner}>
                    <Text style={styles.inlineProceedBtnText}>
                      {isSubmitting
                        ? 'Processing Order...'
                        : selectedPackage
                          ? `Proceed to Payment (${priceFormatted}) ›`
                          : 'Proceed to Payment ›'}
                    </Text>
                  </View>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </ScrollView>

      {/* Kiosk On-Screen Touch Keyboard */}
      <KioskOnScreenKeyboard
        visible={activeField !== null}
        mode={activeField === 'mobile' ? 'numeric' : 'alphanumeric'}
        fieldLabel={
          activeField === 'name'
            ? 'Customer Name'
            : activeField === 'mobile'
              ? 'Mobile Number (Numbers Only)'
              : activeField === 'promo'
                ? 'Promo Code'
                : 'Vehicle Registration Number'
        }
        value={
          activeField === 'name'
            ? customerName
            : activeField === 'mobile'
              ? mobileNumber
              : activeField === 'promo'
                ? promoInput
                : vehicleNumber
        }
        placeholder={
          activeField === 'name'
            ? 'Type customer name (optional)...'
            : activeField === 'mobile'
              ? 'Enter 8–10 digit mobile number...'
              : activeField === 'promo'
                ? 'Enter promo code...'
                : 'Enter vehicle plate...'
        }
        forceUppercase={activeField === 'plate' || activeField === 'promo'}
        maxLength={activeField === 'mobile' || activeField === 'plate' ? 12 : activeField === 'promo' ? 30 : 50}
        onChangeText={(nextVal) => {
          if (activeField === 'name') {
            setCustomerName(nextVal);
          } else if (activeField === 'mobile') {
            handleMobileChange(nextVal);
          } else if (activeField === 'promo') {
            setPromoInput(nextVal.toUpperCase());
            if (promoError) setPromoError(null);
          } else if (activeField === 'plate') {
            handleVehiclePlateChange(nextVal);
          }
        }}
        onNext={
          activeField === 'name'
            ? () => setActiveField('mobile')
            : activeField === 'mobile'
              ? () => setActiveField('plate')
              : undefined
        }
        nextLabel="Next"
        onClose={() => setActiveField(null)}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    width: '100%',
    height: '100%',
    backgroundColor: 'transparent',
    overflow: 'hidden',
    ...(Platform.OS === 'web'
      ? {
          maxHeight: '100%' as any,
        }
      : {}),
  },
  promptHeader: {
    alignItems: 'center',
    paddingTop: 8,
    paddingBottom: 10,
    paddingHorizontal: 20,
    backgroundColor: 'transparent',
    width: '100%',
  },
  stepBadge: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    paddingHorizontal: 12,
    paddingVertical: 3,
    borderRadius: 14,
    marginBottom: 4,
  },
  stepBadgeText: {
    color: RED_BAY_COLORS.primary,
    fontSize: 10.5,
    fontWeight: '900',
    letterSpacing: 1.2,
  },
  mainTitle: {
    fontSize: 22,
    fontWeight: '900',
    color: '#0F172A',
    letterSpacing: 0.3,
  },
  subtitle: {
    fontSize: 12.5,
    color: '#64748B',
    marginTop: 3,
    fontWeight: '500',
    textAlign: 'center',
    paddingHorizontal: 10,
  },
  titleUnderlineAccent: {
    width: 44,
    height: 4,
    backgroundColor: RED_BAY_COLORS.primary,
    borderRadius: 2,
    marginTop: 8,
  },
  scrollView: {
    flex: 1,
    flexShrink: 1,
    width: '100%',
    minHeight: 0,
  },
  scrollContent: {
    paddingVertical: 14,
    paddingHorizontal: 16,
    paddingBottom: 40,
    alignItems: 'center',
    flexGrow: 1,
  },
  scrollContentTall: {
    paddingVertical: 28,
    paddingHorizontal: 24,
  },
  portraitContainer: {
    width: '100%',
    gap: 14,
  },
  sideBySideRightCol: {
    gap: 14,
  },
  formCardTall: {
    padding: 26,
    borderRadius: 26,
    gap: 20,
  },
  summaryCardTall: {
    padding: 24,
    borderRadius: 26,
    gap: 16,
  },
  inlineActionWrapper: {
    width: '100%',
    marginTop: 4,
    marginBottom: 12,
  },
  inlineProceedBtn: {
    backgroundColor: RED_BAY_COLORS.primary,
    height: 54,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
    ...makeShadow(RED_BAY_COLORS.primary, { width: 0, height: 4 }, 0.35, 10, 4),
  },
  inlineProceedBtnDisabled: {
    backgroundColor: '#E2E8F0',
    ...(Platform.OS === 'web' ? { boxShadow: 'none' as any } : { shadowOpacity: 0, elevation: 0 }),
  },
  inlineProceedInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  inlineProceedBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '900',
    letterSpacing: 0.3,
  },
  /* Form Card */
  formCard: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 18,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    position: 'relative',
    overflow: 'hidden',
    gap: 14,
    ...makeShadow('#000000', { width: 0, height: 6 }, 0.06, 12, 3),
  },
  formAccentStrip: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 4,
    backgroundColor: RED_BAY_COLORS.primary,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  cardHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  sectionIconBadge: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#FEF2F2',
    borderWidth: 1.5,
    borderColor: '#FECACA',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardSectionTitle: {
    fontSize: 16,
    fontWeight: '900',
    color: '#0F172A',
    letterSpacing: 0.3,
  },
  cardSectionSubtitle: {
    fontSize: 11,
    fontWeight: '600',
    color: '#64748B',
    marginTop: 1,
  },
  secureBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 10,
  },
  secureBadgeText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#16A34A',
    letterSpacing: 0.3,
  },
  requiredPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#FEF2F2',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#FCA5A5',
  },
  requiredPillText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#DC2626',
  },
  dealerProfileCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    borderRadius: 14,
    padding: 14,
    gap: 10,
    marginBottom: 4,
  },
  dealerProfileTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  dealerAvatarCircle: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#FEF2F2',
    borderWidth: 1.5,
    borderColor: '#FECACA',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dealerBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 2,
  },
  dealerCodeTag: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#B91C1C',
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    overflow: 'hidden',
  },
  dealerVerifiedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  dealerVerifiedText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#15803D',
  },
  dealerNameDisplay: {
    fontSize: 15.5,
    fontWeight: '900',
    color: '#0F172A',
  },
  dealerPhoneRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 2,
  },
  dealerPhoneDisplay: {
    fontSize: 12,
    fontWeight: '700',
    color: '#475569',
  },
  dealerContactPersonDisplay: {
    fontSize: 12,
    fontWeight: '600',
    color: '#64748B',
  },
  dealerInfoNoticeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  dealerInfoNoticeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#065F46',
    flex: 1,
  },
  fieldGroup: {
    gap: 8,
  },
  labelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  labelWithIcon: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0F172A',
    letterSpacing: 0.2,
  },
  fieldOptionalHint: {
    fontSize: 12,
    fontWeight: '600',
    color: '#94A3B8',
    marginLeft: 6,
  },
  fieldLabelOptional: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0F172A',
    letterSpacing: 0.2,
  },
  requiredAsterisk: {
    color: '#DC2626',
    fontSize: 14,
    fontWeight: '900',
    marginLeft: 3,
  },
  badgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    borderWidth: 1,
  },
  badgePillRequired: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  badgePillOptional: {
    backgroundColor: 'transparent',
    borderColor: '#E2E8F0',
  },
  badgePillSuccess: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
  },
  badgePillError: {
    backgroundColor: '#FEF2F2',
    borderColor: '#EF4444',
  },
  badgeText: {
    fontSize: 10,
    fontWeight: '800',
  },
  badgeTextRequired: {
    color: '#DC2626',
  },
  badgeTextOptional: {
    color: '#64748B',
  },
  badgeTextSuccess: {
    color: '#16A34A',
  },
  badgeTextError: {
    color: '#DC2626',
  },
  modernInputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    paddingHorizontal: 14,
    height: 52,
    ...makeShadow('#000000', { width: 0, height: 2 }, 0.03, 4, 1),
  },
  modernInputBoxTall: {
    height: 64,
    borderRadius: 18,
    paddingHorizontal: 18,
  },
  fieldInputIcon: {
    marginRight: 10,
  },
  modernInputBoxFilled: {
    borderColor: '#0F172A',
    backgroundColor: '#FFFFFF',
  },
  modernInputBoxActive: {
    borderColor: RED_BAY_COLORS.primary,
    borderWidth: 2,
    backgroundColor: '#FFFFFF',
  },
  modernInputBoxError: {
    borderColor: '#EF4444',
    backgroundColor: '#FEF2F2',
  },
  modernTextInput: {
    flex: 1,
    height: '100%',
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
    paddingVertical: 0,
    backgroundColor: 'transparent',
    borderWidth: 0,
    ...(Platform.OS === 'web' ? ({
      outlineStyle: 'none',
      outlineWidth: 0,
      borderStyle: 'none',
    } as any) : {}),
  },
  modernTextInputTall: {
    fontSize: 18,
  },
  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 2,
    paddingLeft: 2,
  },
  errorText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#EF4444',
  },
  fieldHelpText: {
    fontSize: 10.5,
    color: '#64748B',
    fontWeight: '500',
    paddingLeft: 2,
  },
  fieldSectionDivider: {
    height: 1,
    backgroundColor: '#F1F5F9',
    marginVertical: 4,
  },
  modernPlateBoxFilled: {
    borderColor: RED_BAY_COLORS.primary,
    backgroundColor: '#FFFDFD',
  },
  clearBtn: {
    padding: 4,
  },

  /* Summary Card (Stacked Below) */
  summaryCard: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    padding: 18,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    position: 'relative',
    overflow: 'hidden',
    gap: 12,
    ...makeShadow('#000000', { width: 0, height: 6 }, 0.05, 12, 3),
  },
  summaryTopStrip: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 4,
    backgroundColor: RED_BAY_COLORS.primary,
  },
  summaryHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  summaryReceiptBadge: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: '#FEF2F2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  summaryTitle: {
    fontSize: 13,
    fontWeight: '900',
    color: '#0F172A',
    letterSpacing: 0.6,
  },
  summaryItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 2,
  },
  summaryVehicleImageBox: {
    width: 82,
    height: 54,
    borderRadius: 14,
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: '#EDF2F7',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 4,
    overflow: 'hidden',
  },
  summaryVehicleImage: {
    width: '100%',
    height: '100%',
  },
  summaryPackageIconBox: {
    width: 54,
    height: 54,
    borderRadius: 14,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    alignItems: 'center',
    justifyContent: 'center',
  },
  summaryItemInfo: {
    flex: 1,
    gap: 2,
  },
  summaryItemLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: '#64748B',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  summaryItemValue: {
    fontSize: 15.5,
    fontWeight: '900',
    color: '#0F172A',
    letterSpacing: 0.2,
  },
  summaryItemSub: {
    fontSize: 11,
    fontWeight: '600',
    color: '#94A3B8',
  },
  summaryDivider: {
    height: 1,
    backgroundColor: '#F1F5F9',
    marginVertical: 2,
  },
  summaryPriceBox: {
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  summaryPriceText: {
    fontSize: 17,
    fontWeight: '900',
    color: RED_BAY_COLORS.primary,
    letterSpacing: 0.3,
  },
  summaryGstText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#64748B',
    marginTop: 1,
  },
});

