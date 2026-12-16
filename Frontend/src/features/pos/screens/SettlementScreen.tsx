import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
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
import { kioskPrinter, posPrinter } from '../../../services/printer/UniversalPrinter';
import {
  fetchSettlementHistory,
  fetchSettlementSummary,
  printSettlementReport,
  recordCashMovement,
  SettlementSummaryData,
  submitSettlementDayEnd,
  updateSettlementAmounts,
} from '../../../services/settlementApi';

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
  const d = new Date(`${isoDate}T00:00:00`);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

export const SettlementScreen: React.FC<SettlementScreenProps> = ({ cashierName, onBack, onToggleSidebar }) => {
  const { width } = useWindowDimensions();
  const isMobile = width < 600;
  const isTablet = width >= 600 && width < 1024;
  const cardMinWidth = isMobile ? '47%' : isTablet ? '30%' : 150;
  const [selectedDate, setSelectedDate] = useState<string>('');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');
  const [selectedUser, setSelectedUser] = useState<string>('ALL');
  const [showUserPicker, setShowUserPicker] = useState(false);

  const [data, setData] = useState<SettlementSummaryData | null>(null);
  const [loading, setLoading] = useState(true);
  const [manualOpening, setManualOpening] = useState('');
  const [manualClosing, setManualClosing] = useState('');

  // Cash In / Out Modal
  const [cashModalType, setCashModalType] = useState<'CASH_IN' | 'CASH_OUT' | null>(null);
  const [cashAmount, setCashAmount] = useState('');
  const [cashCategory, setCashCategory] = useState('');
  const [cashReason, setCashReason] = useState('');
  const [cashRef, setCashRef] = useState('');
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
  const [denomCounts, setDenomCounts] = useState<Record<string, string>>({});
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
      setManualClosing(String((res.cards.closingAmount || 0).toFixed(2)));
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
        if (data.startedDate) t += meta('Started Time', String(data.startedDate)) + LF;
        if (data.startedBy) t += meta('Cashier / By', data.startedBy) + LF;
        if (data.closedDate) t += meta('Ended Time', String(data.closedDate)) + LF;
        if (data.closedBy) t += meta('Closed By', data.closedBy) + LF;
        t += meta('Printed Time', new Date().toLocaleString('en-GB', { timeZone: 'Asia/Singapore', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true })) + LF;
        t += '-'.repeat(W) + LF;
        t += col4('Paymode', 'Sys$', 'Mnl$', 'Diff$') + LF;
        t += '-'.repeat(W) + LF;
        const expectedCash = Number(data.cards.closingAmount || 0);
        const manualCash = parseFloat(manualClosing || '0') || expectedCash;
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
        t += ESC + 'E' + '\x01' + pad('Short/Excess', (manualCash - expectedCash).toFixed(2)) + LF + ESC + 'E' + '\x00';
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
        qty: parseInt(denomCounts[String(val)] || '0', 10) || 0,
      })).filter((d) => d.qty > 0);
      const res = await printSettlementReport({
        ...data,
        dateRangeLabel,
        denominations,
        manualClosing: parseFloat(manualClosing || '0') || data.cards.closingAmount,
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
      });
      setCashModalType(null);
      setCashAmount('');
      setCashCategory('');
      setCashReason('');
      setCashRef('');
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

  const effectiveDate = selectedDate || data?.businessDate || new Date().toISOString().slice(0, 10);
  const isClosed = data?.dayStatus === 'CLOSED';
  const expectedClosing = data?.cards.closingAmount || 0;
  const actualCashVal = parseFloat(actualCashInput || '0') || 0;
  const variance = Number((actualCashVal - expectedClosing).toFixed(2));

  return (
    <View style={styles.root}>
      {/* 1. Header */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <TouchableOpacity style={styles.menuBtn} onPress={onToggleSidebar || onBack}>
            <Ionicons name="menu" size={20} color="#FFFFFF" />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Settlement</Text>
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={[styles.headerRight, { flexWrap: 'nowrap', alignItems: 'center' }]}
          style={{ flexGrow: 0, maxWidth: isMobile ? '100%' : '75%' }}
        >
          <TouchableOpacity
            style={styles.dateNavBtn}
            onPress={() => {
              setFromDate('');
              setToDate('');
              setSelectedDate(shiftDate(effectiveDate, -1));
            }}
          >
            <Ionicons name="chevron-back" size={16} color="#334155" />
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
          >
            <Text style={styles.datePillText}>
              {fromDate && toDate
                ? `${formatDateDisplay(fromDate)} - ${formatDateDisplay(toDate)}`
                : formatDateDisplay(effectiveDate)}
            </Text>
            <Ionicons name="calendar-outline" size={15} color="#DC2626" />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.dateNavBtn}
            onPress={() => {
              setFromDate('');
              setToDate('');
              setSelectedDate(shiftDate(effectiveDate, 1));
            }}
          >
            <Ionicons name="chevron-forward" size={16} color="#334155" />
          </TouchableOpacity>

          <TouchableOpacity style={styles.historyBtn} onPress={handleOpenHistory}>
            <Ionicons name="time-outline" size={16} color="#FFFFFF" />
            <Text style={styles.btnTextWhite}>History</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.printBtn} onPress={handlePrintReport}>
            <Ionicons name="print-outline" size={16} color="#FFFFFF" />
            <Text style={styles.btnTextWhite}>Print Report</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.dayEndBtn, isClosed && { opacity: 0.5 }]}
            disabled={isClosed || !data?.dayId}
            onPress={() => {
              setActualCashInput(expectedClosing.toFixed(2));
              setDayEndVisible(true);
            }}
          >
            <Ionicons name="moon-outline" size={16} color="#FFFFFF" />
            <Text style={styles.btnTextWhite}>{isClosed ? 'Day Closed' : 'Day End'}</Text>
          </TouchableOpacity>
        </ScrollView>
      </View>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} nestedScrollEnabled>
        {/* Day Started / Day Ended Status Bar */}
        <View style={styles.statusBar}>
          <View style={styles.statusItem}>
            <Ionicons name="sunny" size={15} color="#F59E0B" />
            <Text style={styles.statusLabel}>Day Started:</Text>
            <Text style={styles.statusValue}>
              {formatDateTime(data?.startedDate)} {data?.startedBy ? `(${data.startedBy})` : ''}
            </Text>
          </View>

          <View style={styles.statusItem}>
            <Ionicons name="moon" size={14} color="#64748B" />
            <Text style={styles.statusLabel}>Day Ended:</Text>
            {isClosed ? (
              <Text style={[styles.statusValue, { color: '#DC2626', fontWeight: '700' }]}>
                {formatDateTime(data?.closedDate)} ({data?.closedBy || 'Staff'}) • Day Closed
              </Text>
            ) : (
              <View style={styles.activeBadge}>
                <View style={styles.activeDot} />
                <Text style={styles.activeText}>Active Now</Text>
              </View>
            )}
          </View>
        </View>

        {loading && !data ? (
          <ActivityIndicator size="large" color="#EA580C" style={{ marginVertical: 40 }} />
        ) : (
          <>
            {/* 3. Settlement Dashboard Cards */}
            <View style={styles.cardsRow}>
              <TouchableOpacity
                style={[styles.kpiCard, { minWidth: cardMinWidth, backgroundColor: '#F8FAFC', borderColor: '#E2E8F0' }]}
                disabled={isClosed}
                onPress={() => setDenomVisible(true)}
                activeOpacity={0.8}
              >
                <Text style={styles.kpiLabel}>Opening Amount</Text>
                <Text style={[styles.kpiValue, { color: '#0F172A' }]}>
                  {(data?.cards.openingAmount || 0).toFixed(2)}
                </Text>
              </TouchableOpacity>
              <View style={[styles.kpiCard, { minWidth: cardMinWidth, backgroundColor: '#ECFDF5', borderColor: '#A7F3D0' }]}>
                <Text style={[styles.kpiLabel, { color: '#059669' }]}>Cash In</Text>
                <Text style={[styles.kpiValue, { color: '#059669' }]}>{(data?.cards.cashIn || 0).toFixed(2)}</Text>
              </View>
              <View style={[styles.kpiCard, { minWidth: cardMinWidth, backgroundColor: '#FEF2F2', borderColor: '#FECACA' }]}>
                <Text style={[styles.kpiLabel, { color: '#DC2626' }]}>Cash Out</Text>
                <Text style={[styles.kpiValue, { color: '#DC2626' }]}>{(data?.cards.cashOut || 0).toFixed(2)}</Text>
              </View>
              <View style={[styles.kpiCard, { minWidth: cardMinWidth, backgroundColor: '#ECFDF5', borderColor: '#A7F3D0' }]}>
                <Text style={[styles.kpiLabel, { color: '#059669' }]}>Net Sales</Text>
                <Text style={[styles.kpiValue, { color: '#059669' }]}>{(data?.cards.netSales || 0).toFixed(2)}</Text>
              </View>
              <View style={[styles.kpiCard, { minWidth: cardMinWidth, backgroundColor: '#FEF2F2', borderColor: '#FECACA' }]}>
                <Text style={[styles.kpiLabel, { color: '#DC2626' }]}>Closing Amount</Text>
                <TextInput
                  style={[styles.kpiValueInput, { color: '#DC2626' }]}
                  keyboardType="decimal-pad"
                  editable={!isClosed}
                  value={manualClosing}
                  onChangeText={setManualClosing}
                  onBlur={() => setActualCashInput(manualClosing)}
                />
              </View>
            </View>

            {/* 4 & 5. Two-Column Summary + Payment Movements */}
            <View style={[styles.twoCol, isMobile && { flexDirection: 'column' }]}>
              {/* Left: Car Wash Sales Summary */}
              <View style={styles.panel}>
                <Text style={styles.panelTitle}>SUMMARY (WHOLE OUTLET)</Text>
                <View style={styles.tableHeader}>
                  <Text style={styles.th}>DETAILS</Text>
                  <Text style={styles.th}>AMOUNT / COUNT</Text>
                </View>
                {[
                  ['Total Vehicles', String(data?.salesSummary.totalVehiclesServiced || 0)],
                  ['Total Bills', String(data?.salesSummary.totalCarWashBills || 0)],
                  ['Completed / Pending', `${data?.salesSummary.completedServices || 0} / ${data?.salesSummary.pendingServices || 0}`],
                  ['Cancelled Bills', String(data?.salesSummary.cancelledBills || 0)],
                  ['Service Sales', (data?.salesSummary.carWashServiceSales || 0).toFixed(2)],
                  ['Add-on Sales', (data?.salesSummary.additionalServiceSales || 0).toFixed(2)],
                  ['Total Discount', (data?.salesSummary.totalDiscount || 0).toFixed(2)],
                  ['Tax / GST', (data?.salesSummary.gst || 0).toFixed(2)],
                  ['Refund Amount', (data?.salesSummary.refundAmount || 0).toFixed(2)],
                  ['Outstanding Credit', (data?.salesSummary.outstandingCredit || 0).toFixed(2)],
                  ['Net Sales', (data?.salesSummary.netSales || 0).toFixed(2)],
                ].map(([label, val]) => (
                  <View key={label} style={styles.tableRow}>
                    <Text style={styles.tdLabel}>{label}</Text>
                    <Text style={styles.tdVal}>{val}</Text>
                  </View>
                ))}
              </View>

              {/* Right: Payment Summary */}
              <View style={styles.panel}>
                <Text style={styles.panelTitle}>SALES & PAYMENT MOVEMENTS</Text>
                <View style={styles.tableHeader}>
                  <Text style={[styles.th, { flex: 1.5 }]}>PAYMENT METHOD</Text>
                  <Text style={[styles.th, { flex: 1, textAlign: 'right' }]}>CASH IN</Text>
                  <Text style={[styles.th, { flex: 1, textAlign: 'right' }]}>CASH OUT</Text>
                </View>
                {(data?.paymentSummary || []).map((pm) => (
                  <View key={pm.key} style={styles.tableRow}>
                    <Text style={[styles.tdLabel, { flex: 1.5 }]}>{pm.label}</Text>
                    <Text style={[styles.tdVal, { flex: 1, textAlign: 'right', color: pm.cashIn > 0 ? '#059669' : '#334155' }]}>
                      {pm.cashIn > 0 ? `+${pm.cashIn.toFixed(2)}` : '0.00'}
                    </Text>
                    <Text style={[styles.tdVal, { flex: 1, textAlign: 'right' }]}>
                      {pm.cashOut.toFixed(2)}
                    </Text>
                  </View>
                ))}
              </View>
            </View>

            {/* 6. Cash In / Cash Out Management */}
            <View style={[styles.panel, { marginTop: 14 }]}>
              <View style={styles.cashHeaderRow}>
                <Text style={styles.panelTitle}>CASH IN & CASH OUT MANAGEMENT</Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TouchableOpacity
                    style={[styles.cashActionBtn, { backgroundColor: '#059669' }, isClosed && { opacity: 0.5 }]}
                    disabled={isClosed}
                    onPress={() => setCashModalType('CASH_IN')}
                  >
                    <Ionicons name="add-circle-outline" size={16} color="#FFFFFF" />
                    <Text style={styles.btnTextWhite}>Cash In</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.cashActionBtn, { backgroundColor: '#DC2626' }, isClosed && { opacity: 0.5 }]}
                    disabled={isClosed}
                    onPress={() => setCashModalType('CASH_OUT')}
                  >
                    <Ionicons name="remove-circle-outline" size={16} color="#FFFFFF" />
                    <Text style={styles.btnTextWhite}>Cash Out</Text>
                  </TouchableOpacity>
                </View>
              </View>

              {(data?.cashMovements || []).length === 0 ? (
                <Text style={styles.emptyText}>No manual Cash In / Cash Out entries recorded for this day.</Text>
              ) : (
                (data?.cashMovements || []).map((m) => (
                  <View key={m.movementId} style={styles.tableRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.tdLabel}>
                        {m.movementType === 'CASH_IN' ? '▲ CASH IN' : '▼ CASH OUT'} • {m.category}
                      </Text>
                      <Text style={{ fontSize: 12, color: '#64748B' }}>
                        {m.reason || '—'} • Ref: {m.referenceNo} • By: {m.enteredBy}
                      </Text>
                    </View>
                    <Text style={[styles.tdVal, { color: m.movementType === 'CASH_IN' ? '#059669' : '#DC2626' }]}>
                      {m.movementType === 'CASH_IN' ? '+' : '-'}${m.amount.toFixed(2)}
                    </Text>
                  </View>
                ))
              )}
            </View>

            {/* 7. Service-wise & Vehicle-wise Summary */}
            <View style={[styles.twoCol, { marginTop: 14 }, isMobile && { flexDirection: 'column' }]}>
              <View style={styles.panel}>
                <Text style={styles.panelTitle}>SERVICE-WISE SUMMARY</Text>
                {(data?.serviceSummary || []).length === 0 ? (
                  <Text style={styles.emptyText}>No services recorded.</Text>
                ) : (
                  (() => {
                    const list = data?.serviceSummary || [];
                    const isCategory = (name: string) => {
                      const u = name.toUpperCase();
                      return u === 'WASHING' || u === 'POLISHING' || u.includes('A LA CARTE');
                    };
                    const categories = list.filter((s) => isCategory(s.name));
                    const packages = list.filter((s) => !isCategory(s.name));
                    return (
                      <>
                        {categories.length > 0 && (
                          <>
                            <Text style={{ fontSize: 11, fontWeight: '800', color: '#DC2626', marginTop: 4, marginBottom: 4 }}>
                              SERVICE CATEGORIES
                            </Text>
                            {categories.map((s) => (
                              <View key={s.name} style={styles.tableRow}>
                                <Text style={styles.tdLabel}>{s.name} ({s.qty})</Text>
                                <Text style={styles.tdVal}>${s.amount.toFixed(2)}</Text>
                              </View>
                            ))}
                          </>
                        )}
                        {packages.length > 0 && (
                          <>
                            <Text style={{ fontSize: 11, fontWeight: '800', color: '#DC2626', marginTop: 10, marginBottom: 4 }}>
                              SERVICE PACKAGES
                            </Text>
                            {packages.map((s) => (
                              <View key={s.name} style={styles.tableRow}>
                                <Text style={styles.tdLabel}>{s.name} ({s.qty})</Text>
                                <Text style={styles.tdVal}>${s.amount.toFixed(2)}</Text>
                              </View>
                            ))}
                          </>
                        )}
                      </>
                    );
                  })()
                )}
              </View>

              <View style={styles.panel}>
                <Text style={styles.panelTitle}>VEHICLE-WISE SUMMARY</Text>
                {(data?.vehicleSummary || []).length === 0 ? (
                  <Text style={styles.emptyText}>No vehicles recorded.</Text>
                ) : (
                  (data?.vehicleSummary || []).map((v) => (
                    <View key={v.name} style={styles.tableRow}>
                      <Text style={styles.tdLabel}>{v.name} ({v.qty})</Text>
                      <Text style={styles.tdVal}>${v.amount.toFixed(2)}</Text>
                    </View>
                  ))
                )}
              </View>
            </View>
          </>
        )}
      </ScrollView>

      {/* Cash In / Cash Out Modal */}
      <Modal visible={cashModalType !== null} transparent animationType="fade">
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.modalOverlay}>
          <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', alignItems: 'center', width: '100%' }} keyboardShouldPersistTaps="handled">
          <View style={[styles.modalBox, { maxWidth: 440 }]}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 18,
                    backgroundColor: cashModalType === 'CASH_IN' ? '#ECFDF5' : '#FEF2F2',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Ionicons
                    name={cashModalType === 'CASH_IN' ? 'add-circle' : 'remove-circle'}
                    size={20}
                    color={cashModalType === 'CASH_IN' ? '#059669' : '#DC2626'}
                  />
                </View>
                <Text style={{ fontSize: 17, fontWeight: '800', color: '#0F172A' }}>
                  {cashModalType === 'CASH_IN' ? 'Record Cash In' : 'Record Cash Out'}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setCashModalType(null)}
                style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' }}
              >
                <Ionicons name="close" size={18} color="#334155" />
              </TouchableOpacity>
            </View>

            <Text style={{ fontSize: 12, fontWeight: '700', color: '#475569', marginBottom: 4 }}>Amount *</Text>
            <TextInput
              style={styles.input}
              placeholder="e.g. 50.00"
              keyboardType="decimal-pad"
              value={cashAmount}
              onChangeText={setCashAmount}
            />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
              {['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', '⌫'].map((k) => (
                <TouchableOpacity
                  key={k}
                  style={{ width: '31.5%', paddingVertical: 8, borderRadius: 8, backgroundColor: '#F1F5F9', alignItems: 'center' }}
                  onPress={() =>
                    setCashAmount((prev) =>
                      k === '⌫' ? prev.slice(0, -1) : k === '.' && prev.includes('.') ? prev : prev + k
                    )
                  }
                >
                  <Text style={{ fontSize: 15, fontWeight: '800', color: '#0F172A' }}>{k}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <Text style={{ fontSize: 12, fontWeight: '700', color: '#475569', marginBottom: 4 }}>Category</Text>
            <TextInput
              style={styles.input}
              placeholder={cashModalType === 'CASH_IN' ? 'e.g. Counter Top-Up, Credit Collection' : 'e.g. Chemicals, Petty Cash, Staff Expense'}
              value={cashCategory}
              onChangeText={setCashCategory}
            />
            <Text style={{ fontSize: 12, fontWeight: '700', color: '#475569', marginBottom: 4 }}>Reason / Remarks</Text>
            <TextInput
              style={styles.input}
              placeholder="Enter reason or remarks"
              value={cashReason}
              onChangeText={setCashReason}
            />
            <Text style={{ fontSize: 12, fontWeight: '700', color: '#475569', marginBottom: 4 }}>Reference No (Optional)</Text>
            <TextInput
              style={styles.input}
              placeholder="e.g. REF-001"
              value={cashRef}
              onChangeText={setCashRef}
            />
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 8 }}>
              <TouchableOpacity
                style={{ flex: 1, paddingVertical: 11, borderRadius: 10, backgroundColor: '#F1F5F9', alignItems: 'center' }}
                onPress={() => setCashModalType(null)}
              >
                <Text style={{ fontWeight: '800', color: '#475569' }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{ flex: 1, paddingVertical: 11, borderRadius: 10, backgroundColor: cashModalType === 'CASH_IN' ? '#059669' : '#DC2626', alignItems: 'center' }}
                disabled={submittingCash}
                onPress={handleSaveCashMovement}
              >
                <Text style={styles.btnTextWhite}>{submittingCash ? 'Saving...' : 'Save'}</Text>
              </TouchableOpacity>
            </View>
          </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>

      {/* Day End Confirmation Modal */}
      <Modal visible={dayEndVisible} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.modalBox}>
            <Text style={styles.modalTitle}>Confirm Day End</Text>
            <View style={styles.tableRow}>
              <Text style={styles.tdLabel}>Opening Amount</Text>
              <Text style={styles.tdVal}>${(data?.cards.openingAmount || 0).toFixed(2)}</Text>
            </View>
            <View style={styles.tableRow}>
              <Text style={styles.tdLabel}>Net Sales</Text>
              <Text style={styles.tdVal}>${(data?.cards.netSales || 0).toFixed(2)}</Text>
            </View>
            <View style={styles.tableRow}>
              <Text style={styles.tdLabel}>Total Cash In / Out</Text>
              <Text style={styles.tdVal}>
                +${(data?.cards.cashIn || 0).toFixed(2)} / -${(data?.cards.cashOut || 0).toFixed(2)}
              </Text>
            </View>
            <View style={styles.tableRow}>
              <Text style={styles.tdLabel}>Expected Closing Cash</Text>
              <Text style={[styles.tdVal, { color: '#EA580C' }]}>${expectedClosing.toFixed(2)}</Text>
            </View>
            <View style={styles.tableRow}>
              <Text style={styles.tdLabel}>Pending Services</Text>
              <Text style={styles.tdVal}>{data?.salesSummary.pendingServices || 0}</Text>
            </View>

            <Text style={[styles.tdLabel, { marginTop: 10, marginBottom: 4 }]}>Actual Cash Count</Text>
            <TextInput
              style={styles.input}
              keyboardType="decimal-pad"
              value={actualCashInput}
              onChangeText={setActualCashInput}
              placeholder="0.00"
            />
            <Text style={{ fontSize: 13, fontWeight: '700', color: variance === 0 ? '#059669' : variance > 0 ? '#2563EB' : '#DC2626', marginBottom: 8 }}>
              Cash Shortage / Excess: {variance >= 0 ? `+${variance.toFixed(2)}` : variance.toFixed(2)}
            </Text>
            <TextInput
              style={styles.input}
              placeholder="Closing Remarks"
              value={closingRemarks}
              onChangeText={setClosingRemarks}
            />
            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.modalCancelBtn} onPress={() => setDayEndVisible(false)}>
                <Text style={{ fontWeight: '700', color: '#475569' }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalConfirmBtn, { backgroundColor: '#EF4444' }]}
                disabled={submittingDayEnd}
                onPress={handleConfirmDayEnd}
              >
                <Text style={styles.btnTextWhite}>{submittingDayEnd ? 'Closing...' : 'Confirm Day End'}</Text>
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
          <View style={[styles.modalBox, { maxWidth: 420, maxHeight: '85%' }]}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <Text style={{ fontSize: 17, fontWeight: '800', color: '#0F172A' }}>Denomination</Text>
              <TouchableOpacity
                onPress={() => setDenomVisible(false)}
                style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' }}
              >
                <Ionicons name="close" size={18} color="#334155" />
              </TouchableOpacity>
            </View>

            <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 8, paddingHorizontal: 10, backgroundColor: '#FEF2F2', borderRadius: 8, marginBottom: 6 }}>
              <Text style={{ fontSize: 11, fontWeight: '800', color: '#64748B' }}>CURRENCY VALUE</Text>
              <Text style={{ fontSize: 11, fontWeight: '800', color: '#64748B' }}>NO.OF CURRENCIES</Text>
            </View>
            <View style={{ paddingVertical: 6, paddingHorizontal: 10, backgroundColor: '#F8FAFC', borderRadius: 6, marginBottom: 6 }}>
              <Text style={{ fontSize: 11, fontWeight: '800', color: '#475569' }}>OPENING CASH NOTES</Text>
            </View>

            <ScrollView nestedScrollEnabled style={{ maxHeight: 300 }}>
              {DENOMINATIONS.map((val) => {
                const key = String(val);
                return (
                  <View key={key} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 8, paddingHorizontal: 10, borderBottomWidth: 1, borderBottomColor: '#F1F5F9' }}>
                    <Text style={{ fontSize: 14, fontWeight: '600', color: '#0F172A' }}>{val.toFixed(2)}</Text>
                    <TextInput
                      style={{ width: 90, backgroundColor: activeDenomKey === key ? '#FEF2F2' : '#F8FAFC', borderWidth: 1, borderColor: activeDenomKey === key ? '#DC2626' : '#E2E8F0', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, fontSize: 14, fontWeight: '700', color: '#0F172A', textAlign: 'left' }}
                      keyboardType="number-pad"
                      placeholder="0"
                      value={denomCounts[key] || ''}
                      onFocus={() => setActiveDenomKey(key)}
                      onChangeText={(txt) => setDenomCounts((prev) => ({ ...prev, [key]: txt.replace(/[^0-9]/g, '') }))}
                    />
                  </View>
                );
              })}
            </ScrollView>

            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
              {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'].map((k) => (
                <TouchableOpacity
                  key={k}
                  style={{ width: '31.5%', paddingVertical: 7, borderRadius: 8, backgroundColor: '#F1F5F9', alignItems: 'center' }}
                  onPress={() =>
                    setDenomCounts((prev) => {
                      const cur = prev[activeDenomKey] || '';
                      const next = k === 'C' ? '' : k === '⌫' ? cur.slice(0, -1) : cur + k;
                      return { ...prev, [activeDenomKey]: next };
                    })
                  }
                >
                  <Text style={{ fontSize: 14, fontWeight: '800', color: '#0F172A' }}>{k}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
              {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'].map((k) => (
                <TouchableOpacity
                  key={k}
                  style={{ width: '31.5%', paddingVertical: 7, borderRadius: 8, backgroundColor: '#F1F5F9', alignItems: 'center' }}
                  onPress={() =>
                    setDenomCounts((prev) => {
                      const cur = prev[activeDenomKey] || '';
                      const next = k === 'C' ? '' : k === '⌫' ? cur.slice(0, -1) : cur + k;
                      return { ...prev, [activeDenomKey]: next };
                    })
                  }
                >
                  <Text style={{ fontSize: 14, fontWeight: '800', color: '#0F172A' }}>{k}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingTop: 12, marginTop: 6, borderTopWidth: 1, borderTopColor: '#E2E8F0' }}>
              <Text style={{ fontSize: 15, fontWeight: '700', color: '#0F172A' }}>Total Cash:</Text>
              <Text style={{ fontSize: 18, fontWeight: '900', color: '#DC2626' }}>{denomTotal.toFixed(2)}</Text>
            </View>

            <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
              <TouchableOpacity
                style={{ flex: 1, paddingVertical: 11, borderRadius: 10, backgroundColor: '#F1F5F9', alignItems: 'center' }}
                onPress={() => setDenomCounts({})}
              >
                <Text style={{ fontSize: 14, fontWeight: '800', color: '#334155' }}>Clear</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{ flex: 1, paddingVertical: 11, borderRadius: 10, backgroundColor: '#DC2626', alignItems: 'center' }}
                onPress={async () => {
                  if (data?.dayId) {
                    await updateSettlementAmounts({
                      dayId: data.dayId,
                      openingAmount: Number(denomTotal.toFixed(2)),
                    }).catch(() => {});
                    await loadSummary();
                  }
                  setDenomVisible(false);
                }}
              >
                <Text style={{ fontSize: 14, fontWeight: '800', color: '#FFFFFF' }}>Confirm</Text>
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
                    const isSelected =
                      calMode === 'SINGLE'
                        ? tempSingleDate === cell.iso
                        : (tempFromDate && tempToDate && cell.iso >= tempFromDate && cell.iso <= tempToDate) ||
                          tempFromDate === cell.iso;
                    return (
                      <TouchableOpacity
                        key={cell.iso}
                        style={{
                          flex: 1,
                          height: 36,
                          borderRadius: 8,
                          backgroundColor: isSelected ? '#DC2626' : 'transparent',
                          alignItems: 'center',
                          justifyContent: 'center',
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
    </View>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, width: '100%', alignSelf: 'stretch', backgroundColor: '#F8FAFC' },
  header: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    gap: 10,
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  menuBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#0F172A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: { fontSize: 18, fontWeight: '800', color: '#0F172A' },
  headerRight: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  dateNavBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  datePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  datePillText: { fontSize: 13, fontWeight: '700', color: '#0F172A' },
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
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#1E293B',
  },
  printBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#2563EB',
  },
  dayEndBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#DC2626',
  },
  btnTextWhite: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  scroll: { flex: 1 },
  scrollContent: { padding: 14, paddingBottom: 32 },
  statusBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 10,
    gap: 8,
  },
  statusItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  statusLabel: { fontSize: 13, fontWeight: '700', color: '#DC2626' },
  statusValue: { fontSize: 13, color: '#1E293B', fontWeight: '600' },
  activeBadge: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  activeDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#10B981' },
  activeText: { fontSize: 13, fontWeight: '700', color: '#10B981' },
  filterBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 12,
    gap: 12,
  },
  filterLabel: { fontSize: 12, fontWeight: '800', color: '#475569' },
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
  cardsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 14 },
  kpiCard: {
    flex: 1,
    minWidth: 150,
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 14,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  kpiLabel: { fontSize: 13, fontWeight: '800', color: '#64748B', marginBottom: 4 },
  kpiValue: { fontSize: 24, fontWeight: '900' },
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
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
  },
  panelTitle: { fontSize: 13, fontWeight: '800', color: '#0F172A', marginBottom: 10 },
  tableHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 6,
  },
  th: { fontSize: 11, fontWeight: '800', color: '#64748B' },
  tableRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 9,
    paddingHorizontal: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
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
