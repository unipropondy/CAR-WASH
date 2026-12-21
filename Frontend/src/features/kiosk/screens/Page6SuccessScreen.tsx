import React, { useState, useEffect, useRef } from 'react';
import { 
  View, 
  Text, 
  TouchableOpacity, 
  StyleSheet, 
  ScrollView, 
  Platform,
  Image,
  ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { KioskTopHeader } from '../components/KioskTopHeader';
import { KioskBackground } from '../components/KioskBackground';
import { KioskOrder } from '../types/kiosk.types';
import { RED_BAY_COLORS } from '../../../theme/colors';
import { useKioskTheme } from '../../../theme/kioskThemes';
import { makeShadow } from '../../../theme/shadows';
import { printKioskReceipt, triggerBrowserReceiptPrint } from '../../../services/printerApi';
import { getCachedGstRate } from '../../../services/companySettingsApi';
import { getVehicleImageSource } from './Page2VehicleScreen';
import { useKioskResponsive } from '../utils/useKioskResponsive';

interface Page6SuccessScreenProps {
  order: KioskOrder;
  onNewCustomer: () => void;
  onExitToPos?: () => void;
}

export const Page6SuccessScreen: React.FC<Page6SuccessScreenProps> = ({
  order,
  onNewCustomer,
  onExitToPos,
}) => {
  const { 
    isTallKiosk, 
    isLandscape, 
    contentMaxWidth, 
    horizontalPadding, 
    scale, 
    scaleFont, 
    scaleSize, 
    clamp, 
    width 
  } = useKioskResponsive();
  const kioskTheme = useKioskTheme();

  const dynamicPassMaxWidth = isLandscape 
    ? clamp(Math.round(width * 0.75), 680, 1100) 
    : clamp(Math.round(width * 0.94), 440, contentMaxWidth);

  const [printStatus, setPrintStatus] = useState<'IDLE' | 'PRINTING' | 'DONE' | 'ERROR'>('PRINTING');
  const [printMessage, setPrintMessage] = useState<string>('Auto-printing receipt...');
  const [countdown, setCountdown] = useState<number>(30);
  const hasAutoPrintedRef = useRef<boolean>(false);

  const isDealer = order.userType === 'DEALER';

  // Automatic Kiosk Receipt Printing upon successful order placement
  const executePrint = async (isManual = false) => {
    setPrintStatus('PRINTING');
    setPrintMessage(isManual ? 'Printing bill ticket...' : 'Auto-printing receipt on thermal printer...');
    try {
      const res = await printKioskReceipt(order);
      if (res.success && res.printedVia !== 'OFFLINE_FALLBACK' && res.printedVia !== 'NONE') {
        setPrintStatus('DONE');
        if (res.printer) {
          setPrintMessage(`✓ Receipt printed via ${res.printer} (${res.ip || 'LAN'}:${res.port || 9100})`);
        } else {
          setPrintMessage('✓ Bill ticket printed successfully!');
        }
      } else {
        if (Platform.OS === 'web') {
          triggerBrowserReceiptPrint(order);
          setPrintStatus('DONE');
          setPrintMessage('✓ Bill ticket opened via print dialog');
        } else {
          setPrintStatus('ERROR');
          setPrintMessage(res.message || 'Thermal printer unreachable. Tap button to retry print.');
        }
      }
    } catch (err: any) {
      console.warn('Kiosk auto print receipt fallback:', err?.message);
      if (Platform.OS === 'web') {
        triggerBrowserReceiptPrint(order);
        setPrintStatus('DONE');
        setPrintMessage('✓ Bill ticket printed via station receipt printer');
      } else {
        setPrintStatus('ERROR');
        setPrintMessage(err?.message || 'Printer error. Tap button below to retry.');
      }
    }
  };

  useEffect(() => {
    if (!hasAutoPrintedRef.current) {
      hasAutoPrintedRef.current = true;
      executePrint(false);
    }
  }, []);

  useEffect(() => {
    const timer = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (countdown === 0) {
      onNewCustomer();
    }
  }, [countdown, onNewCustomer]);

  const rawMobile = (order.customerDetails?.mobileNumber || '').replace(/\D/g, '');
  const formattedMobile = rawMobile.length >= 8 
    ? `+65 ${rawMobile}` 
    : (order.customerDetails?.mobileNumber && order.customerDetails.mobileNumber !== '-' 
        ? order.customerDetails.mobileNumber 
        : 'Not provided');

  const isWalkIn = !order.customerDetails?.vehicleNumber || order.customerDetails.vehicleNumber === 'WALK-IN';
  const displayPlate = isWalkIn ? 'WALK-IN' : order.customerDetails.vehicleNumber;
  const isPaid = String(order.paymentStatus).toUpperCase() === 'PAID';
  const isCredit = String(order.paymentMode || '').toUpperCase() === 'CREDIT';
  const vehicleImgSource = getVehicleImageSource(order.vehicle);

  return (
    <View style={styles.container}>
      <KioskBackground />
      {/* Top Center Logo & Header */}
      <KioskTopHeader
        subtitle={isCredit ? "DEALER CREDIT AUTHORIZED" : "ORDER CONFIRMED & QUEUED"}
        screenName="Page6SuccessScreen.tsx"
        onExitToPos={onExitToPos}
      />

      {/* Main Title & Status Prompt Header */}
      <View style={styles.promptHeader}>
        <Text style={styles.mainTitle}>
          {isCredit ? "Dealer Credit Registered" : "Order Placed Successfully!"}
        </Text>
        <View style={[styles.titleUnderlineAccent, { backgroundColor: kioskTheme.primary }]} />
      </View>

      {/* Main Content Area - RESPONSIVE & BALANCED */}
      <ScrollView 
        style={styles.scrollView} 
        contentContainerStyle={[
          styles.scrollContent, 
          { paddingHorizontal: horizontalPadding }, 
          isTallKiosk && { paddingVertical: 28 }
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={[styles.portraitContainer, { maxWidth: dynamicPassMaxWidth, width: '100%' }]}>
          {/* THE UNIFIED DIGITAL QUEUE PASS */}
          <View style={[styles.unifiedPassCard, isTallKiosk && styles.unifiedPassCardTall]}>
            <View style={[styles.passTopAccent, { backgroundColor: kioskTheme.primary }]} />

            {/* TOP TICKET SECTION: QUEUE NUMBER HERO */}
            <View style={styles.passHeroSection}>
              <View style={styles.passHeaderRow}>
                <View style={styles.passBadge}>
                  <Ionicons name="receipt" size={14} color={kioskTheme.primary} />
                  <Text style={styles.passBadgeText}>OFFICIAL QUEUE PASS</Text>
                </View>
                <View style={styles.liveQueuePill}>
                  <View style={styles.livePulseDot} />
                  <Text style={styles.liveQueueText}>BAY QUEUE ACTIVE</Text>
                </View>
              </View>

              {/* Pedestal with Bill / Queue Number */}
              <View style={styles.billPedestal}>
                <Text style={styles.billPedestalLabel}>YOUR BILL / QUEUE NUMBER</Text>
                <Text style={styles.billPedestalNumber}>{order.billNumber}</Text>
                <View style={styles.billHintRow}>
                  <Ionicons name="information-circle-outline" size={13} color="#94A3B8" />
                  <Text style={styles.billHintText}>
                    Keep your receipt or quote this number at Bay #01
                  </Text>
                </View>
              </View>
            </View>

            {/* Serrated Perforated Divider */}
            <View style={styles.perforationContainer}>
              <View style={styles.notchLeft} />
              <View style={styles.perforationLine} />
              <View style={styles.notchRight} />
            </View>

            {/* BOTTOM SECTION: VEHICLE & ORDER BREAKDOWN */}
            <View style={styles.passBodySection}>
              {/* Showroom Vehicle & Package Spotlight */}
              <View style={styles.vehicleSpotlight}>
                <View style={styles.vehicleImageBox}>
                  {vehicleImgSource ? (
                    <Image
                      source={vehicleImgSource}
                      style={styles.vehicleImage}
                      resizeMode="contain"
                    />
                  ) : (
                    <Ionicons name="car-sport" size={28} color={kioskTheme.primary} />
                  )}
                </View>
                <View style={styles.vehicleInfoCol}>
                  <Text style={styles.spotlightPkgName}>{order.selectedPackage?.name || 'Wash Service'}</Text>
                  <Text style={styles.spotlightVehType}>{order.vehicle?.name || 'Standard Vehicle'}</Text>
                  <View style={styles.plateRow}>
                    {isWalkIn ? (
                      <View style={styles.walkInPlatePill}>
                        <Text style={styles.walkInPlateText}>WALK-IN</Text>
                      </View>
                    ) : (
                      <View style={styles.sgPlatePill}>
                        <Text style={styles.sgTag}>SG</Text>
                        <Text style={styles.sgPlateNumber}>{displayPlate}</Text>
                      </View>
                    )}
                  </View>
                </View>
              </View>

              {/* Meta Details Grid */}
              <View style={styles.metaGrid}>
                {isDealer && order.selectedDealer && (
                  <>
                    <View style={styles.metaRow}>
                      <Text style={styles.metaLabel}>Authorized Dealer</Text>
                      <Text style={[styles.metaValue, { color: '#D97706', fontWeight: '800' }]}>
                        {order.selectedDealer.name}
                      </Text>
                    </View>
                    <View style={styles.metaDivider} />
                  </>
                )}

                {Boolean(order.additionalServices) && (
                  <>
                    <View style={styles.metaRow}>
                      <Text style={styles.metaLabel}>Add-on Services</Text>
                      <Text style={styles.metaValue}>{order.additionalServices}</Text>
                    </View>
                    <View style={styles.metaDivider} />
                  </>
                )}

                <View style={styles.metaRow}>
                  <Text style={styles.metaLabel}>{isDealer ? "Driver / Rep" : "Customer Name"}</Text>
                  <Text style={styles.metaValue}>
                    {(!order.customerDetails?.customerName || order.customerDetails.customerName === 'Walk-in Customer') ? 'Walk-in' : order.customerDetails.customerName}
                  </Text>
                </View>
                <View style={styles.metaDivider} />

                <View style={styles.metaRow}>
                  <Text style={styles.metaLabel}>Contact Mobile</Text>
                  <Text style={[styles.metaValue, formattedMobile === 'Not provided' && { color: '#94A3B8', fontWeight: '500' }]}>
                    {formattedMobile}
                  </Text>
                </View>
                <View style={styles.metaDivider} />

                <View style={styles.metaRow}>
                  <Text style={styles.metaLabel}>Payment</Text>
                  <View style={styles.paymentBadgesRow}>
                    <View style={[styles.payModePill, isCredit && styles.creditPayModePill]}>
                      <Text style={[styles.payModePillText, isCredit && styles.creditPayModePillText]}>
                        {order.paymentMode || 'CASH'}
                      </Text>
                    </View>
                    <View style={[styles.paidPill, isCredit ? styles.pendingPill : (!isPaid && styles.pendingPill)]}>
                      <Ionicons 
                        name={isCredit ? "business-outline" : (isPaid ? "checkmark-circle" : "time-outline")} 
                        size={12} 
                        color={isCredit ? "#2563EB" : (isPaid ? "#059669" : "#D97706")} 
                      />
                      <Text style={[styles.paidPillText, isCredit ? { color: '#2563EB' } : (!isPaid && styles.pendingPillText)]}>
                        {isCredit ? 'CREDIT' : (order.paymentStatus || (isPaid ? 'PAID' : 'PENDING'))}
                      </Text>
                    </View>
                  </View>
                </View>
              </View>

              {/* Total Banner */}
              <View style={[styles.totalBanner, { backgroundColor: kioskTheme.primaryLight, borderColor: `${kioskTheme.primary}33` }]}>
                {(() => {
                  const effectiveGstRate = order.gstPercent ?? getCachedGstRate();
                  const totalVal = Number((order.totalAmount || 0).toFixed(2));
                  const gstVal = Number((order.gstAmount || 0).toFixed(2));
                  const discVal = Number((order.discountAmount || 0).toFixed(2));
                  const promoCode = order.appliedPromoCode || order.customerDetails?.promoCode || null;
                  const origVal = Number((order.originalAmount ?? (totalVal + discVal)).toFixed(2));
                  const baseVal = Number((origVal - gstVal).toFixed(2));
                  return (
                    <View>
                      <Text style={[styles.totalBannerLabel, { color: kioskTheme.primaryDark }]}>
                        {isCredit ? "TOTAL BILLED TO ACCOUNT" : (isPaid ? "TOTAL AMOUNT PAID" : "TOTAL AMOUNT DUE (PAY AT COUNTER)")}
                      </Text>
                      <Text style={[styles.totalBannerGst, { color: kioskTheme.primaryDark }]}>
                        Base: ${baseVal.toFixed(2)}
                        {effectiveGstRate > 0 || gstVal > 0 ? ` • GST (${effectiveGstRate}%): $${gstVal.toFixed(2)}` : ''}
                        {discVal > 0 ? ` • ${promoCode ? `${promoCode} ` : ''}Discount: -$${discVal.toFixed(2)}` : ''}
                      </Text>
                    </View>
                  );
                })()}
                <Text style={[styles.totalBannerPrice, { color: kioskTheme.primary }]}>${(order.totalAmount || 0).toFixed(2)}</Text>
              </View>

              {/* Thermal Receipt Print Status & Actions */}
              <View style={[
                styles.printStatusBox,
                printStatus === 'ERROR' && styles.printStatusBoxError,
                printStatus === 'DONE' && styles.printStatusBoxSuccess,
              ]}>
                <View style={styles.printStatusLeft}>
                  {printStatus === 'PRINTING' ? (
                    <ActivityIndicator size="small" color={kioskTheme.primary} />
                  ) : printStatus === 'DONE' ? (
                    <Ionicons name="checkmark-circle" size={20} color="#16A34A" />
                  ) : (
                    <Ionicons name="alert-circle" size={20} color="#DC2626" />
                  )}
                  <Text style={[
                    styles.printStatusMsg,
                    printStatus === 'ERROR' && styles.printStatusMsgError,
                    printStatus === 'DONE' && styles.printStatusMsgSuccess,
                  ]} numberOfLines={2}>
                    {printMessage}
                  </Text>
                </View>

                {printStatus !== 'PRINTING' && (
                  <TouchableOpacity
                    style={[
                      styles.printRetryBtn,
                      printStatus === 'DONE' && styles.printReprintBtn,
                    ]}
                    onPress={() => executePrint(true)}
                    activeOpacity={0.8}
                  >
                    <Ionicons 
                      name={printStatus === 'DONE' ? "print-outline" : "refresh-outline"} 
                      size={14} 
                      color={printStatus === 'DONE' ? "#334155" : "#FFFFFF"} 
                    />
                    <Text style={[
                      styles.printRetryBtnText,
                      printStatus === 'DONE' && styles.printReprintBtnText,
                    ]}>
                      {printStatus === 'DONE' ? 'Reprint Ticket' : 'Retry Print'}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          </View>

          {/* Centered Start New Order Button */}
          <TouchableOpacity
            style={[styles.actionBtn, { backgroundColor: kioskTheme.primary }]}
            onPress={onNewCustomer}
            activeOpacity={0.88}
          >
            <Text style={styles.actionBtnText}>Start New Order</Text>
          </TouchableOpacity>

          {/* Auto return countdown */}
          <View style={styles.autoReturnRow}>
            <Ionicons name="time-outline" size={13} color="#94A3B8" />
            <Text style={styles.autoReturnText}>
              Kiosk returns to home in <Text style={[styles.countdownHighlight, { color: kioskTheme.primary }]}>{countdown}s</Text>
            </Text>
          </View>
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
    fontSize: 22,
    fontWeight: '900',
    color: '#0F172A',
    letterSpacing: 0.3,
  },
  titleUnderlineAccent: {
    width: 36,
    height: 3,
    backgroundColor: RED_BAY_COLORS.primary,
    borderRadius: 2,
    marginTop: 6,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingVertical: 16,
    paddingHorizontal: 16,
    alignItems: 'center',
    flexGrow: 1,
  },
  portraitContainer: {
    width: '100%',
    gap: 14,
  },

  /* Unified Pass Card */
  unifiedPassCard: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    position: 'relative',
    overflow: 'hidden',
    ...makeShadow('#000000', { width: 0, height: 6 }, 0.06, 14, 3),
  },
  unifiedPassCardTall: {
    borderRadius: 28,
  },
  passTopAccent: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 4,
    backgroundColor: RED_BAY_COLORS.primary,
  },
  passHeroSection: {
    padding: 18,
    gap: 12,
  },
  passHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingBottom: 4,
  },
  passBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  passBadgeText: {
    fontSize: 11.5,
    fontWeight: '900',
    color: '#0F172A',
    letterSpacing: 0.5,
  },
  liveQueuePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  livePulseDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#10B981',
  },
  liveQueueText: {
    fontSize: 9.5,
    fontWeight: '900',
    color: '#047857',
    letterSpacing: 0.5,
  },
  billPedestal: {
    backgroundColor: '#0F172A',
    borderRadius: 18,
    paddingVertical: 18,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    borderWidth: 1,
    borderColor: '#1E293B',
    ...makeShadow('#000000', { width: 0, height: 4 }, 0.15, 8, 2),
  },
  billPedestalLabel: {
    fontSize: 10,
    fontWeight: '900',
    color: '#94A3B8',
    letterSpacing: 1.4,
  },
  billPedestalNumber: {
    fontSize: 28,
    fontWeight: '900',
    color: '#FFFFFF',
    letterSpacing: 1.8,
    fontFamily: Platform.OS === 'web' ? 'monospace' : undefined,
    marginVertical: 2,
  },
  billHintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 2,
  },
  billHintText: {
    fontSize: 10.5,
    color: '#94A3B8',
    fontWeight: '600',
  },

  /* Perforation Line & Notches */
  perforationContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 20,
    marginHorizontal: -1.5,
    position: 'relative',
  },
  notchLeft: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    marginLeft: -10,
    borderRightWidth: 1.5,
    borderRightColor: '#E2E8F0',
  },
  perforationLine: {
    flex: 1,
    height: 1,
    borderStyle: 'dashed',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    marginHorizontal: 8,
  },
  notchRight: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    marginRight: -10,
    borderLeftWidth: 1.5,
    borderLeftColor: '#E2E8F0',
  },

  /* Pass Body Breakdown */
  passBodySection: {
    padding: 18,
    paddingTop: 10,
    gap: 12,
  },
  vehicleSpotlight: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: 16,
    padding: 12,
    gap: 12,
    borderWidth: 1,
    borderColor: '#EDF2F7',
  },
  vehicleImageBox: {
    width: 86,
    height: 58,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 4,
    overflow: 'hidden',
  },
  vehicleImage: {
    width: '100%',
    height: '100%',
  },
  vehicleInfoCol: {
    flex: 1,
    gap: 2,
  },
  spotlightPkgName: {
    fontSize: 16,
    fontWeight: '900',
    color: '#0F172A',
    letterSpacing: 0.2,
  },
  spotlightVehType: {
    fontSize: 12,
    fontWeight: '600',
    color: '#64748B',
  },
  plateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 2,
  },
  sgPlatePill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#0F172A',
    borderRadius: 6,
    overflow: 'hidden',
  },
  sgTag: {
    backgroundColor: RED_BAY_COLORS.primary,
    color: '#FFFFFF',
    fontSize: 9.5,
    fontWeight: '900',
    paddingHorizontal: 6,
    paddingVertical: 2,
    letterSpacing: 0.5,
  },
  sgPlateNumber: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '900',
    paddingHorizontal: 8,
    paddingVertical: 2,
    letterSpacing: 0.8,
  },
  walkInPlatePill: {
    backgroundColor: '#0F172A',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 2.5,
  },
  walkInPlateText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 0.6,
  },

  /* Meta Grid */
  metaGrid: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#F1F5F9',
    paddingHorizontal: 14,
    paddingVertical: 4,
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
  },
  metaLabel: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#64748B',
  },
  metaValue: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0F172A',
  },
  metaDivider: {
    height: 1,
    backgroundColor: '#F1F5F9',
  },
  paymentBadgesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  payModePill: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  creditPayModePill: {
    backgroundColor: '#FEF3C7',
  },
  payModePillText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#334155',
  },
  creditPayModePillText: {
    color: '#92400E',
  },
  paidPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  paidPillText: {
    fontSize: 10.5,
    fontWeight: '900',
    color: '#059669',
    letterSpacing: 0.5,
  },
  pendingPill: {
    backgroundColor: '#FEF3C7',
    borderColor: '#FDE68A',
  },
  pendingPillText: {
    color: '#B45309',
  },

  /* Total Banner */
  totalBanner: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#FFF1F2',
    borderRadius: 16,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderWidth: 1.5,
    borderColor: '#FFE4E6',
  },
  totalBannerLabel: {
    fontSize: 11,
    fontWeight: '900',
    color: '#9F1239',
    letterSpacing: 0.6,
  },
  totalBannerGst: {
    fontSize: 10.5,
    fontWeight: '600',
    color: '#BE123C',
    marginTop: 2,
  },
  totalBannerPrice: {
    fontSize: 24,
    fontWeight: '900',
    color: RED_BAY_COLORS.primary,
    letterSpacing: 0.3,
  },

  /* Print Status Box */
  printStatusBox: {
    marginTop: 12,
    backgroundColor: '#F1F5F9',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 8,
  },
  printStatusBoxSuccess: {
    backgroundColor: '#F0FDF4',
    borderColor: '#DCFCE7',
  },
  printStatusBoxError: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FEE2E2',
  },
  printStatusLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  printStatusMsg: {
    fontSize: 12,
    fontWeight: '700',
    color: '#475569',
    flex: 1,
  },
  printStatusMsgSuccess: {
    color: '#15803D',
  },
  printStatusMsgError: {
    color: '#B91C1C',
  },
  printRetryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#DC2626',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
  },
  printReprintBtn: {
    backgroundColor: '#E2E8F0',
  },
  printRetryBtnText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  printReprintBtnText: {
    color: '#334155',
  },

  /* Action Button & Countdown */
  actionBtn: {
    width: '100%',
    backgroundColor: RED_BAY_COLORS.primary,
    borderRadius: 18,
    paddingVertical: 16,
    alignItems: 'center',
    justifyContent: 'center',
    ...makeShadow(RED_BAY_COLORS.primary, { width: 0, height: 6 }, 0.25, 12, 3),
  },
  actionBtnText: {
    fontSize: 16,
    fontWeight: '900',
    color: '#FFFFFF',
    letterSpacing: 0.5,
  },
  autoReturnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 4,
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
  },
  autoReturnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
  },
  countdownHighlight: {
    color: RED_BAY_COLORS.primary,
    fontWeight: '800',
  },
});
