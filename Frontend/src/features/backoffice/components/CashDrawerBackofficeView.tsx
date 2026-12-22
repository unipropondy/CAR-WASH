import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Switch,
  TextInput,
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  fetchCashDrawerConfig,
  updateCashDrawerConfig,
  fetchCashDrawerLogs,
  CashDrawerConfig,
  CashDrawerActivityLog,
} from '../../../services/cashDrawerApi';

const DARK = {
  bg: '#08080B',
  surface: '#111116',
  surfaceElevated: '#17171E',
  rowAlt: 'rgba(255,255,255,0.02)',
  border: '#23232C',
  borderLight: '#2E2E3A',
  text: '#F8FAFC',
  textSec: '#94A3B8',
  textMuted: '#64748B',
  primary: '#E11D48',
  primarySoft: 'rgba(225, 29, 72, 0.14)',
  primaryBorder: 'rgba(225, 29, 72, 0.35)',
  green: '#22C55E',
  greenSoft: 'rgba(34, 197, 94, 0.12)',
  greenBorder: 'rgba(34, 197, 94, 0.32)',
  red: '#EF4444',
  redSoft: 'rgba(239, 68, 68, 0.12)',
  redBorder: 'rgba(239, 68, 68, 0.32)',
};

const ACTION_TYPES = [
  'ALL',
  'Cash In',
  'Cash Out',
  'Opening Float',
  'Opening Amount',
  'Closing Amount',
  'Drawer Check',
  'Other',
  'Manual Drawer Opening',
  'Cash Drawer Enabled',
  'Cash Drawer Disabled',
  'Drawer Opening Failed',
];

function formatLocalDate(raw?: string | null) {
  if (!raw) return '-';
  const s = String(raw).trim().replace('Z', '').replace(' ', 'T');
  const d = new Date(s);
  if (isNaN(d.getTime())) return String(raw);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${d.getFullYear()}`;
}

function formatLocalTime(raw?: string | null) {
  if (!raw) return '-';
  const s = String(raw).trim().replace('Z', '').replace(' ', 'T');
  const d = new Date(s);
  if (isNaN(d.getTime())) return '-';
  let h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, '0');
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${String(h).padStart(2, '0')}:${m} ${ampm}`;
}

export const CashDrawerBackofficeView: React.FC = () => {
  const [config, setConfig] = useState<CashDrawerConfig | null>(null);
  const [isEnabledDraft, setIsEnabledDraft] = useState(false);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [savingConfig, setSavingConfig] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ text: string; isError: boolean } | null>(null);

  // Activity Logs state
  const [logs, setLogs] = useState<CashDrawerActivityLog[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(true);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [userFilter, setUserFilter] = useState('');
  const [actionFilter, setActionFilter] = useState('ALL');
  const [actionPickerOpen, setActionPickerOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalLogs, setTotalLogs] = useState(0);

  const loadConfig = useCallback(async () => {
    try {
      setLoadingConfig(true);
      const data = await fetchCashDrawerConfig();
      setConfig(data);
      setIsEnabledDraft(Boolean(data.isEnabled));
    } catch (err: any) {
      setStatusMsg({ text: err?.message || 'Failed to load configuration.', isError: true });
    } finally {
      setLoadingConfig(false);
    }
  }, []);

  const loadLogs = useCallback(
    async (targetPage = page) => {
      try {
        setLoadingLogs(true);
        const res = await fetchCashDrawerLogs({
          fromDate: fromDate.trim() || undefined,
          toDate: toDate.trim() || undefined,
          user: userFilter.trim() || undefined,
          actionType: actionFilter,
          page: targetPage,
          limit: 15,
        });
        setLogs(res.data || []);
        setPage(res.pagination.page);
        setTotalPages(res.pagination.totalPages);
        setTotalLogs(res.pagination.total);
      } catch (err: any) {
        console.warn('[CashDrawer Logs Error]', err?.message);
      } finally {
        setLoadingLogs(false);
      }
    },
    [fromDate, toDate, userFilter, actionFilter, page]
  );

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  useEffect(() => {
    loadLogs(1);
  }, [fromDate, toDate, userFilter, actionFilter]);

  const handleSaveConfig = async () => {
    setSavingConfig(true);
    setStatusMsg(null);
    try {
      const updated = await updateCashDrawerConfig(isEnabledDraft, config?.outletName || 'REDBAY CAR WASH');
      setConfig(updated);
      setIsEnabledDraft(Boolean(updated.isEnabled));
      setStatusMsg({
        text: `Saved — Cash Drawer is now ${updated.isEnabled ? 'ON' : 'OFF'}.`,
        isError: false,
      });
      loadLogs(1);
    } catch (err: any) {
      setStatusMsg({ text: err?.message || 'Failed to save configuration.', isError: true });
      Alert.alert('Error', err?.message || 'Failed to save Cash Drawer configuration.');
    } finally {
      setSavingConfig(false);
    }
  };

  const hasFilters = Boolean(userFilter.trim() || fromDate.trim() || toDate.trim() || actionFilter !== 'ALL');
  const clearFilters = () => {
    setUserFilter('');
    setFromDate('');
    setToDate('');
    setActionFilter('ALL');
  };

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      {/* SECTION 1: CONFIGURATION */}
      <View style={styles.card}>
        <View style={styles.cardTopRow}>
          <View style={styles.titleGroup}>
            <View style={styles.iconBox}>
              <Ionicons name="cash-outline" size={18} color={DARK.primary} />
            </View>
            <View>
              <Text style={styles.cardTitle}>Cash Drawer Settings</Text>
              <Text style={styles.cardSub}>Control POS & Settlement cash drawer access</Text>
            </View>
          </View>

          <View style={[styles.statusBadge, config?.isEnabled ? styles.statusOn : styles.statusOff]}>
            <View style={[styles.statusDot, { backgroundColor: config?.isEnabled ? DARK.green : DARK.textMuted }]} />
            <Text style={[styles.statusText, { color: config?.isEnabled ? DARK.green : DARK.textSec }]}>
              {config?.isEnabled ? 'ON' : 'OFF'}
            </Text>
          </View>
        </View>

        {loadingConfig ? (
          <View style={{ padding: 20, alignItems: 'center' }}>
            <ActivityIndicator size="small" color={DARK.primary} />
          </View>
        ) : (
          <>
            <View style={styles.toggleRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.toggleTitle}>Enable Cash Drawer</Text>
                <Text style={styles.toggleSub}>
                  {isEnabledDraft
                    ? 'Visible in POS menu and enabled during Settlement cash actions.'
                    : 'Hidden from POS menu. No drawer open commands will be sent.'}
                </Text>
              </View>
              <Switch
                value={isEnabledDraft}
                onValueChange={setIsEnabledDraft}
                trackColor={{ false: DARK.borderLight, true: DARK.greenBorder }}
                thumbColor={isEnabledDraft ? DARK.green : DARK.textSec}
              />
            </View>

            <View style={styles.divider} />

            <View style={styles.configFooter}>
              <View style={styles.updatedMeta}>
                <Ionicons name="time-outline" size={14} color={DARK.textMuted} />
                <Text style={styles.updatedText}>
                  Last updated:{' '}
                  <Text style={styles.updatedStrong}>
                    {config?.updatedAt
                      ? `${formatLocalDate(config.updatedAt)} ${formatLocalTime(config.updatedAt)}`
                      : '-'}
                  </Text>
                  {'  •  '}
                  By: <Text style={styles.updatedStrong}>{config?.updatedBy || 'SYSTEM'}</Text>
                </Text>
              </View>

              <TouchableOpacity
                style={[styles.saveBtn, savingConfig && { opacity: 0.7 }]}
                onPress={handleSaveConfig}
                disabled={savingConfig}
                activeOpacity={0.85}
              >
                {savingConfig ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <>
                    <Ionicons name="checkmark-circle-outline" size={16} color="#FFFFFF" />
                    <Text style={styles.saveBtnText}>Save</Text>
                  </>
                )}
              </TouchableOpacity>
            </View>

            {statusMsg ? (
              <View style={[styles.toast, statusMsg.isError ? styles.toastErr : styles.toastOk]}>
                <Ionicons
                  name={statusMsg.isError ? 'alert-circle' : 'checkmark-circle'}
                  size={15}
                  color={statusMsg.isError ? DARK.red : DARK.green}
                />
                <Text style={{ fontSize: 12.5, fontWeight: '600', color: statusMsg.isError ? '#FCA5A5' : '#86EFAC' }}>
                  {statusMsg.text}
                </Text>
              </View>
            ) : null}
          </>
        )}
      </View>

      {/* SECTION 2: ACTIVITY LOGS */}
      <View style={styles.card}>
        <View style={styles.cardTopRow}>
          <View style={styles.titleGroup}>
            <View style={[styles.iconBox, { backgroundColor: 'rgba(148,163,184,0.1)' }]}>
              <Ionicons name="list-outline" size={18} color={DARK.text} />
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Text style={styles.cardTitle}>Activity Logs</Text>
              <View style={styles.countPill}>
                <Text style={styles.countPillText}>{totalLogs}</Text>
              </View>
            </View>
          </View>

          <TouchableOpacity style={styles.iconBtn} onPress={() => loadLogs(page)} activeOpacity={0.8}>
            <Ionicons name="refresh" size={15} color={DARK.text} />
            <Text style={styles.iconBtnText}>Refresh</Text>
          </TouchableOpacity>
        </View>

        {/* Compact Single-Row Filter Bar */}
        <View style={styles.filterRow}>
          <View style={[styles.searchBox, { flex: 1.4, minWidth: 180 }]}>
            <Ionicons name="search-outline" size={15} color={DARK.textMuted} />
            <TextInput
              style={styles.searchInput}
              placeholder="Search user..."
              placeholderTextColor={DARK.textMuted}
              value={userFilter}
              onChangeText={setUserFilter}
            />
          </View>

          <TouchableOpacity
            style={styles.selectBtn}
            onPress={() => setActionPickerOpen(true)}
            activeOpacity={0.8}
          >
            <Text style={styles.selectBtnText} numberOfLines={1}>
              {actionFilter === 'ALL' ? 'All Actions' : actionFilter}
            </Text>
            <Ionicons name="chevron-down" size={14} color={DARK.textSec} />
          </TouchableOpacity>

          <TextInput
            style={styles.dateInput}
            placeholder="From (YYYY-MM-DD)"
            placeholderTextColor={DARK.textMuted}
            value={fromDate}
            onChangeText={setFromDate}
          />
          <TextInput
            style={styles.dateInput}
            placeholder="To (YYYY-MM-DD)"
            placeholderTextColor={DARK.textMuted}
            value={toDate}
            onChangeText={setToDate}
          />

          {hasFilters ? (
            <TouchableOpacity style={styles.clearBtn} onPress={clearFilters} activeOpacity={0.8}>
              <Ionicons name="close" size={14} color={DARK.textSec} />
              <Text style={styles.clearBtnText}>Clear</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        {/* Table */}
        {loadingLogs ? (
          <View style={{ padding: 40, alignItems: 'center' }}>
            <ActivityIndicator size="small" color={DARK.primary} />
          </View>
        ) : logs.length === 0 ? (
          <View style={styles.emptyBox}>
            <Ionicons name="document-text-outline" size={30} color={DARK.textMuted} />
            <Text style={styles.emptyTitle}>No activity logs yet</Text>
            <Text style={styles.emptySub}>Drawer openings and settings changes will appear here.</Text>
          </View>
        ) : (
          <View style={{ width: '100%' }}>
            <View style={styles.tableHead}>
              <Text style={[styles.th, { width: 32 }]}>#</Text>
              <Text style={[styles.th, { flex: 0.95, paddingRight: 8 }]}>Date</Text>
              <Text style={[styles.th, { flex: 0.8, paddingRight: 8 }]}>Time</Text>
              <Text style={[styles.th, { flex: 0.75, paddingRight: 8 }]}>User</Text>
              <Text style={[styles.th, { flex: 1.45, paddingRight: 8 }]}>Action</Text>
              <Text style={[styles.th, { flex: 1.25, paddingRight: 8 }]}>Reason</Text>
              <Text style={[styles.th, { flex: 0.8, paddingRight: 10, textAlign: 'right' }]}>Amount</Text>
              <Text style={[styles.th, { flex: 1.5, paddingRight: 10 }]}>Remarks</Text>
              <Text style={[styles.th, { flex: 0.85, paddingRight: 8, textAlign: 'center' }]}>Source</Text>
              <Text style={[styles.th, { width: 78, textAlign: 'right' }]}>Status</Text>
            </View>

            {logs.map((row, idx) => {
              const serial = (page - 1) * 15 + idx + 1;
              const isSuccess = String(row.status).toLowerCase() === 'success';
              const act = String(row.actionType || '').toLowerCase();
              const dotColor = act.includes('cash in')
                ? '#22C55E'
                : act.includes('cash out') || act.includes('fail')
                ? '#EF4444'
                : act.includes('opening')
                ? '#3B82F6'
                : act.includes('closing')
                ? '#818CF8'
                : act.includes('check')
                ? '#A855F7'
                : '#94A3B8';
              const src = String(row.source || '').toLowerCase();
              const srcColor = src.includes('pos')
                ? '#60A5FA'
                : src.includes('backoffice')
                ? '#C084FC'
                : '#FBBF24';
              const srcBg = src.includes('pos')
                ? 'rgba(59,130,246,0.12)'
                : src.includes('backoffice')
                ? 'rgba(168,85,247,0.12)'
                : 'rgba(245,158,11,0.12)';
              return (
                <View
                  key={row.logId}
                  style={[styles.tableRow, idx % 2 === 1 && { backgroundColor: DARK.rowAlt }]}
                >
                  <Text style={[styles.tdMuted, { width: 32 }]}>{serial}</Text>
                  <Text style={[styles.td, { flex: 0.95, paddingRight: 8 }]} numberOfLines={1}>{formatLocalDate(row.createdAt)}</Text>
                  <Text style={[styles.tdMuted, { flex: 0.8, paddingRight: 8 }]} numberOfLines={1}>{formatLocalTime(row.createdAt)}</Text>
                  <Text style={[styles.tdBold, { flex: 0.75, paddingRight: 8 }]} numberOfLines={1}>{row.username}</Text>
                  <View style={{ flex: 1.45, paddingRight: 8, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: dotColor, flexShrink: 0 }} />
                    <Text style={[styles.tdBold, { flex: 1 }]} numberOfLines={1}>{row.actionType}</Text>
                  </View>
                  <Text style={[styles.tdMuted, { flex: 1.25, paddingRight: 8 }]} numberOfLines={1}>{row.actionReason}</Text>
                  <Text
                    style={[
                      styles.tdBold,
                      {
                        flex: 0.8,
                        paddingRight: 10,
                        textAlign: 'right',
                        color: row.amount != null ? '#34D399' : DARK.textMuted,
                      },
                    ]}
                    numberOfLines={1}
                  >
                    {row.amount != null ? `$${Number(row.amount).toFixed(2)}` : '—'}
                  </Text>
                  <Text style={[styles.tdMuted, { flex: 1.5, paddingRight: 10 }]} numberOfLines={1}>
                    {row.remarks || row.errorMessage || '—'}
                  </Text>
                  <View style={{ flex: 0.85, paddingRight: 8, alignItems: 'center' }}>
                    <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, backgroundColor: srcBg }}>
                      <Text style={{ fontSize: 10.5, fontWeight: '700', color: srcColor }} numberOfLines={1}>
                        {row.source}
                      </Text>
                    </View>
                  </View>
                  <View style={{ width: 78, alignItems: 'flex-end' }}>
                    <View style={[styles.badge, isSuccess ? styles.badgeOk : styles.badgeFail]}>
                      <Text style={[styles.badgeText, { color: isSuccess ? DARK.green : DARK.red }]}>
                        {row.status}
                      </Text>
                    </View>
                  </View>
                </View>
              );
            })}
          </View>
        )}

        {/* Pagination */}
        <View style={styles.pagination}>
          <Text style={styles.pageInfo}>
            Page {page} of {totalPages}
          </Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TouchableOpacity
              style={[styles.pageBtn, page <= 1 && { opacity: 0.4 }]}
              disabled={page <= 1}
              onPress={() => loadLogs(page - 1)}
            >
              <Text style={styles.pageBtnText}>Prev</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.pageBtn, page >= totalPages && { opacity: 0.4 }]}
              disabled={page >= totalPages}
              onPress={() => loadLogs(page + 1)}
            >
              <Text style={styles.pageBtnText}>Next</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>

      {/* Action Type Picker Modal */}
      <Modal
        visible={actionPickerOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setActionPickerOpen(false)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setActionPickerOpen(false)}>
          <View style={styles.modalSheet}>
            <Text style={styles.modalTitle}>Filter by Action</Text>
            <ScrollView style={{ maxHeight: 340 }}>
              {ACTION_TYPES.map((type) => {
                const selected = actionFilter === type;
                return (
                  <TouchableOpacity
                    key={type}
                    style={[styles.modalOption, selected && styles.modalOptionActive]}
                    onPress={() => {
                      setActionFilter(type);
                      setActionPickerOpen(false);
                    }}
                  >
                    <Text style={[styles.modalOptionText, selected && { color: DARK.text, fontWeight: '700' }]}>
                      {type === 'ALL' ? 'All Actions' : type}
                    </Text>
                    {selected ? <Ionicons name="checkmark" size={16} color={DARK.primary} /> : null}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        </Pressable>
      </Modal>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: DARK.bg },
  content: { padding: 20, gap: 16, paddingBottom: 40, maxWidth: 1280, width: '100%', alignSelf: 'center' },

  card: {
    backgroundColor: DARK.surface,
    borderWidth: 1,
    borderColor: DARK.border,
    borderRadius: 12,
    padding: 20,
    gap: 16,
  },
  cardTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    flexWrap: 'wrap',
  },
  titleGroup: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  iconBox: {
    width: 36,
    height: 36,
    borderRadius: 9,
    backgroundColor: DARK.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitle: { fontSize: 16, fontWeight: '700', color: DARK.text },
  cardSub: { fontSize: 12.5, color: DARK.textSec, marginTop: 1 },

  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  statusOn: { backgroundColor: DARK.greenSoft, borderColor: DARK.greenBorder },
  statusOff: { backgroundColor: 'rgba(148,163,184,0.1)', borderColor: DARK.borderLight },
  statusDot: { width: 7, height: 7, borderRadius: 3.5 },
  statusText: { fontSize: 11.5, fontWeight: '800', letterSpacing: 0.4 },

  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 16,
    backgroundColor: DARK.surfaceElevated,
    borderWidth: 1,
    borderColor: DARK.border,
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  toggleTitle: { fontSize: 14, fontWeight: '600', color: DARK.text },
  toggleSub: { fontSize: 12.5, color: DARK.textSec, marginTop: 2 },

  divider: { height: 1, backgroundColor: DARK.border },
  configFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 12,
  },
  updatedMeta: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  updatedText: { fontSize: 12.5, color: DARK.textMuted },
  updatedStrong: { color: DARK.textSec, fontWeight: '600' },

  saveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: DARK.primary,
    height: 38,
    paddingHorizontal: 20,
    borderRadius: 8,
  },
  saveBtnText: { fontSize: 13, fontWeight: '700', color: '#FFFFFF' },

  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
  },
  toastOk: { backgroundColor: DARK.greenSoft, borderColor: DARK.greenBorder },
  toastErr: { backgroundColor: DARK.redSoft, borderColor: DARK.redBorder },

  countPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: DARK.surfaceElevated,
    borderWidth: 1,
    borderColor: DARK.borderLight,
  },
  countPillText: { fontSize: 11.5, fontWeight: '700', color: DARK.textSec },

  iconBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 34,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: DARK.surfaceElevated,
    borderWidth: 1,
    borderColor: DARK.borderLight,
  },
  iconBtnText: { fontSize: 12.5, fontWeight: '600', color: DARK.text },

  filterRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 38,
    backgroundColor: DARK.surfaceElevated,
    borderWidth: 1,
    borderColor: DARK.borderLight,
    borderRadius: 8,
    paddingHorizontal: 11,
  },
  searchInput: { flex: 1, fontSize: 12.5, color: DARK.text, height: '100%' },
  selectBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    height: 38,
    minWidth: 165,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: DARK.surfaceElevated,
    borderWidth: 1,
    borderColor: DARK.borderLight,
  },
  selectBtnText: { fontSize: 12.5, color: DARK.text, fontWeight: '500' },
  dateInput: {
    height: 38,
    width: 145,
    backgroundColor: DARK.surfaceElevated,
    borderWidth: 1,
    borderColor: DARK.borderLight,
    borderRadius: 8,
    paddingHorizontal: 11,
    fontSize: 12.5,
    color: DARK.text,
  },
  clearBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 38,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: DARK.borderLight,
  },
  clearBtnText: { fontSize: 12, fontWeight: '600', color: DARK.textSec },

  emptyBox: {
    paddingVertical: 38,
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: DARK.borderLight,
    borderRadius: 10,
  },
  emptyTitle: { fontSize: 13.5, fontWeight: '600', color: DARK.textSec },
  emptySub: { fontSize: 12, color: DARK.textMuted },

  tableHead: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: DARK.surfaceElevated,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: DARK.border,
  },
  th: { fontSize: 10.5, fontWeight: '700', color: DARK.textMuted, textTransform: 'uppercase', letterSpacing: 0.5 },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: DARK.border,
  },
  td: { fontSize: 12.5, color: DARK.text },
  tdBold: { fontSize: 12.5, fontWeight: '600', color: DARK.text },
  tdMuted: { fontSize: 12, color: DARK.textSec },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, borderWidth: 1 },
  badgeOk: { backgroundColor: DARK.greenSoft, borderColor: DARK.greenBorder },
  badgeFail: { backgroundColor: DARK.redSoft, borderColor: DARK.redBorder },
  badgeText: { fontSize: 10.5, fontWeight: '700' },

  pagination: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 4,
  },
  pageInfo: { fontSize: 12, color: DARK.textMuted },
  pageBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 7,
    backgroundColor: DARK.surfaceElevated,
    borderWidth: 1,
    borderColor: DARK.borderLight,
  },
  pageBtnText: { fontSize: 12, fontWeight: '600', color: DARK.text },

  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalSheet: {
    width: '100%',
    maxWidth: 320,
    backgroundColor: DARK.surface,
    borderWidth: 1,
    borderColor: DARK.borderLight,
    borderRadius: 12,
    padding: 14,
    gap: 8,
  },
  modalTitle: { fontSize: 14, fontWeight: '700', color: DARK.text, paddingHorizontal: 6, paddingBottom: 4 },
  modalOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderRadius: 8,
  },
  modalOptionActive: { backgroundColor: DARK.primarySoft },
  modalOptionText: { fontSize: 13, color: DARK.textSec },
});
