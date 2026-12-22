import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Modal,
  TextInput,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAuthStore } from '../../auth/store/authStore';
import {
  openCashDrawerApi,
  fetchCashDrawerLogs,
  fetchCashDrawerConfig,
  CashDrawerActivityLog,
} from '../../../services/cashDrawerApi';
import { recordCashMovement } from '../../../services/settlementApi';
import { fetchDayStatus } from '../../../services/dayManagementApi';

interface CashDrawerScreenProps {
  onBack?: () => void;
  cashierName?: string;
}

type DrawerActionKey = 'CASH_IN' | 'CASH_OUT' | 'OPENING_FLOAT' | 'DRAWER_CHECK' | 'OTHER';

interface ActionDef {
  key: DrawerActionKey;
  label: string;
  subtitle: string;
  actionType: string;
  needsAmount: boolean;
  requiresRemarks: boolean;
  icon: any;
  color: string;
  bg: string;
}

const ACTIONS: ActionDef[] = [
  {
    key: 'CASH_IN',
    label: 'Cash In',
    subtitle: 'Add cash to drawer',
    actionType: 'Cash In',
    needsAmount: true,
    requiresRemarks: false,
    icon: 'arrow-down-circle-outline',
    color: '#16A34A',
    bg: '#ECFDF5',
  },
  {
    key: 'CASH_OUT',
    label: 'Cash Out',
    subtitle: 'Record cash expense',
    actionType: 'Cash Out',
    needsAmount: true,
    requiresRemarks: false,
    icon: 'arrow-up-circle-outline',
    color: '#DC2626',
    bg: '#FEF2F2',
  },
  {
    key: 'OPENING_FLOAT',
    label: 'Opening Float',
    subtitle: 'Set starting float',
    actionType: 'Opening Float',
    needsAmount: true,
    requiresRemarks: false,
    icon: 'wallet-outline',
    color: '#2563EB',
    bg: '#EFF6FF',
  },
  {
    key: 'DRAWER_CHECK',
    label: 'Drawer Check',
    subtitle: 'Verify cash count',
    actionType: 'Drawer Check',
    needsAmount: false,
    requiresRemarks: false,
    icon: 'eye-outline',
    color: '#7C3AED',
    bg: '#F5F3FF',
  },
  {
    key: 'OTHER',
    label: 'Other',
    subtitle: 'Custom reason',
    actionType: 'Other',
    needsAmount: false,
    requiresRemarks: true,
    icon: 'ellipsis-horizontal-circle-outline',
    color: '#475569',
    bg: '#F1F5F9',
  },
];

function formatDateTimeNow() {
  const d = new Date();
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  let h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, '0');
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${dd}/${mm}/${yyyy}, ${String(h).padStart(2, '0')}:${m} ${ampm}`;
}

function formatLogDateTime(raw?: string | null) {
  if (!raw) return '-';
  const d = new Date(String(raw).trim().replace('Z', '').replace(' ', 'T'));
  if (isNaN(d.getTime())) return String(raw);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  let h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, '0');
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${dd}/${mm}/${d.getFullYear()} • ${String(h).padStart(2, '0')}:${m} ${ampm}`;
}

export const CashDrawerScreen: React.FC<CashDrawerScreenProps> = ({
  onBack,
  cashierName,
}) => {
  const user = useAuthStore((s) => s.user);
  const displayUser = cashierName || user?.userName || 'Cashier';

  const [isEnabled, setIsEnabled] = useState<boolean>(true);
  const [checkingConfig, setCheckingConfig] = useState(true);

  // Recent inline logs
  const [recentLogs, setRecentLogs] = useState<CashDrawerActivityLog[]>([]);
  const [loadingRecent, setLoadingRecent] = useState(false);

  // Confirm Dialog state
  const [selectedAction, setSelectedAction] = useState<ActionDef | null>(null);
  const [amountStr, setAmountStr] = useState('');
  const [remarks, setRemarks] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; isError: boolean } | null>(null);

  // Activity Audit Modal state
  const [auditVisible, setAuditVisible] = useState(false);
  const [auditLogs, setAuditLogs] = useState<CashDrawerActivityLog[]>([]);
  const [loadingAudit, setLoadingAudit] = useState(false);

  const loadRecentLogs = useCallback(async () => {
    setLoadingRecent(true);
    try {
      const res = await fetchCashDrawerLogs({ limit: 5 });
      setRecentLogs(res.data || []);
    } catch {
      // non-blocking
    } finally {
      setLoadingRecent(false);
    }
  }, []);

  useEffect(() => {
    fetchCashDrawerConfig()
      .then((cfg) => setIsEnabled(Boolean(cfg.isEnabled)))
      .catch(() => {})
      .finally(() => setCheckingConfig(false));
    loadRecentLogs();
  }, [loadRecentLogs]);

  const openActionDialog = (action: ActionDef) => {
    setSelectedAction(action);
    setAmountStr('');
    setRemarks('');
    setDialogError(null);
    setFeedback(null);
  };

  const handleConfirmOpen = async () => {
    if (!selectedAction || submitting) return;
    setDialogError(null);

    const parsedAmt = selectedAction.needsAmount ? parseFloat(amountStr) : null;
    if (selectedAction.needsAmount && (!Number.isFinite(parsedAmt as number) || (parsedAmt as number) <= 0)) {
      setDialogError('Please enter a valid amount greater than $0.00.');
      return;
    }
    if (selectedAction.requiresRemarks && !remarks.trim()) {
      setDialogError('Remarks are mandatory for "Other" action.');
      return;
    }

    setSubmitting(true);
    try {
      if (selectedAction.key === 'CASH_IN' || selectedAction.key === 'CASH_OUT') {
        const dayStatus = await fetchDayStatus().catch(() => null);
        await recordCashMovement({
          dayId: dayStatus?.activeDayId || null,
          businessDate: dayStatus?.businessDate || new Date().toISOString().slice(0, 10),
          movementType: selectedAction.key === 'CASH_IN' ? 'CASH_IN' : 'CASH_OUT',
          amount: parsedAmt as number,
          category: selectedAction.label,
          reason: remarks.trim() || `${selectedAction.label} via Cash Drawer`,
          enteredBy: displayUser,
        });
      }

      const res = await openCashDrawerApi({
        actionType: selectedAction.actionType,
        actionReason: selectedAction.label,
        amount: selectedAction.needsAmount ? parsedAmt : null,
        remarks: remarks.trim(),
        source: 'POS',
      });

      setSelectedAction(null);
      if (res.opened) {
        setFeedback({
          text: `${selectedAction.label} — Cash drawer opened successfully.`,
          isError: false,
        });
      } else {
        setFeedback({
          text: `${selectedAction.label} — ${res.message}`,
          isError: true,
        });
        Alert.alert('Cash Drawer Hardware', res.message);
      }
      loadRecentLogs();
    } catch (err: any) {
      setDialogError(err?.message || 'Failed to complete Cash Drawer action.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenAudit = useCallback(async () => {
    setAuditVisible(true);
    setLoadingAudit(true);
    try {
      const res = await fetchCashDrawerLogs({ limit: 50 });
      setAuditLogs(res.data || []);
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Failed to load activity audit logs.');
    } finally {
      setLoadingAudit(false);
    }
  }, []);

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      {/* Action Toolbar Row */}
      <View style={styles.toolbar}>
        <View style={styles.toolbarLeft}>
          <TouchableOpacity style={styles.backBtn} onPress={onBack} activeOpacity={0.75}>
            <Ionicons name="arrow-back" size={18} color="#0F172A" />
          </TouchableOpacity>
          <View>
            <Text style={styles.sectionTitle}>Quick Drawer Actions</Text>
            <Text style={styles.sectionSub}>Select a reason to trigger the physical cash drawer</Text>
          </View>
        </View>

        <View style={styles.toolbarRight}>
          <View style={[styles.statusChip, isEnabled ? styles.statusOn : styles.statusOff]}>
            <View style={[styles.statusDot, { backgroundColor: isEnabled ? '#16A34A' : '#94A3B8' }]} />
            <Text style={[styles.statusChipText, { color: isEnabled ? '#15803D' : '#64748B' }]}>
              {isEnabled ? 'Drawer Enabled' : 'Drawer Disabled'}
            </Text>
          </View>
          <TouchableOpacity style={styles.auditBtn} onPress={handleOpenAudit} activeOpacity={0.8}>
            <Ionicons name="time-outline" size={16} color="#0F172A" />
            <Text style={styles.auditBtnText}>Activity Audit</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Feedback Banner */}
      {feedback ? (
        <View style={[styles.feedbackBanner, feedback.isError ? styles.feedbackErr : styles.feedbackOk]}>
          <Ionicons
            name={feedback.isError ? 'alert-circle' : 'checkmark-circle'}
            size={18}
            color={feedback.isError ? '#DC2626' : '#16A34A'}
          />
          <Text style={[styles.feedbackText, { color: feedback.isError ? '#B91C1C' : '#15803D' }]}>
            {feedback.text}
          </Text>
          <TouchableOpacity onPress={() => setFeedback(null)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
            <Ionicons name="close" size={16} color={feedback.isError ? '#B91C1C' : '#15803D'} />
          </TouchableOpacity>
        </View>
      ) : null}

      {checkingConfig ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color="#DC2626" />
        </View>
      ) : !isEnabled ? (
        <View style={styles.disabledCard}>
          <View style={styles.disabledIconBox}>
            <Ionicons name="lock-closed-outline" size={28} color="#64748B" />
          </View>
          <Text style={styles.disabledTitle}>Cash Drawer is Disabled</Text>
          <Text style={styles.disabledSub}>
            Enable Cash Drawer integration in Backoffice Settings to use manual drawer controls.
          </Text>
        </View>
      ) : (
        <>
          {/* 5 Clean Action Cards directly on canvas */}
          <View style={styles.actionsGrid}>
            {ACTIONS.map((action) => (
              <TouchableOpacity
                key={action.key}
                style={styles.actionCard}
                onPress={() => openActionDialog(action)}
                activeOpacity={0.78}
              >
                <View style={styles.actionTopRow}>
                  <View style={[styles.actionIconBox, { backgroundColor: action.bg }]}>
                    <Ionicons name={action.icon} size={22} color={action.color} />
                  </View>
                  <Ionicons name="chevron-forward" size={16} color="#CBD5E1" />
                </View>
                <View style={styles.actionTextWrap}>
                  <Text style={styles.actionLabel}>{action.label}</Text>
                  <Text style={styles.actionSub}>{action.subtitle}</Text>
                </View>
              </TouchableOpacity>
            ))}
          </View>

          {/* Recent Activity Card */}
          <View style={styles.recentCard}>
            <View style={styles.recentHeader}>
              <View>
                <Text style={styles.recentTitle}>Recent Activity</Text>
                <Text style={styles.recentSub}>Latest drawer events across POS, Settlement & Backoffice</Text>
              </View>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TouchableOpacity style={styles.ghostBtn} onPress={loadRecentLogs} activeOpacity={0.8}>
                  <Ionicons name="refresh" size={14} color="#475569" />
                  <Text style={styles.ghostBtnText}>Refresh</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.viewAllBtn} onPress={handleOpenAudit} activeOpacity={0.8}>
                  <Text style={styles.viewAllBtnText}>View All</Text>
                </TouchableOpacity>
              </View>
            </View>

            {loadingRecent && recentLogs.length === 0 ? (
              <View style={{ padding: 28, alignItems: 'center' }}>
                <ActivityIndicator size="small" color="#DC2626" />
              </View>
            ) : recentLogs.length === 0 ? (
              <View style={styles.emptyBox}>
                <Ionicons name="document-text-outline" size={26} color="#CBD5E1" />
                <Text style={styles.emptyText}>No drawer activity recorded yet</Text>
              </View>
            ) : (
              <View>
                {recentLogs.map((log, i) => {
                  const ok = String(log.status).toLowerCase() === 'success';
                  return (
                    <View
                      key={log.logId}
                      style={[
                        styles.recentRow,
                        i === recentLogs.length - 1 && { borderBottomWidth: 0 },
                      ]}
                    >
                      <View style={[styles.recentDot, { backgroundColor: ok ? '#16A34A' : '#DC2626' }]} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.recentAction}>{log.actionType}</Text>
                        <Text style={styles.recentMeta}>
                          {formatLogDateTime(log.createdAt)} • {log.username} • {log.source}
                          {log.remarks ? ` — ${log.remarks}` : ''}
                        </Text>
                      </View>
                      {log.amount != null ? (
                        <Text style={styles.recentAmt}>${Number(log.amount).toFixed(2)}</Text>
                      ) : null}
                      <View style={[styles.badge, ok ? styles.badgeOk : styles.badgeFail]}>
                        <Text style={[styles.badgeText, { color: ok ? '#15803D' : '#B91C1C' }]}>
                          {log.status}
                        </Text>
                      </View>
                    </View>
                  );
                })}
              </View>
            )}
          </View>
        </>
      )}

      {/* Confirmation Dialog */}
      <Modal
        visible={Boolean(selectedAction)}
        transparent
        animationType="fade"
        onRequestClose={() => !submitting && setSelectedAction(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalTopAccent}>
              <View style={[styles.modalIconLarge, { backgroundColor: selectedAction?.bg || '#F1F5F9' }]}>
                <Ionicons
                  name={selectedAction?.icon || 'cash-outline'}
                  size={24}
                  color={selectedAction?.color || '#0F172A'}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalTitle}>{selectedAction?.label || 'Open Cash Drawer'}</Text>
                <Text style={styles.modalSub}>{selectedAction?.subtitle || 'Confirm details before opening drawer'}</Text>
              </View>
              <TouchableOpacity
                style={styles.modalCloseBtn}
                onPress={() => !submitting && setSelectedAction(null)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons name="close" size={18} color="#64748B" />
              </TouchableOpacity>
            </View>

            <View style={styles.modalBody}>
              {dialogError ? (
                <View style={styles.dialogErrBox}>
                  <Ionicons name="alert-circle" size={16} color="#DC2626" />
                  <Text style={styles.dialogErrText}>{dialogError}</Text>
                </View>
              ) : null}

              <View style={styles.infoStrip}>
                <View style={styles.infoStripItem}>
                  <Ionicons name="person-outline" size={14} color="#64748B" />
                  <Text style={styles.infoStripText}>{displayUser}</Text>
                </View>
                <View style={styles.infoStripDivider} />
                <View style={styles.infoStripItem}>
                  <Ionicons name="calendar-outline" size={14} color="#64748B" />
                  <Text style={styles.infoStripText}>{formatDateTimeNow()}</Text>
                </View>
              </View>

              {selectedAction?.needsAmount ? (
                <View>
                  <Text style={styles.inputLabel}>Amount *</Text>
                  <View style={styles.amountWrap}>
                    <View style={styles.currencyPrefix}>
                      <Text style={styles.currencyPrefixText}>$</Text>
                    </View>
                    <TextInput
                      style={styles.amountInput}
                      keyboardType="decimal-pad"
                      placeholder="0.00"
                      placeholderTextColor="#94A3B8"
                      value={amountStr}
                      onChangeText={setAmountStr}
                    />
                  </View>
                </View>
              ) : null}

              <View>
                <Text style={styles.inputLabel}>
                  Remarks {selectedAction?.requiresRemarks ? '*' : '(Optional)'}
                </Text>
                <TextInput
                  style={styles.remarksInput}
                  placeholder={
                    selectedAction?.requiresRemarks
                      ? 'Enter reason for opening drawer...'
                      : 'Add optional note...'
                  }
                  placeholderTextColor="#94A3B8"
                  multiline
                  value={remarks}
                  onChangeText={setRemarks}
                />
              </View>
            </View>

            <View style={styles.modalFooter}>
              <TouchableOpacity
                style={styles.cancelBtn}
                disabled={submitting}
                onPress={() => setSelectedAction(null)}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.confirmBtn,
                  { backgroundColor: selectedAction?.color || '#DC2626' },
                  submitting && { opacity: 0.7 },
                ]}
                disabled={submitting}
                onPress={handleConfirmOpen}
              >
                {submitting ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <>
                    <Ionicons name="lock-open-outline" size={16} color="#FFFFFF" />
                    <Text style={styles.confirmBtnText}>Confirm & Open Drawer</Text>
                  </>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Activity Audit Modal */}
      <Modal
        visible={auditVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setAuditVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalCard, { maxWidth: 740, maxHeight: '85%' }]}>
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Ionicons name="time-outline" size={20} color="#0F172A" />
                <Text style={styles.modalTitle}>Cash Drawer Activity Audit</Text>
              </View>
              <TouchableOpacity onPress={() => setAuditVisible(false)}>
                <Ionicons name="close" size={22} color="#475569" />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ paddingHorizontal: 20, paddingVertical: 8 }}>
              {loadingAudit ? (
                <View style={{ padding: 40, alignItems: 'center' }}>
                  <ActivityIndicator size="large" color="#DC2626" />
                </View>
              ) : auditLogs.length === 0 ? (
                <View style={{ padding: 36, alignItems: 'center' }}>
                  <Text style={{ fontSize: 13.5, color: '#64748B', fontWeight: '600' }}>
                    No cash drawer activity recorded yet.
                  </Text>
                </View>
              ) : (
                auditLogs.map((log, idx) => {
                  const ok = String(log.status).toLowerCase() === 'success';
                  return (
                    <View
                      key={log.logId}
                      style={[
                        styles.recentRow,
                        idx === auditLogs.length - 1 && { borderBottomWidth: 0 },
                      ]}
                    >
                      <View style={[styles.recentDot, { backgroundColor: ok ? '#16A34A' : '#DC2626' }]} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.recentAction}>{log.actionType}</Text>
                        <Text style={styles.recentMeta}>
                          {formatLogDateTime(log.createdAt)} • {log.username} • {log.source}
                        </Text>
                        {log.remarks || log.errorMessage ? (
                          <Text style={styles.auditRemarks}>{log.remarks || log.errorMessage}</Text>
                        ) : null}
                      </View>
                      {log.amount != null ? (
                        <Text style={styles.recentAmt}>${Number(log.amount).toFixed(2)}</Text>
                      ) : null}
                      <View style={[styles.badge, ok ? styles.badgeOk : styles.badgeFail]}>
                        <Text style={[styles.badgeText, { color: ok ? '#15803D' : '#B91C1C' }]}>
                          {log.status}
                        </Text>
                      </View>
                    </View>
                  );
                })
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    width: '100%',
    backgroundColor: '#F8FAFC',
  },
  content: {
    width: '100%',
    paddingHorizontal: 24,
    paddingVertical: 20,
    gap: 18,
    paddingBottom: 40,
  },

  toolbar: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 12,
  },
  toolbarLeft: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  sectionTitle: { fontSize: 16, fontWeight: '800', color: '#0F172A' },
  sectionSub: { fontSize: 12, color: '#64748B', marginTop: 1 },

  toolbarRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  statusChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 36,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
  },
  statusOn: { backgroundColor: '#F0FDF4', borderColor: '#BBF7D0' },
  statusOff: { backgroundColor: '#F8FAFC', borderColor: '#E2E8F0' },
  statusDot: { width: 7, height: 7, borderRadius: 3.5 },
  statusChipText: { fontSize: 12, fontWeight: '700' },

  auditBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  auditBtnText: { fontSize: 12.5, fontWeight: '700', color: '#0F172A' },

  feedbackBanner: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  feedbackOk: { backgroundColor: '#F0FDF4', borderColor: '#BBF7D0' },
  feedbackErr: { backgroundColor: '#FEF2F2', borderColor: '#FECACA' },
  feedbackText: { flex: 1, fontSize: 13, fontWeight: '700' },

  centerBox: { padding: 60, alignItems: 'center' },
  disabledCard: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 40,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    gap: 8,
  },
  disabledIconBox: {
    width: 52,
    height: 52,
    borderRadius: 14,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  disabledTitle: { fontSize: 17, fontWeight: '800', color: '#0F172A' },
  disabledSub: { fontSize: 13, color: '#64748B', textAlign: 'center', maxWidth: 420 },

  actionsGrid: {
    width: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 14,
  },
  actionCard: {
    flex: 1,
    minWidth: 185,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 18,
    gap: 16,
    shadowColor: '#0F172A',
    shadowOpacity: 0.04,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  actionTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  actionIconBox: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionTextWrap: { gap: 2 },
  actionLabel: { fontSize: 15, fontWeight: '800', color: '#0F172A' },
  actionSub: { fontSize: 12, color: '#64748B' },

  recentCard: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    overflow: 'hidden',
  },
  recentHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 10,
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  recentTitle: { fontSize: 15, fontWeight: '800', color: '#0F172A' },
  recentSub: { fontSize: 12, color: '#64748B', marginTop: 1 },
  ghostBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 32,
    paddingHorizontal: 11,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
  },
  ghostBtnText: { fontSize: 12, fontWeight: '600', color: '#475569' },
  viewAllBtn: {
    height: 32,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    justifyContent: 'center',
  },
  viewAllBtnText: { fontSize: 12, fontWeight: '700', color: '#DC2626' },

  emptyBox: { padding: 32, alignItems: 'center', gap: 6 },
  emptyText: { fontSize: 13, fontWeight: '600', color: '#94A3B8' },

  recentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 20,
    paddingVertical: 13,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  recentDot: { width: 8, height: 8, borderRadius: 4 },
  recentAction: { fontSize: 13.5, fontWeight: '700', color: '#0F172A' },
  recentMeta: { fontSize: 12, color: '#64748B', marginTop: 2 },
  auditRemarks: { fontSize: 12, color: '#475569', marginTop: 2 },
  recentAmt: { fontSize: 13.5, fontWeight: '800', color: '#059669' },
  badge: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999 },
  badgeOk: { backgroundColor: '#DCFCE7' },
  badgeFail: { backgroundColor: '#FEE2E2' },
  badgeText: { fontSize: 11, fontWeight: '800' },

  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  modalCard: {
    width: '100%',
    maxWidth: 440,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    overflow: 'hidden',
    shadowColor: '#0F172A',
    shadowOpacity: 0.16,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 10 },
    elevation: 10,
  },
  modalTopAccent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 22,
    paddingTop: 22,
    paddingBottom: 14,
  },
  modalIconLarge: {
    width: 48,
    height: 48,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 9,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 15,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
  },
  modalTitle: { fontSize: 18, fontWeight: '800', color: '#0F172A' },
  modalSub: { fontSize: 12.5, color: '#64748B', marginTop: 1 },
  modalBody: { paddingHorizontal: 22, paddingBottom: 20, paddingTop: 4, gap: 14 },
  dialogErrBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 10,
    padding: 10,
  },
  dialogErrText: { flex: 1, fontSize: 12.5, fontWeight: '700', color: '#B91C1C' },
  infoStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 12,
  },
  infoStripItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  infoStripText: { fontSize: 12.5, fontWeight: '600', color: '#334155' },
  infoStripDivider: { width: 1, height: 16, backgroundColor: '#CBD5E1' },
  inputLabel: { fontSize: 12, fontWeight: '700', color: '#334155', marginBottom: 6 },
  amountWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 46,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 11,
    overflow: 'hidden',
    backgroundColor: '#F8FAFC',
  },
  currencyPrefix: {
    width: 44,
    height: '100%',
    backgroundColor: '#F1F5F9',
    borderRightWidth: 1,
    borderRightColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  currencyPrefixText: { fontSize: 15, fontWeight: '800', color: '#334155' },
  amountInput: {
    flex: 1,
    height: '100%',
    paddingHorizontal: 12,
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
    backgroundColor: '#FFFFFF',
  },
  remarksInput: {
    height: 80,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 11,
    paddingHorizontal: 13,
    paddingTop: 11,
    textAlignVertical: 'top',
    fontSize: 13.5,
    color: '#0F172A',
    backgroundColor: '#F8FAFC',
  },
  modalFooter: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 22,
    paddingVertical: 16,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    backgroundColor: '#FAFAFC',
  },
  cancelBtn: {
    flex: 1,
    height: 44,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    justifyContent: 'center',
    alignItems: 'center',
  },
  cancelBtnText: { fontSize: 13.5, fontWeight: '700', color: '#475569' },
  confirmBtn: {
    flex: 1.7,
    flexDirection: 'row',
    gap: 7,
    height: 44,
    paddingHorizontal: 16,
    borderRadius: 11,
    backgroundColor: '#DC2626',
    justifyContent: 'center',
    alignItems: 'center',
  },
  confirmBtnText: { fontSize: 13.5, fontWeight: '700', color: '#FFFFFF' },
});
