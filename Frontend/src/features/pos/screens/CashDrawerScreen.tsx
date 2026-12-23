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
  verifyCashDrawerAdminPassword,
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

function formatLogDateKey(raw?: string | null) {
  if (!raw) return 'unknown';
  const d = new Date(String(raw).trim().replace('Z', '').replace(' ', 'T'));
  if (isNaN(d.getTime())) return 'unknown';
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function formatDateGroupLabel(dateKey: string) {
  if (dateKey === 'unknown') return 'Unknown Date';
  const d = new Date(`${dateKey}T00:00:00`);
  if (isNaN(d.getTime())) return dateKey;
  const now = new Date();
  const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  const yKey = `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, '0')}-${String(y.getDate()).padStart(2, '0')}`;
  const formatted = d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  if (dateKey === todayKey) return `Today • ${formatted}`;
  if (dateKey === yKey) return `Yesterday • ${formatted}`;
  return formatted;
}

function formatLogTimeOnly(raw?: string | null) {
  if (!raw) return '-';
  const d = new Date(String(raw).trim().replace('Z', '').replace(' ', 'T'));
  if (isNaN(d.getTime())) return '-';
  let h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, '0');
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${String(h).padStart(2, '0')}:${m} ${ampm}`;
}

function getAuditVisual(actionType?: string | null, status?: string | null) {
  const act = String(actionType || '').toLowerCase();
  const ok = String(status || '').toLowerCase() === 'success';
  if (!ok || act.includes('fail')) {
    return { icon: 'alert-circle-outline' as any, color: '#DC2626', bg: '#FEF2F2' };
  }
  if (act.includes('cash in')) {
    return { icon: 'arrow-down-circle-outline' as any, color: '#16A34A', bg: '#ECFDF5' };
  }
  if (act.includes('cash out')) {
    return { icon: 'arrow-up-circle-outline' as any, color: '#DC2626', bg: '#FEF2F2' };
  }
  if (act.includes('opening')) {
    return { icon: 'wallet-outline' as any, color: '#2563EB', bg: '#EFF6FF' };
  }
  if (act.includes('closing')) {
    return { icon: 'calculator-outline' as any, color: '#4F46E5', bg: '#EEF2FF' };
  }
  if (act.includes('check')) {
    return { icon: 'eye-outline' as any, color: '#7C3AED', bg: '#F5F3FF' };
  }
  return { icon: 'settings-outline' as any, color: '#475569', bg: '#F1F5F9' };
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
  const [auditFilter, setAuditFilter] = useState<'ALL' | 'CASH_IN' | 'CASH_OUT' | 'OPENING' | 'CLOSING' | 'OTHER' | 'FAILED'>('ALL');
  const [auditDateFilter, setAuditDateFilter] = useState<'ALL' | 'TODAY' | 'YESTERDAY' | 'LAST_7'>('ALL');
  const [auditSearch, setAuditSearch] = useState('');
  const [showAuditFilters, setShowAuditFilters] = useState(true);

  // Admin Password Gate state (for "View All")
  const [adminPromptVisible, setAdminPromptVisible] = useState(false);
  const [adminPassword, setAdminPassword] = useState('');
  const [adminShowPwd, setAdminShowPwd] = useState(false);
  const [adminVerifying, setAdminVerifying] = useState(false);
  const [adminError, setAdminError] = useState<string | null>(null);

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

  const handleRequestViewAll = () => {
    setAdminPassword('');
    setAdminShowPwd(false);
    setAdminError(null);
    setAdminPromptVisible(true);
  };

  const handleVerifyAdminSubmit = async () => {
    const trimmed = adminPassword.trim();
    if (!trimmed) {
      setAdminError('Please enter admin password.');
      return;
    }
    setAdminVerifying(true);
    setAdminError(null);
    try {
      const res = await verifyCashDrawerAdminPassword(trimmed);
      if (!res.success) {
        setAdminError(res.message || 'Invalid admin password.');
        return;
      }
      setAdminPromptVisible(false);
      setAdminPassword('');
      handleOpenAudit();
    } catch (err: any) {
      setAdminError(err?.message || 'Unable to verify admin password.');
    } finally {
      setAdminVerifying(false);
    }
  };

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      {/* Action Toolbar Row */}
      <View style={styles.toolbar}>
        <View style={styles.toolbarLeft}>
          <View style={styles.toolbarIconBox}>
            <Ionicons name="cash-outline" size={18} color="#DC2626" />
          </View>
          <View>
            <Text style={styles.sectionTitle}>Quick Drawer Actions</Text>
            <Text style={styles.sectionSub}>Select a reason to open the physical cash drawer</Text>
          </View>
        </View>

        <View style={styles.toolbarRight}>
          <View style={[styles.statusChip, isEnabled ? styles.statusOn : styles.statusOff]}>
            <View style={[styles.statusDot, { backgroundColor: isEnabled ? '#16A34A' : '#94A3B8' }]} />
            <Text style={[styles.statusChipText, { color: isEnabled ? '#15803D' : '#64748B' }]}>
              {isEnabled ? 'Enabled' : 'Disabled'}
            </Text>
          </View>
          <TouchableOpacity style={styles.auditBtn} onPress={handleOpenAudit} activeOpacity={0.8}>
            <Ionicons name="time-outline" size={15} color="#FFFFFF" />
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
                <TouchableOpacity style={styles.viewAllBtn} onPress={handleRequestViewAll} activeOpacity={0.8}>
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

      {/* Admin Password Modal (for "View All") */}
      <Modal
        visible={adminPromptVisible}
        transparent
        animationType="fade"
        onRequestClose={() => !adminVerifying && setAdminPromptVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalCard, { maxWidth: 380, padding: 24, gap: 18 }]}>
            <TouchableOpacity
              style={[styles.modalCloseBtn, { position: 'absolute', top: 14, right: 14, zIndex: 2 }]}
              disabled={adminVerifying}
              onPress={() => setAdminPromptVisible(false)}
            >
              <Ionicons name="close" size={17} color="#64748B" />
            </TouchableOpacity>

            <View style={{ alignItems: 'center', gap: 10, paddingTop: 4 }}>
              <View
                style={{
                  width: 56,
                  height: 56,
                  borderRadius: 28,
                  backgroundColor: '#FEF2F2',
                  borderWidth: 6,
                  borderColor: '#FFF5F5',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Ionicons name="shield-checkmark" size={26} color="#DC2626" />
              </View>
              <View style={{ alignItems: 'center', gap: 3 }}>
                <Text style={{ fontSize: 18.5, fontWeight: '800', color: '#0F172A' }}>
                  Admin Verification
                </Text>
                <Text style={{ fontSize: 12.5, color: '#64748B', textAlign: 'center' }}>
                  Enter your administrator password to view all drawer logs
                </Text>
              </View>
            </View>

            {adminError ? (
              <View style={styles.dialogErrBox}>
                <Ionicons name="alert-circle" size={16} color="#DC2626" />
                <Text style={styles.dialogErrText}>{adminError}</Text>
              </View>
            ) : null}

            <View style={{ gap: 6 }}>
              <Text style={{ fontSize: 12, fontWeight: '700', color: '#334155' }}>
                Password
              </Text>
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  height: 46,
                  borderRadius: 12,
                  borderWidth: 1,
                  borderColor: adminError ? '#FCA5A5' : '#CBD5E1',
                  backgroundColor: '#F8FAFC',
                  paddingHorizontal: 14,
                  gap: 10,
                }}
              >
                <Ionicons name="lock-closed-outline" size={17} color="#64748B" />
                <TextInput
                  style={{
                    flex: 1,
                    height: '100%',
                    fontSize: 14,
                    fontWeight: '600',
                    color: '#0F172A',
                    outlineStyle: 'none',
                  } as any}
                  placeholder="Enter admin password"
                  placeholderTextColor="#94A3B8"
                  secureTextEntry={!adminShowPwd}
                  autoFocus
                  value={adminPassword}
                  onChangeText={(t) => {
                    setAdminPassword(t);
                    if (adminError) setAdminError(null);
                  }}
                  onSubmitEditing={handleVerifyAdminSubmit}
                />
                <TouchableOpacity
                  onPress={() => setAdminShowPwd((v) => !v)}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Ionicons
                    name={adminShowPwd ? 'eye-off-outline' : 'eye-outline'}
                    size={18}
                    color="#64748B"
                  />
                </TouchableOpacity>
              </View>
            </View>

            <View style={{ flexDirection: 'row', gap: 10, paddingTop: 2 }}>
              <TouchableOpacity
                style={[styles.cancelBtn, { flex: 1, height: 44 }]}
                disabled={adminVerifying}
                onPress={() => setAdminPromptVisible(false)}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.confirmBtn, { flex: 1.6, height: 44 }, adminVerifying && { opacity: 0.7 }]}
                disabled={adminVerifying}
                onPress={handleVerifyAdminSubmit}
              >
                {adminVerifying ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <>
                    <Ionicons name="lock-open-outline" size={16} color="#FFFFFF" />
                    <Text style={styles.confirmBtnText}>Unlock Audit</Text>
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
        {(() => {
          const now = new Date();
          const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
          const yDate = new Date(now);
          yDate.setDate(now.getDate() - 1);
          const yKey = `${yDate.getFullYear()}-${String(yDate.getMonth() + 1).padStart(2, '0')}-${String(yDate.getDate()).padStart(2, '0')}`;
          const wDate = new Date(now);
          wDate.setDate(now.getDate() - 6);
          const wKey = `${wDate.getFullYear()}-${String(wDate.getMonth() + 1).padStart(2, '0')}-${String(wDate.getDate()).padStart(2, '0')}`;

          const filteredAudit = auditLogs.filter((log) => {
            const act = String(log.actionType || '').toLowerCase();
            const ok = String(log.status || '').toLowerCase() === 'success';
            const dKey = formatLogDateKey(log.createdAt);

            if (auditFilter === 'CASH_IN' && !act.includes('cash in')) return false;
            if (auditFilter === 'CASH_OUT' && !act.includes('cash out')) return false;
            if (auditFilter === 'OPENING' && !act.includes('opening')) return false;
            if (auditFilter === 'CLOSING' && !act.includes('closing')) return false;
            if (auditFilter === 'OTHER' && !(act.includes('check') || act.includes('other') || act.includes('enabled') || act.includes('disabled'))) return false;
            if (auditFilter === 'FAILED' && ok && !act.includes('fail')) return false;

            if (auditDateFilter === 'TODAY' && dKey !== todayKey) return false;
            if (auditDateFilter === 'YESTERDAY' && dKey !== yKey) return false;
            if (auditDateFilter === 'LAST_7' && dKey < wKey) return false;

            const q = auditSearch.trim().toLowerCase();
            if (q) {
              const hay = `${log.actionType || ''} ${log.username || ''} ${log.source || ''} ${log.remarks || ''} ${log.errorMessage || ''}`.toLowerCase();
              if (!hay.includes(q)) return false;
            }
            return true;
          });

          const activeFilterCount =
            (auditFilter !== 'ALL' ? 1 : 0) +
            (auditDateFilter !== 'ALL' ? 1 : 0) +
            (auditSearch.trim() ? 1 : 0);

          const groups: { key: string; label: string; items: CashDrawerActivityLog[] }[] = [];
          const groupMap = new Map<string, CashDrawerActivityLog[]>();
          for (const log of filteredAudit) {
            const k = formatLogDateKey(log.createdAt);
            if (!groupMap.has(k)) groupMap.set(k, []);
            groupMap.get(k)!.push(log);
          }
          for (const [key, items] of groupMap.entries()) {
            groups.push({ key, label: formatDateGroupLabel(key), items });
          }

          const actionChips: { key: typeof auditFilter; label: string; activeBg: string; activeColor: string }[] = [
            { key: 'ALL', label: 'All', activeBg: '#0F172A', activeColor: '#FFFFFF' },
            { key: 'CASH_IN', label: 'Cash In', activeBg: '#16A34A', activeColor: '#FFFFFF' },
            { key: 'CASH_OUT', label: 'Cash Out', activeBg: '#DC2626', activeColor: '#FFFFFF' },
            { key: 'OPENING', label: 'Opening', activeBg: '#2563EB', activeColor: '#FFFFFF' },
            { key: 'CLOSING', label: 'Closing', activeBg: '#4F46E5', activeColor: '#FFFFFF' },
            { key: 'OTHER', label: 'Check / Other', activeBg: '#7C3AED', activeColor: '#FFFFFF' },
            { key: 'FAILED', label: 'Failed', activeBg: '#B91C1C', activeColor: '#FFFFFF' },
          ];

          const dateChips: { key: typeof auditDateFilter; label: string }[] = [
            { key: 'ALL', label: 'All Dates' },
            { key: 'TODAY', label: 'Today' },
            { key: 'YESTERDAY', label: 'Yesterday' },
            { key: 'LAST_7', label: 'Last 7 Days' },
          ];

          return (
            <View style={styles.modalOverlay}>
              <View style={[styles.modalCard, { maxWidth: 780, maxHeight: '88%' }]}>
                {/* Header */}
                <View style={styles.modalHeader}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <View style={{ width: 36, height: 36, borderRadius: 10, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' }}>
                      <Ionicons name="time-outline" size={19} color="#0F172A" />
                    </View>
                    <View>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <Text style={styles.modalTitle}>Activity Audit</Text>
                        <View style={{ backgroundColor: '#E2E8F0', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 }}>
                          <Text style={{ fontSize: 11, fontWeight: '800', color: '#334155' }}>
                            {filteredAudit.length}
                          </Text>
                        </View>
                      </View>
                      <Text style={styles.modalSub}>Grouped by date • Filter by action, date, or user</Text>
                    </View>
                  </View>

                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <TouchableOpacity
                      onPress={() => setShowAuditFilters((v) => !v)}
                      activeOpacity={0.8}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 5,
                        height: 34,
                        paddingHorizontal: 12,
                        borderRadius: 9,
                        borderWidth: 1,
                        borderColor: showAuditFilters || activeFilterCount > 0 ? '#0F172A' : '#CBD5E1',
                        backgroundColor: showAuditFilters ? '#0F172A' : '#FFFFFF',
                      }}
                    >
                      <Ionicons
                        name="filter-outline"
                        size={14}
                        color={showAuditFilters ? '#FFFFFF' : '#0F172A'}
                      />
                      <Text style={{ fontSize: 12, fontWeight: '700', color: showAuditFilters ? '#FFFFFF' : '#0F172A' }}>
                        Filter{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => setAuditVisible(false)}
                      style={styles.modalCloseBtn}
                      hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                    >
                      <Ionicons name="close" size={18} color="#475569" />
                    </TouchableOpacity>
                  </View>
                </View>

                {/* Collapsible Filter Panel */}
                {showAuditFilters && (
                  <View style={{ backgroundColor: '#F8FAFC', borderBottomWidth: 1, borderBottomColor: '#E2E8F0', paddingHorizontal: 18, paddingVertical: 12, gap: 10 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <View style={{ flex: 1, minWidth: 180, flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 9, height: 34, paddingHorizontal: 10 }}>
                        <Ionicons name="search-outline" size={14} color="#64748B" />
                        <TextInput
                          style={{ flex: 1, fontSize: 12.5, color: '#0F172A', height: '100%' }}
                          placeholder="Search user, action, remarks..."
                          placeholderTextColor="#94A3B8"
                          value={auditSearch}
                          onChangeText={setAuditSearch}
                        />
                        {auditSearch ? (
                          <TouchableOpacity onPress={() => setAuditSearch('')}>
                            <Ionicons name="close-circle" size={15} color="#94A3B8" />
                          </TouchableOpacity>
                        ) : null}
                      </View>

                      <View style={{ flexDirection: 'row', gap: 5, flexWrap: 'wrap' }}>
                        {dateChips.map((chip) => {
                          const active = auditDateFilter === chip.key;
                          return (
                            <TouchableOpacity
                              key={chip.key}
                              onPress={() => setAuditDateFilter(chip.key)}
                              style={{
                                height: 32,
                                paddingHorizontal: 10,
                                borderRadius: 8,
                                justifyContent: 'center',
                                backgroundColor: active ? '#FEF2F2' : '#FFFFFF',
                                borderWidth: 1,
                                borderColor: active ? '#DC2626' : '#CBD5E1',
                              }}
                            >
                              <Text style={{ fontSize: 11.5, fontWeight: '700', color: active ? '#DC2626' : '#475569' }}>
                                {chip.label}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>

                      {activeFilterCount > 0 && (
                        <TouchableOpacity
                          onPress={() => {
                            setAuditFilter('ALL');
                            setAuditDateFilter('ALL');
                            setAuditSearch('');
                          }}
                          style={{ height: 32, paddingHorizontal: 10, justifyContent: 'center' }}
                        >
                          <Text style={{ fontSize: 11.5, fontWeight: '700', color: '#DC2626' }}>Reset</Text>
                        </TouchableOpacity>
                      )}
                    </View>

                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                      {actionChips.map((chip) => {
                        const active = auditFilter === chip.key;
                        return (
                          <TouchableOpacity
                            key={chip.key}
                            onPress={() => setAuditFilter(chip.key)}
                            style={{
                              paddingHorizontal: 11,
                              paddingVertical: 5,
                              borderRadius: 999,
                              backgroundColor: active ? chip.activeBg : '#FFFFFF',
                              borderWidth: 1,
                              borderColor: active ? chip.activeBg : '#CBD5E1',
                            }}
                          >
                            <Text style={{ fontSize: 11.5, fontWeight: '700', color: active ? chip.activeColor : '#475569' }}>
                              {chip.label}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </ScrollView>
                  </View>
                )}

                {/* Date-grouped Audit List */}
                <ScrollView style={{ paddingHorizontal: 18, paddingVertical: 12 }} showsVerticalScrollIndicator>
                  {loadingAudit ? (
                    <View style={{ padding: 40, alignItems: 'center' }}>
                      <ActivityIndicator size="large" color="#DC2626" />
                    </View>
                  ) : groups.length === 0 ? (
                    <View style={{ padding: 40, alignItems: 'center', gap: 6 }}>
                      <Ionicons name="document-text-outline" size={30} color="#CBD5E1" />
                      <Text style={{ fontSize: 13.5, color: '#64748B', fontWeight: '700' }}>
                        No matching activity logs
                      </Text>
                      <Text style={{ fontSize: 12, color: '#94A3B8' }}>
                        Try clearing or changing your filters.
                      </Text>
                    </View>
                  ) : (
                    <View style={{ gap: 16, paddingBottom: 14 }}>
                      {groups.map((group) => (
                        <View key={group.key} style={{ gap: 8 }}>
                          {/* Date Section Header */}
                          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 4 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                              <Ionicons name="calendar-outline" size={13} color="#DC2626" />
                              <Text style={{ fontSize: 12, fontWeight: '800', color: '#0F172A', letterSpacing: 0.2 }}>
                                {group.label}
                              </Text>
                            </View>
                            <View style={{ backgroundColor: '#F1F5F9', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 }}>
                              <Text style={{ fontSize: 10.5, fontWeight: '700', color: '#64748B' }}>
                                {group.items.length} {group.items.length === 1 ? 'event' : 'events'}
                              </Text>
                            </View>
                          </View>

                          {/* Card Container for this date's events */}
                          <View style={{ borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, backgroundColor: '#FFFFFF', overflow: 'hidden' }}>
                            {group.items.map((log, idx) => {
                              const ok = String(log.status).toLowerCase() === 'success';
                              const vis = getAuditVisual(log.actionType, log.status);
                              const src = String(log.source || '').toLowerCase();
                              const srcColor = src.includes('pos') ? '#1D4ED8' : src.includes('backoffice') ? '#7E22CE' : '#B45309';
                              const srcBg = src.includes('pos') ? '#EFF6FF' : src.includes('backoffice') ? '#F3E8FF' : '#FFFBEB';
                              return (
                                <View
                                  key={log.logId}
                                  style={{
                                    flexDirection: 'row',
                                    alignItems: 'center',
                                    gap: 12,
                                    paddingHorizontal: 14,
                                    paddingVertical: 11,
                                    borderBottomWidth: idx === group.items.length - 1 ? 0 : 1,
                                    borderBottomColor: '#F1F5F9',
                                  }}
                                >
                                  <View style={{ width: 34, height: 34, borderRadius: 10, backgroundColor: vis.bg, alignItems: 'center', justifyContent: 'center' }}>
                                    <Ionicons name={vis.icon} size={18} color={vis.color} />
                                  </View>

                                  <View style={{ flex: 1 }}>
                                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                                      <Text style={{ fontSize: 13.5, fontWeight: '700', color: '#0F172A' }}>
                                        {log.actionType}
                                      </Text>
                                      <View style={{ backgroundColor: srcBg, paddingHorizontal: 7, paddingVertical: 1.5, borderRadius: 6 }}>
                                        <Text style={{ fontSize: 10, fontWeight: '800', color: srcColor }}>
                                          {log.source}
                                        </Text>
                                      </View>
                                    </View>
                                    <Text style={{ fontSize: 11.5, color: '#64748B', marginTop: 2 }}>
                                      {formatLogTimeOnly(log.createdAt)} • by {log.username}
                                    </Text>
                                    {log.remarks || log.errorMessage ? (
                                      <Text style={{ fontSize: 11.5, color: ok ? '#475569' : '#B91C1C', marginTop: 2 }} numberOfLines={2}>
                                        {log.remarks || log.errorMessage}
                                      </Text>
                                    ) : null}
                                  </View>

                                  <View style={{ alignItems: 'flex-end', gap: 3 }}>
                                    {log.amount != null ? (
                                      <Text style={{ fontSize: 13.5, fontWeight: '800', color: String(log.actionType || '').toLowerCase().includes('out') ? '#DC2626' : '#059669' }}>
                                        ${Number(log.amount).toFixed(2)}
                                      </Text>
                                    ) : null}
                                    <View style={[styles.badge, ok ? styles.badgeOk : styles.badgeFail]}>
                                      <Text style={[styles.badgeText, { color: ok ? '#15803D' : '#B91C1C' }]}>
                                        {log.status}
                                      </Text>
                                    </View>
                                  </View>
                                </View>
                              );
                            })}
                          </View>
                        </View>
                      ))}
                    </View>
                  )}
                </ScrollView>
              </View>
            </View>
          );
        })()}
      </Modal>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    width: '100%',
    backgroundColor: 'transparent',
  },
  content: {
    width: '100%',
    paddingHorizontal: 24,
    paddingTop: 18,
    paddingBottom: 40,
    gap: 18,
  },

  toolbar: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 12,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    paddingHorizontal: 18,
    paddingVertical: 14,
    shadowColor: '#0F172A',
    shadowOpacity: 0.03,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  toolbarLeft: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  toolbarIconBox: {
    width: 38,
    height: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  sectionTitle: { fontSize: 15.5, fontWeight: '800', color: '#0F172A' },
  sectionSub: { fontSize: 12, color: '#64748B', marginTop: 1 },

  toolbarRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  statusChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 34,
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
    height: 34,
    paddingHorizontal: 14,
    borderRadius: 9,
    backgroundColor: '#0F172A',
  },
  auditBtnText: { fontSize: 12.5, fontWeight: '700', color: '#FFFFFF' },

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
