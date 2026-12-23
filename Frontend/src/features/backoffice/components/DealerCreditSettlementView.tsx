import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  Modal,
  Platform,
  Alert,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { openCashDrawerApi } from '../../../services/cashDrawerApi';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as Print from 'expo-print';
import {
  fetchAllDealers,
  fetchDealerOutstandingBills,
  settleDealerCreditPayment,
  fetchDealerPaymentHistory,
  fetchDealerPaymodes,
  getCachedDealers,
  PayModeOption,
  DealerRecord,
  DealerCreditBillItem,
  DealerPaymentRecord,
  SettleDealerCreditResult,
} from '../../../services/dealerApi';
import { processYeahPayPayment } from '../../../services/yeahpayApi';
import { formatSgDateTime } from '../../../services/timeService';
import { RED_BAY_COLORS } from '../../../theme/colors';
import { makeShadow } from '../../../theme/shadows';

type SubView = 'SETTLE' | 'HISTORY';

export interface DealerCreditSettlementViewProps {
  theme?: 'dark' | 'light';
}

export const DealerCreditSettlementView: React.FC<DealerCreditSettlementViewProps> = ({
  theme = 'dark',
}) => {
  const isLight = theme === 'light';
  const styles = useMemo(() => getStyles(isLight), [isLight]);
  const { width } = useWindowDimensions();
  const isStacked = width < 980;

  const triggerWebDownload = async (filename: string, content: string, mimeType: string) => {
    if (Platform.OS !== 'web') {
      try {
        const baseDir = FileSystem.cacheDirectory || FileSystem.documentDirectory;
        if (!baseDir) {
          Alert.alert('Download Error', 'Storage directory is unavailable on this device.');
          return;
        }
        const fileUri = `${baseDir}${filename}`;
        await FileSystem.writeAsStringAsync(fileUri, content, {
          encoding: FileSystem.EncodingType.UTF8,
        });
        const canShare = await Sharing.isAvailableAsync();
        if (canShare) {
          await Sharing.shareAsync(fileUri, {
            mimeType,
            dialogTitle: filename,
          });
        } else {
          Alert.alert('Saved', `File saved to ${fileUri}`);
        }
      } catch (err: any) {
        Alert.alert('Download Error', err?.message || 'Failed to export file.');
      }
      return;
    }
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return;
    }
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const openPrintOrDownloadHtml = async (filename: string, html: string) => {
    if (Platform.OS !== 'web') {
      try {
        await Print.printAsync({ html });
      } catch (err: any) {
        Alert.alert('Print / PDF Error', err?.message || 'Failed to open print dialog.');
      }
      return;
    }
    if (typeof window === 'undefined') {
      return;
    }
    const win = window.open('', '_blank', 'width=900,height=700');
    if (win) {
      win.document.open();
      win.document.write(html);
      win.document.close();
      setTimeout(() => {
        try { win.print(); } catch (e) {}
      }, 300);
    } else {
      triggerWebDownload(filename, html, 'text/html;charset=utf-8;');
    }
  };

  // Initialize dealers immediately from cache (0ms instant display)
  const cachedInitialDealers = useMemo(() => getCachedDealers(), []);
  const [dealers, setDealers] = useState<DealerRecord[]>(cachedInitialDealers);
  const [loadingDealers, setLoadingDealers] = useState<boolean>(cachedInitialDealers.length === 0);
  const [selectedDealerId, setSelectedDealerId] = useState<number | null>(
    cachedInitialDealers.length > 0 ? cachedInitialDealers[0].dealerId : null
  );
  const [currentView, setCurrentView] = useState<SubView>('SETTLE');

  // Settlement Bills State & In-Memory Cache
  const billsCacheRef = useRef<Map<number, DealerCreditBillItem[]>>(new Map());
  const [loadingBills, setLoadingBills] = useState<boolean>(cachedInitialDealers.length > 0);
  const [bills, setBills] = useState<DealerCreditBillItem[]>([]);
  const [selectedOrderIds, setSelectedOrderIds] = useState<number[]>([]);

  // Payment Form & Paymodes State (loaded from dbo.Paymode)
  const [paymodes, setPaymodes] = useState<PayModeOption[]>([]);
  const [loadingPaymodes, setLoadingPaymodes] = useState<boolean>(false);
  const [paymentAmountStr, setPaymentAmountStr] = useState<string>('');
  const [paymentMode, setPaymentMode] = useState<string>('CASH');
  const [referenceNo, setReferenceNo] = useState<string>('');
  const [remarks, setRemarks] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  // YeahPay Physical Terminal State
  const [terminalProcessing, setTerminalProcessing] = useState<boolean>(false);
  const [terminalPrompt, setTerminalPrompt] = useState<string>('');

  // Settlement Success Receipt Modal State
  const [settlementSuccess, setSettlementSuccess] = useState<SettleDealerCreditResult | null>(null);

  // Payment History State
  const [loadingHistory, setLoadingHistory] = useState<boolean>(false);
  const [paymentHistory, setPaymentHistory] = useState<DealerPaymentRecord[]>([]);
  const [selectedReceipt, setSelectedReceipt] = useState<DealerPaymentRecord | null>(null);

  const selectedDealer = useMemo(() => {
    return dealers.find((d) => d.dealerId === selectedDealerId) || null;
  }, [dealers, selectedDealerId]);

  // Load Paymodes from dbo.Paymode table
  const loadPaymodes = async () => {
    try {
      setLoadingPaymodes(true);
      const modes = await fetchDealerPaymodes();
      const activeModes = (modes || []).filter((m) => m.active !== false);
      if (activeModes.length > 0) {
        setPaymodes(activeModes);
        setPaymentMode((prev) => {
          const exists = activeModes.some((m) => m.payMode.toUpperCase() === prev.toUpperCase());
          return exists ? prev : activeModes[0].payMode.toUpperCase();
        });
      }
    } catch (err: any) {
      console.warn('[DealerCreditSettlementView] loadPaymodes error:', err.message);
    } finally {
      setLoadingPaymodes(false);
    }
  };

  // Load Dealers List
  const loadDealers = async () => {
    try {
      if (dealers.length === 0) setLoadingDealers(true);
      const data = await fetchAllDealers(true);
      setDealers(data);
      if (data.length > 0 && selectedDealerId === null) {
        setSelectedDealerId(data[0].dealerId);
      }
    } catch (err: any) {
      console.warn('[DealerCreditSettlementView] loadDealers error:', err.message);
    } finally {
      setLoadingDealers(false);
    }
  };

  useEffect(() => {
    loadDealers();
    loadPaymodes();
  }, []);

  // Load Outstanding Bills for Selected Dealer
  const loadBills = async (dealerId: number) => {
    // Instant cache-hit rendering if available
    const cached = billsCacheRef.current.get(dealerId);
    if (cached) {
      setBills(cached);
      const allIds = cached.map((b) => b.orderId);
      setSelectedOrderIds(allIds);
      const totalOut = cached.reduce((acc, b) => acc + b.outstandingAmount, 0);
      setPaymentAmountStr(totalOut > 0 ? totalOut.toFixed(2) : '');
    } else {
      setLoadingBills(true);
    }

    try {
      const res = await fetchDealerOutstandingBills(dealerId);
      const fetchedBills = res.data || [];
      billsCacheRef.current.set(dealerId, fetchedBills);
      setBills(fetchedBills);

      // Auto-select all bills by default
      const allIds = fetchedBills.map((b) => b.orderId);
      setSelectedOrderIds(allIds);

      // Default payment amount to total outstanding of selected bills
      const totalOut = fetchedBills.reduce((acc, b) => acc + b.outstandingAmount, 0);
      setPaymentAmountStr(totalOut > 0 ? totalOut.toFixed(2) : '');
    } catch (err: any) {
      console.warn('[DealerCreditSettlementView] loadBills error:', err.message);
    } finally {
      setLoadingBills(false);
    }
  };

  // Load Payment History
  const loadPaymentHistoryData = async (dealerId?: number) => {
    try {
      setLoadingHistory(true);
      const data = await fetchDealerPaymentHistory(dealerId);
      setPaymentHistory(data);
    } catch (err: any) {
      console.warn('[DealerCreditSettlementView] loadPaymentHistory error:', err.message);
    } finally {
      setLoadingHistory(false);
    }
  };

  useEffect(() => {
    if (selectedDealerId) {
      if (currentView === 'SETTLE') {
        loadBills(selectedDealerId);
      } else {
        loadPaymentHistoryData(selectedDealerId);
      }
    }
  }, [selectedDealerId, currentView]);

  // Toggle Single Bill Selection
  const toggleSelectBill = (orderId: number) => {
    setSelectedOrderIds((prev) => {
      const exists = prev.includes(orderId);
      const next = exists ? prev.filter((id) => id !== orderId) : [...prev, orderId];

      // Update default payment amount to match new selected total
      const selBills = bills.filter((b) => next.includes(b.orderId));
      const totalOut = selBills.reduce((sum, b) => sum + b.outstandingAmount, 0);
      setPaymentAmountStr(totalOut > 0 ? totalOut.toFixed(2) : '');
      return next;
    });
  };

  // Toggle Select All Bills
  const toggleSelectAll = () => {
    if (selectedOrderIds.length === bills.length) {
      setSelectedOrderIds([]);
      setPaymentAmountStr('');
    } else {
      const allIds = bills.map((b) => b.orderId);
      setSelectedOrderIds(allIds);
      const totalOut = bills.reduce((sum, b) => sum + b.outstandingAmount, 0);
      setPaymentAmountStr(totalOut.toFixed(2));
    }
  };

  // Calculate live totals
  const selectedBills = useMemo(() => {
    return bills.filter((b) => selectedOrderIds.includes(b.orderId));
  }, [bills, selectedOrderIds]);

  const selectedTotalOutstanding = useMemo(() => {
    return selectedBills.reduce((sum, b) => sum + b.outstandingAmount, 0);
  }, [selectedBills]);

  // Map paymode string to Ionicons icon
  const getPaymodeIcon = (mode: string): keyof typeof Ionicons.glyphMap => {
    const m = (mode || '').toUpperCase();
    if (m.includes('CASH')) return 'cash-outline';
    if (m.includes('CARD') || m.includes('CREDIT') || m.includes('DEBIT') || m.includes('VISA') || m.includes('MASTER')) return 'card-outline';
    if (m.includes('PAYNOW') || m.includes('QR') || m.includes('PAY') || m.includes('GRAB')) return 'qr-code-outline';
    if (m.includes('BANK') || m.includes('TRANSFER') || m.includes('WIRE') || m.includes('GIRO')) return 'business-outline';
    if (m.includes('CHEQUE') || m.includes('CHECK')) return 'receipt-outline';
    if (m.includes('NETS')) return 'phone-portrait-outline';
    return 'wallet-outline';
  };

  // Dynamic payment modes list from dbo.Paymode (with fallback)
  const availablePaymodes = useMemo(() => {
    if (paymodes && paymodes.length > 0) {
      return paymodes.map((pm) => ({
        id: pm.payMode.toUpperCase(),
        label: pm.description || pm.payMode,
        icon: getPaymodeIcon(pm.payMode),
        yeahPayEnabled: pm.yeahPayEnabled,
        deviceSN: pm.deviceSN,
        deviceSalt: pm.deviceSalt,
      }));
    }
    return [
      { id: 'CASH', label: 'Cash', icon: 'cash-outline' as const },
      { id: 'CARD', label: 'Credit Card', icon: 'card-outline' as const },
      { id: 'PAYNOW', label: 'PayNow', icon: 'qr-code-outline' as const },
      { id: 'BANK_TRANSFER', label: 'Bank Transfer', icon: 'business-outline' as const },
      { id: 'CHEQUE', label: 'Cheque', icon: 'receipt-outline' as const },
    ];
  }, [paymodes]);

  // Identify whether payment mode uses YeahPay physical terminal
  const isYeahPayMode = (mode: string) => {
    const m = (mode || '').toUpperCase();
    const matched = paymodes.find((pm) => pm.payMode.toUpperCase() === m);
    if (matched?.yeahPayEnabled) return true;
    return m.includes('YEAHPAY') || m.includes('YEAPAY');
  };

  const isCardMode = (mode: string) => {
    const m = (mode || '').toUpperCase();
    return m.includes('CARD');
  };

  // Real-time settlement distribution simulation
  const allocationSimulation = useMemo(() => {
    const payAmt = parseFloat(paymentAmountStr) || 0;
    let rem = payAmt;
    return selectedBills.map((b) => {
      const alloc = Math.min(b.outstandingAmount, Math.max(0, rem));
      rem = Math.max(0, rem - alloc);
      const newOut = Math.max(0, b.outstandingAmount - alloc);
      const newStatus = newOut <= 0.001 ? 'PAID / CLOSED' : 'PARTIALLY PAID';
      return {
        orderId: b.orderId,
        billNumber: b.billNumber,
        prevOutstanding: b.outstandingAmount,
        allocated: alloc,
        newOutstanding: newOut,
        newStatus,
      };
    });
  }, [selectedBills, paymentAmountStr]);

  // Execute Settlement
  const handleProcessSettlement = async () => {
    if (!selectedDealerId) {
      Alert.alert('Validation Error', 'Please select a dealer.');
      return;
    }
    const payAmt = parseFloat(paymentAmountStr);
    if (!payAmt || isNaN(payAmt) || payAmt <= 0) {
      Alert.alert('Validation Error', 'Please enter a valid positive payment amount.');
      return;
    }

    // Determine target bills to settle (if bills exist and none selected, auto-allocate to all)
    let billsToSettle = [...selectedOrderIds];
    if (billsToSettle.length === 0 && bills.length > 0) {
      billsToSettle = bills.map((b) => b.orderId);
    }

    const isYeahPay = isYeahPayMode(paymentMode);
    let finalReferenceNo = referenceNo.trim();

    try {
      setIsSubmitting(true);

      // ── IF YEAHPAY: CALL THE PHYSICAL TERMINAL DEVICE ──
      if (isYeahPay) {
        const isCard = isCardMode(paymentMode);
        const promptText = isCard
          ? '💳 Calling YeahPay Physical Terminal...\nPlease tap, insert card or enter PIN on the device.'
          : '📱 Calling YeahPay Physical Terminal...\nPlease scan PayNow QR code on the device.';

        setTerminalProcessing(true);
        setTerminalPrompt(promptText);

        const matchedPm = paymodes.find(
          (pm) => pm.payMode.toUpperCase() === paymentMode.toUpperCase()
        );

        console.log(`[DealerSettlement] Calling YeahPay physical device for $${payAmt.toFixed(2)} (${isCard ? 'CARD' : 'PAYNOW'})`);

        const terminalRes = await processYeahPayPayment({
          payMode: isCard ? 'YEAHPAY_CARD' : 'YEAHPAY_QR',
          amount: payAmt,
          cashierName: 'BACKOFFICE',
          deviceSn: matchedPm?.deviceSN || undefined,
          salt: matchedPm?.deviceSalt || undefined,
          timeoutMs: 180000,
        });

        if (!terminalRes.success && terminalRes.code !== 0) {
          throw new Error(
            terminalRes.msg || terminalRes.message || 'Transaction was not approved on the physical terminal.'
          );
        }

        // Attach official terminal gateway bizOrderId
        const bizOrderId = terminalRes.bizOrderId || terminalRes.data?.tradeScanPaymentResponse?.bizOrderId;
        if (bizOrderId) {
          finalReferenceNo = finalReferenceNo ? `${finalReferenceNo} (${bizOrderId})` : bizOrderId;
        }
      }

      // ── RECORD SETTLEMENT TRANSACTION IN DATABASE ──
      const res = await settleDealerCreditPayment({
        dealerId: selectedDealerId,
        paymentAmount: payAmt,
        paymentMode,
        referenceNo: finalReferenceNo || undefined,
        remarks: remarks.trim()
          ? (isYeahPay ? `${remarks.trim()} [YeahPay Device Paid]` : remarks.trim())
          : (isYeahPay ? '[YeahPay Device Paid]' : undefined),
        selectedBillIds: billsToSettle,
        processedBy: 'BACKOFFICE',
      });

      setSettlementSuccess(res.data);

      // Open physical cash drawer automatically for CASH dealer credit settlements (non-blocking; respects Backoffice ON/OFF)
      if (String(paymentMode || '').trim().toUpperCase() === 'CASH') {
        openCashDrawerApi({
          actionType: 'Cash In',
          actionReason: 'Dealer Credit Cash Settlement',
          amount: payAmt,
          remarks: `Dealer #${selectedDealerId} (${billsToSettle.length} bill${billsToSettle.length === 1 ? '' : 's'})`,
          source: 'POS',
        }).catch(() => {});
      }

      // Reload bills after settlement
      loadBills(selectedDealerId);
      setReferenceNo('');
      setRemarks('');
      setPaymentAmountStr('');
      setSelectedOrderIds([]);
    } catch (err: any) {
      Alert.alert(
        isYeahPay ? 'YeahPay Terminal Payment Error' : 'Settlement Error',
        err.message || 'Failed to process payment settlement'
      );
    } finally {
      setIsSubmitting(false);
      setTerminalProcessing(false);
      setTerminalPrompt('');
    }
  };

  const formatDateTime = (dtStr?: string) => {
    if (!dtStr) return '-';
    return formatSgDateTime(dtStr);
  };

  return (
    <View style={styles.container}>
      {/* ── TOP DEALER SELECTOR ── */}
      <View style={styles.topSelectorCard}>
        <View style={styles.topSelectorHeader}>
          <Ionicons name="business" size={17} color={isLight ? '#ED0712' : '#D97706'} />
          <Text style={styles.topSelectorLabel}>SELECT DEALER FOR SETTLEMENT</Text>
        </View>

        {loadingDealers && dealers.length === 0 ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', padding: 16, gap: 10 }}>
            <ActivityIndicator size="small" color={RED_BAY_COLORS.primary} />
            <Text style={{ fontSize: 13, color: isLight ? '#64748B' : '#94A3B8', fontWeight: '600' }}>
              Loading commercial accounts...
            </Text>
          </View>
        ) : (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {dealers.map((d) => {
              const isSelected = selectedDealerId === d.dealerId;
              return (
                <TouchableOpacity
                  key={d.dealerId}
                  onPress={() => setSelectedDealerId(d.dealerId)}
                  activeOpacity={0.8}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                    paddingHorizontal: 12,
                    height: 38,
                    borderRadius: 10,
                    borderWidth: 1.5,
                    borderColor: isSelected
                      ? (isLight ? '#DC2626' : '#EF4444')
                      : (isLight ? '#E2E8F0' : 'rgba(255,255,255,0.1)'),
                    backgroundColor: isSelected
                      ? (isLight ? '#FEF2F2' : 'rgba(239,68,68,0.14)')
                      : (isLight ? '#F8FAFC' : 'rgba(255,255,255,0.04)'),
                  }}
                >
                  <View
                    style={{
                      paddingHorizontal: 6,
                      paddingVertical: 2,
                      borderRadius: 5,
                      backgroundColor: isSelected
                        ? (isLight ? '#DC2626' : '#EF4444')
                        : (isLight ? '#DBEAFE' : 'rgba(59,130,246,0.18)'),
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 10,
                        fontWeight: '800',
                        color: isSelected ? '#FFFFFF' : (isLight ? '#1D4ED8' : '#60A5FA'),
                        letterSpacing: 0.3,
                      }}
                    >
                      {d.uniqueCode}
                    </Text>
                  </View>
                  <Text
                    style={{
                      fontSize: 12.5,
                      fontWeight: isSelected ? '800' : '600',
                      color: isSelected
                        ? (isLight ? '#991B1B' : '#FCA5A5')
                        : (isLight ? '#0F172A' : '#E2E8F0'),
                    }}
                    numberOfLines={1}
                  >
                    {d.dealerName}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        )}
      </View>

      {/* ── NAVIGATION TABS: Settle vs Payment History ── */}
      <View style={styles.subTabsBar}>
        <TouchableOpacity
          style={[styles.subTabBtn, currentView === 'SETTLE' && styles.subTabBtnActive]}
          onPress={() => setCurrentView('SETTLE')}
        >
          <Ionicons
            name="card-outline"
            size={16}
            color={currentView === 'SETTLE' ? '#FFFFFF' : (isLight ? '#64748B' : '#94A3B8')}
          />
          <Text style={[styles.subTabBtnText, currentView === 'SETTLE' && styles.subTabBtnTextActive]}>
            Settle Outstanding Bills ({bills.length})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.subTabBtn, currentView === 'HISTORY' && styles.subTabBtnActive]}
          onPress={() => setCurrentView('HISTORY')}
        >
          <Ionicons
            name="receipt-outline"
            size={16}
            color={currentView === 'HISTORY' ? '#FFFFFF' : (isLight ? '#64748B' : '#94A3B8')}
          />
          <Text style={[styles.subTabBtnText, currentView === 'HISTORY' && styles.subTabBtnTextActive]}>
            Payment Receipts & History
          </Text>
        </TouchableOpacity>
      </View>

      {/* ══════════════════════════════════════════════════════════
          VIEW 1: SETTLE OUTSTANDING BILLS
         ══════════════════════════════════════════════════════════ */}
      {currentView === 'SETTLE' && (
        <View style={[styles.mainSplitLayout, isStacked && styles.mainSplitLayoutStacked]}>
          {/* LEFT: UNPAID BILLS TABLE */}
          <View style={[styles.leftBillsSection, isStacked && styles.leftBillsSectionStacked]}>
            <View style={styles.sectionHeaderRow}>
              <View>
                <Text style={styles.sectionTitle}>
                  Unpaid & Partially Paid Bills ({bills.length})
                </Text>
                <Text style={styles.sectionSub}>
                  Select one or multiple bills to apply payment.
                </Text>
              </View>

              {bills.length > 0 && (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <TouchableOpacity
                    style={[styles.selectAllBtn, { borderColor: '#CBD5E1', backgroundColor: isLight ? '#F8FAFC' : 'rgba(255,255,255,0.06)' }]}
                    onPress={() => {
                      const dName = selectedDealer?.dealerName || 'Dealer';
                      const dCode = selectedDealer?.uniqueCode || 'DEALER';
                      const totalOut = bills.reduce((s, b) => s + Number(b.outstandingAmount || 0), 0);
                      const rowsHtml = bills.map((b, i) => `
                        <tr>
                          <td>${i + 1}</td>
                          <td><b>${b.billNumber}</b></td>
                          <td>${formatDateTime(b.orderDateTime)}</td>
                          <td>${b.vehicleNumber || '-'}</td>
                          <td>${b.selectedPackage || '-'}</td>
                          <td style="text-align:right">$${b.totalAmount.toFixed(2)}</td>
                          <td style="text-align:right;color:#059669">$${b.paidAmount.toFixed(2)}</td>
                          <td style="text-align:right;color:#DC2626"><b>$${b.outstandingAmount.toFixed(2)}</b></td>
                          <td>${b.creditStatus === 'PARTIALLY_PAID' ? 'PARTIALLY PAID' : 'PENDING'}</td>
                        </tr>`).join('');
                      const html = `<!DOCTYPE html><html><head><meta charset="utf-8"/><title>${dName} - Outstanding Bills</title>
                        <style>body{font-family:Arial,sans-serif;padding:28px;color:#0F172A}h1{margin:0;color:#ED0712;font-size:22px}
                        .meta{margin:12px 0 20px;padding:12px 16px;background:#F8FAFC;border:1px solid #E2E8F0;border-radius:8px;font-size:13px}
                        table{width:100%;border-collapse:collapse;font-size:12px}th,td{border:1px solid #E2E8F0;padding:8px 10px;text-align:left}
                        th{background:#F1F5F9;font-weight:700}.total{margin-top:16px;text-align:right;font-size:16px;font-weight:800}</style></head>
                        <body><h1>REDBAY CAR WASH — DEALER STATEMENT</h1>
                        <div class="meta"><b>Dealer:</b> ${dName} (${dCode}) &nbsp;|&nbsp; <b>Contact:</b> ${selectedDealer?.contactNumber || '-'} &nbsp;|&nbsp; <b>Generated:</b> ${new Date().toLocaleString()}</div>
                        <h3>Unpaid & Partially Paid Bills (${bills.length})</h3>
                        <table><thead><tr><th>#</th><th>Bill No</th><th>Date</th><th>Vehicle</th><th>Package</th><th style="text-align:right">Total</th><th style="text-align:right">Paid</th><th style="text-align:right">Outstanding</th><th>Status</th></tr></thead>
                        <tbody>${rowsHtml}</tbody></table>
                        <div class="total">Total Outstanding Balance: $${totalOut.toFixed(2)}</div></body></html>`;
                      openPrintOrDownloadHtml(`${dCode}_Unpaid_Bills_Statement.html`, html);
                    }}
                  >
                    <Ionicons name="print-outline" size={15} color={isLight ? '#0F172A' : '#FFFFFF'} />
                    <Text style={[styles.selectAllBtnText, { color: isLight ? '#0F172A' : '#FFFFFF' }]}>PDF / Print</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.selectAllBtn, { borderColor: '#CBD5E1', backgroundColor: isLight ? '#F8FAFC' : 'rgba(255,255,255,0.06)' }]}
                    onPress={() => {
                      const dCode = selectedDealer?.uniqueCode || 'DEALER';
                      const header = 'Bill No,Date,Vehicle,Package,Total,Paid,Outstanding,Status\n';
                      const rows = bills.map((b) =>
                        [
                          `"${b.billNumber}"`,
                          `"${formatDateTime(b.orderDateTime)}"`,
                          `"${b.vehicleNumber || ''}"`,
                          `"${(b.selectedPackage || '').replace(/"/g, '""')}"`,
                          b.totalAmount.toFixed(2),
                          b.paidAmount.toFixed(2),
                          b.outstandingAmount.toFixed(2),
                          `"${b.creditStatus}"`,
                        ].join(',')
                      ).join('\n');
                      triggerWebDownload(`${dCode}_Unpaid_Bills.csv`, header + rows, 'text/csv;charset=utf-8;');
                    }}
                  >
                    <Ionicons name="download-outline" size={15} color={isLight ? '#0F172A' : '#FFFFFF'} />
                    <Text style={[styles.selectAllBtnText, { color: isLight ? '#0F172A' : '#FFFFFF' }]}>CSV</Text>
                  </TouchableOpacity>

                  <TouchableOpacity style={styles.selectAllBtn} onPress={toggleSelectAll}>
                    <Ionicons
                      name={selectedOrderIds.length === bills.length ? 'checkbox' : 'square-outline'}
                      size={16}
                      color={RED_BAY_COLORS.primary}
                    />
                    <Text style={styles.selectAllBtnText}>
                      {selectedOrderIds.length === bills.length ? 'Deselect All' : 'Select All'}
                    </Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>

            {loadingBills ? (
              <View style={styles.centerContainer}>
                <ActivityIndicator size="large" color={RED_BAY_COLORS.primary} />
                <Text style={styles.loadingText}>Fetching outstanding bills...</Text>
              </View>
            ) : !selectedDealerId ? (
              <View style={styles.centerContainer}>
                <Ionicons name="business-outline" size={48} color={isLight ? '#94A3B8' : '#64748B'} />
                <Text style={styles.allClearTitle}>Select a Dealer</Text>
                <Text style={styles.allClearSub}>
                  Choose a commercial fleet account above to view bills.
                </Text>
              </View>
            ) : bills.length === 0 ? (
              <View style={styles.centerContainer}>
                <Ionicons name="checkmark-circle-outline" size={48} color="#22C55E" />
                <Text style={styles.allClearTitle}>All Clear! No Outstanding Bills</Text>
                <Text style={styles.allClearSub}>
                  {selectedDealer?.dealerName || 'Selected dealer'} has no pending or partially paid invoices.
                </Text>
              </View>
            ) : (
              <ScrollView style={styles.billsListScroll} showsVerticalScrollIndicator={true} nestedScrollEnabled={true}>
                {bills.map((item) => {
                  const isChecked = selectedOrderIds.includes(item.orderId);
                  const isPartial = item.creditStatus === 'PARTIALLY_PAID';

                  return (
                    <TouchableOpacity
                      key={item.orderId}
                      style={[styles.billItemCard, isChecked && styles.billItemCardSelected]}
                      onPress={() => toggleSelectBill(item.orderId)}
                      activeOpacity={0.85}
                    >
                      <View style={styles.billItemCheckRow}>
                        <View style={[styles.checkboxBox, isChecked && styles.checkboxBoxSelected]}>
                          {isChecked && <Ionicons name="checkmark" size={13} color="#FFFFFF" />}
                        </View>
                        <View style={{ flex: 1 }}>
                          <View style={styles.billItemTopLine}>
                            <Text style={styles.billItemNumber}>{item.billNumber}</Text>
                            <View style={[styles.miniStatusTag, isPartial ? styles.partialTag : styles.pendingTag]}>
                              <Text style={[styles.miniStatusTagText, isPartial ? styles.partialTagText : styles.pendingTagText]}>
                                {isPartial ? 'PARTIALLY PAID' : 'PENDING'}
                              </Text>
                            </View>
                          </View>
                          <Text style={styles.billItemDate}>{formatDateTime(item.orderDateTime)}</Text>
                        </View>
                      </View>

                      <View style={styles.billItemDetailsGrid}>
                        <View style={styles.billDetailCol}>
                          <Text style={styles.billDetailLabel}>Vehicle</Text>
                          <View style={styles.plateMini}>
                            <Text style={styles.plateMiniText}>{item.vehicleNumber}</Text>
                          </View>
                        </View>
                        <View style={styles.billDetailCol}>
                          <Text style={styles.billDetailLabel}>Package</Text>
                          <Text style={styles.billDetailVal} numberOfLines={1}>{item.selectedPackage}</Text>
                        </View>
                        <View style={[styles.billDetailCol, { alignItems: 'flex-end' }]}>
                          <Text style={styles.billDetailLabel}>Total / Paid</Text>
                          <Text style={styles.billDetailVal}>${item.totalAmount.toFixed(2)} / <Text style={{ color: '#22C55E' }}>${item.paidAmount.toFixed(2)}</Text></Text>
                        </View>
                        <View style={[styles.billDetailCol, { alignItems: 'flex-end' }]}>
                          <Text style={styles.billDetailLabel}>Outstanding</Text>
                          <Text style={styles.billDetailValBold}>${item.outstandingAmount.toFixed(2)}</Text>
                        </View>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            )}
          </View>

          {/* RIGHT: SETTLEMENT PAYMENT FORM */}
          <View style={[styles.rightPaymentSection, isStacked && styles.rightPaymentSectionStacked]}>
            <View style={styles.paymentCard}>
              {/* Card Header */}
              <View style={styles.paymentCardHeader}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Ionicons name="wallet-outline" size={18} color={isLight ? '#059669' : '#22C55E'} />
                  <Text style={styles.paymentCardTitle}>Payment Settlement Entry</Text>
                </View>
                {loadingPaymodes && (
                  <ActivityIndicator size="small" color={isLight ? '#059669' : '#22C55E'} />
                )}
              </View>

              {/* Scrollable Form Body */}
              <ScrollView
                style={styles.paymentCardBodyScroll}
                nestedScrollEnabled={true}
                contentContainerStyle={styles.paymentCardBodyContent}
                showsVerticalScrollIndicator={true}
              >
                {/* Summary of Selection */}
                <View style={styles.paymentSummaryBox}>
                  <View style={styles.summaryRow}>
                    <Text style={styles.summaryLabel}>Selected Bills:</Text>
                    <Text style={styles.summaryVal}>{selectedOrderIds.length} of {bills.length}</Text>
                  </View>
                  <View style={styles.summaryRow}>
                    <Text style={styles.summaryLabel}>Selected Outstanding:</Text>
                    <Text style={styles.summaryValBold}>${selectedTotalOutstanding.toFixed(2)}</Text>
                  </View>
                </View>

                {/* Payment Amount Input */}
                <View style={styles.inputGroup}>
                  <View style={styles.inputLabelRow}>
                    <Text style={styles.inputLabel}>
                      Payment Amount ($) <Text style={{ color: RED_BAY_COLORS.primary }}>*</Text>
                    </Text>
                    {selectedTotalOutstanding > 0 && (
                      <TouchableOpacity
                        style={styles.payFullChip}
                        onPress={() => setPaymentAmountStr(selectedTotalOutstanding.toFixed(2))}
                        activeOpacity={0.8}
                      >
                        <Ionicons name="sparkles" size={11} color={isLight ? '#059669' : '#22C55E'} />
                        <Text style={styles.payFullChipText}>Pay Full (${selectedTotalOutstanding.toFixed(2)})</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                  <View style={styles.amountInputBox}>
                    <Text style={styles.currencySymbol}>$</Text>
                    <TextInput
                      style={styles.amountInput}
                      placeholder="0.00"
                      placeholderTextColor={isLight ? '#94A3B8' : '#64748B'}
                      value={paymentAmountStr}
                      onChangeText={setPaymentAmountStr}
                      keyboardType="numeric"
                    />
                  </View>
                </View>

                {/* Payment Mode Selector */}
                <View style={styles.inputGroup}>
                  <View style={styles.inputLabelRow}>
                    <Text style={styles.inputLabel}>Select Payment Mode</Text>
                  </View>
                  <View style={styles.modesRow}>
                    {availablePaymodes
                      .filter((m) => !String(m.id || m.label || '').toUpperCase().includes('CREDIT'))
                      .map((m) => {
                      const isM = paymentMode === m.id;
                      return (
                        <TouchableOpacity
                          key={m.id}
                          style={[styles.modeBtn, isM && styles.modeBtnActive]}
                          onPress={() => setPaymentMode(m.id)}
                          activeOpacity={0.8}
                        >
                          <Ionicons
                            name={m.icon as any}
                            size={14}
                            color={isM ? (isLight ? '#059669' : '#22C55E') : (isLight ? '#64748B' : '#94A3B8')}
                          />
                          <Text style={[styles.modeBtnText, isM && styles.modeBtnTextActive]}>
                            {m.label}
                          </Text>
                          {isM && (
                            <Ionicons name="checkmark-circle" size={13} color={isLight ? '#059669' : '#22C55E'} style={{ marginLeft: 2 }} />
                          )}
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>

                {/* Reference & Remarks */}
                <View style={styles.inputGroup}>
                  <Text style={styles.inputLabel}>Reference / Transaction No. (Optional)</Text>
                  <TextInput
                    style={styles.textInputBox}
                    placeholder="Enter reference / transaction number"
                    placeholderTextColor={isLight ? '#94A3B8' : '#64748B'}
                    value={referenceNo}
                    onChangeText={setReferenceNo}
                  />
                </View>

                <View style={styles.inputGroup}>
                  <Text style={styles.inputLabel}>Notes / Remarks (Optional)</Text>
                  <TextInput
                    style={styles.textInputBox}
                    placeholder="Enter notes / remarks"
                    placeholderTextColor={isLight ? '#94A3B8' : '#64748B'}
                    value={remarks}
                    onChangeText={setRemarks}
                  />
                </View>

                {/* Live Allocation Preview */}
                {allocationSimulation.length > 0 && parseFloat(paymentAmountStr) > 0 && (
                  <View style={styles.allocationBox}>
                    <Text style={styles.allocationTitle}>SETTLEMENT ALLOCATION PREVIEW</Text>
                    <View style={styles.allocationListContainer}>
                      {allocationSimulation.map((sim, sIdx) => (
                        <View key={sIdx} style={styles.simRow}>
                          <Text style={styles.simBill}>{sim.billNumber}</Text>
                          <Text style={styles.simAlloc}>-${sim.allocated.toFixed(2)}</Text>
                          <Text style={[styles.simStatus, sim.newStatus.includes('CLOSED') ? { color: '#22C55E' } : { color: '#38BDF8' }]}>
                            {sim.newStatus} (Rem: ${sim.newOutstanding.toFixed(2)})
                          </Text>
                        </View>
                      ))}
                    </View>
                  </View>
                )}
              </ScrollView>

              {/* Pinned Bottom Submit Button */}
              <View style={styles.paymentCardFooter}>
                <TouchableOpacity
                  style={[
                    styles.settleSubmitBtn,
                    (!parseFloat(paymentAmountStr) || isSubmitting) && styles.settleSubmitBtnDisabled,
                    isYeahPayMode(paymentMode) && { backgroundColor: isLight ? '#059669' : '#16A34A' },
                  ]}
                  onPress={handleProcessSettlement}
                  disabled={!parseFloat(paymentAmountStr) || isSubmitting}
                  activeOpacity={0.88}
                >
                  {isSubmitting ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <ActivityIndicator size="small" color="#FFFFFF" />
                      <Text style={styles.settleSubmitBtnText}>
                        {terminalProcessing ? 'Calling YeahPay Device...' : 'Processing Settlement...'}
                      </Text>
                    </View>
                  ) : (
                    <>
                      <Ionicons
                        name={isYeahPayMode(paymentMode) ? (isCardMode(paymentMode) ? 'card' : 'qr-code') : 'checkmark-done'}
                        size={18}
                        color="#FFFFFF"
                      />
                      <Text style={styles.settleSubmitBtnText}>
                        {isYeahPayMode(paymentMode)
                          ? `Pay on YeahPay ${isCardMode(paymentMode) ? 'Card' : 'PayNow'} Device ($${(parseFloat(paymentAmountStr) || 0).toFixed(2)})`
                          : `Process Settlement ($${(parseFloat(paymentAmountStr) || 0).toFixed(2)})`}
                      </Text>
                    </>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </View>
      )}

      {/* ══════════════════════════════════════════════════════════
          VIEW 2: PAYMENT HISTORY & SETTLEMENT RECEIPTS
         ══════════════════════════════════════════════════════════ */}
      {currentView === 'HISTORY' && (
        <View style={styles.historyTableCard}>
          <View style={styles.historyHeader}>
            <View>
              <Text style={styles.sectionTitle}>Payment Settlement Receipts</Text>
              <Text style={styles.sectionSub}>Audit trail of dealer collections and bill settlements.</Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              {paymentHistory.length > 0 && (
                <TouchableOpacity
                  style={[styles.selectAllBtn, { borderColor: '#CBD5E1', backgroundColor: isLight ? '#F8FAFC' : 'rgba(255,255,255,0.06)' }]}
                  onPress={() => {
                    const dCode = selectedDealer?.uniqueCode || 'DEALER';
                    const header = 'Receipt No,Date,Payment Mode,Amount,Processed By,Reference,Settled Bills\n';
                    const rows = paymentHistory.map((r) => {
                      const billsStr = (r.settledBills || []).map((b) => `${b.billNumber}: $${b.allocatedAmount.toFixed(2)}`).join(' | ');
                      return [
                        `"${r.receiptNo}"`,
                        `"${formatDateTime(r.paymentDate)}"`,
                        `"${r.paymentMode}"`,
                        r.paymentAmount.toFixed(2),
                        `"${r.processedBy || ''}"`,
                        `"${r.referenceNo || ''}"`,
                        `"${billsStr}"`,
                      ].join(',');
                    }).join('\n');
                    triggerWebDownload(`${dCode}_Payment_Receipts.csv`, header + rows, 'text/csv;charset=utf-8;');
                  }}
                >
                  <Ionicons name="download-outline" size={15} color={isLight ? '#0F172A' : '#FFFFFF'} />
                  <Text style={[styles.selectAllBtnText, { color: isLight ? '#0F172A' : '#FFFFFF' }]}>Download CSV</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                style={styles.refreshBtn}
                onPress={() => selectedDealerId && loadPaymentHistoryData(selectedDealerId)}
              >
                <Ionicons name="refresh" size={15} color={isLight ? '#0F172A' : '#FFFFFF'} />
              </TouchableOpacity>
            </View>
          </View>

          {loadingHistory ? (
            <View style={styles.centerContainer}>
              <ActivityIndicator size="large" color={RED_BAY_COLORS.primary} />
              <Text style={styles.loadingText}>Loading payment history...</Text>
            </View>
          ) : paymentHistory.length === 0 ? (
            <View style={styles.centerContainer}>
              <Ionicons name="receipt-outline" size={44} color="#64748B" />
              <Text style={styles.emptyTitle}>No Payment Receipts Found</Text>
              <Text style={styles.emptySub}>No settlement receipts recorded for this dealer yet.</Text>
            </View>
          ) : (
            <ScrollView style={{ maxHeight: 520 }} nestedScrollEnabled={true}>
              {paymentHistory.map((rec) => (
                <View key={rec.paymentId} style={styles.receiptCard}>
                  <View style={styles.receiptTop}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <View style={styles.receiptBadge}>
                        <Ionicons name="document-text" size={14} color="#38BDF8" />
                        <Text style={styles.receiptBadgeText}>{rec.receiptNo}</Text>
                      </View>
                      <Text style={styles.receiptModeTag}>{rec.paymentMode}</Text>
                    </View>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <Text style={styles.receiptAmount}>+${rec.paymentAmount.toFixed(2)}</Text>
                      <TouchableOpacity
                        style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, borderWidth: 1, borderColor: '#CBD5E1', backgroundColor: isLight ? '#FFFFFF' : 'rgba(255,255,255,0.08)' }}
                        onPress={() => {
                          const dName = selectedDealer?.dealerName || 'Dealer';
                          const dCode = selectedDealer?.uniqueCode || 'DEALER';
                          const rowsHtml = (rec.settledBills || []).map((b) => `
                            <tr>
                              <td><b>${b.billNumber}</b></td>
                              <td style="text-align:right;color:#059669"><b>$${b.allocatedAmount.toFixed(2)}</b></td>
                              <td style="text-align:right">$${b.newOutstanding.toFixed(2)}</td>
                              <td>${b.billStatusAfterPayment}</td>
                            </tr>`).join('');
                          const html = `<!DOCTYPE html><html><head><meta charset="utf-8"/><title>Receipt ${rec.receiptNo}</title>
                            <style>body{font-family:Arial,sans-serif;padding:28px;color:#0F172A;max-width:720px;margin:auto}h1{margin:0;color:#ED0712;font-size:20px}
                            .box{margin:14px 0;padding:14px;background:#F8FAFC;border:1px solid #E2E8F0;border-radius:8px;font-size:13px;line-height:1.7}
                            table{width:100%;border-collapse:collapse;font-size:12px;margin-top:10px}th,td{border:1px solid #E2E8F0;padding:8px 10px;text-align:left}
                            th{background:#F1F5F9}</style></head>
                            <body><h1>REDBAY CAR WASH — PAYMENT SETTLEMENT RECEIPT</h1>
                            <div class="box">
                              <b>Receipt No:</b> ${rec.receiptNo}<br/>
                              <b>Dealer:</b> ${dName} (${dCode})<br/>
                              <b>Payment Date:</b> ${formatDateTime(rec.paymentDate)}<br/>
                              <b>Payment Mode:</b> ${rec.paymentMode} ${rec.referenceNo && rec.referenceNo !== '-' ? `• Ref: ${rec.referenceNo}` : ''}<br/>
                              <b>Processed By:</b> ${rec.processedBy}<br/>
                              <b>Amount Received:</b> <span style="color:#059669;font-size:16px"><b>$${rec.paymentAmount.toFixed(2)}</b></span>
                            </div>
                            ${rowsHtml ? `<h4>Applied Settlement Breakdown</h4><table><thead><tr><th>Bill No</th><th style="text-align:right">Allocated</th><th style="text-align:right">Remaining</th><th>Status</th></tr></thead><tbody>${rowsHtml}</tbody></table>` : ''}
                            </body></html>`;
                          openPrintOrDownloadHtml(`${rec.receiptNo}_Receipt.html`, html);
                        }}
                      >
                        <Ionicons name="download-outline" size={14} color={isLight ? '#0F172A' : '#FFFFFF'} />
                        <Text style={{ fontSize: 11, fontWeight: '700', color: isLight ? '#0F172A' : '#FFFFFF' }}>Receipt</Text>
                      </TouchableOpacity>
                    </View>
                  </View>

                  <View style={styles.receiptMetaRow}>
                    <Text style={styles.receiptMetaText}>Date: {formatDateTime(rec.paymentDate)}</Text>
                    <Text style={styles.receiptMetaText}>Processed By: {rec.processedBy}</Text>
                    {rec.referenceNo && rec.referenceNo !== '-' && (
                      <Text style={styles.receiptMetaText}>Ref: {rec.referenceNo}</Text>
                    )}
                  </View>

                  {/* Settled Bills Breakdown */}
                  {rec.settledBills && rec.settledBills.length > 0 && (
                    <View style={styles.receiptBillsBox}>
                      <Text style={styles.receiptBillsTitle}>APPLIED SETTLEMENT BREAKDOWN:</Text>
                      {rec.settledBills.map((b, bIdx) => (
                        <View key={bIdx} style={styles.receiptBillRow}>
                          <Text style={styles.receiptBillNo}>{b.billNumber}</Text>
                          <Text style={styles.receiptBillAlloc}>Allocated: <Text style={{ color: '#22C55E', fontWeight: '800' }}>${b.allocatedAmount.toFixed(2)}</Text></Text>
                          <Text style={styles.receiptBillStatus}>Remaining: ${b.newOutstanding.toFixed(2)} ({b.billStatusAfterPayment})</Text>
                        </View>
                      ))}
                    </View>
                  )}
                </View>
              ))}
            </ScrollView>
          )}
        </View>
      )}

      {/* ── YEAHPAY PHYSICAL TERMINAL PROCESSING MODAL ── */}
      <Modal
        visible={terminalProcessing}
        transparent
        animationType="fade"
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { maxWidth: 440, padding: 24, alignItems: 'center' }]}>
            <View
              style={{
                width: 72,
                height: 72,
                borderRadius: 36,
                backgroundColor: 'rgba(34, 197, 94, 0.15)',
                justifyContent: 'center',
                alignItems: 'center',
                marginBottom: 16,
              }}
            >
              <Ionicons
                name={isCardMode(paymentMode) ? 'card-outline' : 'qr-code-outline'}
                size={36}
                color="#22C55E"
              />
            </View>

            <Text
              style={{
                fontSize: 20,
                fontWeight: '800',
                color: isLight ? '#0F172A' : '#F8FAFC',
                marginBottom: 6,
                textAlign: 'center',
              }}
            >
              YeahPay Physical Terminal
            </Text>

            <Text
              style={{
                fontSize: 32,
                fontWeight: '900',
                color: '#22C55E',
                marginBottom: 12,
              }}
            >
              ${(parseFloat(paymentAmountStr) || 0).toFixed(2)}
            </Text>

            <View
              style={{
                backgroundColor: isLight ? '#F1F5F9' : '#222222',
                borderRadius: 12,
                padding: 16,
                width: '100%',
                alignItems: 'center',
              }}
            >
              <ActivityIndicator size="large" color="#22C55E" style={{ marginBottom: 12 }} />
              <Text
                style={{
                  fontSize: 14,
                  fontWeight: '700',
                  color: isLight ? '#334155' : '#E2E8F0',
                  textAlign: 'center',
                  lineHeight: 22,
                }}
              >
                {terminalPrompt || 'Communicating with YeahPay physical device...'}
              </Text>
            </View>
          </View>
        </View>
      </Modal>

      {/* ── SETTLEMENT SUCCESS RECEIPT MODAL ── */}
      {settlementSuccess && (
        <Modal
          visible={Boolean(settlementSuccess)}
          transparent
          animationType="fade"
          onRequestClose={() => setSettlementSuccess(null)}
        >
          <View style={styles.modalOverlay}>
            <View style={styles.modalContent}>
              <View style={styles.successModalHeader}>
                <View style={styles.successModalIcon}>
                  <Ionicons name="checkmark-done" size={28} color="#22C55E" />
                </View>
                <Text style={styles.successModalTitle}>Payment Settlement Successful</Text>
                <Text style={styles.successModalSub}>Receipt No: {settlementSuccess.receiptNo}</Text>
              </View>

              <ScrollView style={styles.successModalBody}>
                <View style={styles.successSummaryBox}>
                  <View style={styles.successRow}>
                    <Text style={styles.successLabel}>Dealer Account</Text>
                    <Text style={styles.successValBold}>{settlementSuccess.dealerName}</Text>
                  </View>
                  <View style={styles.successRow}>
                    <Text style={styles.successLabel}>Settled Amount</Text>
                    <Text style={[styles.successValBold, { color: '#22C55E', fontSize: 17 }]}>
                      ${settlementSuccess.paymentAmount.toFixed(2)}
                    </Text>
                  </View>
                  <View style={styles.successRow}>
                    <Text style={styles.successLabel}>Payment Mode</Text>
                    <Text style={styles.successValBold}>{settlementSuccess.paymentMode}</Text>
                  </View>
                  <View style={styles.successRow}>
                    <Text style={styles.successLabel}>Date & Time</Text>
                    <Text style={styles.successVal}>{formatDateTime(settlementSuccess.paymentDate)}</Text>
                  </View>
                  {settlementSuccess.referenceNo && (
                    <View style={styles.successRow}>
                      <Text style={styles.successLabel}>Reference</Text>
                      <Text style={styles.successVal}>{settlementSuccess.referenceNo}</Text>
                    </View>
                  )}
                </View>

                <Text style={styles.successBillsHeading}>BILLS SETTLED IN THIS TRANSACTION:</Text>
                {settlementSuccess.settledBills.map((b, bIdx) => (
                  <View key={bIdx} style={styles.successBillItem}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                      <Text style={styles.successBillNo}>{b.orderNo}</Text>
                      <Text style={styles.successBillAlloc}>+${b.allocatedAmount.toFixed(2)} applied</Text>
                    </View>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}>
                      <Text style={styles.successBillOut}>Prev: ${b.previousOutstanding.toFixed(2)} → New: ${b.newOutstanding.toFixed(2)}</Text>
                      <View style={[styles.miniStatusTag, b.isClosed ? styles.paidTag : styles.partialTag]}>
                        <Text style={[styles.miniStatusTagText, b.isClosed ? styles.paidTagText : styles.partialTagText]}>
                          {b.isClosed ? 'PAID / CLOSED' : 'PARTIALLY PAID'}
                        </Text>
                      </View>
                    </View>
                  </View>
                ))}
              </ScrollView>

              <View style={styles.successModalFooter}>
                <TouchableOpacity
                  style={styles.successDoneBtn}
                  onPress={() => setSettlementSuccess(null)}
                >
                  <Text style={styles.successDoneBtnText}>Done</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      )}
    </View>
  );
};

const getStyles = (isLight: boolean) => StyleSheet.create({
  container: {
    flex: 1,
    padding: isLight ? 0 : 12,
    backgroundColor: isLight ? 'transparent' : '#0A0A0A',
  },
  topSelectorCard: {
    backgroundColor: isLight ? '#FFFFFF' : '#161616',
    borderRadius: isLight ? 14 : 12,
    borderWidth: 1,
    borderColor: isLight ? '#E2E8F0' : 'rgba(255,255,255,0.08)',
    padding: isLight ? 12 : 10,
    marginBottom: 10,
    ...(isLight && Platform.OS === 'web'
      ? ({ boxShadow: '0 2px 8px rgba(15, 23, 42, 0.04)' } as any)
      : isLight
      ? { elevation: 2 }
      : {}),
  },
  topSelectorHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  topSelectorLabel: {
    fontSize: 10.5,
    fontWeight: '800',
    color: isLight ? '#0F172A' : '#D97706',
    letterSpacing: 0.5,
  },
  dealerListScroll: {
    flexDirection: 'row',
    gap: 10,
  },
  dealerOptionCard: {
    width: 210,
    backgroundColor: isLight ? '#F8FAFC' : 'rgba(255,255,255,0.03)',
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: isLight ? '#E2E8F0' : 'rgba(255,255,255,0.08)',
    padding: 10,
  },
  dealerOptionCardSelected: {
    backgroundColor: isLight ? '#FEF2F2' : 'rgba(255,26,26,0.12)',
    borderColor: RED_BAY_COLORS.primary,
  },
  dealerOptionTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 3,
  },
  dealerOptionName: {
    fontSize: 12.5,
    fontWeight: '800',
    color: isLight ? '#0F172A' : '#FFFFFF',
    flex: 1,
  },
  dealerOptionNameSelected: {
    color: isLight ? '#ED0712' : '#FFFFFF',
  },
  codeTag: {
    backgroundColor: isLight ? '#EFF6FF' : 'rgba(255,255,255,0.08)',
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 4,
    borderWidth: isLight ? 1 : 0,
    borderColor: isLight ? '#BFDBFE' : 'transparent',
  },
  codeTagText: {
    fontSize: 9.5,
    fontWeight: '800',
    color: isLight ? '#1D4ED8' : '#38BDF8',
  },
  dealerOptionTerms: {
    fontSize: 10.5,
    color: '#64748B',
    marginTop: 1,
  },
  dealerOptionContact: {
    fontSize: 10,
    color: isLight ? '#94A3B8' : '#64748B',
    marginTop: 2,
  },
  subTabsBar: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 10,
  },
  subTabBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: isLight ? '#FFFFFF' : 'rgba(255,255,255,0.04)',
    borderWidth: 1,
    borderColor: isLight ? '#E2E8F0' : 'rgba(255,255,255,0.08)',
  },
  subTabBtnActive: {
    backgroundColor: isLight ? '#0F172A' : 'rgba(255,26,26,0.18)',
    borderColor: isLight ? '#0F172A' : RED_BAY_COLORS.primary,
  },
  subTabBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: isLight ? '#64748B' : '#94A3B8',
  },
  subTabBtnTextActive: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  mainSplitLayout: {
    flex: 1,
    flexDirection: 'row',
    gap: 12,
    minHeight: 0,
  },
  mainSplitLayoutStacked: {
    flexDirection: 'column',
    overflow: 'visible',
  },
  leftBillsSection: {
    flex: 1.15,
    backgroundColor: isLight ? '#FFFFFF' : '#161616',
    borderRadius: isLight ? 14 : 12,
    borderWidth: 1,
    borderColor: isLight ? '#E2E8F0' : 'rgba(255,255,255,0.08)',
    padding: 12,
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
    ...(isLight && Platform.OS === 'web'
      ? ({ boxShadow: '0 2px 8px rgba(15, 23, 42, 0.04)' } as any)
      : isLight
      ? { elevation: 2 }
      : {}),
  },
  leftBillsSectionStacked: {
    flex: undefined,
    height: 380,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: isLight ? '#F1F5F9' : 'rgba(255,255,255,0.06)',
  },
  sectionTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    color: isLight ? '#0F172A' : '#FFFFFF',
  },
  sectionSub: {
    fontSize: 10.5,
    color: '#64748B',
    marginTop: 1,
  },
  selectAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: isLight ? '#F8FAFC' : 'rgba(255,255,255,0.05)',
    borderWidth: isLight ? 1 : 0,
    borderColor: isLight ? '#CBD5E1' : 'transparent',
  },
  selectAllBtnText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: isLight ? '#0F172A' : '#FFFFFF',
  },
  billsListScroll: {
    flex: 1,
  },
  billItemCard: {
    backgroundColor: isLight ? '#F8FAFC' : 'rgba(255,255,255,0.02)',
    borderRadius: 9,
    borderWidth: 1.5,
    borderColor: isLight ? '#E2E8F0' : 'rgba(255,255,255,0.06)',
    padding: 10,
    marginBottom: 8,
  },
  billItemCardSelected: {
    borderColor: isLight ? '#2563EB' : 'rgba(56,189,248,0.5)',
    backgroundColor: isLight ? '#EFF6FF' : 'rgba(56,189,248,0.06)',
  },
  billItemCheckRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  checkboxBox: {
    width: 18,
    height: 18,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: isLight ? '#94A3B8' : '#64748B',
    backgroundColor: isLight ? '#FFFFFF' : 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxBoxSelected: {
    backgroundColor: isLight ? '#2563EB' : '#38BDF8',
    borderColor: isLight ? '#2563EB' : '#38BDF8',
  },
  billItemTopLine: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  billItemNumber: {
    fontSize: 12.5,
    fontWeight: '800',
    color: isLight ? '#0F172A' : '#FFFFFF',
  },
  billItemDate: {
    fontSize: 10.5,
    color: '#64748B',
    marginTop: 1,
  },
  miniStatusTag: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  miniStatusTagText: {
    fontSize: 9,
    fontWeight: '800',
  },
  pendingTag: {
    backgroundColor: 'rgba(245,158,11,0.15)',
  },
  pendingTagText: {
    color: '#F59E0B',
  },
  partialTag: {
    backgroundColor: 'rgba(59,130,246,0.15)',
  },
  partialTagText: {
    color: '#3B82F6',
  },
  paidTag: {
    backgroundColor: 'rgba(34,197,94,0.15)',
  },
  paidTagText: {
    color: '#22C55E',
  },
  billItemDetailsGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 8,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: isLight ? '#E2E8F0' : 'rgba(255,255,255,0.04)',
  },
  billDetailCol: {
    flex: 1,
  },
  billDetailLabel: {
    fontSize: 9.5,
    color: '#64748B',
    fontWeight: '600',
  },
  billDetailVal: {
    fontSize: 11,
    color: isLight ? '#0F172A' : '#E2E8F0',
    marginTop: 2,
  },
  billDetailValBold: {
    fontSize: 12,
    fontWeight: '800',
    color: isLight ? '#D97706' : '#F59E0B',
    marginTop: 2,
  },
  plateMini: {
    backgroundColor: isLight ? '#F1F5F9' : '#0F172A',
    borderWidth: isLight ? 1 : 0,
    borderColor: isLight ? '#CBD5E1' : 'transparent',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 3,
    alignSelf: 'flex-start',
    marginTop: 2,
  },
  plateMiniText: {
    fontSize: 10,
    fontWeight: '800',
    color: isLight ? '#0F172A' : '#F8FAFC',
  },
  rightPaymentSection: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    minHeight: 0,
  },
  rightPaymentSectionStacked: {
    flex: undefined,
    minHeight: 520,
  },
  paymentCard: {
    alignSelf: 'flex-start',
    width: '100%',
    backgroundColor: isLight ? '#FFFFFF' : '#161616',
    borderRadius: isLight ? 14 : 12,
    borderWidth: 1,
    borderColor: isLight ? '#E2E8F0' : 'rgba(255,255,255,0.08)',
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
    minHeight: 0,
    ...(isLight && Platform.OS === 'web'
      ? ({ boxShadow: '0 2px 8px rgba(15, 23, 42, 0.04)' } as any)
      : isLight
      ? { elevation: 2 }
      : {}),
  },
  paymentCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: isLight ? '#F1F5F9' : 'rgba(255,255,255,0.06)',
    backgroundColor: isLight ? '#FFFFFF' : '#161616',
  },
  paymentCardTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    color: isLight ? '#0F172A' : '#FFFFFF',
  },
  paymentCardBodyScroll: {
    flex: 1,
  },
  paymentCardBodyContent: {
    padding: 12,
    gap: 10,
  },
  paymentSummaryBox: {
    backgroundColor: isLight ? '#F8FAFC' : 'rgba(255,255,255,0.03)',
    borderRadius: 8,
    padding: 8,
    borderWidth: 1,
    borderColor: isLight ? '#E2E8F0' : 'rgba(255,255,255,0.06)',
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 2,
  },
  summaryLabel: {
    fontSize: 11,
    color: isLight ? '#64748B' : '#94A3B8',
  },
  summaryVal: {
    fontSize: 11.5,
    fontWeight: '700',
    color: isLight ? '#0F172A' : '#FFFFFF',
  },
  summaryValBold: {
    fontSize: 13.5,
    fontWeight: '900',
    color: isLight ? '#D97706' : '#F59E0B',
  },
  inputGroup: {
    marginBottom: 2,
  },
  inputLabelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  inputLabel: {
    fontSize: 10.5,
    fontWeight: '700',
    color: isLight ? '#334155' : '#94A3B8',
    textTransform: 'uppercase',
    letterSpacing: 0.3,
  },
  payFullChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: isLight ? '#ECFDF5' : 'rgba(34,197,94,0.15)',
    borderWidth: 1,
    borderColor: isLight ? '#A7F3D0' : 'rgba(34,197,94,0.3)',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 4,
  },
  payFullChipText: {
    fontSize: 10,
    fontWeight: '800',
    color: isLight ? '#059669' : '#22C55E',
  },
  paymodeDbBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(56,189,248,0.1)',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: 'rgba(56,189,248,0.2)',
  },
  paymodeDbBadgeText: {
    fontSize: 9.5,
    fontWeight: '700',
    color: '#38BDF8',
  },
  amountInputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: isLight ? '#FFFFFF' : 'rgba(255,255,255,0.04)',
    borderWidth: 1.5,
    borderColor: isLight ? '#CBD5E1' : 'rgba(255,255,255,0.15)',
    borderRadius: 7,
    paddingHorizontal: 10,
    height: 40,
  },
  currencySymbol: {
    fontSize: 15,
    fontWeight: '800',
    color: isLight ? '#059669' : '#22C55E',
    marginRight: 6,
  },
  amountInput: {
    flex: 1,
    fontSize: 15,
    fontWeight: '800',
    color: isLight ? '#0F172A' : '#FFFFFF',
  },
  modesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
  },
  modeBtn: {
    flexGrow: 1,
    flexBasis: '30%',
    minWidth: 105,
    height: 40,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: isLight ? '#F8FAFC' : 'rgba(255,255,255,0.04)',
    borderWidth: 1.5,
    borderColor: isLight ? '#E2E8F0' : 'rgba(255,255,255,0.08)',
  },
  modeBtnActive: {
    backgroundColor: isLight ? '#ECFDF5' : 'rgba(34,197,94,0.14)',
    borderColor: isLight ? '#10B981' : '#22C55E',
  },
  modeBtnText: {
    fontSize: 11.5,
    color: isLight ? '#475569' : '#94A3B8',
    fontWeight: '700',
  },
  modeBtnTextActive: {
    color: isLight ? '#047857' : '#22C55E',
    fontWeight: '800',
  },
  textInputBox: {
    backgroundColor: isLight ? '#FFFFFF' : 'rgba(255,255,255,0.04)',
    borderWidth: 1,
    borderColor: isLight ? '#CBD5E1' : 'rgba(255,255,255,0.1)',
    borderRadius: 7,
    paddingHorizontal: 9,
    height: 36,
    fontSize: 11.5,
    color: isLight ? '#0F172A' : '#FFFFFF',
  },
  allocationBox: {
    backgroundColor: isLight ? '#EFF6FF' : 'rgba(56,189,248,0.06)',
    borderRadius: 7,
    borderWidth: 1,
    borderColor: isLight ? '#BFDBFE' : 'rgba(56,189,248,0.2)',
    padding: 8,
  },
  allocationTitle: {
    fontSize: 9,
    fontWeight: '800',
    color: isLight ? '#1D4ED8' : '#38BDF8',
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  allocationListContainer: {
    maxHeight: 110,
    overflow: 'hidden',
  },
  simRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 2,
  },
  simBill: {
    fontSize: 10.5,
    fontWeight: '700',
    color: isLight ? '#0F172A' : '#FFFFFF',
  },
  simAlloc: {
    fontSize: 10.5,
    fontWeight: '800',
    color: isLight ? '#059669' : '#22C55E',
  },
  simStatus: {
    fontSize: 10,
    fontWeight: '700',
  },
  paymentCardFooter: {
    padding: 10,
    borderTopWidth: 1,
    borderTopColor: isLight ? '#F1F5F9' : 'rgba(255,255,255,0.08)',
    backgroundColor: isLight ? '#FFFFFF' : 'rgba(22,22,22,0.98)',
  },
  settleSubmitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: isLight ? '#ED0712' : '#22C55E',
    borderRadius: 8,
    paddingVertical: 10,
    gap: 8,
    ...makeShadow(isLight ? '#ED0712' : '#22C55E', { width: 0, height: 3 }, 0.25, 6, 2),
  },
  settleSubmitBtnDisabled: {
    backgroundColor: isLight ? '#F1F5F9' : 'rgba(255,255,255,0.08)',
    opacity: 0.5,
  },
  settleSubmitBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  historyTableCard: {
    flex: 1,
    backgroundColor: isLight ? '#FFFFFF' : '#161616',
    borderRadius: isLight ? 14 : 12,
    borderWidth: 1,
    borderColor: isLight ? '#E2E8F0' : 'rgba(255,255,255,0.08)',
    padding: 14,
    ...(isLight && Platform.OS === 'web'
      ? ({ boxShadow: '0 2px 8px rgba(15, 23, 42, 0.04)' } as any)
      : isLight
      ? { elevation: 2 }
      : {}),
  },
  historyHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: isLight ? '#F1F5F9' : 'rgba(255,255,255,0.06)',
  },
  refreshBtn: {
    backgroundColor: isLight ? '#F8FAFC' : 'rgba(255,255,255,0.08)',
    borderWidth: isLight ? 1 : 0,
    borderColor: isLight ? '#CBD5E1' : 'transparent',
    padding: 8,
    borderRadius: 6,
  },
  receiptCard: {
    backgroundColor: isLight ? '#F8FAFC' : 'rgba(255,255,255,0.02)',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: isLight ? '#E2E8F0' : 'rgba(255,255,255,0.06)',
    padding: 12,
    marginBottom: 10,
  },
  receiptTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  receiptBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: isLight ? '#EFF6FF' : 'rgba(56,189,248,0.1)',
    borderWidth: isLight ? 1 : 0,
    borderColor: isLight ? '#BFDBFE' : 'transparent',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 5,
  },
  receiptBadgeText: {
    fontSize: 11.5,
    fontWeight: '800',
    color: isLight ? '#1D4ED8' : '#38BDF8',
  },
  receiptModeTag: {
    fontSize: 11,
    color: isLight ? '#334155' : '#94A3B8',
    backgroundColor: isLight ? '#E2E8F0' : 'rgba(255,255,255,0.06)',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 4,
    fontWeight: '700',
  },
  receiptAmount: {
    fontSize: 15,
    fontWeight: '900',
    color: isLight ? '#059669' : '#22C55E',
  },
  receiptMetaRow: {
    flexDirection: 'row',
    gap: 16,
    marginVertical: 4,
  },
  receiptMetaText: {
    fontSize: 11,
    color: '#64748B',
  },
  receiptBillsBox: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: isLight ? '#E2E8F0' : 'rgba(255,255,255,0.04)',
  },
  receiptBillsTitle: {
    fontSize: 9.5,
    fontWeight: '800',
    color: '#64748B',
    marginBottom: 4,
  },
  receiptBillRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 2,
  },
  receiptBillNo: {
    fontSize: 11,
    color: isLight ? '#0F172A' : '#FFFFFF',
    fontWeight: '600',
  },
  receiptBillAlloc: {
    fontSize: 11,
    color: isLight ? '#475569' : '#94A3B8',
  },
  receiptBillStatus: {
    fontSize: 11,
    color: '#64748B',
  },
  centerContainer: {
    padding: 40,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  loadingText: {
    color: '#94A3B8',
    fontSize: 12,
  },
  allClearTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: isLight ? '#0F172A' : '#FFFFFF',
    marginTop: 8,
  },
  allClearSub: {
    fontSize: 12,
    color: '#64748B',
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: isLight ? '#0F172A' : '#FFFFFF',
    marginTop: 8,
  },
  emptySub: {
    fontSize: 12,
    color: '#64748B',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.65)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  modalContent: {
    width: '100%',
    maxWidth: 500,
    backgroundColor: isLight ? '#FFFFFF' : '#161616',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: isLight ? '#E2E8F0' : 'rgba(255,255,255,0.12)',
    overflow: 'hidden',
    ...(isLight && Platform.OS === 'web'
      ? ({ boxShadow: '0 8px 30px rgba(15, 23, 42, 0.12)' } as any)
      : isLight
      ? { elevation: 6 }
      : {}),
  },
  successModalHeader: {
    alignItems: 'center',
    padding: 20,
    borderBottomWidth: 1,
    borderBottomColor: isLight ? '#F1F5F9' : 'rgba(255,255,255,0.06)',
  },
  successModalIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: isLight ? '#ECFDF5' : 'rgba(34,197,94,0.15)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  successModalTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: isLight ? '#0F172A' : '#FFFFFF',
  },
  successModalSub: {
    fontSize: 12.5,
    color: isLight ? '#1D4ED8' : '#38BDF8',
    fontWeight: '700',
    marginTop: 2,
  },
  successModalBody: {
    padding: 18,
    maxHeight: 380,
  },
  successSummaryBox: {
    backgroundColor: isLight ? '#F8FAFC' : 'rgba(255,255,255,0.03)',
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: isLight ? '#E2E8F0' : 'rgba(255,255,255,0.06)',
    marginBottom: 14,
  },
  successRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 3,
  },
  successLabel: {
    fontSize: 12,
    color: isLight ? '#64748B' : '#94A3B8',
  },
  successVal: {
    fontSize: 12,
    color: isLight ? '#0F172A' : '#FFFFFF',
  },
  successValBold: {
    fontSize: 13,
    fontWeight: '800',
    color: isLight ? '#0F172A' : '#FFFFFF',
  },
  successBillsHeading: {
    fontSize: 10,
    fontWeight: '800',
    color: '#64748B',
    marginBottom: 8,
    letterSpacing: 0.5,
  },
  successBillItem: {
    backgroundColor: isLight ? '#F8FAFC' : 'rgba(255,255,255,0.02)',
    borderRadius: 8,
    padding: 10,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: isLight ? '#E2E8F0' : 'rgba(255,255,255,0.04)',
  },
  successBillNo: {
    fontSize: 12,
    fontWeight: '800',
    color: isLight ? '#0F172A' : '#FFFFFF',
  },
  successBillAlloc: {
    fontSize: 12,
    fontWeight: '800',
    color: isLight ? '#059669' : '#22C55E',
  },
  successBillOut: {
    fontSize: 11,
    color: '#64748B',
  },
  successModalFooter: {
    padding: 14,
    borderTopWidth: 1,
    borderTopColor: isLight ? '#F1F5F9' : 'rgba(255,255,255,0.06)',
  },
  successDoneBtn: {
    backgroundColor: isLight ? '#ED0712' : '#22C55E',
    borderRadius: 8,
    paddingVertical: 12,
    alignItems: 'center',
  },
  successDoneBtnText: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#FFFFFF',
  },
});

