import React, { useEffect, useState, useMemo, useRef } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Print from 'expo-print';
import { PosOrder } from '../../../types/pos.types';
import { fetchAllAddons, ServiceAddonRecord } from '../../../services/masterApi';
import {
  fetchPaymodes,
  PayModeOption,
  fetchOrderAddons,
  OrderAddonsSummary,
  addPendingOrderAddons,
  payOrderAddonsDirect,
  payOrderAddonsYeahPay,
  AddonSelectionItem,
} from '../../../services/carwashOrderApi';
import { getAddonCategoryMeta } from '../../kiosk/screens/Page3ServiceScreen';
import { printOrderReceipt, triggerBrowserReceiptPrint } from '../../../services/printerApi';
import { openCashDrawerApi } from '../../../services/cashDrawerApi';
import { validatePromoCodeApi, PromoValidationResult } from '../../../services/promoCodeApi';
import { useAuthStore } from '../../auth/store/authStore';
import { RED_BAY_COLORS } from '../../../theme/colors';

interface AddServiceModalProps {
  visible: boolean;
  order: PosOrder | null;
  initialMode?: 'SELECT' | 'SETTLE_PENDING';
  onClose: () => void;
  onSuccess: (message?: string, settledAtClose?: boolean) => void;
}

export const AddServiceModal: React.FC<AddServiceModalProps> = ({
  visible,
  order,
  initialMode = 'SELECT',
  onClose,
  onSuccess,
}) => {
  const loggedInUser = useAuthStore((s) => s.user);
  const actorName = loggedInUser?.userName || 'Staff';

  const [step, setStep] = useState<'SELECT' | 'PAYMENT' | 'SUCCESS'>('SELECT');
  const [addons, setAddons] = useState<ServiceAddonRecord[]>([]);
  const [loadingAddons, setLoadingAddons] = useState(false);
  const [quantities, setQuantities] = useState<Record<number, number>>({});

  const [orderSummary, setOrderSummary] = useState<OrderAddonsSummary | null>(null);
  const [paymodes, setPaymodes] = useState<PayModeOption[]>([]);
  const [selectedPayMode, setSelectedPayMode] = useState<string>('CASH');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const submitLockRef = useRef(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [idempotencyKey, setIdempotencyKey] = useState<string>('');
  const [paymentResult, setPaymentResult] = useState<any>(null);
  const [cashTenderedStr, setCashTenderedStr] = useState<string>('');
  const [promoInput, setPromoInput] = useState<string>('');
  const [appliedPromo, setAppliedPromo] = useState<PromoValidationResult | null>(null);
  const [promoLoading, setPromoLoading] = useState<boolean>(false);
  const [promoError, setPromoError] = useState<string>('');

  useEffect(() => {
    if (!visible || !order) return;

    const numericId = order.orderId || Number(order.id);
    setErrorMsg('');
    setPaymentResult(null);
    setCashTenderedStr('');
    setPromoInput('');
    setAppliedPromo(null);
    setPromoError('');
    setQuantities({});
    setIdempotencyKey(`ADD-${numericId}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
    setStep(initialMode === 'SETTLE_PENDING' ? 'PAYMENT' : 'SELECT');

    setLoadingAddons(true);
    Promise.all([
      fetchAllAddons(true).catch(() => []),
      fetchOrderAddons(numericId).catch(() => null),
      fetchPaymodes(false).catch(() => []),
    ])
      .then(([addonList, summary, pms]) => {
        const filteredAddons = (addonList || []).filter((a) => a.isActive);
        setAddons(filteredAddons);
        setOrderSummary(summary);
        const activePms = (pms || []).filter((p) => p.active && p.payMode.toUpperCase() !== 'CREDIT');
        setPaymodes(activePms);
        if (activePms.length > 0) {
          const cashMode = activePms.find((p) => p.payMode.toUpperCase() === 'CASH');
          setSelectedPayMode(cashMode ? cashMode.payMode : activePms[0].payMode);
        }
      })
      .finally(() => setLoadingAddons(false));
  }, [visible, order, initialMode]);

  const isDealer = Boolean(order?.isDealer);

  const selectedItemsList = useMemo(() => {
    return addons
      .filter((a) => (quantities[a.addonId] || 0) > 0)
      .map((a) => {
        const qty = quantities[a.addonId] || 1;
        const unitPrice = isDealer && a.dealerPrice != null ? Number(a.dealerPrice) : Number(a.customerPrice);
        return {
          addonId: a.addonId,
          addonName: a.addonName,
          quantity: qty,
          unitPrice,
          lineTotal: Number((unitPrice * qty).toFixed(2)),
        };
      });
  }, [addons, quantities, isDealer]);

  const newAddonsTotal = useMemo(
    () => Number(selectedItemsList.reduce((sum, i) => sum + i.lineTotal, 0).toFixed(2)),
    [selectedItemsList]
  );

  const pendingPayments = useMemo(
    () => (orderSummary?.payments || []).filter((p) => p.paymentStatus === 'PENDING'),
    [orderSummary]
  );

  const pendingDetails = useMemo(
    () => (orderSummary?.details || []).filter((d) => d.paymentStatus === 'PENDING'),
    [orderSummary]
  );

  const isSettlingPending = initialMode === 'SETTLE_PENDING';
  const additionalPayable = isSettlingPending
    ? Number((orderSummary?.pendingAddonTotal || order?.pendingAddonAmount || 0).toFixed(2))
    : newAddonsTotal;

  const originalOrderAmount = orderSummary
    ? orderSummary.originalOrderTotal
    : Number((order?.totalAmount || 0).toFixed(2));
  const alreadyPaidAddons = orderSummary ? orderSummary.paidAddonTotal : Number(order?.paidAddonAmount || 0);
  const updatedOrderTotal = Number((originalOrderAmount + alreadyPaidAddons + additionalPayable).toFixed(2));

  const toggleAddon = (addonId: number) => {
    setQuantities((prev) => {
      const cur = prev[addonId] || 0;
      if (cur > 0) {
        const next = { ...prev };
        delete next[addonId];
        return next;
      }
      return { ...prev, [addonId]: 1 };
    });
  };

  const handleAddToBillPending = async () => {
    if (!order || selectedItemsList.length === 0 || submitLockRef.current) return;
    submitLockRef.current = true;
    setIsSubmitting(true);
    setErrorMsg('');

    try {
      const numericId = order.orderId || Number(order.id);
      const items: AddonSelectionItem[] = selectedItemsList.map((i) => ({
        addonId: i.addonId,
        quantity: i.quantity,
      }));
      await addPendingOrderAddons(numericId, {
        items,
        idempotencyKey,
        addedBy: actorName,
      });
      onSuccess(`Added $${newAddonsTotal.toFixed(2)} to bill (to be paid at Close Bill).`, false);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to add services to bill.');
      setIdempotencyKey(`ADD-${order.orderId || order.id}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
    } finally {
      submitLockRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleApplyAddonPromo = async () => {
    const code = promoInput.trim();
    if (!code) {
      setPromoError('Please enter a promo code.');
      return;
    }
    setPromoLoading(true);
    setPromoError('');
    try {
      const res = await validatePromoCodeApi({
        promoCode: code,
        orderAmount: additionalPayable,
      });
      if (!res.valid) {
        setAppliedPromo(null);
        setPromoError(res.message || 'Invalid promo code.');
        return;
      }
      setAppliedPromo(res);
      setCashTenderedStr('');
    } catch (err: any) {
      setAppliedPromo(null);
      setPromoError(err?.message || 'Unable to validate promo code.');
    } finally {
      setPromoLoading(false);
    }
  };

  const handleRemoveAddonPromo = () => {
    setAppliedPromo(null);
    setPromoInput('');
    setPromoError('');
    setCashTenderedStr('');
  };

  const addonPromoDiscount = appliedPromo?.valid ? Number(appliedPromo.discountAmount || 0) : 0;
  const netAdditionalPayable = Math.max(0, Number((additionalPayable - addonPromoDiscount).toFixed(2)));

  const handleProcessCombinedPayment = async () => {
    if (!order || additionalPayable <= 0 || submitLockRef.current) return;
    submitLockRef.current = true;
    setIsSubmitting(true);
    setErrorMsg('');

    try {
      const numericId = order.orderId || Number(order.id);
      const modeObj = paymodes.find((p) => p.payMode === selectedPayMode);
      const isYeahPay = Boolean(
        modeObj?.yeahPayEnabled ||
          selectedPayMode.toUpperCase().includes('YEAHPAY') ||
          selectedPayMode.toUpperCase().includes('CARD') ||
          selectedPayMode.toUpperCase().includes('QR') ||
          selectedPayMode.toUpperCase().includes('PAYNOW')
      );

      const promoPayload = appliedPromo?.valid && appliedPromo.promoCode
        ? { promoCode: appliedPromo.promoCode }
        : {};

      const payload = isSettlingPending
        ? {
            payMode: selectedPayMode,
            pendingPaymentIds: pendingPayments.map((p) => p.addonPaymentId),
            idempotencyKey,
            processedBy: actorName,
            ...promoPayload,
          }
        : {
            payMode: selectedPayMode,
            items: selectedItemsList.map((i) => ({ addonId: i.addonId, quantity: i.quantity })),
            idempotencyKey,
            processedBy: actorName,
            ...promoPayload,
          };

      const res = isYeahPay
        ? await payOrderAddonsYeahPay(numericId, payload)
        : await payOrderAddonsDirect(numericId, payload);

      setPaymentResult(res);
      setStep('SUCCESS');

      // Open physical cash drawer automatically for CASH add-on payments (non-blocking; respects Backoffice ON/OFF)
      if (String(selectedPayMode || '').trim().toUpperCase() === 'CASH') {
        openCashDrawerApi({
          actionType: 'Cash Sale',
          actionReason: 'POS Additional Service Cash Payment',
          amount: netAdditionalPayable,
          remarks: `Add-ons Order #${order.orderNumber}${appliedPromo?.promoCode ? ` (${appliedPromo.promoCode})` : ''}`,
          source: 'POS',
        }).catch(() => {});
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Payment failed. Your selection is preserved—you can safely retry.');
      // Generate new idempotency key for retry after a failure
      setIdempotencyKey(`ADD-${order.orderId || order.id}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
    } finally {
      submitLockRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handlePrintAddonReceipt = async () => {
    if (!order) return;
    const paidItems = paymentResult?.items || (isSettlingPending ? pendingDetails : selectedItemsList);
    const addonSummaryText = (paidItems || [])
      .map((i: any) => `${i.addonName}${i.quantity > 1 ? ` x${i.quantity}` : ''} ($${Number(i.lineTotal).toFixed(2)})`)
      .join(', ');

    const receiptPayload = {
      orderNo: `${order.orderNumber} (ADD-ONS)`,
      billNumber: `${order.orderNumber} (ADD-ONS)`,
      customerName: order.customerName,
      vehicleNumber: order.vehiclePlate,
      packageName: 'Additional Services (À La Carte)',
      packagePrice: additionalPayable,
      additionalServices: addonSummaryText,
      additionalAmount: 0,
      gstAmount: Number(paymentResult?.gstAmount || 0),
      totalAmount: additionalPayable,
      payMode: selectedPayMode,
      paymentMode: selectedPayMode,
      paymentStatus: 'PAID',
      createdDate: new Date().toISOString(),
    };

    try {
      const res = await printOrderReceipt(receiptPayload, { isReprint: false });
      if (!res.success) {
        if (Platform.OS === 'web') {
          triggerBrowserReceiptPrint(receiptPayload);
        } else {
          setErrorMsg(res.message || 'Thermal printer offline or unreachable.');
        }
      }
    } catch (e: any) {
      if (Platform.OS === 'web') {
        triggerBrowserReceiptPrint(receiptPayload);
      } else {
        setErrorMsg(e?.message || 'Failed to print add-on receipt.');
      }
    }
  };

  if (!order) return null;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          {/* Header */}
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.headerTitle}>
                {step === 'SELECT'
                  ? 'Add À La Carte Services'
                  : step === 'PAYMENT'
                  ? isSettlingPending
                    ? 'Settle Pending Add-ons (Close Bill)'
                    : 'Additional Services Payment'
                  : 'Additional Payment Confirmed'}
              </Text>
              <Text style={styles.headerSub}>
                Order #{order.orderNumber} • {order.vehiclePlate} • {order.customerName}
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn} disabled={isSubmitting}>
              <Ionicons name="close" size={20} color="#64748B" />
            </TouchableOpacity>
          </View>

          {errorMsg ? (
            <View style={styles.errorBanner}>
              <Ionicons name="alert-circle" size={18} color="#DC2626" />
              <Text style={styles.errorText}>{errorMsg}</Text>
            </View>
          ) : null}

          {/* STEP 1: SELECT A LA CARTE ADD-ONS */}
          {step === 'SELECT' && (
            <>
              <ScrollView style={styles.bodyScroll} contentContainerStyle={{ paddingBottom: 16 }}>
                <View style={styles.orderMiniBar}>
                  <Text style={styles.orderMiniLabel}>
                    Original Package: <Text style={{ fontWeight: '700', color: '#0F172A' }}>{order.packageName}</Text>
                  </Text>
                  <Text style={styles.orderMiniPaid}>
                    Original Paid: ${originalOrderAmount.toFixed(2)}
                  </Text>
                </View>

                {loadingAddons ? (
                  <View style={styles.centerBox}>
                    <ActivityIndicator size="large" color={RED_BAY_COLORS.primary} />
                    <Text style={styles.loadingText}>Loading À La Carte services...</Text>
                  </View>
                ) : addons.length === 0 ? (
                  <View style={styles.centerBox}>
                    <Ionicons name="sparkles-outline" size={32} color="#94A3B8" />
                    <Text style={styles.loadingText}>No additional À La Carte services available.</Text>
                  </View>
                ) : (
                  <View style={{ gap: 16 }}>
                    {[
                      {
                        title: 'Exterior',
                        items: addons.filter(
                          (a) =>
                            !(a.category || '').toUpperCase().includes('INTERIOR') &&
                            !a.addonName.toLowerCase().includes('interior')
                        ),
                      },
                      {
                        title: 'Interior',
                        items: addons.filter(
                          (a) =>
                            (a.category || '').toUpperCase().includes('INTERIOR') ||
                            a.addonName.toLowerCase().includes('interior')
                        ),
                      },
                    ]
                      .filter((sec) => sec.items.length > 0)
                      .map((sec) => (
                        <View key={sec.title} style={{ gap: 8 }}>
                          <Text
                            style={{
                              fontSize: 13,
                              fontWeight: '800',
                              color: '#0F172A',
                              textTransform: 'uppercase',
                              letterSpacing: 0.5,
                            }}
                          >
                            {sec.title} ({sec.items.length})
                          </Text>
                          <View style={styles.addonGrid}>
                            {sec.items.map((addon) => {
                              const qty = quantities[addon.addonId] || 0;
                              const selected = qty > 0;
                              const price =
                                isDealer && addon.dealerPrice != null
                                  ? Number(addon.dealerPrice)
                                  : Number(addon.customerPrice);
                              const meta = getAddonCategoryMeta(addon.category || sec.title);

                              return (
                                <TouchableOpacity
                                  key={addon.addonId}
                                  style={[styles.addonCard, selected && styles.addonCardSelected]}
                                  onPress={() => toggleAddon(addon.addonId)}
                                  activeOpacity={0.8}
                                >
                                  <View style={{ flex: 1 }}>
                                    <View style={styles.addonTopRow}>
                                      <View style={[styles.catBadge, { backgroundColor: meta.chipBg, borderColor: meta.chipBorder }]}>
                                        <Text style={[styles.catBadgeText, { color: meta.color }]}>
                                          {sec.title.toUpperCase()}
                                        </Text>
                                      </View>
                                      <Text style={styles.addonPrice}>+${price.toFixed(2)}</Text>
                                    </View>
                                    <Text style={styles.addonName} numberOfLines={2}>{addon.addonName}</Text>
                                    {addon.description ? (
                                      <Text style={styles.addonDesc} numberOfLines={2}>
                                        {addon.description}
                                      </Text>
                                    ) : null}
                                  </View>

                                  <View style={[styles.selectPill, selected && styles.selectPillSelected]}>
                                    <Ionicons
                                      name={selected ? 'checkmark-circle' : 'add-circle-outline'}
                                      size={16}
                                      color={selected ? '#FFFFFF' : '#475569'}
                                    />
                                    <Text style={[styles.selectPillText, selected && styles.selectPillTextSelected]}>
                                      {selected ? 'Selected' : 'Select'}
                                    </Text>
                                  </View>
                                </TouchableOpacity>
                              );
                            })}
                          </View>
                        </View>
                      ))}
                  </View>
                )}
              </ScrollView>

              <View style={styles.footer}>
                <View style={styles.footerSummaryRow}>
                  <Text style={styles.footerSummaryLabel}>
                    Selected ({selectedItemsList.length} {selectedItemsList.length === 1 ? 'service' : 'services'})
                  </Text>
                  <Text style={styles.footerSummaryAmount}>+${newAddonsTotal.toFixed(2)}</Text>
                </View>

                <View style={styles.footerBtnRow}>
                  <TouchableOpacity
                    style={[styles.btnOutline, (selectedItemsList.length === 0 || isSubmitting) && styles.btnDisabled]}
                    onPress={handleAddToBillPending}
                    disabled={selectedItemsList.length === 0 || isSubmitting}
                  >
                    <Ionicons name="time-outline" size={16} color="#0F172A" />
                    <Text style={styles.btnOutlineText}>Add to Bill (Pay at Close)</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.btnPrimary, (selectedItemsList.length === 0 || isSubmitting) && styles.btnDisabled]}
                    onPress={() => setStep('PAYMENT')}
                    disabled={selectedItemsList.length === 0 || isSubmitting}
                  >
                    <Ionicons name="card-outline" size={16} color="#FFFFFF" />
                    <Text style={styles.btnPrimaryText}>Pay Now (${newAddonsTotal.toFixed(2)})</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </>
          )}

          {/* STEP 2: COMBINED ADDITIONAL PAYMENT SUMMARY */}
          {step === 'PAYMENT' && (
            <>
              <ScrollView style={styles.bodyScroll} contentContainerStyle={{ paddingBottom: 16 }}>
                <View style={styles.summaryBox}>
                  <View style={styles.summaryRow}>
                    <Text style={styles.summaryLabel}>Original Order Amount</Text>
                    <Text style={styles.summaryValue}>${originalOrderAmount.toFixed(2)} (PAID)</Text>
                  </View>
                  {alreadyPaidAddons > 0 && (
                    <View style={styles.summaryRow}>
                      <Text style={styles.summaryLabel}>Previously Paid Add-ons</Text>
                      <Text style={styles.summaryValue}>${alreadyPaidAddons.toFixed(2)} (PAID)</Text>
                    </View>
                  )}

                  <View style={styles.divider} />
                  <Text style={styles.sectionHeader}>
                    {isSettlingPending ? 'Pending Add-on Services to Settle' : 'Selected Additional Services'}
                  </Text>

                  {(isSettlingPending ? pendingDetails : selectedItemsList).map((item: any, idx: number) => (
                    <View key={idx} style={styles.itemLineRow}>
                      <Text style={styles.itemLineName}>
                        • {item.addonName} {item.quantity > 1 ? `× ${item.quantity}` : ''}
                      </Text>
                      <Text style={styles.itemLinePrice}>+${Number(item.lineTotal).toFixed(2)}</Text>
                    </View>
                  ))}

                  <View style={styles.divider} />
                  {appliedPromo?.valid && addonPromoDiscount > 0 && (
                    <View style={[styles.summaryRow, { paddingVertical: 2 }]}>
                      <Text style={[styles.summaryLabel, { color: '#15803D', fontWeight: '700' }]}>
                        Promo Discount{appliedPromo.discountType === 'PERCENTAGE' && appliedPromo.discountValue != null ? ` (${appliedPromo.discountValue}%)` : ''}
                      </Text>
                      <Text style={[styles.summaryValue, { color: '#15803D', fontWeight: '800' }]}>
                        −${addonPromoDiscount.toFixed(2)}
                      </Text>
                    </View>
                  )}
                  <View style={styles.summaryRow}>
                    <Text style={styles.payableLabel}>Additional Amount Payable Now</Text>
                    <Text style={styles.payableValue}>${netAdditionalPayable.toFixed(2)}</Text>
                  </View>
                  <View style={styles.summaryRow}>
                    <Text style={styles.summaryLabel}>Updated Order Total</Text>
                    <Text style={[styles.summaryValue, { fontWeight: '800', color: '#0F172A' }]}>
                      ${(originalOrderAmount + alreadyPaidAddons + netAdditionalPayable).toFixed(2)}
                    </Text>
                  </View>
                </View>

                {/* Promo Code Discount Section */}
                <View
                  style={{
                    backgroundColor: appliedPromo?.valid ? '#F0FDF4' : '#F8FAFC',
                    borderWidth: 1,
                    borderColor: appliedPromo?.valid ? '#BBF7D0' : '#E2E8F0',
                    borderRadius: 12,
                    padding: 12,
                    marginBottom: 14,
                    gap: 8,
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Ionicons name="pricetag-outline" size={15} color={appliedPromo?.valid ? '#15803D' : '#475569'} />
                      <Text style={{ fontSize: 12.5, fontWeight: '800', color: appliedPromo?.valid ? '#14532D' : '#334155' }}>
                        Promo Code
                      </Text>
                    </View>
                    {appliedPromo?.valid && (
                      <TouchableOpacity onPress={handleRemoveAddonPromo}>
                        <Text style={{ fontSize: 12, fontWeight: '700', color: '#DC2626' }}>Remove</Text>
                      </TouchableOpacity>
                    )}
                  </View>

                  {appliedPromo?.valid ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                      <Text style={{ fontSize: 12.5, fontWeight: '700', color: '#15803D' }}>
                        {appliedPromo.promoCode} applied — You saved ${addonPromoDiscount.toFixed(2)}!
                      </Text>
                    </View>
                  ) : (
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <TextInput
                        style={{
                          flex: 1,
                          height: 38,
                          backgroundColor: '#FFFFFF',
                          borderWidth: 1,
                          borderColor: promoError ? '#FCA5A5' : '#CBD5E1',
                          borderRadius: 9,
                          paddingHorizontal: 12,
                          fontSize: 13,
                          fontWeight: '700',
                          color: '#0F172A',
                          outlineStyle: 'none',
                        } as any}
                        placeholder="Enter promo code"
                        placeholderTextColor="#94A3B8"
                        autoCapitalize="characters"
                        value={promoInput}
                        onChangeText={(txt) => {
                          setPromoInput(txt.toUpperCase());
                          if (promoError) setPromoError('');
                        }}
                        onSubmitEditing={handleApplyAddonPromo}
                      />
                      <TouchableOpacity
                        onPress={handleApplyAddonPromo}
                        disabled={promoLoading}
                        style={{
                          height: 38,
                          paddingHorizontal: 16,
                          borderRadius: 9,
                          backgroundColor: '#0F172A',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        {promoLoading ? (
                          <ActivityIndicator size="small" color="#FFFFFF" />
                        ) : (
                          <Text style={{ fontSize: 12.5, fontWeight: '800', color: '#FFFFFF' }}>Apply</Text>
                        )}
                      </TouchableOpacity>
                    </View>
                  )}

                  {promoError ? (
                    <Text style={{ fontSize: 11.5, fontWeight: '600', color: '#DC2626' }}>
                      {promoError}
                    </Text>
                  ) : null}
                </View>

                <Text style={styles.sectionHeader}>Select Payment Method</Text>
                <View style={styles.paymodeRow}>
                  {paymodes.map((pm) => {
                    const active = selectedPayMode === pm.payMode;
                    return (
                      <TouchableOpacity
                        key={pm.payMode}
                        style={[
                          styles.paymodeBtn,
                          active && { backgroundColor: '#FEF2F2', borderColor: '#DC2626' },
                        ]}
                        onPress={() => setSelectedPayMode(pm.payMode)}
                        disabled={isSubmitting}
                      >
                        <Ionicons
                          name={
                            pm.payMode.toUpperCase().includes('CARD')
                              ? 'card-outline'
                              : pm.payMode.toUpperCase().includes('QR') || pm.payMode.toUpperCase().includes('PAYNOW')
                              ? 'qr-code-outline'
                              : 'cash-outline'
                          }
                          size={19}
                          color={active ? '#DC2626' : '#475569'}
                        />
                        <Text style={[styles.paymodeBtnText, active && { color: '#DC2626' }]}>
                          {pm.description || pm.payMode}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                {/* CASH Tendered + Num Pad + Balance / Change */}
                {selectedPayMode.toUpperCase() === 'CASH' && (() => {
                  const tenderedNum = cashTenderedStr ? parseFloat(cashTenderedStr) : netAdditionalPayable;
                  const safeTendered = Number.isFinite(tenderedNum) ? tenderedNum : 0;
                  const balance = Number((safeTendered - netAdditionalPayable).toFixed(2));
                  const isShort = balance < -0.001;
                  const quickAmounts = [netAdditionalPayable, 20, 50, 100].filter(
                    (val, idx, arr) =>
                      idx === 0 || (val > netAdditionalPayable && arr.indexOf(val) === idx)
                  );

                  return (
                    <View
                      style={{
                        marginTop: 14,
                        backgroundColor: '#F8FAFC',
                        borderWidth: 1,
                        borderColor: '#E2E8F0',
                        borderRadius: 14,
                        padding: 14,
                        gap: 10,
                      }}
                    >
                      <Text style={{ fontSize: 11, fontWeight: '800', color: '#64748B', letterSpacing: 0.5 }}>
                        QUICK CASH TENDERED
                      </Text>
                      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                        {quickAmounts.map((amt, i) => {
                          const isExact = i === 0;
                          const isSelected = Math.abs(safeTendered - amt) < 0.01;
                          return (
                            <TouchableOpacity
                              key={`${amt}-${i}`}
                              activeOpacity={0.8}
                              onPress={() => setCashTenderedStr(isExact ? '' : amt.toFixed(2))}
                              style={{
                                flex: 1,
                                minWidth: 80,
                                height: 36,
                                borderRadius: 9,
                                alignItems: 'center',
                                justifyContent: 'center',
                                backgroundColor: isSelected ? '#059669' : '#FFFFFF',
                                borderWidth: 1,
                                borderColor: isSelected ? '#059669' : '#CBD5E1',
                              }}
                            >
                              <Text
                                style={{
                                  fontSize: 12.5,
                                  fontWeight: '800',
                                  color: isSelected ? '#FFFFFF' : '#334155',
                                }}
                              >
                                {isExact ? `Exact ($${amt.toFixed(2)})` : `$${amt}`}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>

                      <View style={{ flexDirection: 'row', gap: 10 }}>
                        <View
                          style={{
                            flex: 1,
                            backgroundColor: '#FFFFFF',
                            borderWidth: 1.5,
                            borderColor: '#DC2626',
                            borderRadius: 10,
                            paddingHorizontal: 12,
                            paddingVertical: 6,
                          }}
                        >
                          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                            <Text style={{ fontSize: 10.5, fontWeight: '700', color: '#64748B' }}>
                              CASH RECEIVED
                            </Text>
                            {cashTenderedStr ? (
                              <TouchableOpacity onPress={() => setCashTenderedStr('')}>
                                <Text style={{ fontSize: 10.5, fontWeight: '700', color: '#DC2626' }}>Clear</Text>
                              </TouchableOpacity>
                            ) : null}
                          </View>
                          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 1 }}>
                            <Text style={{ fontSize: 18, fontWeight: '900', color: '#0F172A', marginRight: 2 }}>$</Text>
                            <TextInput
                              style={{
                                flex: 1,
                                fontSize: 18,
                                fontWeight: '900',
                                color: '#0F172A',
                                padding: 0,
                                outlineStyle: 'none',
                              } as any}
                              keyboardType="decimal-pad"
                              placeholder={netAdditionalPayable.toFixed(2)}
                              placeholderTextColor="#94A3B8"
                              value={cashTenderedStr}
                              onChangeText={(txt) => setCashTenderedStr(txt.replace(/[^0-9.]/g, ''))}
                            />
                          </View>
                        </View>
                        <View
                          style={{
                            flex: 1,
                            backgroundColor: isShort ? '#FEF2F2' : '#ECFDF5',
                            borderWidth: 1,
                            borderColor: isShort ? '#FECACA' : '#BBF7D0',
                            borderRadius: 10,
                            paddingHorizontal: 12,
                            paddingVertical: 8,
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 10.5,
                              fontWeight: '700',
                              color: isShort ? '#DC2626' : '#059669',
                            }}
                          >
                            {isShort ? 'SHORT AMOUNT' : 'BALANCE TO RETURN'}
                          </Text>
                          <Text
                            style={{
                              fontSize: 18,
                              fontWeight: '900',
                              color: isShort ? '#DC2626' : '#059669',
                              marginTop: 2,
                            }}
                          >
                            ${Math.abs(balance).toFixed(2)}
                          </Text>
                        </View>
                      </View>

                      {/* 3x4 Num Pad */}
                      <View style={{ gap: 6 }}>
                        {[
                          ['1', '2', '3'],
                          ['4', '5', '6'],
                          ['7', '8', '9'],
                          ['.', '0', 'BACK'],
                        ].map((row, rIdx) => (
                          <View key={rIdx} style={{ flexDirection: 'row', gap: 6 }}>
                            {row.map((k) => {
                              const isBack = k === 'BACK';
                              return (
                                <TouchableOpacity
                                  key={k}
                                  activeOpacity={0.75}
                                  onPress={() =>
                                    setCashTenderedStr((prev) => {
                                      if (isBack) return prev.slice(0, -1);
                                      if (k === '.' && prev.includes('.')) return prev;
                                      return prev + k;
                                    })
                                  }
                                  style={{
                                    flex: 1,
                                    height: 40,
                                    borderRadius: 9,
                                    backgroundColor: isBack ? '#F1F5F9' : '#FFFFFF',
                                    borderWidth: 1,
                                    borderColor: '#E2E8F0',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                  }}
                                >
                                  {isBack ? (
                                    <Ionicons name="backspace-outline" size={18} color="#334155" />
                                  ) : (
                                    <Text style={{ fontSize: 16, fontWeight: '800', color: '#0F172A' }}>
                                      {k}
                                    </Text>
                                  )}
                                </TouchableOpacity>
                              );
                            })}
                          </View>
                        ))}
                      </View>
                    </View>
                  );
                })()}
              </ScrollView>

              <View style={styles.footer}>
                <View style={styles.footerBtnRow}>
                  {!isSettlingPending && (
                    <TouchableOpacity
                      style={styles.btnOutline}
                      onPress={() => setStep('SELECT')}
                      disabled={isSubmitting}
                    >
                      <Ionicons name="arrow-back" size={16} color="#0F172A" />
                      <Text style={styles.btnOutlineText}>Back</Text>
                    </TouchableOpacity>
                  )}

                  <TouchableOpacity
                    style={[styles.btnPrimary, { flex: 1 }, (isSubmitting || additionalPayable <= 0) && styles.btnDisabled]}
                    onPress={handleProcessCombinedPayment}
                    disabled={isSubmitting || additionalPayable <= 0}
                  >
                    {isSubmitting ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <Ionicons name="checkmark-circle" size={18} color="#FFFFFF" />
                    )}
                    <Text style={styles.btnPrimaryText}>
                      {isSubmitting ? 'Processing Payment...' : `Collect $${netAdditionalPayable.toFixed(2)}`}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            </>
          )}

          {/* STEP 3: SUCCESS & RECEIPT */}
          {step === 'SUCCESS' && (
            <View style={styles.successBox}>
              <View style={styles.successCircle}>
                <Ionicons name="checkmark" size={34} color="#FFFFFF" />
              </View>
              <Text style={styles.successTitle}>Additional Payment Collected</Text>
              <Text style={styles.successSub}>
                ${Number(paymentResult?.totalAddonAmount ?? additionalPayable).toFixed(2)} received via {selectedPayMode}
              </Text>
              <Text style={styles.successMeta}>
                Updated Order Total: ${Number(paymentResult?.updatedOrderTotal ?? updatedOrderTotal).toFixed(2)}
              </Text>

              <View style={[styles.footerBtnRow, { marginTop: 20, width: '100%' }]}>
                <TouchableOpacity style={styles.btnOutline} onPress={handlePrintAddonReceipt}>
                  <Ionicons name="print-outline" size={16} color="#0F172A" />
                  <Text style={styles.btnOutlineText}>Print Add-on Receipt</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.btnPrimary, { flex: 1 }]}
                  onPress={() =>
                    onSuccess(
                      `Collected $${Number(paymentResult?.totalAddonAmount ?? additionalPayable).toFixed(2)} for additional services.`,
                      isSettlingPending
                    )
                  }
                >
                  <Text style={styles.btnPrimaryText}>
                    {isSettlingPending ? 'Done & Close Order' : 'Done'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  card: {
    width: '100%',
    maxWidth: 700,
    maxHeight: '90%',
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
  },
  headerTitle: { fontSize: 17, fontWeight: '800', color: '#0F172A' },
  headerSub: { fontSize: 12, color: '#64748B', marginTop: 2 },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FEF2F2',
    borderBottomWidth: 1,
    borderBottomColor: '#FECACA',
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  errorText: { flex: 1, fontSize: 12, fontWeight: '600', color: '#B91C1C' },
  bodyScroll: { paddingHorizontal: 20, paddingTop: 16 },
  orderMiniBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    marginBottom: 14,
  },
  orderMiniLabel: { fontSize: 12, color: '#475569' },
  orderMiniPaid: { fontSize: 12, fontWeight: '800', color: '#059669' },
  centerBox: { alignItems: 'center', justifyContent: 'center', paddingVertical: 40, gap: 10 },
  loadingText: { fontSize: 13, color: '#64748B' },
  addonGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  addonCard: {
    width: '48.8%',
    flexGrow: 1,
    minWidth: 230,
    flexDirection: 'column',
    justifyContent: 'space-between',
    gap: 10,
    padding: 13,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
  },
  addonCardSelected: {
    borderColor: RED_BAY_COLORS.primary,
    backgroundColor: '#FFF5F5',
  },
  addonTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 4 },
  catBadge: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, borderWidth: 1 },
  catBadgeText: { fontSize: 10, fontWeight: '800' },
  addonPrice: { fontSize: 13.5, fontWeight: '800', color: RED_BAY_COLORS.primary },
  addonName: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  addonDesc: { fontSize: 11, color: '#64748B', marginTop: 3 },
  selectPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
  },
  selectPillSelected: {
    backgroundColor: RED_BAY_COLORS.primary,
  },
  selectPillText: { fontSize: 12, fontWeight: '700', color: '#475569' },
  selectPillTextSelected: { color: '#FFFFFF' },
  footer: {
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
    gap: 10,
  },
  footerSummaryRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  footerSummaryLabel: { fontSize: 13, fontWeight: '600', color: '#475569' },
  footerSummaryAmount: { fontSize: 18, fontWeight: '800', color: RED_BAY_COLORS.primary },
  footerBtnRow: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
  btnOutline: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
  },
  btnOutlineText: { fontSize: 13, fontWeight: '700', color: '#0F172A' },
  btnPrimary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: RED_BAY_COLORS.primary,
    flex: 1,
  },
  btnPrimaryText: { fontSize: 13, fontWeight: '800', color: '#FFFFFF' },
  btnDisabled: { opacity: 0.45 },
  summaryBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 16,
    marginBottom: 16,
    gap: 8,
  },
  summaryRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  summaryLabel: { fontSize: 13, color: '#64748B' },
  summaryValue: { fontSize: 13, fontWeight: '700', color: '#059669' },
  divider: { height: 1, backgroundColor: '#E2E8F0', marginVertical: 4 },
  sectionHeader: { fontSize: 13, fontWeight: '800', color: '#0F172A', marginBottom: 6 },
  itemLineRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  itemLineName: { fontSize: 13, color: '#334155', flex: 1 },
  itemLinePrice: { fontSize: 13, fontWeight: '700', color: '#0F172A' },
  payableLabel: { fontSize: 15, fontWeight: '800', color: '#0F172A' },
  payableValue: { fontSize: 20, fontWeight: '900', color: RED_BAY_COLORS.primary },
  paymodeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  paymodeBtn: {
    flex: 1,
    minWidth: 130,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
  },
  paymodeBtnActive: {
    backgroundColor: '#0F172A',
    borderColor: '#0F172A',
  },
  paymodeBtnText: { fontSize: 13, fontWeight: '700', color: '#334155' },
  successBox: { padding: 28, alignItems: 'center' },
  successCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#10B981',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  successTitle: { fontSize: 19, fontWeight: '800', color: '#0F172A' },
  successSub: { fontSize: 14, fontWeight: '700', color: '#059669', marginTop: 4 },
  successMeta: { fontSize: 13, color: '#64748B', marginTop: 6 },
});
