import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { kioskPrinter, posPrinter } from '../../../services/printer/UniversalPrinter';
import { useAuthStore } from '../../auth/store/authStore';
import {
  deleteCashMovementApi,
  fetchSettlementHistory,
  fetchSettlementSummary,
  printSettlementReport,
  recordCashMovement,
  saveDenominationsApi,
  SettlementSummaryData,
  submitSettlementDayEnd,
  updateSettlementAmounts,
} from '../../../services/settlementApi';
import { fetchCashDrawerConfig, openCashDrawerApi } from '../../../services/cashDrawerApi';

interface SettlementScreenProps {
  cashierName: string;
  onBack: () => void;
  onToggleSidebar?: () => void;
}

function formatDateDisplay(isoDate: string) {
  if (!isoDate) return '';
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function formatDateTime(dt?: string | null) {
  if (!dt) return '—';
  const d = new Date(dt);
  if (isNaN(d.getTime())) return dt;
  return d.toLocaleString('en-GB', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'UTC',
  });
}

function shiftDate(isoDate: string, days: number) {
  const [y, m, day] = isoDate.split('-').map(Number);
  const d = new Date(y, m - 1, day + days);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export const SettlementScreen: React.FC<SettlementScreenProps> = ({ cashierName, onBack, onToggleSidebar }) => {
  const { width, height } = useWindowDimensions();
  const isShortScreen = height < 620;
  const isMobile = width < 600;
  const isTablet = width >= 600 && width < 1024;
  const cardMinWidth = isMobile ? '47%' : isTablet ? '30%' : 150;
  const authUser = useAuthStore((state) => state.user);
  const roleCode = (authUser?.userGroupCode || '').trim().toUpperCase();
  const roleName = (authUser?.userGroupName || '').trim().toUpperCase();
  const canViewAllUsers =
    !authUser ||
    roleCode.includes('ADMIN') ||
    roleCode.includes('OWNER') ||
    roleCode.includes('MANAGER') ||
    roleCode.includes('SUPER') ||
    roleCode.includes('BACKOFFICE') ||
    roleName.includes('ADMIN') ||
    roleName.includes('OWNER') ||
    roleName.includes('MANAGER') ||
    roleName.includes('SUPER') ||
    roleName.includes('BACKOFFICE');
  const loggedInUserName = (authUser?.userName || authUser?.userCode || cashierName || '').trim();

  const [selectedDate, setSelectedDate] = useState<string>('');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');
  const [selectedUser, setSelectedUser] = useState<string>(() =>
    canViewAllUsers ? 'ALL' : loggedInUserName || 'ALL'
  );
  const [showUserPicker, setShowUserPicker] = useState(false);

  useEffect(() => {
    if (!canViewAllUsers && loggedInUserName && selectedUser !== loggedInUserName) {
      setSelectedUser(loggedInUserName);
    }
  }, [canViewAllUsers, loggedInUserName, selectedUser]);

  const [data, setData] = useState<SettlementSummaryData | null>(null);
  const [loading, setLoading] = useState(true);
  const [manualOpening, setManualOpening] = useState('');
  const [manualClosing, setManualClosing] = useState('');
  const [hasEnteredClosing, setHasEnteredClosing] = useState(false);

  // Cash Drawer integration state (read-only config fetch on mount; never opens drawer automatically)
  const [cashDrawerEnabled, setCashDrawerEnabled] = useState(false);
  const drawerTriggerLockRef = useRef(false);

  useEffect(() => {
    let mounted = true;
    fetchCashDrawerConfig()
      .then((cfg) => {
        if (mounted) setCashDrawerEnabled(Boolean(cfg?.isEnabled));
      })
      .catch(() => {
        if (mounted) setCashDrawerEnabled(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const triggerSettlementDrawer = useCallback(
    async (actionType: string, actionReason: string) => {
      if (!cashDrawerEnabled || drawerTriggerLockRef.current) return;
      drawerTriggerLockRef.current = true;
      try {
        const res = await openCashDrawerApi({
          actionType,
          actionReason,
          source: 'Settlement',
        });
        if (!res.opened && !res.disabled) {
          Alert.alert('Cash Drawer', res.message || 'Unable to open physical cash drawer.');
        }
      } catch (err: any) {
        Alert.alert('Cash Drawer', err?.message || 'Unable to communicate with physical cash drawer.');
      } finally {
        drawerTriggerLockRef.current = false;
      }
    },
    [cashDrawerEnabled]
  );

  // Cash In / Out Modal
  const [cashModalType, setCashModalType] = useState<'CASH_IN' | 'CASH_OUT' | null>(null);
  const [cashAmount, setCashAmount] = useState('');
  const [cashCategory, setCashCategory] = useState('');
  const [cashReason, setCashReason] = useState('');
  const [cashRef, setCashRef] = useState('');
  const [cashReceiptImg, setCashReceiptImg] = useState<string | null>(null);
  const [previewImageUri, setPreviewImageUri] = useState<string | null>(null);
  const [submittingCash, setSubmittingCash] = useState(false);

  // Day End Modal
  const [dayEndVisible, setDayEndVisible] = useState(false);
  const [actualCashInput, setActualCashInput] = useState('');
  const [closingRemarks, setClosingRemarks] = useState('');
  const [submittingDayEnd, setSubmittingDayEnd] = useState(false);

  // History Modal
  const [historyVisible, setHistoryVisible] = useState(false);
  const [historyList, setHistoryList] = useState<any[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  // Denomination Modal
  const [denomVisible, setDenomVisible] = useState(false);
  const [denomMode, setDenomMode] = useState<'OPENING' | 'CLOSING'>('OPENING');
  const [openingDenomCounts, setOpeningDenomCounts] = useState<Record<string, string>>({});
  const [closingDenomCounts, setClosingDenomCounts] = useState<Record<string, string>>({});
  const denomCounts = denomMode === 'OPENING' ? openingDenomCounts : closingDenomCounts;
  const setDenomCounts = denomMode === 'OPENING' ? setOpeningDenomCounts : setClosingDenomCounts;
  const [activeDenomKey, setActiveDenomKey] = useState<string>('100');
  const DENOMINATIONS = [100, 50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1];
  const denomTotal = DENOMINATIONS.reduce(
    (sum, val) => sum + val * (parseInt(denomCounts[String(val)] || '0', 10) || 0),
    0
  );

  // Calendar Modal
  const [calendarVisible, setCalendarVisible] = useState(false);
  const [calMode, setCalMode] = useState<'SINGLE' | 'RANGE'>('SINGLE');
  const [calMonth, setCalMonth] = useState<Date>(() => new Date());
  const [tempSingleDate, setTempSingleDate] = useState<string>('');
  const [tempFromDate, setTempFromDate] = useState<string>('');
  const [tempToDate, setTempToDate] = useState<string>('');

  const loadSummary = useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetchSettlementSummary(selectedDate, selectedUser, fromDate, toDate);
      setData(res);
      setManualOpening(String((res.cards.openingAmount || 0).toFixed(2)));
      const initialClosing = res.actualCashCount != null ? res.actualCashCount : 0;
      setManualClosing(String(Number(initialClosing).toFixed(2)));
      setHasEnteredClosing(
        res.actualCashCount != null && (Number(res.actualCashCount) > 0 || res.dayStatus === 'CLOSED')
      );
    } catch (err: any) {
      Alert.alert('Settlement Error', err?.message || 'Failed to load settlement data');
    } finally {
      setLoading(false);
    }
  }, [selectedDate, selectedUser, fromDate, toDate]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  const handleOpenHistory = async () => {
    setHistoryVisible(true);
    setHistoryLoading(true);
    try {
      const list = await fetchSettlementHistory();
      setHistoryList(list);
    } catch (err: any) {
      Alert.alert('History Error', err?.message || 'Failed to load history');
    } finally {
      setHistoryLoading(false);
    }
  };

  const handlePrintReport = async () => {
    if (!data) return;
    try {
      const dateRangeLabel =
        fromDate && toDate
          ? `${formatDateDisplay(fromDate)} - ${formatDateDisplay(toDate)}`
          : formatDateDisplay(effectiveDate);

      if (Platform.OS !== 'web') {
        const ESC = '\x1B';
        const GS = '\x1D';
        const LF = '\n';
        const W = 48;
        const pad = (l: string, r: string) => {
          const sp = Math.max(1, W - l.length - r.length);
          return l + ' '.repeat(sp) + r;
        };
        const amt = (v: any) => `$${Number(v || 0).toFixed(2)}`;
        const meta = (l: string, v: string) => `${String(l).padEnd(16)}: ${String(v || '')}`;
        const col4 = (c1: string, c2: string, c3: string, c4: string) =>
          String(c1).slice(0, 14).padEnd(14) +
          String(c2).slice(0, 11).padStart(11) +
          String(c3).slice(0, 11).padStart(11) +
          String(c4).slice(0, 12).padStart(12);
        let t = ESC + '@';
        t += ESC + 'a' + '\x01' + ESC + 'E' + '\x01';
        t += 'SETTLEMENT REPORT' + LF;
        t += ESC + 'E' + '\x00' + ESC + 'a' + '\x00';
        t += '='.repeat(W) + LF;
        t += meta('Shift / Day No', String(data.dayId || '-')) + LF;
        t += meta(fromDate && toDate ? 'Date Range' : 'Business Date', dateRangeLabel) + LF;
        t += meta('Status', data.dayStatus || 'OPEN') + LF;
        t += meta('User View', selectedUserLabel) + LF;
        if (data.startedDate) t += meta('Started Time', String(data.startedDate)) + LF;
        if (data.startedBy) t += meta('Cashier / By', data.startedBy) + LF;
        if (data.closedDate) t += meta('Ended Time', String(data.closedDate)) + LF;
        if (data.closedBy) t += meta('Closed By', data.closedBy) + LF;
        t += meta('Printed Time', new Date().toLocaleString('en-GB', { timeZone: 'Asia/Singapore', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }).replace(/[^\x20-\x7E]/g, ' ').toUpperCase()) + LF;
        t += '-'.repeat(W) + LF;
        t += col4('Paymode', 'Sys$', 'Mnl$', 'Diff$') + LF;
        t += '-'.repeat(W) + LF;
        const expectedCash = Number(data.cards.closingAmount || 0);
        const manualCash = parseFloat(manualClosing || '0');
        let sysTotal = 0;
        let mnlTotal = 0;
        for (const pm of data.paymentSummary || []) {
          const sysVal = Number(pm.cashIn || 0);
          const isCash = String(pm.key || pm.label).toUpperCase().includes('CASH');
          const mnlVal = isCash ? manualCash : sysVal;
          sysTotal += sysVal;
          mnlTotal += mnlVal;
          t += col4(pm.label, sysVal.toFixed(2), mnlVal.toFixed(2), (mnlVal - sysVal).toFixed(2)) + LF;
        }
        t += '-'.repeat(W) + LF;
        t += ESC + 'E' + '\x01';
        t += col4('Total', sysTotal.toFixed(2), mnlTotal.toFixed(2), (mnlTotal - sysTotal).toFixed(2)) + LF;
        t += ESC + 'E' + '\x00' + '-'.repeat(W) + LF;
        t += pad('  Sub Total', amt(data.salesSummary?.netSales)) + LF;
        t += pad('  GST', amt(data.salesSummary?.gst)) + LF;
        t += pad('  Discount', amt(data.salesSummary?.totalDiscount)) + LF;
        t += pad('  Net Total', amt(data.cards.netSales)) + LF;
        t += '-'.repeat(W) + LF;
        t += ESC + 'E' + '\x01' + 'Cash Flow' + LF + ESC + 'E' + '\x00';
        const cashSales = Number((data.paymentSummary || []).find((p) => p.key === 'CASH')?.cashIn || 0);
        t += pad('  Cash Sales', amt(cashSales)) + LF;
        t += pad('  Float Amount', amt(data.cards.openingAmount)) + LF;
        t += pad('  Expenses (-)', amt(data.cards.cashOut)) + LF;
        t += pad('  Expected Cash', amt(expectedCash)) + LF;
        t += pad('  Manual Total', amt(manualCash)) + LF;
        if (hasEnteredClosing) {
          t += ESC + 'E' + '\x01' + pad('Short/Excess', (manualCash - expectedCash).toFixed(2)) + LF + ESC + 'E' + '\x00';
        }
        const closingDenoms = DENOMINATIONS.map((val) => ({
          value: val,
          qty: parseInt(closingDenomCounts[String(val)] || '0', 10) || 0,
        })).filter((d) => d.qty > 0);
        if (closingDenoms.length > 0) {
          t += '-'.repeat(W) + LF;
          t += ESC + 'E' + '\x01' + 'CLOSING DENOMINATIONS' + LF + ESC + 'E' + '\x00';
          for (const d of closingDenoms) {
            t += pad(`$${Number(d.value).toFixed(2)} x ${d.qty}`, (Number(d.value) * Number(d.qty)).toFixed(2)) + LF;
          }
        }
        t += '-'.repeat(W) + LF;
        t += ESC + 'E' + '\x01' + 'OVERALL SALES SUMMARY' + LF + ESC + 'E' + '\x00';
        t += pad('Total Vehicles:', String(data.salesSummary?.totalVehiclesServiced || 0)) + LF;
        t += pad('Total Bills:', String(data.salesSummary?.totalCarWashBills || 0)) + LF;
        t += pad('Completed / Pending:', `${data.salesSummary?.completedServices || 0} / ${data.salesSummary?.pendingServices || 0}`) + LF;
        t += pad('Cancelled:', String(data.salesSummary?.cancelledBills || 0)) + LF;
        t += pad('Service Sales:', amt(data.salesSummary?.carWashServiceSales)) + LF;
        t += pad('Add-on Sales:', amt(data.salesSummary?.additionalServiceSales)) + LF;
        t += pad('Outstanding Credit:', amt(data.salesSummary?.outstandingCredit)) + LF;
        if ((data.serviceSummary || []).length > 0) {
          t += '-'.repeat(W) + LF;
          t += ESC + 'E' + '\x01' + 'SERVICE SUMMARY' + LF + ESC + 'E' + '\x00';
          for (const s of data.serviceSummary) {
            t += pad(`${s.name} (x${s.qty})`.slice(0, 34), amt(s.amount)) + LF;
          }
        }
        if ((data.vehicleSummary || []).length > 0) {
          t += '-'.repeat(W) + LF;
          t += ESC + 'E' + '\x01' + 'VEHICLE SUMMARY' + LF + ESC + 'E' + '\x00';
          for (const v of data.vehicleSummary) {
            t += pad(`${v.name} (x${v.qty})`.slice(0, 34), amt(v.amount)) + LF;
          }
        }
        t += '='.repeat(W) + LF + LF + LF + GS + 'V' + '\x41' + '\x03';
        try {
          const localRes = await posPrinter.printRawText(t);
          if (localRes && localRes.success !== false) {
            Alert.alert('Print Report', 'Settlement report sent to connected receipt printer.');
            return;
          }
          throw new Error((localRes as any)?.error || 'POS printer failed');
        } catch (posErr: any) {
          try {
            const kioskRes = await kioskPrinter.printRawText(t);
            if (kioskRes && kioskRes.success !== false) {
              Alert.alert('Print Report', 'Settlement report sent to connected kiosk printer.');
              return;
            }
          } catch {
            // Fall back to backend thermal printer API if local printers are not configured
          }
        }
      }

      const denominations = DENOMINATIONS.map((val) => ({
        value: val,
        qty: parseInt(closingDenomCounts[String(val)] || '0', 10) || 0,
      })).filter((d) => d.qty > 0);
      const res = await printSettlementReport({
        ...data,
        dateRangeLabel,
        selectedUserLabel,
        denominations,
        manualClosing: hasEnteredClosing ? parseFloat(manualClosing || '0') : null,
      } as any);
      Alert.alert('Print Report', res.message || 'Settlement report sent to thermal printer.');
    } catch (err: any) {
      Alert.alert('Print Error', err?.message || 'Failed to print settlement report');
    }
  };

  const handleSaveCashMovement = async () => {
    if (!cashModalType || !data) return;
    const amt = parseFloat(cashAmount);
    if (!amt || amt <= 0) {
      Alert.alert('Invalid Amount', 'Please enter an amount greater than 0.');
      return;
    }
    try {
      setSubmittingCash(true);
      await recordCashMovement({
        dayId: data.dayId,
        businessDate: data.businessDate,
        movementType: cashModalType,
        amount: amt,
        category: cashCategory.trim() || (cashModalType === 'CASH_IN' ? 'Counter Top-Up' : 'Operational Expense'),
        reason: cashReason.trim(),
        referenceNo: cashRef.trim() || undefined,
        enteredBy: cashierName || 'CASHIER',
        receiptImage: cashReceiptImg,
      });
      setCashModalType(null);
      setCashAmount('');
      setCashCategory('');
      setCashReason('');
      setCashRef('');
      setCashReceiptImg(null);
      await loadSummary();
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Failed to save cash movement');
    } finally {
      setSubmittingCash(false);
    }
  };

  const handleConfirmDayEnd = async () => {
    if (!data) return;
    try {
      setSubmittingDayEnd(true);
      await submitSettlementDayEnd({
        dayId: data.dayId,
        actualCashCount: parseFloat(actualCashInput || '0'),
        closingRemarks: closingRemarks.trim(),
        closedBy: cashierName || 'CASHIER',
      });
      setDayEndVisible(false);
      setActualCashInput('');
      setClosingRemarks('');
      await loadSummary();
      Alert.alert('Day End Complete', 'Business day has been closed and settlement saved.');
    } catch (err: any) {
      Alert.alert('Day End Error', err?.message || 'Failed to close business day');
    } finally {
      setSubmittingDayEnd(false);
    }
  };

  const todayIso = new Date().toISOString().slice(0, 10);
  const effectiveDate = selectedDate || data?.businessDate || todayIso;
  const isClosed = data?.dayStatus === 'CLOSED';
  const expectedClosing = data?.cards.closingAmount || 0;
  const actualCashVal = parseFloat(actualCashInput || '0') || 0;
  const variance = Number((actualCashVal - expectedClosing).toFixed(2));
  const selectedCashierObj = (data?.cashiers || []).find(
    (c) => c.userName.toUpperCase() === selectedUser.toUpperCase()
  );
  const selectedUserLabel =
    selectedUser === 'ALL'
      ? 'Whole Settlement (All Users)'
      : selectedCashierObj
        ? `${selectedCashierObj.fullName || selectedCashierObj.userName} (@${selectedCashierObj.userName})`
        : selectedUser;

  return (
    <View style={styles.root}>
      {/* 1. Modern Header */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <TouchableOpacity style={styles.menuBtn} onPress={onToggleSidebar || onBack} activeOpacity={0.8}>
            <Ionicons name="menu" size={20} color="#FFFFFF" />
          </TouchableOpacity>
          <View>
            <Text style={styles.headerTitle}>Settlement</Text>
            <Text style={styles.headerSubtitle}>Daily cash drawer & sales reconciliation</Text>
          </View>
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={[styles.headerRight, { flexWrap: 'nowrap', alignItems: 'center', paddingRight: 8 }]}
          style={{ flexGrow: 0, maxWidth: width < 960 ? '100%' : '75%' }}
        >
          {/* Unified Date Stepper */}
          <View style={styles.dateStepper}>
            <TouchableOpacity
              style={styles.dateNavBtn}
              onPress={() => {
                setFromDate('');
                setToDate('');
                setSelectedDate(shiftDate(effectiveDate, -1));
              }}
              activeOpacity={0.7}
            >
              <Ionicons name="chevron-back" size={15} color="#334155" />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.datePill}
              onPress={() => {
                setTempSingleDate(effectiveDate);
                setTempFromDate(fromDate || effectiveDate);
                setTempToDate(toDate || effectiveDate);
                setCalMode(fromDate && toDate ? 'RANGE' : 'SINGLE');
                setCalMonth(new Date(`${effectiveDate}T00:00:00`));
                setCalendarVisible(true);
              }}
              activeOpacity={0.75}
            >
              <View style={styles.dateIconBadge}>
                <Ionicons name="calendar" size={13} color="#EA580C" />
              </View>
              <Text style={styles.datePillText}>
                {fromDate && toDate
                  ? `${formatDateDisplay(fromDate)} - ${formatDateDisplay(toDate)}`
                  : formatDateDisplay(effectiveDate)}
              </Text>
              <Ionicons name="chevron-down" size={13} color="#64748B" />
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.dateNavBtn, effectiveDate >= todayIso && { opacity: 0.35 }]}
              disabled={effectiveDate >= todayIso}
              onPress={() => {
                setFromDate('');
                setToDate('');
                setSelectedDate(shiftDate(effectiveDate, 1));
              }}
              activeOpacity={0.7}
            >
              <Ionicons name="chevron-forward" size={15} color="#334155" />
            </TouchableOpacity>
          </View>

          <View style={styles.headerActionDivider} />

          <TouchableOpacity style={styles.historyBtn} onPress={handleOpenHistory} activeOpacity={0.8}>
            <Ionicons name="time-outline" size={15} color="#334155" />
            <Text style={styles.historyBtnText}>History</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.printBtn} onPress={handlePrintReport} activeOpacity={0.8}>
            <Ionicons name="print-outline" size={15} color="#1D4ED8" />
            <Text style={styles.printBtnText}>Print Report</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.dayEndBtn, isClosed && styles.dayClosedBtn]}
            disabled={isClosed || !data?.dayId}
            onPress={() => {
              setActualCashInput(expectedClosing.toFixed(2));
              setDayEndVisible(true);
            }}
            activeOpacity={0.85}
          >
            <Ionicons
              name={isClosed ? 'lock-closed-outline' : 'moon-outline'}
              size={15}
              color={isClosed ? '#64748B' : '#FFFFFF'}
            />
            <Text style={[styles.btnTextWhite, isClosed && { color: '#64748B' }]}>
              {isClosed ? 'Day Closed' : 'Day End'}
            </Text>
          </TouchableOpacity>
        </ScrollView>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        nestedScrollEnabled
      >
        {/* 2. Clean Shift Status & User Switcher Bar */}
        <View style={styles.toolbarCard}>
          <View style={styles.statusGroup}>
            <View style={[styles.statusBadge, isClosed ? styles.statusBadgeClosed : styles.statusBadgeActive]}>
              <View style={[styles.activeDot, isClosed && { backgroundColor: '#DC2626' }]} />
              <Text style={[styles.statusBadgeText, { color: isClosed ? '#DC2626' : '#059669' }]}>
                {isClosed ? 'Closed' : 'Active'}
              </Text>
            </View>
            <Text style={styles.shiftInlineText}>
              Started <Text style={styles.shiftInlineStrong}>{formatDateTime(data?.startedDate)}</Text>
              {data?.startedBy ? ` · ${data.startedBy}` : ''}
              {isClosed && data?.closedDate ? `   •   Ended ${formatDateTime(data.closedDate)}` : ''}
            </Text>
          </View>

          <View style={styles.userSelectorGroup}>
            {loading && <ActivityIndicator size="small" color="#EA580C" />}
            <TouchableOpacity
              style={[styles.userViewBtn, !canViewAllUsers && { opacity: 0.9 }]}
              disabled={!canViewAllUsers}
              onPress={() => setShowUserPicker(true)}
              activeOpacity={0.82}
            >
              <Ionicons
                name={selectedUser === 'ALL' ? 'globe-outline' : 'person-circle-outline'}
                size={16}
                color="#EA580C"
              />
              <Text style={styles.userViewBtnText} numberOfLines={1}>
                {selectedUser === 'ALL' ? 'All Users' : selectedUserLabel}
              </Text>
              {canViewAllUsers && (
                <Ionicons name="chevron-down" size={14} color="#64748B" />
              )}
            </TouchableOpacity>
          </View>
        </View>

        {loading && !data ? (
          <View style={styles.loadingState}>
            <ActivityIndicator size="large" color="#EA580C" />
            <Text style={styles.loadingText}>Loading settlement report...</Text>
          </View>
        ) : (
          <>
            {/* 3. Modern KPI Metric Cards */}
            <View style={styles.cardsRow}>
              <TouchableOpacity
                style={[styles.kpiCard, { minWidth: cardMinWidth }]}
                disabled={isClosed || selectedUser !== 'ALL'}
                onPress={() => {
                  triggerSettlementDrawer('Opening Amount', 'Opening Amount Count');
                  setDenomMode('OPENING');
                  setDenomVisible(true);
                }}
                activeOpacity={0.8}
              >
                <View style={[styles.kpiAccentBar, { backgroundColor: '#64748B' }]} />
                <View style={styles.kpiTopRow}>
                  <View style={[styles.kpiIconBadge, { backgroundColor: '#F1F5F9' }]}>
                    <Ionicons name="wallet-outline" size={16} color="#475569" />
                  </View>
                  <Text style={styles.kpiHint}>
                    {selectedUser === 'ALL' ? (isClosed ? 'Locked' : 'Tap to count') : 'Outlet only'}
                  </Text>
                </View>
                <Text style={styles.kpiLabel}>OPENING AMOUNT</Text>
                <Text style={[styles.kpiValue, { color: '#0F172A' }]}>
                  {selectedUser === 'ALL' ? `$${(data?.cards.openingAmount || 0).toFixed(2)}` : '--'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.kpiCard, { minWidth: cardMinWidth }]}
                disabled={isClosed}
                onPress={() => {
                  triggerSettlementDrawer('Cash In', 'Cash In - Settlement');
                  setCashModalType('CASH_IN');
                }}
                activeOpacity={0.8}
              >
                <View style={[styles.kpiAccentBar, { backgroundColor: '#10B981' }]} />
                <View style={styles.kpiTopRow}>
                  <View style={[styles.kpiIconBadge, { backgroundColor: '#ECFDF5' }]}>
                    <Ionicons name="arrow-down-circle-outline" size={17} color="#059669" />
                  </View>
                  <Text style={[styles.kpiHint, { color: '#059669' }]}>+ Add</Text>
                </View>
                <Text style={styles.kpiLabel}>CASH IN</Text>
                <Text style={[styles.kpiValue, { color: '#059669' }]}>
                  ${(data?.cards.cashIn || 0).toFixed(2)}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.kpiCard, { minWidth: cardMinWidth }]}
                disabled={isClosed}
                onPress={() => {
                  triggerSettlementDrawer('Cash Out', 'Cash Out - Settlement');
                  setCashModalType('CASH_OUT');
                }}
                activeOpacity={0.8}
              >
                <View style={[styles.kpiAccentBar, { backgroundColor: '#EF4444' }]} />
                <View style={styles.kpiTopRow}>
                  <View style={[styles.kpiIconBadge, { backgroundColor: '#FEF2F2' }]}>
                    <Ionicons name="arrow-up-circle-outline" size={17} color="#DC2626" />
                  </View>
                  <Text style={[styles.kpiHint, { color: '#DC2626' }]}>- Expense</Text>
                </View>
                <Text style={styles.kpiLabel}>CASH OUT</Text>
                <Text style={[styles.kpiValue, { color: '#DC2626' }]}>
                  ${(data?.cards.cashOut || 0).toFixed(2)}
                </Text>
              </TouchableOpacity>

              <View style={[styles.kpiCard, { minWidth: cardMinWidth }]}>
                <View style={[styles.kpiAccentBar, { backgroundColor: '#EA580C' }]} />
                <View style={styles.kpiTopRow}>
                  <View style={[styles.kpiIconBadge, { backgroundColor: '#FFF7ED' }]}>
                    <Ionicons name="trending-up-outline" size={17} color="#EA580C" />
                  </View>
                  <Text style={[styles.kpiHint, { color: '#EA580C' }]}>
                    {data?.salesSummary.totalCarWashBills || 0} bills
                  </Text>
                </View>
                <Text style={styles.kpiLabel}>NET SALES</Text>
                <Text style={[styles.kpiValue, { color: '#0F172A' }]}>
                  ${(data?.cards.netSales || 0).toFixed(2)}
                </Text>
              </View>

              <TouchableOpacity
                style={[styles.kpiCard, { minWidth: cardMinWidth }]}
                disabled={isClosed}
                onPress={() => {
                  triggerSettlementDrawer('Closing Amount', 'Closing Amount Count');
                  setDenomMode('CLOSING');
                  setDenomVisible(true);
                }}
                activeOpacity={0.8}
              >
                <View style={[styles.kpiAccentBar, { backgroundColor: '#2563EB' }]} />
                <View style={styles.kpiTopRow}>
                  <View style={[styles.kpiIconBadge, { backgroundColor: '#EFF6FF' }]}>
                    <Ionicons name="calculator-outline" size={16} color="#2563EB" />
                  </View>
                  <Text style={[styles.kpiHint, { color: '#2563EB' }]}>
                    {isClosed ? 'Closed' : 'Tap to count'}
                  </Text>
                </View>
                <Text style={styles.kpiLabel}>CLOSING AMOUNT</Text>
                <Text style={[styles.kpiValue, { color: hasEnteredClosing ? '#0F172A' : '#64748B' }]}>
                  ${manualClosing || '0.00'}
                </Text>
              </TouchableOpacity>
            </View>

            {/* 4 & 5. Two-Column Analytics Panels */}
            <View
              style={[
                styles.twoCol,
                { alignItems: 'flex-start', flexWrap: 'nowrap' },
                width < 960 && { flexDirection: 'column', alignItems: 'stretch', flexWrap: 'nowrap' },
              ]}
            >
              {/* Left: Car Wash Sales Summary */}
              <View style={[styles.panel, width < 960 && { flex: 0, width: '100%' }]}>
                <View style={styles.panelHeader}>
                  <View style={styles.panelTitleGroup}>
                    <View style={[styles.panelIconBadge, { backgroundColor: '#FFF7ED' }]}>
                      <Ionicons name="receipt-outline" size={15} color="#EA580C" />
                    </View>
                    <View>
                      <Text style={styles.panelTitle}>Sales Summary</Text>
                      <Text style={styles.panelSub}>Order counts & revenue breakdown</Text>
                    </View>
                  </View>
                  <View style={styles.panelPill}>
                    <Text style={styles.panelPillText} numberOfLines={1}>
                      {selectedUser === 'ALL' ? 'WHOLE OUTLET' : selectedUserLabel.toUpperCase()}
                    </Text>
                  </View>
                </View>

                {/* 2x2 Mini Stat Tiles */}
                <View style={styles.statGrid}>
                  <View style={styles.statTile}>
                    <View style={[styles.statTileIcon, { backgroundColor: '#EFF6FF' }]}>
                      <Ionicons name="car-sport-outline" size={14} color="#2563EB" />
                    </View>
                    <View>
                      <Text style={styles.statTileLabel}>Total Vehicles</Text>
                      <Text style={styles.statTileVal}>{data?.salesSummary.totalVehiclesServiced || 0}</Text>
                    </View>
                  </View>
                  <View style={styles.statTile}>
                    <View style={[styles.statTileIcon, { backgroundColor: '#FFF7ED' }]}>
                      <Ionicons name="document-text-outline" size={14} color="#EA580C" />
                    </View>
                    <View>
                      <Text style={styles.statTileLabel}>Total Bills</Text>
                      <Text style={styles.statTileVal}>{data?.salesSummary.totalCarWashBills || 0}</Text>
                    </View>
                  </View>
                  <View style={styles.statTile}>
                    <View style={[styles.statTileIcon, { backgroundColor: '#ECFDF5' }]}>
                      <Ionicons name="checkmark-done-outline" size={14} color="#059669" />
                    </View>
                    <View>
                      <Text style={styles.statTileLabel}>Done / Pending</Text>
                      <Text style={styles.statTileVal}>
                        {data?.salesSummary.completedServices || 0} / {data?.salesSummary.pendingServices || 0}
                      </Text>
                    </View>
                  </View>
                  <View style={styles.statTile}>
                    <View style={[styles.statTileIcon, { backgroundColor: '#FEF2F2' }]}>
                      <Ionicons name="close-circle-outline" size={14} color="#DC2626" />
                    </View>
                    <View>
                      <Text style={styles.statTileLabel}>Cancelled</Text>
                      <Text style={[styles.statTileVal, (data?.salesSummary.cancelledBills || 0) > 0 && { color: '#DC2626' }]}>
                        {data?.salesSummary.cancelledBills || 0}
                      </Text>
                    </View>
                  </View>
                </View>

                <Text style={styles.subGroupLabel}>REVENUE BREAKDOWN</Text>
                <View style={styles.finList}>
                  {[
                    { label: 'Service Sales', val: data?.salesSummary.carWashServiceSales || 0, color: '#0F172A', dot: '#EA580C' },
                    { label: 'Add-on Sales', val: data?.salesSummary.additionalServiceSales || 0, color: '#0F172A', dot: '#F59E0B' },
                    { label: 'Total Discount', val: data?.salesSummary.totalDiscount || 0, color: '#DC2626', dot: '#DC2626', isNegative: (data?.salesSummary.totalDiscount || 0) > 0 },
                    { label: 'GST', val: data?.salesSummary.gst || 0, color: '#0F172A', dot: '#2563EB' },
                    { label: 'Refund Amount', val: data?.salesSummary.refundAmount || 0, color: (data?.salesSummary.refundAmount || 0) > 0 ? '#DC2626' : '#64748B', dot: '#EF4444' },
                    { label: 'Outstanding Credit', val: data?.salesSummary.outstandingCredit || 0, color: (data?.salesSummary.outstandingCredit || 0) > 0 ? '#B45309' : '#64748B', dot: '#D97706' },
                  ].map((item, idx, arr) => (
                    <View
                      key={item.label}
                      style={[styles.finRow, idx === arr.length - 1 && { borderBottomWidth: 0 }]}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
                        <View style={[styles.finDot, { backgroundColor: item.dot }]} />
                        <Text style={styles.tdLabel}>{item.label}</Text>
                      </View>
                      <Text style={[styles.tdVal, { color: item.color }]}>
                        {(item as any).isNegative ? `-$${item.val.toFixed(2)}` : `$${item.val.toFixed(2)}`}
                      </Text>
                    </View>
                  ))}
                </View>

                <View style={[styles.summaryTotalRow, { marginTop: 14 }]}>
                  <View>
                    <Text style={styles.summaryTotalLabel}>Net Sales</Text>
                    <Text style={styles.summaryTotalSub}>After discounts & refunds</Text>
                  </View>
                  <Text style={styles.summaryTotalVal}>${(data?.salesSummary.netSales || 0).toFixed(2)}</Text>
                </View>
              </View>

              {/* Right: Payment Summary */}
              <View style={[styles.panel, width < 960 && { flex: 0, width: '100%' }]}>
                <View style={styles.panelHeader}>
                  <View style={styles.panelTitleGroup}>
                    <View style={[styles.panelIconBadge, { backgroundColor: '#ECFDF5' }]}>
                      <Ionicons name="swap-horizontal-outline" size={15} color="#059669" />
                    </View>
                    <View>
                      <Text style={styles.panelTitle}>Payment Movements</Text>
                      <Text style={styles.panelSub}>Collections by mode & credit activity</Text>
                    </View>
                  </View>
                </View>

                <View style={styles.tableHeader}>
                  <Text style={[styles.th, { flex: 1.5 }]}>PAYMENT METHOD</Text>
                  <Text style={[styles.th, { flex: 1, textAlign: 'right' }]}>CASH IN</Text>
                  <Text style={[styles.th, { flex: 1, textAlign: 'right' }]}>CASH OUT</Text>
                </View>
                {(data?.cashMovements || []).map((m) => {
                  const isIn = m.movementType === 'CASH_IN';
                  return (
                    <View key={`mov-${m.movementId}`} style={styles.tableRow}>
                      <View style={{ flex: 1.5, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Text style={styles.tdLabel}>{isIn ? 'Cash In' : 'Cash Out'}</Text>
                        <TouchableOpacity
                          onPress={() => {
                            setCashModalType(m.movementType);
                            setCashAmount(String(m.amount));
                            setCashCategory(m.category || '');
                            setCashReason(m.reason || '');
                            setCashRef(m.referenceNo || '');
                            setCashReceiptImg(m.receiptImage || null);
                          }}
                        >
                          <Ionicons name="create-outline" size={14} color="#64748B" />
                        </TouchableOpacity>
                        {!!m.receiptImage && (
                          <TouchableOpacity
                            onPress={() => setPreviewImageUri(m.receiptImage || null)}
                            style={styles.receiptChip}
                          >
                            <Ionicons name="image" size={12} color="#059669" />
                          </TouchableOpacity>
                        )}
                      </View>
                      <Text style={[styles.tdVal, { flex: 1, textAlign: 'right', color: '#059669' }]}>
                        {isIn ? `+${m.amount.toFixed(2)}` : '0.00'}
                      </Text>
                      <Text style={[styles.tdVal, { flex: 1, textAlign: 'right', color: !isIn ? '#DC2626' : '#94A3B8' }]}>
                        {!isIn ? m.amount.toFixed(2) : '0.00'}
                      </Text>
                    </View>
                  );
                })}
                {(data?.paymentSummary || []).filter((pm) => pm.key !== 'CREDIT').length === 0 && (data?.cashMovements || []).length === 0 ? (
                  <View style={styles.miniEmpty}>
                    <Text style={styles.emptyText}>No payment movements recorded for this view.</Text>
                  </View>
                ) : (
                  (data?.paymentSummary || []).filter((pm) => pm.key !== 'CREDIT').map((pm) => {
                    const isCredit = pm.key === 'CREDIT';
                    return (
                      <View key={pm.key} style={styles.tableRow}>
                        <Text style={[styles.tdLabel, { flex: 1.5 }]}>{pm.label}</Text>
                        <Text style={[styles.tdVal, { flex: 1, textAlign: 'right', color: isCredit ? '#D97706' : pm.cashIn > 0 ? '#059669' : '#334155' }]}>
                          {pm.cashIn > 0 ? (isCredit ? pm.cashIn.toFixed(2) : `+${pm.cashIn.toFixed(2)}`) : '0.00'}
                        </Text>
                        <Text style={[styles.tdVal, { flex: 1, textAlign: 'right', color: pm.cashOut > 0 ? '#DC2626' : '#94A3B8' }]}>
                          {pm.cashOut.toFixed(2)}
                        </Text>
                      </View>
                    );
                  })
                )}

                {/* Credit Activity */}
                {(() => {
                  const creditIssued = Number((data?.paymentSummary || []).find((p) => p.key === 'CREDIT')?.cashIn || 0);
                  const unpaidToday = Number(data?.salesSummary.outstandingCredit || 0);
                  const creditSettlementSum = (data?.paymentSummary || [])
                    .filter((p) => String(p.key || '').startsWith('CREDIT_SETTLEMENT'))
                    .reduce((s, p) => s + Number(p.cashIn || 0), 0);
                  const settledToday = Number(creditSettlementSum.toFixed(2));
                  const manualCashInSum = (data?.cashMovements || [])
                    .filter((m) => m.movementType === 'CASH_IN')
                    .reduce((s, m) => s + Number(m.amount || 0), 0);
                  const totalMovements =
                    manualCashInSum +
                    (data?.paymentSummary || [])
                      .filter((p) => p.key !== 'CREDIT')
                      .reduce((s, p) => s + Number(p.cashIn || 0), 0);
                  const totalOut = Number(data?.cards.cashOut || 0);
                  const expectedDrawer = Number(data?.cards.closingAmount || 0);
                  const actualClosing = parseFloat(manualClosing || '0');
                  const drawerVar = Number(((isNaN(actualClosing) ? expectedDrawer : actualClosing) - expectedDrawer).toFixed(2));
                  const varLabel = drawerVar === 0 ? 'VARIANCE (BALANCED)' : drawerVar > 0 ? 'VARIANCE (SURPLUS)' : 'VARIANCE (SHORTAGE)';
                  const varColor = drawerVar === 0 ? '#059669' : drawerVar > 0 ? '#059669' : '#DC2626';

                  return (
                    <>
                      <View style={styles.creditBox}>
                        <View style={styles.creditHeaderRow}>
                          <Ionicons name="card-outline" size={12} color="#B45309" />
                          <Text style={styles.creditBoxTitle}>CREDIT ACTIVITY</Text>
                        </View>
                        <View style={styles.creditStrip}>
                          <View style={styles.creditMiniCol}>
                            <Text style={styles.creditLabel}>ISSUED</Text>
                            <Text style={styles.creditVal}>${creditIssued.toFixed(2)}</Text>
                          </View>
                          <View style={styles.creditDivider} />
                          <View style={styles.creditMiniCol}>
                            <Text style={styles.creditLabel}>SETTLED</Text>
                            <Text style={[styles.creditVal, { color: '#059669' }]}>${settledToday.toFixed(2)}</Text>
                          </View>
                          <View style={styles.creditDivider} />
                          <View style={styles.creditMiniCol}>
                            <Text style={[styles.creditLabel, { color: '#B45309' }]}>UNPAID</Text>
                            <Text style={[styles.creditVal, { color: unpaidToday > 0 ? '#D97706' : '#64748B' }]}>${unpaidToday.toFixed(2)}</Text>
                          </View>
                        </View>
                      </View>

                      <View style={styles.movementTotalsStrip}>
                        <View style={styles.movementTotalCol}>
                          <Text style={styles.movementTotalLabel}>TOTAL IN</Text>
                          <Text style={[styles.movementTotalVal, { color: '#059669' }]}>${totalMovements.toFixed(2)}</Text>
                        </View>
                        <View style={styles.movementTotalDivider} />
                        <View style={styles.movementTotalCol}>
                          <Text style={styles.movementTotalLabel}>TOTAL OUT</Text>
                          <Text style={[styles.movementTotalVal, { color: totalOut > 0 ? '#DC2626' : '#64748B' }]}>${totalOut.toFixed(2)}</Text>
                        </View>
                        <View style={styles.movementTotalDivider} />
                        <View style={styles.movementTotalCol}>
                          <Text style={styles.movementTotalLabel}>NET FLOW</Text>
                          <Text style={styles.movementTotalVal}>${(totalMovements - totalOut).toFixed(2)}</Text>
                        </View>
                      </View>

                      <View style={[styles.expectedDrawerCard, { marginTop: 14 }]}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                          <View style={styles.expectedDrawerIcon}>
                            <Ionicons name="wallet-outline" size={16} color="#FFFFFF" />
                          </View>
                          <View>
                            <Text style={styles.expectedDrawerLabel}>EXPECTED DRAWER CASH</Text>
                            <Text style={styles.expectedDrawerSub}>Cash sales + float + in − out</Text>
                          </View>
                        </View>
                        <Text style={styles.expectedDrawerVal}>${expectedDrawer.toFixed(2)}</Text>
                      </View>

                      {hasEnteredClosing && (
                        <View style={[styles.varianceCard, { borderColor: drawerVar < 0 ? '#FECACA' : '#A7F3D0', backgroundColor: drawerVar < 0 ? '#FEF2F2' : '#ECFDF5' }]}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                            <View style={{ width: 28, height: 28, borderRadius: 8, backgroundColor: varColor, alignItems: 'center', justifyContent: 'center' }}>
                              <Ionicons name={drawerVar >= 0 ? 'trending-up' : 'trending-down'} size={15} color="#FFFFFF" />
                            </View>
                            <Text style={{ fontSize: 12, fontWeight: '800', color: varColor }}>{varLabel}</Text>
                          </View>
                          <Text style={{ fontSize: 16, fontWeight: '900', color: varColor }}>
                            {drawerVar > 0
                              ? `+$${drawerVar.toFixed(2)}`
                              : drawerVar < 0
                                ? `-$${Math.abs(drawerVar).toFixed(2)}`
                                : '$0.00'}
                          </Text>
                        </View>
                      )}
                    </>
                  );
                })()}
              </View>
            </View>

            {/* 6. Cash In / Cash Out Management */}
            <View style={[styles.panel, { marginTop: 14 }]}>
              <View style={styles.panelHeader}>
                <View style={styles.panelTitleGroup}>
                  <View style={[styles.panelIconBadge, { backgroundColor: '#EFF6FF' }]}>
                    <Ionicons name="cash-outline" size={15} color="#2563EB" />
                  </View>
                  <View>
                    <Text style={styles.panelTitle}>Cash In & Cash Out Entries</Text>
                    <Text style={styles.panelSub}>Manual drawer top-ups and petty cash expenses</Text>
                  </View>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <View style={styles.panelPill}>
                    <Text style={styles.panelPillText}>{(data?.cashMovements || []).length} entries</Text>
                  </View>
                  {!isClosed && (
                    <>
                      <TouchableOpacity
                        style={styles.quickCashInBtn}
                        onPress={() => {
                  triggerSettlementDrawer('Cash In', 'Cash In - Settlement');
                  setCashModalType('CASH_IN');
                }}
                        activeOpacity={0.8}
                      >
                        <Ionicons name="add-circle" size={14} color="#059669" />
                        <Text style={styles.quickCashInText}>Cash In</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.quickCashOutBtn}
                        onPress={() => {
                  triggerSettlementDrawer('Cash Out', 'Cash Out - Settlement');
                  setCashModalType('CASH_OUT');
                }}
                        activeOpacity={0.8}
                      >
                        <Ionicons name="remove-circle" size={14} color="#DC2626" />
                        <Text style={styles.quickCashOutText}>Cash Out</Text>
                      </TouchableOpacity>
                    </>
                  )}
                </View>
              </View>

              {(data?.cashMovements || []).length === 0 ? (
                <View style={styles.emptyStateBox}>
                  <View style={styles.emptyStateIcon}>
                    <Ionicons name="wallet-outline" size={20} color="#64748B" />
                  </View>
                  <View style={{ alignItems: 'center', gap: 2 }}>
                    <Text style={styles.emptyStateTitle}>No Cash Movements Yet</Text>
                    <Text style={styles.emptyText}>
                      No manual Cash In or Cash Out entries recorded for this day.
                    </Text>
                  </View>
                </View>
              ) : (
                (data?.cashMovements || []).map((m) => {
                  const isIn = m.movementType === 'CASH_IN';
                  return (
                    <View key={m.movementId} style={styles.movementRow}>
                      <View style={[styles.movementDirBadge, { backgroundColor: isIn ? '#ECFDF5' : '#FEF2F2' }]}>
                        <Ionicons
                          name={isIn ? 'arrow-down' : 'arrow-up'}
                          size={15}
                          color={isIn ? '#059669' : '#DC2626'}
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.tdLabel}>
                          {isIn ? 'Cash In' : 'Cash Out'} · {m.category}
                        </Text>
                        <Text style={{ fontSize: 12, color: '#64748B', marginTop: 1 }}>
                          {m.reason || '—'} · Ref: {m.referenceNo} · By: {m.enteredBy}
                        </Text>
                      </View>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        {!!m.receiptImage && (
                          <TouchableOpacity
                            onPress={() => setPreviewImageUri(m.receiptImage || null)}
                            style={styles.receiptChip}
                          >
                            <Ionicons name="image" size={14} color="#059669" />
                          </TouchableOpacity>
                        )}
                        <Text style={[styles.tdVal, { color: isIn ? '#059669' : '#DC2626', minWidth: 72, textAlign: 'right' }]}>
                          {isIn ? '+' : '-'}${m.amount.toFixed(2)}
                        </Text>
                        <TouchableOpacity
                          style={styles.rowActionBtn}
                          onPress={() => {
                            setCashModalType(m.movementType);
                            setCashAmount(String(m.amount));
                            setCashCategory(m.category || '');
                            setCashReason(m.reason || '');
                            setCashRef(m.referenceNo || '');
                          }}
                        >
                          <Ionicons name="create-outline" size={16} color="#EA580C" />
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.rowActionBtn}
                          onPress={async () => {
                            await deleteCashMovementApi(m.movementId).catch(() => {});
                            loadSummary();
                          }}
                        >
                          <Ionicons name="trash-outline" size={16} color="#DC2626" />
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })
              )}
            </View>

            {/* 7. Service-wise & Vehicle-wise Summary */}
            <View
              style={[
                styles.twoCol,
                { marginTop: 14, alignItems: 'flex-start', flexWrap: 'nowrap' },
                width < 960 && { flexDirection: 'column', alignItems: 'stretch', flexWrap: 'nowrap' },
              ]}
            >
              <View style={[styles.panel, width < 960 && { flex: 0, width: '100%' }]}>
                {(() => {
                  const list = data?.serviceSummary || [];
                  const totalSvcAmt = list.reduce((acc, s) => acc + Number(s.amount || 0), 0);
                  const totalSvcQty = list.reduce((acc, s) => acc + Number(s.qty || 0), 0);
                  const isCategory = (name: string) => {
                    const u = name.toUpperCase();
                    return u === 'WASHING' || u === 'POLISHING' || u.includes('A LA CARTE');
                  };
                  const categories = list.filter((s) => isCategory(s.name));
                  const packages = list.filter((s) => !isCategory(s.name));
                  const renderServiceItem = (s: { name: string; qty: number; amount: number }, color: string) => {
                    const pct = totalSvcAmt > 0 ? Math.round((Number(s.amount || 0) / totalSvcAmt) * 100) : 0;
                    const barWidth = totalSvcAmt > 0 ? Math.max(4, Math.min(100, pct)) : 0;
                    return (
                      <View key={s.name} style={styles.metricBarItem}>
                        <View style={styles.metricBarTop}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flex: 1, paddingRight: 8 }}>
                            <Text style={styles.tdLabel} numberOfLines={1}>{s.name}</Text>
                            <View style={styles.qtyBadge}>
                              <Text style={styles.qtyBadgeText}>x{s.qty}</Text>
                            </View>
                            <Text style={styles.pctText}>{pct}%</Text>
                          </View>
                          <Text style={styles.tdVal}>${Number(s.amount || 0).toFixed(2)}</Text>
                        </View>
                        <View style={styles.barTrack}>
                          <View style={[styles.barFill, { width: `${barWidth}%` as any, backgroundColor: color }]} />
                        </View>
                      </View>
                    );
                  };
                  return (
                    <>
                      <View style={styles.panelHeader}>
                        <View style={styles.panelTitleGroup}>
                          <View style={[styles.panelIconBadge, { backgroundColor: '#FFF7ED' }]}>
                            <Ionicons name="sparkles-outline" size={15} color="#EA580C" />
                          </View>
                          <View>
                            <Text style={styles.panelTitle}>Service-wise Summary</Text>
                            <Text style={styles.panelSub}>{totalSvcQty} total services sold</Text>
                          </View>
                        </View>
                        <Text style={styles.panelTotalVal}>${totalSvcAmt.toFixed(2)}</Text>
                      </View>
                      {list.length === 0 ? (
                        <View style={styles.miniEmpty}>
                          <Text style={styles.emptyText}>No services recorded.</Text>
                        </View>
                      ) : (
                        <>
                          {categories.length > 0 && (
                            <View style={styles.metricSection}>
                              <Text style={styles.subGroupLabel}>SERVICE CATEGORIES</Text>
                              {categories.map((s) => renderServiceItem(s, '#F59E0B'))}
                            </View>
                          )}
                          {packages.length > 0 && (
                            <View style={[styles.metricSection, categories.length > 0 && { marginTop: 10 }]}>
                              <Text style={styles.subGroupLabel}>SERVICE PACKAGES</Text>
                              {packages.map((s) => renderServiceItem(s, '#EA580C'))}
                            </View>
                          )}
                          <View style={styles.panelFooterRow}>
                            <Text style={styles.panelFooterLabel}>Total Services ({totalSvcQty})</Text>
                            <Text style={styles.panelFooterVal}>${totalSvcAmt.toFixed(2)}</Text>
                          </View>
                        </>
                      )}
                    </>
                  );
                })()}
              </View>

              <View style={[styles.panel, width < 960 && { flex: 0, width: '100%' }]}>
                {(() => {
                  const list = data?.vehicleSummary || [];
                  const totalVehAmt = list.reduce((acc, v) => acc + Number(v.amount || 0), 0);
                  const totalVehQty = list.reduce((acc, v) => acc + Number(v.qty || 0), 0);
                  const getVehicleIcon = (name: string): any => {
                    const u = name.toUpperCase();
                    if (u.includes('BIKE') || u.includes('MOTOR')) return 'bicycle-outline';
                    if (u.includes('VAN') || u.includes('LORRY') || u.includes('TRUCK') || u.includes('BUS')) return 'bus-outline';
                    if (u.includes('SUV') || u.includes('MPV')) return 'car-sport-outline';
                    return 'car-outline';
                  };
                  return (
                    <>
                      <View style={styles.panelHeader}>
                        <View style={styles.panelTitleGroup}>
                          <View style={[styles.panelIconBadge, { backgroundColor: '#EFF6FF' }]}>
                            <Ionicons name="car-sport-outline" size={15} color="#2563EB" />
                          </View>
                          <View>
                            <Text style={styles.panelTitle}>Vehicle-wise Summary</Text>
                            <Text style={styles.panelSub}>{totalVehQty} total vehicles served</Text>
                          </View>
                        </View>
                        <Text style={[styles.panelTotalVal, { color: '#2563EB' }]}>${totalVehAmt.toFixed(2)}</Text>
                      </View>
                      {list.length === 0 ? (
                        <View style={styles.miniEmpty}>
                          <Text style={styles.emptyText}>No vehicles recorded.</Text>
                        </View>
                      ) : (
                        <>
                          {list.map((v) => {
                            const pct = totalVehAmt > 0 ? Math.round((Number(v.amount || 0) / totalVehAmt) * 100) : 0;
                            const barWidth = totalVehAmt > 0 ? Math.max(4, Math.min(100, pct)) : 0;
                            return (
                              <View key={v.name} style={styles.metricBarItem}>
                                <View style={styles.metricBarTop}>
                                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9, flex: 1, paddingRight: 8 }}>
                                    <View style={styles.vehIconCircle}>
                                      <Ionicons name={getVehicleIcon(v.name)} size={15} color="#2563EB" />
                                    </View>
                                    <Text style={styles.tdLabel} numberOfLines={1}>{v.name}</Text>
                                    <View style={styles.qtyBadge}>
                                      <Text style={styles.qtyBadgeText}>x{v.qty}</Text>
                                    </View>
                                    <Text style={styles.pctText}>{pct}%</Text>
                                  </View>
                                  <Text style={styles.tdVal}>${Number(v.amount || 0).toFixed(2)}</Text>
                                </View>
                                <View style={styles.barTrack}>
                                  <View style={[styles.barFill, { width: `${barWidth}%` as any, backgroundColor: '#2563EB' }]} />
                                </View>
                              </View>
                            );
                          })}
                          <View style={[styles.panelFooterRow, { backgroundColor: '#EFF6FF', borderColor: '#BFDBFE' }]}>
                            <Text style={[styles.panelFooterLabel, { color: '#1E40AF' }]}>Total Vehicles ({totalVehQty})</Text>
                            <Text style={[styles.panelFooterVal, { color: '#2563EB' }]}>${totalVehAmt.toFixed(2)}</Text>
                          </View>
                        </>
                      )}
                    </>
                  );
                })()}
              </View>
            </View>
          </>
        )}
      </ScrollView>

      {/* Cash In / Cash Out Modal */}
      <Modal visible={cashModalType !== null} transparent animationType="fade">
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.modalOverlay}>
          <ScrollView
            contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', alignItems: 'center', width: '100%' }}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {(() => {
              const isIn = cashModalType === 'CASH_IN';
              const accent = isIn ? '#059669' : '#DC2626';
              const accentBg = isIn ? '#ECFDF5' : '#FEF2F2';
              const accentBorder = isIn ? '#A7F3D0' : '#FECACA';
              const filteredMovs = (data?.cashMovements || []).filter((m) => m.movementType === cashModalType);
              const parsedAmt = parseFloat(cashAmount || '0');
              const displayAmt = isNaN(parsedAmt) ? '0.00' : parsedAmt.toFixed(2);
              return (
                <View
                  style={{
                    width: '94%',
                    maxWidth: isMobile ? 440 : 760,
                    maxHeight: '92%',
                    backgroundColor: '#FFFFFF',
                    borderRadius: 20,
                    overflow: 'hidden',
                    shadowColor: '#0F172A',
                    shadowOffset: { width: 0, height: 14 },
                    shadowOpacity: 0.22,
                    shadowRadius: 28,
                    elevation: 10,
                  }}
                >
                  {/* Header */}
                  <View
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      paddingHorizontal: 18,
                      paddingVertical: 11,
                      borderBottomWidth: 1,
                      borderBottomColor: '#F1F5F9',
                    }}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                      <View
                        style={{
                          width: 38,
                          height: 38,
                          borderRadius: 11,
                          backgroundColor: accentBg,
                          borderWidth: 1,
                          borderColor: accentBorder,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <Ionicons name={isIn ? 'add-circle' : 'remove-circle'} size={20} color={accent} />
                      </View>
                      <View>
                        <Text style={{ fontSize: 16, fontWeight: '800', color: '#0F172A' }}>
                          {isIn ? 'Manage Cash In' : 'Manage Cash Out'}
                        </Text>
                        <Text style={{ fontSize: 12, fontWeight: '500', color: '#64748B', marginTop: 1 }}>
                          {isIn ? 'Record drawer top-up or extra cash received' : 'Record petty cash or operational expense'}
                        </Text>
                      </View>
                    </View>
                    <TouchableOpacity
                      onPress={() => setCashModalType(null)}
                      style={styles.userModalCloseBtn}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      <Ionicons name="close" size={18} color="#475569" />
                    </TouchableOpacity>
                  </View>

                  {/* Body (scrollable on short screens so header & footer NEVER clip) */}
                  <ScrollView
                    style={{ flexShrink: 1 }}
                    showsVerticalScrollIndicator={false}
                    keyboardShouldPersistTaps="handled"
                  >
                  <View style={{ padding: isShortScreen ? 10 : 13, backgroundColor: '#F8FAFC', gap: 10 }}>
                    {/* Existing entries strip (compact on short landscape screens) */}
                    {!isShortScreen && (
                    <View
                      style={{
                        maxHeight: 60,
                        borderWidth: 1,
                        borderColor: '#E2E8F0',
                        borderRadius: 10,
                        paddingHorizontal: 12,
                        paddingVertical: 5,
                        backgroundColor: '#FFFFFF',
                      }}
                    >
                      {filteredMovs.length === 0 ? (
                        <Text style={{ fontSize: 12, color: '#94A3B8', textAlign: 'center', paddingVertical: 4 }}>
                          No {isIn ? 'cash in' : 'cash out'} entries recorded for this period yet.
                        </Text>
                      ) : (
                        <ScrollView nestedScrollEnabled showsVerticalScrollIndicator={false}>
                          {filteredMovs.map((m, i) => (
                            <View
                              key={m.movementId}
                              style={{
                                flexDirection: 'row',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                paddingVertical: 5,
                                borderBottomWidth: i === filteredMovs.length - 1 ? 0 : 1,
                                borderBottomColor: '#F1F5F9',
                              }}
                            >
                              <Text style={{ fontSize: 13, fontWeight: '600', color: '#0F172A' }}>
                                {m.reason || m.category}
                              </Text>
                              <Text style={{ fontSize: 13, fontWeight: '800', color: accent }}>
                                {isIn ? '+' : '-'}${m.amount.toFixed(2)}
                              </Text>
                            </View>
                          ))}
                        </ScrollView>
                      )}
                    </View>
                    )}

                    {/* Responsive form + keypad (stacks cleanly on narrow APK screens) */}
                    <View style={{ flexDirection: width < 780 ? 'column' : 'row', gap: 12, alignItems: 'stretch' }}>
                      {/* Left Form Card */}
                      <View
                        style={{
                          flex: 1.3,
                          backgroundColor: '#FFFFFF',
                          borderRadius: 13,
                          borderWidth: 1,
                          borderColor: '#E2E8F0',
                          padding: 12,
                          gap: 7,
                        }}
                      >
                        <View style={{ flexDirection: 'row', gap: 10 }}>
                          <View style={{ flex: 1 }}>
                            <Text style={{ fontSize: 11, fontWeight: '700', color: '#475569', marginBottom: 3 }}>
                              Amount *
                            </Text>
                            <TextInput
                              style={[styles.input, { height: 36, paddingVertical: 6, marginBottom: 0, fontSize: 13, fontWeight: '800', color: '#0F172A', backgroundColor: '#FFFFFF' }]}
                              placeholder="0.00"
                              placeholderTextColor="#94A3B8"
                              keyboardType="decimal-pad"
                              value={cashAmount}
                              onChangeText={setCashAmount}
                            />
                          </View>
                          <View style={{ flex: 1 }}>
                            <Text style={{ fontSize: 11, fontWeight: '700', color: '#475569', marginBottom: 3 }}>
                              Payment Mode
                            </Text>
                            <View
                              style={{
                                height: 36,
                                borderRadius: 8,
                                borderWidth: 1,
                                borderColor: '#E2E8F0',
                                backgroundColor: '#F8FAFC',
                                paddingHorizontal: 10,
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 6,
                              }}
                            >
                              <Ionicons name="cash-outline" size={14} color="#059669" />
                              <Text style={{ fontSize: 13, fontWeight: '700', color: '#0F172A' }}>Cash</Text>
                            </View>
                          </View>
                        </View>

                        <View>
                          <Text style={{ fontSize: 11, fontWeight: '700', color: '#475569', marginBottom: 3 }}>
                            Category
                          </Text>
                          <TextInput
                            style={[styles.input, { height: 40, paddingVertical: 8, marginBottom: 0, fontSize: 13, backgroundColor: '#FFFFFF' }]}
                            placeholder={isIn ? 'Counter Top-Up, Credit' : 'Chemicals, Petty Cash'}
                            placeholderTextColor="#94A3B8"
                            value={cashCategory}
                            onChangeText={setCashCategory}
                          />
                        </View>

                        <View>
                          <Text style={{ fontSize: 11, fontWeight: '700', color: '#475569', marginBottom: 3 }}>
                            Reason / Remarks
                          </Text>
                          <TextInput
                            style={[styles.input, { height: 40, paddingVertical: 8, marginBottom: 0, fontSize: 13, backgroundColor: '#FFFFFF' }]}
                            placeholder="Enter reason or remarks"
                            placeholderTextColor="#94A3B8"
                            value={cashReason}
                            onChangeText={setCashReason}
                          />
                        </View>

                        <View>
                          <Text style={{ fontSize: 11, fontWeight: '700', color: '#475569', marginBottom: 3 }}>
                            Reference No (Optional)
                          </Text>
                          <TextInput
                            style={[styles.input, { height: 40, paddingVertical: 8, marginBottom: 0, fontSize: 13, backgroundColor: '#FFFFFF' }]}
                            placeholder="REF-001"
                            placeholderTextColor="#94A3B8"
                            value={cashRef}
                            onChangeText={setCashRef}
                          />
                        </View>

                        <View>
                          <Text style={{ fontSize: 11, fontWeight: '700', color: '#475569', marginBottom: 4 }}>
                            Receipt Attachment
                          </Text>
                          <View style={{ flexDirection: 'row', gap: 8 }}>
                            <TouchableOpacity
                              style={{
                                flex: 1,
                                minWidth: 0,
                                height: 38,
                                paddingHorizontal: 8,
                                flexDirection: 'row',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: 5,
                                borderRadius: 9,
                                borderWidth: 1,
                                borderStyle: 'dashed',
                                borderColor: '#FCA5A5',
                                backgroundColor: '#FEF2F2',
                              }}
                              onPress={async () => {
                                const res = await ImagePicker.launchCameraAsync({ base64: true, quality: 0.5 });
                                if (!res.canceled && res.assets[0]?.base64) {
                                  setCashReceiptImg(`data:image/jpeg;base64,${res.assets[0].base64}`);
                                }
                              }}
                            >
                              <Ionicons name="camera-outline" size={14} color="#DC2626" />
                              <Text style={{ fontSize: 11.5, fontWeight: '700', color: '#DC2626' }} numberOfLines={1}>
                                Photo
                              </Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={{
                                flex: 1,
                                minWidth: 0,
                                height: 38,
                                paddingHorizontal: 8,
                                flexDirection: 'row',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: 5,
                                borderRadius: 9,
                                borderWidth: 1,
                                borderStyle: 'dashed',
                                borderColor: cashReceiptImg ? '#6EE7B7' : '#FCA5A5',
                                backgroundColor: cashReceiptImg ? '#ECFDF5' : '#FEF2F2',
                              }}
                              onPress={async () => {
                                const res = await ImagePicker.launchImageLibraryAsync({ base64: true, quality: 0.5 });
                                if (!res.canceled && res.assets[0]?.base64) {
                                  setCashReceiptImg(`data:image/jpeg;base64,${res.assets[0].base64}`);
                                }
                              }}
                            >
                              <Ionicons
                                name={cashReceiptImg ? 'checkmark-circle' : 'image-outline'}
                                size={14}
                                color={cashReceiptImg ? '#059669' : '#DC2626'}
                              />
                              <Text style={{ fontSize: 11.5, fontWeight: '700', color: cashReceiptImg ? '#059669' : '#DC2626' }} numberOfLines={1}>
                                {cashReceiptImg ? 'Attached' : 'Upload'}
                              </Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      </View>

                      {/* Right Live Total + Keypad */}
                      <View style={{ flex: 1, justifyContent: 'space-between', gap: 10 }}>
                        <View
                          style={{
                            backgroundColor: accent,
                            borderRadius: 13,
                            paddingHorizontal: 14,
                            paddingVertical: 11,
                            shadowColor: accent,
                            shadowOffset: { width: 0, height: 3 },
                            shadowOpacity: 0.18,
                            shadowRadius: 6,
                            elevation: 3,
                          }}
                        >
                          <Text style={{ fontSize: 10, fontWeight: '800', color: 'rgba(255,255,255,0.85)', letterSpacing: 0.7 }}>
                            {isIn ? 'CASH IN AMOUNT' : 'CASH OUT AMOUNT'}
                          </Text>
                          <Text style={{ fontSize: 26, fontWeight: '900', color: '#FFFFFF', marginTop: 2, letterSpacing: -0.5 }}>
                            ${displayAmt}
                          </Text>
                        </View>

                        {/* Always-3-column Keypad Grid (compact on landscape so ALL 4 rows fit cleanly) */}
                        <View style={{ gap: isShortScreen ? 5 : 7 }}>
                          {[
                            ['1', '2', '3'],
                            ['4', '5', '6'],
                            ['7', '8', '9'],
                            ['.', '0', 'BACK'],
                          ].map((row, rowIdx) => (
                            <View key={rowIdx} style={{ flexDirection: 'row', gap: isShortScreen ? 5 : 7 }}>
                              {row.map((k) => {
                                const isBack = k === 'BACK';
                                return (
                                  <TouchableOpacity
                                    key={k}
                                    activeOpacity={0.75}
                                    style={{
                                      flex: 1,
                                      height: isShortScreen ? 36 : 44,
                                      borderRadius: 10,
                                      backgroundColor: isBack ? '#F1F5F9' : '#FFFFFF',
                                      borderWidth: 1,
                                      borderColor: '#E2E8F0',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      shadowColor: '#0F172A',
                                      shadowOffset: { width: 0, height: 1 },
                                      shadowOpacity: 0.04,
                                      shadowRadius: 2,
                                      elevation: 1,
                                    }}
                                    onPress={() =>
                                      setCashAmount((prev) =>
                                        isBack ? prev.slice(0, -1) : k === '.' && prev.includes('.') ? prev : prev + k
                                      )
                                    }
                                  >
                                    {isBack ? (
                                      <Ionicons name="backspace-outline" size={20} color="#334155" />
                                    ) : (
                                      <Text style={{ fontSize: 18, fontWeight: '800', color: '#0F172A' }}>{k}</Text>
                                    )}
                                  </TouchableOpacity>
                                );
                              })}
                            </View>
                          ))}
                        </View>
                      </View>
                    </View>
                  </View>
                  </ScrollView>

                  {/* Footer */}
                  <View
                    style={{
                      flexDirection: 'row',
                      gap: 10,
                      paddingHorizontal: 18,
                      paddingVertical: 11,
                      backgroundColor: '#FFFFFF',
                      borderTopWidth: 1,
                      borderTopColor: '#F1F5F9',
                    }}
                  >
                    <TouchableOpacity
                      style={{
                        flex: 1,
                        height: 40,
                        borderRadius: 10,
                        backgroundColor: '#FFFFFF',
                        borderWidth: 1,
                        borderColor: '#CBD5E1',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                      activeOpacity={0.8}
                      onPress={() => {
                        setCashAmount('');
                        setCashCategory('');
                        setCashReason('');
                        setCashRef('');
                        setCashReceiptImg(null);
                      }}
                    >
                      <Text style={{ fontSize: 14, fontWeight: '700', color: '#475569' }}>Clear Form</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={{
                        flex: 1.5,
                        height: 40,
                        borderRadius: 10,
                        backgroundColor: accent,
                        alignItems: 'center',
                        justifyContent: 'center',
                        shadowColor: accent,
                        shadowOffset: { width: 0, height: 2 },
                        shadowOpacity: 0.22,
                        shadowRadius: 5,
                        elevation: 2,
                      }}
                      activeOpacity={0.85}
                      disabled={submittingCash}
                      onPress={handleSaveCashMovement}
                    >
                      <Text style={{ fontSize: 14, fontWeight: '800', color: '#FFFFFF' }}>
                        {submittingCash ? 'Saving...' : `Save ${isIn ? 'Cash In' : 'Cash Out'}`}
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })()}
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>

      {/* Day End Confirmation Modal */}
      <Modal visible={dayEndVisible} transparent animationType="fade" onRequestClose={() => setDayEndVisible(false)}>
        <View style={[styles.modalOverlay, { padding: 16 }]}>
          <View
            style={{
              width: '100%',
              maxWidth: 460,
              backgroundColor: '#FFFFFF',
              borderRadius: 18,
              overflow: 'hidden',
              borderWidth: 1,
              borderColor: '#E2E8F0',
              shadowColor: '#0F172A',
              shadowOffset: { width: 0, height: 12 },
              shadowOpacity: 0.16,
              shadowRadius: 24,
              elevation: 10,
            }}
          >
            {/* Header */}
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                paddingHorizontal: 20,
                paddingVertical: 15,
                backgroundColor: '#F8FAFC',
                borderBottomWidth: 1,
                borderBottomColor: '#E2E8F0',
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11 }}>
                <View
                  style={{
                    width: 38,
                    height: 38,
                    borderRadius: 11,
                    backgroundColor: '#FEE2E2',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Ionicons name="lock-closed" size={18} color="#DC2626" />
                </View>
                <View>
                  <Text style={{ fontSize: 16.5, fontWeight: '800', color: '#0F172A' }}>Confirm Day End</Text>
                  <Text style={{ fontSize: 11.5, color: '#64748B', marginTop: 1 }}>
                    Review summary and enter final cash count
                  </Text>
                </View>
              </View>
              <TouchableOpacity
                onPress={() => setDayEndVisible(false)}
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 8,
                  backgroundColor: '#FFFFFF',
                  borderWidth: 1,
                  borderColor: '#E2E8F0',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Ionicons name="close" size={17} color="#64748B" />
              </TouchableOpacity>
            </View>

            {/* Body */}
            <View style={{ padding: 20, gap: 14 }}>
              {/* 2x2 Summary Grid */}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                <View style={{ flexBasis: '48%', flexGrow: 1, backgroundColor: '#F8FAFC', borderRadius: 11, padding: 11, borderWidth: 1, borderColor: '#E2E8F0' }}>
                  <Text style={{ fontSize: 11, fontWeight: '600', color: '#64748B' }}>Opening Amount</Text>
                  <Text style={{ fontSize: 16, fontWeight: '800', color: '#0F172A', marginTop: 2 }}>
                    ${(data?.cards.openingAmount || 0).toFixed(2)}
                  </Text>
                </View>
                <View style={{ flexBasis: '48%', flexGrow: 1, backgroundColor: '#F0FDF4', borderRadius: 11, padding: 11, borderWidth: 1, borderColor: '#BBF7D0' }}>
                  <Text style={{ fontSize: 11, fontWeight: '600', color: '#15803D' }}>Net Sales</Text>
                  <Text style={{ fontSize: 16, fontWeight: '800', color: '#166534', marginTop: 2 }}>
                    ${(data?.cards.netSales || 0).toFixed(2)}
                  </Text>
                </View>
                <View style={{ flexBasis: '48%', flexGrow: 1, backgroundColor: '#F8FAFC', borderRadius: 11, padding: 11, borderWidth: 1, borderColor: '#E2E8F0' }}>
                  <Text style={{ fontSize: 11, fontWeight: '600', color: '#64748B' }}>Cash In / Out</Text>
                  <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#0F172A', marginTop: 4 }}>
                    <Text style={{ color: '#059669' }}>+${(data?.cards.cashIn || 0).toFixed(2)}</Text>
                    <Text style={{ color: '#94A3B8' }}> / </Text>
                    <Text style={{ color: '#DC2626' }}>-${(data?.cards.cashOut || 0).toFixed(2)}</Text>
                  </Text>
                </View>
                <View style={{ flexBasis: '48%', flexGrow: 1, backgroundColor: '#FFF7ED', borderRadius: 11, padding: 11, borderWidth: 1, borderColor: '#FED7AA' }}>
                  <Text style={{ fontSize: 11, fontWeight: '600', color: '#C2410C' }}>Expected Closing Cash</Text>
                  <Text style={{ fontSize: 16, fontWeight: '900', color: '#EA580C', marginTop: 2 }}>
                    ${expectedClosing.toFixed(2)}
                  </Text>
                </View>
              </View>

              {/* Pending Services Row */}
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  backgroundColor: (data?.salesSummary.pendingServices || 0) > 0 ? '#FEF3C7' : '#F0FDF4',
                  borderWidth: 1,
                  borderColor: (data?.salesSummary.pendingServices || 0) > 0 ? '#FDE68A' : '#BBF7D0',
                  borderRadius: 10,
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                  <Ionicons
                    name={(data?.salesSummary.pendingServices || 0) > 0 ? 'alert-circle' : 'checkmark-circle'}
                    size={16}
                    color={(data?.salesSummary.pendingServices || 0) > 0 ? '#D97706' : '#16A34A'}
                  />
                  <Text
                    style={{
                      fontSize: 12.5,
                      fontWeight: '700',
                      color: (data?.salesSummary.pendingServices || 0) > 0 ? '#B45309' : '#15803D',
                    }}
                  >
                    Pending Services
                  </Text>
                </View>
                <Text
                  style={{
                    fontSize: 13.5,
                    fontWeight: '800',
                    color: (data?.salesSummary.pendingServices || 0) > 0 ? '#B45309' : '#15803D',
                  }}
                >
                  {data?.salesSummary.pendingServices || 0}
                </Text>
              </View>

              {/* Actual Cash Count */}
              <View>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                  <Text style={{ fontSize: 12.5, fontWeight: '700', color: '#334155' }}>Actual Cash Count</Text>
                  <View
                    style={{
                      paddingHorizontal: 9,
                      paddingVertical: 3,
                      borderRadius: 999,
                      backgroundColor: variance === 0 ? '#DCFCE7' : variance > 0 ? '#DBEAFE' : '#FEE2E2',
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 11.5,
                        fontWeight: '800',
                        color: variance === 0 ? '#15803D' : variance > 0 ? '#1D4ED8' : '#B91C1C',
                      }}
                    >
                      {variance === 0
                        ? 'Balanced +$0.00'
                        : variance > 0
                          ? `Excess +$${variance.toFixed(2)}`
                          : `Short -$${Math.abs(variance).toFixed(2)}`}
                    </Text>
                  </View>
                </View>
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    borderWidth: 1.5,
                    borderColor: '#CBD5E1',
                    borderRadius: 11,
                    backgroundColor: '#FFFFFF',
                    paddingHorizontal: 13,
                    height: 46,
                  }}
                >
                  <Text style={{ fontSize: 16, fontWeight: '800', color: '#64748B', marginRight: 6 }}>$</Text>
                  <TextInput
                    style={{ flex: 1, fontSize: 17, fontWeight: '800', color: '#0F172A' }}
                    keyboardType="decimal-pad"
                    value={actualCashInput}
                    onChangeText={setActualCashInput}
                    placeholder="0.00"
                    placeholderTextColor="#94A3B8"
                  />
                </View>
              </View>

              {/* Closing Remarks */}
              <View>
                <Text style={{ fontSize: 12.5, fontWeight: '700', color: '#334155', marginBottom: 6 }}>
                  Closing Remarks <Text style={{ color: '#94A3B8', fontWeight: '500' }}>(Optional)</Text>
                </Text>
                <TextInput
                  style={{
                    borderWidth: 1,
                    borderColor: '#CBD5E1',
                    borderRadius: 11,
                    backgroundColor: '#F8FAFC',
                    paddingHorizontal: 12,
                    height: 42,
                    fontSize: 13.5,
                    color: '#0F172A',
                  }}
                  placeholder="Enter closing remarks..."
                  placeholderTextColor="#94A3B8"
                  value={closingRemarks}
                  onChangeText={setClosingRemarks}
                />
              </View>
            </View>

            {/* Footer */}
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'flex-end',
                gap: 10,
                paddingHorizontal: 20,
                paddingVertical: 14,
                backgroundColor: '#F8FAFC',
                borderTopWidth: 1,
                borderTopColor: '#E2E8F0',
              }}
            >
              <TouchableOpacity
                style={{
                  height: 42,
                  paddingHorizontal: 18,
                  borderRadius: 10,
                  backgroundColor: '#FFFFFF',
                  borderWidth: 1,
                  borderColor: '#CBD5E1',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
                onPress={() => setDayEndVisible(false)}
              >
                <Text style={{ fontSize: 13.5, fontWeight: '700', color: '#475569' }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{
                  height: 42,
                  paddingHorizontal: 22,
                  borderRadius: 10,
                  backgroundColor: '#DC2626',
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  opacity: submittingDayEnd ? 0.7 : 1,
                }}
                disabled={submittingDayEnd}
                onPress={handleConfirmDayEnd}
              >
                <Ionicons name="checkmark-circle" size={17} color="#FFFFFF" />
                <Text style={{ fontSize: 13.5, fontWeight: '800', color: '#FFFFFF' }}>
                  {submittingDayEnd ? 'Closing...' : 'Confirm Day End'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Settlement History Modal */}
      <Modal visible={historyVisible} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={[styles.modalBox, { maxWidth: 540, maxHeight: '82%' }]}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: '#E2E8F0', marginBottom: 12 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: '#EFF6FF', alignItems: 'center', justifyContent: 'center' }}>
                  <Ionicons name="time" size={18} color="#2563EB" />
                </View>
                <View>
                  <Text style={{ fontSize: 16, fontWeight: '800', color: '#0F172A' }}>Day Start & End History</Text>
                  <Text style={{ fontSize: 12, color: '#64748B' }}>Recent Business Day Audit Logs</Text>
                </View>
              </View>
              <TouchableOpacity
                onPress={() => setHistoryVisible(false)}
                style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: '#64748B', alignItems: 'center', justifyContent: 'center' }}
              >
                <Ionicons name="close" size={16} color="#FFFFFF" />
              </TouchableOpacity>
            </View>
            {historyLoading ? (
              <ActivityIndicator size="small" color="#DC2626" style={{ paddingVertical: 20 }} />
            ) : historyList.length === 0 ? (
              <Text style={styles.emptyText}>No settlement history found.</Text>
            ) : (
              <ScrollView nestedScrollEnabled style={{ maxHeight: 400 }} contentContainerStyle={{ paddingTop: 4, paddingBottom: 8 }}>
                {historyList
                  .flatMap((h) => {
                    const events: Array<{ key: string; type: 'START' | 'END'; date: string; time: string | null; by: string }> = [];
                    if (h.DayStatus === 'CLOSED' || h.ClosedDate) {
                      events.push({
                        key: `${h.DayId}-end`,
                        type: 'END',
                        date: h.BusinessDate,
                        time: h.ClosedDate || h.StartedDate,
                        by: h.ClosedBy || h.StartedBy || '—',
                      });
                    }
                    if (h.StartedDate) {
                      events.push({
                        key: `${h.DayId}-start`,
                        type: 'START',
                        date: h.BusinessDate,
                        time: h.StartedDate,
                        by: h.StartedBy || '—',
                      });
                    }
                    return events;
                  })
                  .map((ev) => {
                    const isStart = ev.type === 'START';
                    const bg = isStart ? '#FFF7ED' : '#FEF2F2';
                    const accent = isStart ? '#F59E0B' : '#EF4444';
                    return (
                      <TouchableOpacity
                        key={ev.key}
                        style={{
                          flexDirection: 'row',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          padding: 14,
                          marginBottom: 10,
                          marginRight: 8,
                          borderRadius: 12,
                          backgroundColor: bg,
                          borderWidth: 1,
                          borderColor: isStart ? '#FDE68A' : '#FECACA',
                        }}
                        onPress={() => {
                          setSelectedDate(ev.date);
                          setHistoryVisible(false);
                        }}
                      >
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                          <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' }}>
                            <Ionicons name={isStart ? 'sunny' : 'moon'} size={18} color={accent} />
                          </View>
                          <View>
                            <Text style={{ fontSize: 14, fontWeight: '800', color: accent }}>
                              {isStart ? 'Day Started' : 'Day Ended'}
                            </Text>
                            <Text style={{ fontSize: 12, color: '#475569' }}>
                              Business Date: <Text style={{ fontWeight: '700', color: '#0F172A' }}>{formatDateDisplay(ev.date)}</Text>
                            </Text>
                            <Text style={{ fontSize: 12, color: '#64748B' }}>
                              Action by: <Text style={{ fontWeight: '700', color: '#0F172A' }}>{ev.by}</Text>
                            </Text>
                          </View>
                        </View>
                        <View style={{ backgroundColor: '#FFFFFF', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8 }}>
                          <Text style={{ fontSize: 12, fontWeight: '700', color: '#0F172A' }}>
                            {formatDateTime(ev.time)}
                          </Text>
                        </View>
                      </TouchableOpacity>
                    );
                  })}
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>

      {/* Denomination Modal */}
      <Modal visible={denomVisible} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View
            style={{
              width: '94%',
              maxWidth: isMobile ? 440 : 740,
              maxHeight: '92%',
              backgroundColor: '#FFFFFF',
              borderRadius: 20,
              overflow: 'hidden',
              shadowColor: '#0F172A',
              shadowOffset: { width: 0, height: 14 },
              shadowOpacity: 0.22,
              shadowRadius: 28,
              elevation: 10,
            }}
          >
            {/* Header */}
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                paddingHorizontal: 20,
                paddingVertical: 15,
                borderBottomWidth: 1,
                borderBottomColor: '#F1F5F9',
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <View
                  style={{
                    width: 38,
                    height: 38,
                    borderRadius: 11,
                    backgroundColor: '#FEF2F2',
                    borderWidth: 1,
                    borderColor: '#FECACA',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Ionicons
                    name="calculator-outline"
                    size={19}
                    color="#DC2626"
                  />
                </View>
                <View>
                  <Text style={{ fontSize: 16, fontWeight: '800', color: '#0F172A' }}>
                    {denomMode === 'OPENING' ? 'Opening Cash Count' : 'Closing Cash Count'}
                  </Text>
                  <Text style={{ fontSize: 12, fontWeight: '500', color: '#64748B', marginTop: 1 }}>
                    Enter notes & coins to calculate drawer total
                  </Text>
                </View>
              </View>
              <TouchableOpacity
                onPress={() => setDenomVisible(false)}
                style={styles.userModalCloseBtn}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons name="close" size={18} color="#475569" />
              </TouchableOpacity>
            </View>

            {/* Body: single clean ScrollView on Notes/Coins list only (no nested scroll fighting!) */}
            <View
              style={{
                flexDirection: isMobile ? 'column' : 'row',
                gap: isShortScreen ? 10 : 14,
                padding: isShortScreen ? 10 : 16,
                backgroundColor: '#F8FAFC',
                flexShrink: 1,
              }}
            >
              {/* Left: Notes & Coins List */}
              <View
                style={{
                  flex: 1.35,
                  backgroundColor: '#FFFFFF',
                  borderRadius: 14,
                  borderWidth: 1,
                  borderColor: '#E2E8F0',
                  overflow: 'hidden',
                }}
              >
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    paddingVertical: 9,
                    paddingHorizontal: 12,
                    backgroundColor: '#F8FAFC',
                    borderBottomWidth: 1,
                    borderBottomColor: '#E2E8F0',
                  }}
                >
                  <Text style={{ flex: 1, fontSize: 10, fontWeight: '800', color: '#64748B', letterSpacing: 0.6 }}>
                    NOTE / COIN
                  </Text>
                  <Text style={{ width: 78, textAlign: 'center', fontSize: 10, fontWeight: '800', color: '#64748B', letterSpacing: 0.6 }}>
                    QTY
                  </Text>
                  <Text style={{ width: 78, textAlign: 'right', fontSize: 10, fontWeight: '800', color: '#64748B', letterSpacing: 0.6 }}>
                    SUBTOTAL
                  </Text>
                </View>

                <ScrollView
                  showsVerticalScrollIndicator={true}
                  style={{ maxHeight: isMobile ? 200 : isShortScreen ? 205 : 300 }}
                  contentContainerStyle={{ padding: 6 }}
                >
                  {DENOMINATIONS.map((val) => {
                    const key = String(val);
                    const isActive = activeDenomKey === key;
                    const qtyNum = parseInt(denomCounts[key] || '0', 10) || 0;
                    const rowTotal = val * qtyNum;
                    const isCoin = val < 2;
                    return (
                      <TouchableOpacity
                        key={key}
                        activeOpacity={0.85}
                        onPress={() => setActiveDenomKey(key)}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          paddingVertical: 7,
                          paddingHorizontal: 8,
                          borderRadius: 10,
                          marginBottom: 4,
                          backgroundColor: isActive ? '#FEF2F2' : '#FFFFFF',
                          borderWidth: 1,
                          borderColor: isActive ? '#FCA5A5' : 'transparent',
                        }}
                      >
                        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                          <View
                            style={{
                              width: 8,
                              height: 8,
                              borderRadius: 4,
                              backgroundColor: isCoin ? '#F59E0B' : '#10B981',
                            }}
                          />
                          <Text style={{ fontSize: 14, fontWeight: '800', color: '#0F172A' }}>
                            ${val.toFixed(2)}
                          </Text>
                        </View>
                        <TextInput
                          style={{
                            width: 74,
                            height: 34,
                            backgroundColor: isActive ? '#FFFFFF' : '#F8FAFC',
                            borderWidth: 1.2,
                            borderColor: isActive ? '#DC2626' : '#E2E8F0',
                            borderRadius: 8,
                            paddingHorizontal: 8,
                            fontSize: 14,
                            fontWeight: '800',
                            color: '#0F172A',
                            textAlign: 'center',
                          }}
                          keyboardType="number-pad"
                          showSoftInputOnFocus={false}
                          placeholder="0"
                          placeholderTextColor="#94A3B8"
                          value={denomCounts[key] || ''}
                          onFocus={() => setActiveDenomKey(key)}
                          onChangeText={(txt) =>
                            setDenomCounts((prev) => ({ ...prev, [key]: txt.replace(/[^0-9]/g, '') }))
                          }
                        />
                        <Text
                          style={{
                            width: 78,
                            textAlign: 'right',
                            fontSize: 13,
                            fontWeight: '800',
                            color: rowTotal > 0 ? '#059669' : '#94A3B8',
                          }}
                        >
                          ${rowTotal.toFixed(2)}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              </View>

              {/* Right: Live Total + Keypad */}
              <View style={{ flex: 1, justifyContent: 'space-between', gap: 12 }}>
                <View
                  style={{
                    backgroundColor: '#DC2626',
                    borderRadius: 14,
                    paddingHorizontal: 16,
                    paddingVertical: 14,
                    shadowColor: '#DC2626',
                    shadowOffset: { width: 0, height: 4 },
                    shadowOpacity: 0.2,
                    shadowRadius: 8,
                    elevation: 3,
                  }}
                >
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Text style={{ fontSize: 10, fontWeight: '800', color: '#FEE2E2', letterSpacing: 0.7 }}>
                      TOTAL CASH
                    </Text>
                    <View
                      style={{
                        backgroundColor: 'rgba(255,255,255,0.2)',
                        paddingHorizontal: 8,
                        paddingVertical: 3,
                        borderRadius: 999,
                      }}
                    >
                      <Text style={{ fontSize: 10, fontWeight: '700', color: '#FFFFFF' }}>
                        Editing ${Number(activeDenomKey || 0).toFixed(2)}
                      </Text>
                    </View>
                  </View>
                  <Text style={{ fontSize: 28, fontWeight: '900', color: '#FFFFFF', marginTop: 4, letterSpacing: -0.5 }}>
                    ${denomTotal.toFixed(2)}
                  </Text>
                </View>

                {/* Always-3-column Keypad Grid (portrait & landscape) */}
                <View style={{ gap: isShortScreen ? 5 : 7 }}>
                  {[
                    ['1', '2', '3'],
                    ['4', '5', '6'],
                    ['7', '8', '9'],
                    ['C', '0', 'BACK'],
                  ].map((row, rowIdx) => (
                    <View key={rowIdx} style={{ flexDirection: 'row', gap: isShortScreen ? 5 : 7 }}>
                      {row.map((k) => {
                        const isClear = k === 'C';
                        const isBack = k === 'BACK';
                        return (
                          <TouchableOpacity
                            key={k}
                            activeOpacity={0.75}
                            style={{
                              flex: 1,
                              height: isShortScreen ? 36 : 44,
                              borderRadius: 11,
                              backgroundColor: isClear ? '#FEF2F2' : isBack ? '#F1F5F9' : '#FFFFFF',
                              borderWidth: 1,
                              borderColor: isClear ? '#FECACA' : '#E2E8F0',
                              alignItems: 'center',
                              justifyContent: 'center',
                              shadowColor: '#0F172A',
                              shadowOffset: { width: 0, height: 1 },
                              shadowOpacity: 0.04,
                              shadowRadius: 2,
                              elevation: 1,
                            }}
                            onPress={() =>
                              setDenomCounts((prev) => {
                                const cur = prev[activeDenomKey] || '';
                                const next = isClear ? '' : isBack ? cur.slice(0, -1) : cur + k;
                                return { ...prev, [activeDenomKey]: next };
                              })
                            }
                          >
                            {isBack ? (
                              <Ionicons name="backspace-outline" size={20} color="#334155" />
                            ) : (
                              <Text
                                style={{
                                  fontSize: 16,
                                  fontWeight: '800',
                                  color: isClear ? '#DC2626' : '#0F172A',
                                }}
                              >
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
            </View>

            {/* Footer */}
            <View
              style={{
                flexDirection: 'row',
                gap: 10,
                paddingHorizontal: 18,
                paddingVertical: 14,
                backgroundColor: '#FFFFFF',
                borderTopWidth: 1,
                borderTopColor: '#F1F5F9',
              }}
            >
              <TouchableOpacity
                style={{
                  flex: 1,
                  height: 44,
                  borderRadius: 11,
                  backgroundColor: '#FFFFFF',
                  borderWidth: 1,
                  borderColor: '#CBD5E1',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
                onPress={() => setDenomCounts({})}
                activeOpacity={0.8}
              >
                <Text style={{ fontSize: 14, fontWeight: '700', color: '#475569' }}>Clear All</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{
                  flex: 1.5,
                  height: 44,
                  borderRadius: 11,
                  backgroundColor: '#DC2626',
                  alignItems: 'center',
                  justifyContent: 'center',
                  shadowColor: '#DC2626',
                  shadowOffset: { width: 0, height: 2 },
                  shadowOpacity: 0.22,
                  shadowRadius: 5,
                  elevation: 2,
                }}
                activeOpacity={0.85}
                onPress={async () => {
                  const totalStr = denomTotal.toFixed(2);
                  const denomList = DENOMINATIONS.map((val) => ({
                    value: val,
                    qty: parseInt(denomCounts[String(val)] || '0', 10) || 0,
                  }));
                  await saveDenominationsApi({
                    dayId: data?.dayId || null,
                    businessDate: effectiveDate,
                    type: denomMode === 'OPENING' ? 'OPEN' : 'CLOSE',
                    denominations: denomList,
                  }).catch(() => {});

                  if (denomMode === 'OPENING') {
                    await loadSummary();
                  } else {
                    setManualClosing(totalStr);
                    setActualCashInput(totalStr);
                    setHasEnteredClosing(true);
                  }
                  setDenomVisible(false);
                }}
              >
                <Text style={{ fontSize: 14, fontWeight: '800', color: '#FFFFFF' }}>
                  Confirm ${denomTotal.toFixed(2)}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Select Business Date Calendar Modal */}
      <Modal visible={calendarVisible} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={[styles.modalBox, { maxWidth: 360 }]}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <Text style={{ fontSize: 17, fontWeight: '800', color: '#0F172A' }}>Select Business Date</Text>
              <TouchableOpacity
                onPress={() => setCalendarVisible(false)}
                style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' }}
              >
                <Ionicons name="close" size={18} color="#334155" />
              </TouchableOpacity>
            </View>

            <View style={{ flexDirection: 'row', backgroundColor: '#F1F5F9', borderRadius: 10, padding: 4, marginBottom: 14 }}>
              <TouchableOpacity
                style={{ flex: 1, paddingVertical: 8, borderRadius: 8, backgroundColor: calMode === 'SINGLE' ? '#DC2626' : 'transparent', alignItems: 'center' }}
                onPress={() => setCalMode('SINGLE')}
              >
                <Text style={{ fontSize: 13, fontWeight: '800', color: calMode === 'SINGLE' ? '#FFFFFF' : '#64748B' }}>Single Date</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{ flex: 1, paddingVertical: 8, borderRadius: 8, backgroundColor: calMode === 'RANGE' ? '#DC2626' : 'transparent', alignItems: 'center' }}
                onPress={() => setCalMode('RANGE')}
              >
                <Text style={{ fontSize: 13, fontWeight: '800', color: calMode === 'RANGE' ? '#FFFFFF' : '#64748B' }}>Date Range</Text>
              </TouchableOpacity>
            </View>

            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <TouchableOpacity
                style={styles.dateNavBtn}
                onPress={() => setCalMonth((m) => new Date(m.getFullYear(), m.getMonth() - 1, 1))}
              >
                <Ionicons name="chevron-back" size={16} color="#334155" />
              </TouchableOpacity>
              <Text style={{ fontSize: 15, fontWeight: '800', color: '#0F172A' }}>
                {calMonth.toLocaleString('en-US', { month: 'long', year: 'numeric' })}
              </Text>
              <TouchableOpacity
                style={styles.dateNavBtn}
                onPress={() => setCalMonth((m) => new Date(m.getFullYear(), m.getMonth() + 1, 1))}
              >
                <Ionicons name="chevron-forward" size={16} color="#334155" />
              </TouchableOpacity>
            </View>

            <View style={{ flexDirection: 'row', marginBottom: 6 }}>
              {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((d) => (
                <Text key={d} style={{ flex: 1, textAlign: 'center', fontSize: 12, fontWeight: '700', color: '#94A3B8' }}>{d}</Text>
              ))}
            </View>

            {(() => {
              const year = calMonth.getFullYear();
              const month = calMonth.getMonth();
              const firstDay = new Date(year, month, 1).getDay();
              const daysInMonth = new Date(year, month + 1, 0).getDate();
              const cells: Array<{ day: number; iso: string } | null> = [];
              for (let i = 0; i < firstDay; i++) cells.push(null);
              for (let d = 1; d <= daysInMonth; d++) {
                const iso = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
                cells.push({ day: d, iso });
              }
              while (cells.length % 7 !== 0) cells.push(null);

              const rows: Array<typeof cells> = [];
              for (let i = 0; i < cells.length; i += 7) rows.push(cells.slice(i, i + 7));

              return rows.map((row, rIdx) => (
                <View key={rIdx} style={{ flexDirection: 'row', marginBottom: 4 }}>
                  {row.map((cell, cIdx) => {
                    if (!cell) return <View key={cIdx} style={{ flex: 1, height: 36 }} />;
                    const isFuture = cell.iso > todayIso;
                    const isSelected =
                      calMode === 'SINGLE'
                        ? tempSingleDate === cell.iso
                        : (tempFromDate && tempToDate && cell.iso >= tempFromDate && cell.iso <= tempToDate) ||
                          tempFromDate === cell.iso;
                    return (
                      <TouchableOpacity
                        key={cell.iso}
                        disabled={isFuture}
                        style={{
                          flex: 1,
                          height: 36,
                          borderRadius: 8,
                          backgroundColor: isSelected ? '#DC2626' : 'transparent',
                          alignItems: 'center',
                          justifyContent: 'center',
                          opacity: isFuture ? 0.35 : 1,
                        }}
                        onPress={() => {
                          if (calMode === 'SINGLE') {
                            setTempSingleDate(cell.iso);
                          } else {
                            if (!tempFromDate || (tempFromDate && tempToDate)) {
                              setTempFromDate(cell.iso);
                              setTempToDate('');
                            } else if (cell.iso < tempFromDate) {
                              setTempToDate(tempFromDate);
                              setTempFromDate(cell.iso);
                            } else {
                              setTempToDate(cell.iso);
                            }
                          }
                        }}
                      >
                        <Text style={{ fontSize: 13, fontWeight: '700', color: isSelected ? '#FFFFFF' : '#0F172A' }}>
                          {cell.day}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              ));
            })()}

            <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
              <TouchableOpacity
                style={{ flex: 1, paddingVertical: 11, borderRadius: 10, backgroundColor: '#F1F5F9', alignItems: 'center' }}
                onPress={() => setCalendarVisible(false)}
              >
                <Text style={{ fontSize: 14, fontWeight: '800', color: '#334155' }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{ flex: 1, paddingVertical: 11, borderRadius: 10, backgroundColor: '#DC2626', alignItems: 'center' }}
                onPress={() => {
                  if (calMode === 'SINGLE') {
                    setFromDate('');
                    setToDate('');
                    setSelectedDate(tempSingleDate || effectiveDate);
                  } else {
                    const f = tempFromDate || effectiveDate;
                    const t = tempToDate || f;
                    setFromDate(f);
                    setToDate(t);
                  }
                  setCalendarVisible(false);
                }}
              >
                <Text style={{ fontSize: 14, fontWeight: '800', color: '#FFFFFF' }}>Apply</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
      {/* Select User Settlement Modal */}
      <Modal visible={showUserPicker} transparent animationType="fade">
        <TouchableOpacity
          style={styles.modalOverlay}
          activeOpacity={1}
          onPress={() => setShowUserPicker(false)}
        >
          <TouchableOpacity
            activeOpacity={1}
            style={[styles.userModalBox, { maxHeight: '80%' }]}
          >
            <View style={styles.userModalHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1 }}>
                <View style={styles.userModalIconWrap}>
                  <Ionicons name="people" size={18} color="#EA580C" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.userModalTitle}>Select User Settlement</Text>
                  <Text style={styles.userModalSubtitle}>Choose a user or view the whole outlet</Text>
                </View>
              </View>
              <TouchableOpacity
                onPress={() => setShowUserPicker(false)}
                style={styles.userModalCloseBtn}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons name="close" size={18} color="#475569" />
              </TouchableOpacity>
            </View>

            <ScrollView
              nestedScrollEnabled
              showsVerticalScrollIndicator={false}
              style={styles.userModalScroll}
              contentContainerStyle={styles.userModalList}
            >
              {canViewAllUsers && (() => {
                const isAllSelected = selectedUser === 'ALL';
                const totalAllSales = (data?.cashiers || []).reduce((sum, c) => sum + Number(c.sales || 0), 0);
                return (
                  <TouchableOpacity
                    style={[
                      styles.userOptionRow,
                      isAllSelected && styles.userOptionRowSelected,
                    ]}
                    onPress={() => {
                      setSelectedUser('ALL');
                      setShowUserPicker(false);
                    }}
                    activeOpacity={0.75}
                  >
                    <View style={styles.userOptionLeft}>
                      <View style={[styles.userAvatar, isAllSelected ? styles.userAvatarSelected : { backgroundColor: '#EFF6FF' }]}>
                        <Ionicons
                          name="globe-outline"
                          size={20}
                          color={isAllSelected ? '#EA580C' : '#2563EB'}
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text
                          style={[
                            styles.userOptionName,
                            isAllSelected && { color: '#C2410C' },
                          ]}
                          numberOfLines={1}
                        >
                          Whole Settlement (All Users)
                        </Text>
                        <Text style={styles.userOptionSub}>Combined outlet report & cash drawer</Text>
                      </View>
                    </View>
                    <View style={styles.userOptionRight}>
                      <Text style={[styles.userOptionAmount, totalAllSales > 0 && { color: '#059669' }]}>
                        ${totalAllSales.toFixed(2)}
                      </Text>
                      {isAllSelected ? (
                        <Ionicons name="checkmark-circle" size={19} color="#EA580C" />
                      ) : (
                        <View style={styles.userOptionRadio} />
                      )}
                    </View>
                  </TouchableOpacity>
                );
              })()}

              {(data?.cashiers || []).length > 0 && canViewAllUsers && (
                <Text style={styles.userListSectionLabel}>USERS</Text>
              )}

              {(data?.cashiers || []).length === 0 ? (
                <Text style={styles.emptyText}>No active users found.</Text>
              ) : (
                (data?.cashiers || []).map((c) => {
                  const isSelected = selectedUser.toUpperCase() === c.userName.toUpperCase();
                  const displayName = c.fullName || c.userName;
                  const salesVal = Number(c.sales || 0);
                  const billCount = Number(c.bills || 0);
                  const initials = displayName
                    .split(/\s+/)
                    .filter(Boolean)
                    .slice(0, 2)
                    .map((w) => w[0]?.toUpperCase() || '')
                    .join('') || 'U';
                  return (
                    <TouchableOpacity
                      key={String(c.userId ?? c.userName)}
                      style={[
                        styles.userOptionRow,
                        isSelected && styles.userOptionRowSelected,
                      ]}
                      onPress={() => {
                        setSelectedUser(c.userName);
                        setShowUserPicker(false);
                      }}
                      activeOpacity={0.75}
                    >
                      <View style={styles.userOptionLeft}>
                        <View style={[styles.userAvatar, isSelected && styles.userAvatarSelected]}>
                          <Text style={[styles.userAvatarText, isSelected && { color: '#EA580C' }]}>
                            {initials}
                          </Text>
                        </View>
                        <View style={{ flex: 1 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <Text
                              style={[
                                styles.userOptionName,
                                isSelected && { color: '#C2410C' },
                              ]}
                              numberOfLines={1}
                            >
                              {displayName}
                            </Text>
                            <Text style={styles.userHandleText}>@{c.userName}</Text>
                          </View>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 }}>
                            <View style={styles.userRoleBadge}>
                              <Text style={styles.userRoleBadgeText}>{c.role || 'USER'}</Text>
                            </View>
                            {billCount > 0 && (
                              <Text style={styles.userBillsText}>
                                {billCount} {billCount === 1 ? 'bill' : 'bills'}
                              </Text>
                            )}
                          </View>
                        </View>
                      </View>
                      <View style={styles.userOptionRight}>
                        <Text
                          style={[
                            styles.userOptionAmount,
                            salesVal > 0 ? { color: '#059669' } : { color: '#94A3B8' },
                          ]}
                        >
                          ${salesVal.toFixed(2)}
                        </Text>
                        {isSelected ? (
                          <Ionicons name="checkmark-circle" size={19} color="#EA580C" />
                        ) : (
                          <View style={styles.userOptionRadio} />
                        )}
                      </View>
                    </TouchableOpacity>
                  );
                })
              )}
            </ScrollView>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>

      {/* Receipt Image Preview Modal */}
      <Modal visible={previewImageUri !== null} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={[styles.modalBox, { maxWidth: 480, alignItems: 'center' }]}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', width: '100%', marginBottom: 12 }}>
              <Text style={{ fontSize: 16, fontWeight: '800', color: '#0F172A' }}>Receipt Attachment</Text>
              <TouchableOpacity onPress={() => setPreviewImageUri(null)}>
                <Ionicons name="close" size={22} color="#334155" />
              </TouchableOpacity>
            </View>
            {previewImageUri && (
              <Image source={{ uri: previewImageUri }} style={{ width: '100%', height: 340, borderRadius: 10, resizeMode: 'contain' }} />
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, width: '100%', alignSelf: 'stretch', backgroundColor: '#F1F5F9' },
  header: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 14,
    minHeight: 74,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 4,
    elevation: 2,
    gap: 12,
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  menuBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#0F172A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: { fontSize: 19, fontWeight: '800', color: '#0F172A', letterSpacing: -0.2 },
  headerSubtitle: { fontSize: 12, fontWeight: '500', color: '#64748B', marginTop: 1 },
  headerRight: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  dateStepper: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 40,
    backgroundColor: '#F1F5F9',
    borderRadius: 12,
    padding: 3,
    gap: 3,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  dateStepperDivider: {
    width: 1,
    height: 22,
    backgroundColor: '#E2E8F0',
  },
  dateNavBtn: {
    width: 32,
    height: 32,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 2,
    elevation: 1,
  },
  datePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 10,
    height: 32,
    borderRadius: 9,
    backgroundColor: '#FFFFFF',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 2,
    elevation: 1,
  },
  dateIconBadge: {
    width: 22,
    height: 22,
    borderRadius: 6,
    backgroundColor: '#FFF7ED',
    alignItems: 'center',
    justifyContent: 'center',
  },
  datePillText: { fontSize: 13, fontWeight: '800', color: '#0F172A', letterSpacing: 0.2 },
  headerActionDivider: {
    width: 1,
    height: 22,
    backgroundColor: '#E2E8F0',
    marginHorizontal: 2,
  },
  dateRangeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  dateRangeLabel: { fontSize: 11, fontWeight: '800', color: '#DC2626' },
  dateRangeInput: {
    width: 96,
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
    backgroundColor: '#FFFFFF',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  historyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 38,
    paddingHorizontal: 13,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  historyBtnText: { color: '#334155', fontSize: 13, fontWeight: '700' },
  printBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 38,
    paddingHorizontal: 13,
    borderRadius: 10,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  printBtnText: { color: '#1D4ED8', fontSize: 13, fontWeight: '700' },
  dayEndBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 38,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: '#DC2626',
    shadowColor: '#DC2626',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
    elevation: 2,
  },
  dayClosedBtn: {
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowOpacity: 0,
    elevation: 0,
  },
  btnTextWhite: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  scroll: { flex: 1 },
  scrollContent: { padding: 18, paddingBottom: 36 },
  toolbarCard: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 2,
    paddingVertical: 4,
    marginBottom: 12,
    gap: 10,
  },
  statusGroup: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
  },
  shiftInlineText: { fontSize: 13, fontWeight: '500', color: '#475569' },
  shiftInlineStrong: { fontWeight: '700', color: '#0F172A' },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  statusBadgeActive: { backgroundColor: '#ECFDF5', borderColor: '#A7F3D0' },
  statusBadgeClosed: { backgroundColor: '#FEF2F2', borderColor: '#FECACA' },
  statusBadgeText: { fontSize: 12, fontWeight: '700' },
  activeDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#10B981' },
  userSelectorGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  userViewBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    maxWidth: 300,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 3,
    elevation: 1,
  },
  userViewBtnText: { fontSize: 13, fontWeight: '700', color: '#0F172A', flexShrink: 1 },
  loadingState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 60,
    gap: 12,
  },
  loadingText: { fontSize: 13, fontWeight: '600', color: '#64748B' },
  userModalBox: {
    width: '100%',
    maxWidth: 460,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    overflow: 'hidden',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 14 },
    shadowOpacity: 0.22,
    shadowRadius: 28,
    elevation: 10,
  },
  userModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    backgroundColor: '#FFFFFF',
  },
  userModalIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: '#FFF7ED',
    borderWidth: 1,
    borderColor: '#FED7AA',
    alignItems: 'center',
    justifyContent: 'center',
  },
  userModalTitle: { fontSize: 16, fontWeight: '800', color: '#0F172A' },
  userModalSubtitle: { fontSize: 12, fontWeight: '500', color: '#64748B', marginTop: 1 },
  userModalCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  userModalScroll: {
    backgroundColor: '#F8FAFC',
  },
  userModalList: {
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 16,
  },
  userListSectionLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: '#94A3B8',
    letterSpacing: 0.7,
    marginTop: 6,
    marginBottom: 8,
    paddingHorizontal: 4,
  },
  userOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: 1.2,
    borderColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
    marginBottom: 8,
  },
  userOptionRowSelected: {
    borderColor: '#EA580C',
    backgroundColor: '#FFF7ED',
    shadowColor: '#EA580C',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 6,
    elevation: 2,
  },
  userOptionLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
    paddingRight: 10,
  },
  userAvatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  userAvatarSelected: {
    backgroundColor: '#FFEDD5',
    borderWidth: 1,
    borderColor: '#FDBA74',
  },
  userAvatarText: { fontSize: 13, fontWeight: '800', color: '#475569' },
  userOptionName: { fontSize: 14, fontWeight: '800', color: '#0F172A' },
  userHandleText: { fontSize: 12, fontWeight: '600', color: '#64748B' },
  userOptionSub: { fontSize: 12, fontWeight: '500', color: '#64748B', marginTop: 2 },
  userRoleBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: '#F1F5F9',
  },
  userRoleBadgeText: { fontSize: 10, fontWeight: '800', color: '#475569', letterSpacing: 0.3 },
  userBillsText: { fontSize: 11, fontWeight: '600', color: '#64748B' },
  userOptionRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  userOptionAmount: { fontSize: 14, fontWeight: '800', color: '#0F172A' },
  userOptionRadio: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
  },
  dropdownBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FCA5A5',
  },
  dropdownText: { fontSize: 13, fontWeight: '700', color: '#0F172A' },
  dropdownMenu: {
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 12,
    overflow: 'hidden',
  },
  dropdownItem: { paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' },
  dropdownItemText: { fontSize: 13, fontWeight: '600', color: '#0F172A' },
  cardsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 16 },
  kpiCard: {
    flex: 1,
    minWidth: 150,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
    overflow: 'hidden',
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 16,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 6,
    elevation: 2,
  },
  kpiAccentBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 3,
  },
  kpiTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  kpiIconBadge: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  kpiHint: {
    fontSize: 11,
    fontWeight: '700',
    color: '#94A3B8',
  },
  kpiLabel: { fontSize: 11, fontWeight: '800', color: '#64748B', letterSpacing: 0.6, marginBottom: 4 },
  kpiValue: { fontSize: 24, fontWeight: '900', letterSpacing: -0.5 },
  kpiValueInput: {
    fontSize: 24,
    fontWeight: '900',
    textAlign: 'center',
    width: '100%',
    borderWidth: 0,
    paddingVertical: 2,
    outlineStyle: 'none',
  } as any,
  twoCol: { flexDirection: 'row', flexWrap: 'wrap', gap: 14 },
  panel: {
    flex: 1,
    minWidth: 300,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 16,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 1,
  },
  panelHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
    gap: 8,
  },
  panelTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    flexShrink: 1,
  },
  panelIconBadge: {
    width: 30,
    height: 30,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  panelTitle: { fontSize: 15, fontWeight: '800', color: '#0F172A' },
  panelSub: { fontSize: 11, fontWeight: '500', color: '#64748B', marginTop: 1 },
  panelTotalVal: { fontSize: 16, fontWeight: '900', color: '#EA580C' },
  quickCashInBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  quickCashInText: { fontSize: 12, fontWeight: '800', color: '#059669' },
  quickCashOutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  quickCashOutText: { fontSize: 12, fontWeight: '800', color: '#DC2626' },
  emptyStateTitle: { fontSize: 13, fontWeight: '800', color: '#334155' },
  metricSection: { marginBottom: 4 },
  metricBarItem: {
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#F1F5F9',
    marginBottom: 8,
  },
  metricBarTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 7,
  },
  barTrack: {
    height: 6,
    borderRadius: 999,
    backgroundColor: '#E2E8F0',
    overflow: 'hidden',
  },
  barFill: {
    height: 6,
    borderRadius: 999,
  },
  pctText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#64748B',
  },
  vehIconCircle: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  panelFooterRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#FFF7ED',
    borderWidth: 1,
    borderColor: '#FED7AA',
    borderRadius: 11,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 6,
  },
  panelFooterLabel: { fontSize: 12, fontWeight: '800', color: '#9A3412' },
  panelFooterVal: { fontSize: 15, fontWeight: '900', color: '#EA580C' },
  panelPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: '#F1F5F9',
    maxWidth: 180,
  },
  panelPillText: { fontSize: 10, fontWeight: '800', color: '#475569', letterSpacing: 0.4 },
  tableHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#F1F5F9',
    marginBottom: 4,
  },
  th: { fontSize: 10, fontWeight: '800', color: '#64748B', letterSpacing: 0.6 },
  tableRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  tableRowAlt: {
    backgroundColor: '#FCFDFE',
  },
  summaryTotalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginTop: 10,
  },
  summaryTotalLabel: { fontSize: 14, fontWeight: '800', color: '#065F46' },
  summaryTotalSub: { fontSize: 11, fontWeight: '500', color: '#047857', marginTop: 1 },
  summaryTotalVal: { fontSize: 20, fontWeight: '900', color: '#059669' },
  statGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 14,
  },
  statTile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    width: '48.5%',
    flexGrow: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 10,
  },
  statTileIcon: {
    width: 30,
    height: 30,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statTileLabel: { fontSize: 11, fontWeight: '600', color: '#64748B' },
  statTileVal: { fontSize: 16, fontWeight: '900', color: '#0F172A', marginTop: 1 },
  finList: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 12,
    marginTop: 4,
  },
  finRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  finDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  creditBox: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    overflow: 'hidden',
    marginTop: 12,
  },
  creditHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 7,
    backgroundColor: '#FFFBEB',
    borderBottomWidth: 1,
    borderBottomColor: '#FEF3C7',
  },
  creditBoxTitle: { fontSize: 10, fontWeight: '800', color: '#B45309', letterSpacing: 0.8 },
  creditStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 11,
  },
  creditMiniCol: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  creditDivider: {
    width: 1,
    height: 28,
    backgroundColor: '#E2E8F0',
  },
  creditRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 5,
    borderBottomWidth: 1,
    borderBottomColor: '#FEF3C7',
  },
  creditLabel: { fontSize: 10, fontWeight: '800', color: '#64748B', letterSpacing: 0.5 },
  creditVal: { fontSize: 15, fontWeight: '900', color: '#0F172A', marginTop: 2 },
  movementTotalsStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingVertical: 11,
    marginTop: 10,
  },
  movementTotalCol: {
    flex: 1,
    alignItems: 'center',
  },
  movementTotalDivider: {
    width: 1,
    height: 28,
    backgroundColor: '#E2E8F0',
  },
  movementTotalLabel: { fontSize: 10, fontWeight: '800', color: '#64748B', letterSpacing: 0.5 },
  movementTotalVal: { fontSize: 15, fontWeight: '900', color: '#0F172A', marginTop: 2 },
  expectedDrawerCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    paddingHorizontal: 14,
    paddingVertical: 13,
    borderRadius: 12,
    marginTop: 12,
  },
  expectedDrawerIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#2563EB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  expectedDrawerLabel: { fontSize: 12, fontWeight: '800', color: '#1E3A8A', letterSpacing: 0.4 },
  expectedDrawerSub: { fontSize: 11, fontWeight: '500', color: '#1D4ED8', marginTop: 1 },
  expectedDrawerVal: { fontSize: 19, fontWeight: '900', color: '#1D4ED8' },
  varianceCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 12,
    marginTop: 10,
    borderWidth: 1,
  },
  movementRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 8,
  },
  movementDirBadge: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowActionBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  receiptChip: {
    width: 26,
    height: 26,
    borderRadius: 7,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyStateBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 22,
    gap: 8,
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#CBD5E1',
  },
  emptyStateIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniEmpty: { paddingVertical: 16, alignItems: 'center' },
  subGroupLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: '#EA580C',
    letterSpacing: 0.6,
    marginBottom: 4,
    paddingHorizontal: 10,
  },
  qtyBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: '#F1F5F9',
  },
  qtyBadgeText: { fontSize: 11, fontWeight: '800', color: '#475569' },
  tdLabel: { fontSize: 13, fontWeight: '600', color: '#1E293B' },
  tdVal: { fontSize: 13, fontWeight: '800', color: '#0F172A' },
  cashHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  cashActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 999,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 4,
    elevation: 2,
  },
  emptyText: { fontSize: 13, color: '#94A3B8', paddingVertical: 12, textAlign: 'center' },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  modalBox: {
    width: '100%',
    maxWidth: 460,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 18,
  },
  modalTitle: { fontSize: 17, fontWeight: '800', color: '#0F172A', marginBottom: 12 },
  input: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    marginBottom: 10,
    backgroundColor: '#F8FAFC',
  },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 6 },
  modalCancelBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
  },
  modalConfirmBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
  },
});
