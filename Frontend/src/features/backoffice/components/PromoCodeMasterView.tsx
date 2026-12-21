import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  TouchableOpacity,
  Modal,
  ActivityIndicator,
  Alert,
  Switch,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  fetchPromoCodes,
  createPromoCodeApi,
  updatePromoCodeApi,
  togglePromoCodeApi,
  PromoCodeRecord,
  PromoDiscountType,
} from '../../../services/promoCodeApi';

interface PromoCodeMasterViewProps {
  isNarrow?: boolean;
}

// Matching REDBAY Backoffice Dark Palette
const DARK = {
  bg: '#08080B',
  surface: '#111116',
  surfaceElevated: '#18181F',
  surfaceHover: '#1F1F28',
  border: '#24242E',
  borderLight: '#2F2F3C',
  text: '#F8FAFC',
  textSec: '#94A3B8',
  textMuted: '#64748B',
  primary: '#E11D48',
  primaryDark: '#BE123C',
  primarySoft: 'rgba(225, 29, 72, 0.14)',
  primaryBorder: 'rgba(225, 29, 72, 0.35)',
  green: '#22C55E',
  greenSoft: 'rgba(34, 197, 94, 0.14)',
  greenBorder: 'rgba(34, 197, 94, 0.35)',
  blue: '#3B82F6',
  blueSoft: 'rgba(59, 130, 246, 0.14)',
  blueBorder: 'rgba(59, 130, 246, 0.35)',
  amber: '#F59E0B',
  amberSoft: 'rgba(245, 158, 11, 0.14)',
  red: '#EF4444',
  redSoft: 'rgba(239, 68, 68, 0.14)',
  redBorder: 'rgba(239, 68, 68, 0.35)',
};

const formatDateShort = (val?: string | null) => {
  if (!val) return '';
  const d = new Date(val);
  if (isNaN(d.getTime())) return String(val).slice(0, 10);
  return d.toISOString().slice(0, 10);
};

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const DAY_LABELS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

const toIsoDate = (y: number, m: number, d: number) =>
  `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

interface CustomDatePickerProps {
  label: string;
  value: string;
  minDate?: string;
  onChange: (iso: string) => void;
}

const CustomDatePickerField: React.FC<CustomDatePickerProps> = ({
  label,
  value,
  minDate,
  onChange,
}) => {
  const [open, setOpen] = useState(false);
  const now = new Date();
  const initialDate = value ? new Date(`${value}T00:00:00`) : now;
  const [viewYear, setViewYear] = useState(
    !isNaN(initialDate.getTime()) ? initialDate.getFullYear() : now.getFullYear()
  );
  const [viewMonth, setViewMonth] = useState(
    !isNaN(initialDate.getTime()) ? initialDate.getMonth() : now.getMonth()
  );

  const openPicker = () => {
    const base = value ? new Date(`${value}T00:00:00`) : new Date();
    if (!isNaN(base.getTime())) {
      setViewYear(base.getFullYear());
      setViewMonth(base.getMonth());
    }
    setOpen(true);
  };

  const todayIso = toIsoDate(now.getFullYear(), now.getMonth(), now.getDate());
  const firstDayOfWeek = new Date(viewYear, viewMonth, 1).getDay();
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();

  const cells: Array<{ day: number | null; iso: string | null }> = [];
  for (let i = 0; i < firstDayOfWeek; i++) {
    cells.push({ day: null, iso: null });
  }
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push({ day: d, iso: toIsoDate(viewYear, viewMonth, d) });
  }
  while (cells.length % 7 !== 0) {
    cells.push({ day: null, iso: null });
  }

  const prevMonth = () => {
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const nextMonth = () => {
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  return (
    <View style={{ flex: 1 }}>
      <Text style={styles.label}>{label}</Text>
      <TouchableOpacity
        style={styles.dateFieldBtn}
        onPress={openPicker}
        activeOpacity={0.8}
      >
        <Text style={[styles.dateFieldText, !value && { color: DARK.textMuted }]}>
          {value ? value.split('-').reverse().join(' / ') : 'Select date'}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {value ? (
            <TouchableOpacity
              onPress={(e) => {
                (e as any)?.stopPropagation?.();
                onChange('');
              }}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Ionicons name="close-circle" size={16} color={DARK.textMuted} />
            </TouchableOpacity>
          ) : null}
          <Ionicons name="calendar-outline" size={16} color={value ? DARK.primary : DARK.textSec} />
        </View>
      </TouchableOpacity>

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <TouchableOpacity
          style={styles.calOverlay}
          activeOpacity={1}
          onPress={() => setOpen(false)}
        >
          <TouchableOpacity activeOpacity={1} style={styles.calCard}>
            {/* Header */}
            <View style={styles.calHeader}>
              <TouchableOpacity style={styles.calNavBtn} onPress={prevMonth}>
                <Ionicons name="chevron-back" size={18} color={DARK.text} />
              </TouchableOpacity>
              <Text style={styles.calMonthTitle}>
                {MONTH_NAMES[viewMonth]} {viewYear}
              </Text>
              <TouchableOpacity style={styles.calNavBtn} onPress={nextMonth}>
                <Ionicons name="chevron-forward" size={18} color={DARK.text} />
              </TouchableOpacity>
            </View>

            {/* Weekday labels */}
            <View style={styles.calWeekRow}>
              {DAY_LABELS.map((dl) => (
                <Text key={dl} style={styles.calWeekLabel}>
                  {dl}
                </Text>
              ))}
            </View>

            {/* Days grid */}
            <View style={styles.calGrid}>
              {cells.map((cell, idx) => {
                if (!cell.day || !cell.iso) {
                  return <View key={`e-${idx}`} style={styles.calCell} />;
                }
                const isSelected = cell.iso === value;
                const isToday = cell.iso === todayIso;
                const isDisabled = Boolean(minDate && cell.iso < minDate);
                return (
                  <TouchableOpacity
                    key={cell.iso}
                    disabled={isDisabled}
                    onPress={() => {
                      onChange(cell.iso!);
                      setOpen(false);
                    }}
                    style={[
                      styles.calCell,
                      isToday && !isSelected && styles.calCellToday,
                      isSelected && styles.calCellSelected,
                      isDisabled && { opacity: 0.25 },
                    ]}
                    activeOpacity={0.75}
                  >
                    <Text
                      style={[
                        styles.calCellText,
                        isToday && !isSelected && { color: DARK.primary, fontWeight: '800' },
                        isSelected && { color: '#FFFFFF', fontWeight: '800' },
                      ]}
                    >
                      {cell.day}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Footer */}
            <View style={styles.calFooter}>
              <TouchableOpacity
                style={styles.calFooterBtn}
                onPress={() => {
                  onChange('');
                  setOpen(false);
                }}
              >
                <Text style={styles.calFooterClearText}>Clear</Text>
              </TouchableOpacity>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TouchableOpacity
                  style={styles.calTodayBtn}
                  onPress={() => {
                    if (!minDate || todayIso >= minDate) {
                      onChange(todayIso);
                      setOpen(false);
                    }
                  }}
                >
                  <Text style={styles.calTodayBtnText}>Today</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.calCloseBtn} onPress={() => setOpen(false)}>
                  <Text style={styles.calCloseBtnText}>Close</Text>
                </TouchableOpacity>
              </View>
            </View>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>
    </View>
  );
};

export const PromoCodeMasterView: React.FC<PromoCodeMasterViewProps> = ({ isNarrow }) => {
  const [items, setItems] = useState<PromoCodeRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL');
  const [typeFilter, setTypeFilter] = useState<'ALL' | 'PERCENTAGE' | 'FIXED_AMOUNT'>('ALL');

  // Modal state
  const [modalVisible, setModalVisible] = useState(false);
  const [editingItem, setEditingItem] = useState<PromoCodeRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Form fields
  const [promoCode, setPromoCode] = useState('');
  const [description, setDescription] = useState('');
  const [discountType, setDiscountType] = useState<PromoDiscountType>('PERCENTAGE');
  const [discountValue, setDiscountValue] = useState('');
  const [enableMinimumOrderAmount, setEnableMinimumOrderAmount] = useState(false);
  const [minimumOrderAmount, setMinimumOrderAmount] = useState('');
  const [maximumDiscountAmount, setMaximumDiscountAmount] = useState('');
  const [startDate, setStartDate] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [usageLimit, setUsageLimit] = useState('');
  const [isActive, setIsActive] = useState(true);

  const loadData = useCallback(async (isRefresh = false) => {
    try {
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      const data = await fetchPromoCodes({
        search: search.trim() || undefined,
        status: statusFilter,
        discountType: typeFilter,
      });
      setItems(data);
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Failed to load promo codes');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [search, statusFilter, typeFilter]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const openCreateModal = () => {
    setEditingItem(null);
    setPromoCode('');
    setDescription('');
    setDiscountType('PERCENTAGE');
    setDiscountValue('');
    setEnableMinimumOrderAmount(false);
    setMinimumOrderAmount('');
    setMaximumDiscountAmount('');
    setStartDate('');
    setExpiryDate('');
    setUsageLimit('');
    setIsActive(true);
    setFormError(null);
    setModalVisible(true);
  };

  const openEditModal = (item: PromoCodeRecord) => {
    setEditingItem(item);
    setPromoCode(item.promoCode);
    setDescription(item.description || '');
    setDiscountType(item.discountType);
    setDiscountValue(String(item.discountValue));
    setEnableMinimumOrderAmount(Boolean(item.enableMinimumOrderAmount));
    setMinimumOrderAmount(item.minimumOrderAmount != null ? String(item.minimumOrderAmount) : '');
    setMaximumDiscountAmount(item.maximumDiscountAmount != null ? String(item.maximumDiscountAmount) : '');
    setStartDate(formatDateShort(item.startDate));
    setExpiryDate(formatDateShort(item.expiryDate));
    setUsageLimit(item.usageLimit != null ? String(item.usageLimit) : '');
    setIsActive(Boolean(item.isActive));
    setFormError(null);
    setModalVisible(true);
  };

  const handleSave = async () => {
    setFormError(null);
    const trimmedCode = promoCode.trim().toUpperCase();
    const numVal = parseFloat(discountValue);

    if (!trimmedCode || trimmedCode.length < 2) {
      setFormError('Promo code must be at least 2 characters.');
      return;
    }
    if (!Number.isFinite(numVal) || numVal <= 0) {
      setFormError('Discount value must be greater than 0.');
      return;
    }
    if (discountType === 'PERCENTAGE' && numVal > 100) {
      setFormError('Percentage discount cannot exceed 100%.');
      return;
    }
    const minAmt = enableMinimumOrderAmount ? parseFloat(minimumOrderAmount) : null;
    if (enableMinimumOrderAmount && (!Number.isFinite(minAmt as number) || (minAmt as number) <= 0)) {
      setFormError('Minimum order amount must be greater than $0.00 when enabled.');
      return;
    }
    const maxDisc = maximumDiscountAmount.trim() ? parseFloat(maximumDiscountAmount) : null;
    const limitNum = usageLimit.trim() ? parseInt(usageLimit, 10) : null;

    setSaving(true);
    try {
      const payload = {
        promoCode: trimmedCode,
        description: description.trim(),
        discountType,
        discountValue: numVal,
        enableMinimumOrderAmount,
        minimumOrderAmount: enableMinimumOrderAmount ? minAmt : null,
        maximumDiscountAmount: maxDisc && maxDisc > 0 ? maxDisc : null,
        startDate: startDate.trim() || null,
        expiryDate: expiryDate.trim() || null,
        usageLimit: limitNum && limitNum > 0 ? limitNum : null,
        isActive,
      };
      if (editingItem) {
        await updatePromoCodeApi(editingItem.promoCodeId, payload);
      } else {
        await createPromoCodeApi(payload);
      }
      setModalVisible(false);
      loadData(true);
    } catch (err: any) {
      setFormError(err?.message || 'Failed to save promo code.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (item: PromoCodeRecord) => {
    try {
      await togglePromoCodeApi(item.promoCodeId, !item.isActive);
      loadData(true);
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Failed to update status.');
    }
  };

  const activeCount = items.filter((i) => i.isActive).length;
  const totalUses = items.reduce((s, i) => s + Number(i.usedCount || 0), 0);

  return (
    <ScrollView
      style={styles.scrollRoot}
      contentContainerStyle={styles.contentWrap}
      showsVerticalScrollIndicator={false}
    >
      {/* Compact Action Bar (Title already shown in top navbar) */}
      <View style={[styles.headerCard, isNarrow && { flexDirection: 'column', alignItems: 'flex-start', gap: 12 }]}>
        <Text style={styles.subtitle}>
          Create and manage discount coupons across Kiosk, POS, and Payment Terminals.
        </Text>
        <View style={styles.headerActions}>
          <TouchableOpacity style={styles.refreshBtn} onPress={() => loadData(true)} activeOpacity={0.8}>
            <Ionicons name="refresh" size={16} color={DARK.text} />
            <Text style={styles.refreshBtnText}>Refresh</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.createBtn} onPress={openCreateModal} activeOpacity={0.85}>
            <Ionicons name="add-circle-outline" size={18} color="#FFFFFF" />
            <Text style={styles.createBtnText}>New Promo Code</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Summary KPI Cards */}
      <View style={styles.kpiRow}>
        <View style={styles.kpiCard}>
          <View style={[styles.kpiIconWrap, { backgroundColor: DARK.blueSoft }]}>
            <Ionicons name="pricetags-outline" size={18} color={DARK.blue} />
          </View>
          <Text style={styles.kpiLabel}>TOTAL CODES</Text>
          <Text style={styles.kpiValue}>{items.length}</Text>
        </View>
        <View style={styles.kpiCard}>
          <View style={[styles.kpiIconWrap, { backgroundColor: DARK.greenSoft }]}>
            <Ionicons name="checkmark-circle-outline" size={18} color={DARK.green} />
          </View>
          <Text style={styles.kpiLabel}>ACTIVE</Text>
          <Text style={[styles.kpiValue, { color: DARK.green }]}>{activeCount}</Text>
        </View>
        <View style={styles.kpiCard}>
          <View style={[styles.kpiIconWrap, { backgroundColor: 'rgba(148, 163, 184, 0.14)' }]}>
            <Ionicons name="pause-circle-outline" size={18} color={DARK.textSec} />
          </View>
          <Text style={styles.kpiLabel}>INACTIVE</Text>
          <Text style={[styles.kpiValue, { color: DARK.textSec }]}>{items.length - activeCount}</Text>
        </View>
        <View style={styles.kpiCard}>
          <View style={[styles.kpiIconWrap, { backgroundColor: DARK.primarySoft }]}>
            <Ionicons name="trending-up-outline" size={18} color={DARK.primary} />
          </View>
          <Text style={styles.kpiLabel}>TOTAL REDEMPTIONS</Text>
          <Text style={[styles.kpiValue, { color: DARK.primary }]}>{totalUses}</Text>
        </View>
      </View>

      {/* Search & Filters */}
      <View style={styles.filterBar}>
        <View style={styles.searchBox}>
          <Ionicons name="search" size={16} color={DARK.textMuted} />
          <TextInput
            style={styles.searchInput}
            placeholder="Search promo code or description..."
            placeholderTextColor={DARK.textMuted}
            value={search}
            onChangeText={setSearch}
          />
          {search ? (
            <TouchableOpacity onPress={() => setSearch('')}>
              <Ionicons name="close-circle" size={16} color={DARK.textSec} />
            </TouchableOpacity>
          ) : null}
        </View>

        <View style={styles.filterGroup}>
          {(['ALL', 'ACTIVE', 'INACTIVE'] as const).map((s) => (
            <TouchableOpacity
              key={s}
              style={[styles.filterPill, statusFilter === s && styles.filterPillActive]}
              onPress={() => setStatusFilter(s)}
              activeOpacity={0.8}
            >
              <Text style={[styles.filterPillText, statusFilter === s && styles.filterPillTextActive]}>
                {s === 'ALL' ? 'All Status' : s === 'ACTIVE' ? 'Active' : 'Inactive'}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        <View style={styles.filterGroup}>
          {(['ALL', 'PERCENTAGE', 'FIXED_AMOUNT'] as const).map((t) => (
            <TouchableOpacity
              key={t}
              style={[styles.filterPill, typeFilter === t && styles.filterPillActive]}
              onPress={() => setTypeFilter(t)}
              activeOpacity={0.8}
            >
              <Text style={[styles.filterPillText, typeFilter === t && styles.filterPillTextActive]}>
                {t === 'ALL' ? 'All Types' : t === 'PERCENTAGE' ? '%' : '$ Fixed'}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      {/* Table Card */}
      <View style={styles.tableCard}>
        {loading && !refreshing ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="large" color={DARK.primary} />
            <Text style={styles.loadingText}>Loading promo codes...</Text>
          </View>
        ) : items.length === 0 ? (
          <View style={styles.centerBox}>
            <Ionicons name="pricetag-outline" size={44} color={DARK.borderLight} />
            <Text style={styles.emptyTitle}>No promo codes found</Text>
            <Text style={styles.emptySub}>Click "New Promo Code" to create your first discount coupon.</Text>
          </View>
        ) : (
          <ScrollView horizontal showsHorizontalScrollIndicator contentContainerStyle={{ flexGrow: 1 }}>
            <View style={{ width: '100%', minWidth: 960 }}>
              {/* Header */}
              <View style={styles.tableHeader}>
                <Text style={[styles.th, styles.colCode]}>Promo Code</Text>
                <Text style={[styles.th, styles.colDesc]}>Description</Text>
                <Text style={[styles.th, styles.colType]}>Discount Type</Text>
                <Text style={[styles.th, styles.colValue]}>Discount Value</Text>
                <Text style={[styles.th, styles.colMin]}>Min Order</Text>
                <Text style={[styles.th, styles.colStatus]}>Status</Text>
                <Text style={[styles.th, styles.colValidity]}>Validity</Text>
                <Text style={[styles.th, styles.colUsage]}>Usage</Text>
                <Text style={[styles.th, styles.colActions, { textAlign: 'right' }]}>Actions</Text>
              </View>

              {/* Rows */}
              {items.map((item, idx) => {
                const validityText =
                  item.startDate || item.expiryDate
                    ? `${formatDateShort(item.startDate) || 'Now'} → ${formatDateShort(item.expiryDate) || 'No expiry'}`
                    : 'Always Valid';
                const usageText = item.usageLimit ? `${item.usedCount} / ${item.usageLimit}` : `${item.usedCount} / ∞`;
                const isLast = idx === items.length - 1;
                return (
                  <View
                    key={item.promoCodeId}
                    style={[styles.tableRow, isLast && { borderBottomWidth: 0 }]}
                  >
                    <View style={styles.colCode}>
                      <View style={styles.codeBadge}>
                        <Text style={styles.codeBadgeText}>{item.promoCode}</Text>
                      </View>
                    </View>
                    <Text style={[styles.td, styles.colDesc]} numberOfLines={2}>
                      {item.description || '-'}
                    </Text>
                    <Text style={[styles.tdSec, styles.colType]}>
                      {item.discountType === 'PERCENTAGE' ? 'Percentage' : 'Fixed Amount'}
                    </Text>
                    <View style={styles.colValue}>
                      <Text style={styles.valueText}>
                        {item.discountType === 'PERCENTAGE'
                          ? `${item.discountValue}%`
                          : `$${Number(item.discountValue).toFixed(2)}`}
                      </Text>
                      {item.maximumDiscountAmount != null ? (
                        <Text style={styles.capText}>cap ${Number(item.maximumDiscountAmount).toFixed(2)}</Text>
                      ) : null}
                    </View>
                    <Text style={[styles.tdSec, styles.colMin]}>
                      {item.enableMinimumOrderAmount && item.minimumOrderAmount != null
                        ? `$${Number(item.minimumOrderAmount).toFixed(2)}`
                        : 'None'}
                    </Text>
                    <View style={styles.colStatus}>
                      <View style={[styles.statusBadge, item.isActive ? styles.statusActive : styles.statusInactive]}>
                        <View style={[styles.statusDot, { backgroundColor: item.isActive ? DARK.green : DARK.textMuted }]} />
                        <Text style={[styles.statusText, item.isActive ? styles.statusTextActive : styles.statusTextInactive]}>
                          {item.isActive ? 'ACTIVE' : 'INACTIVE'}
                        </Text>
                      </View>
                    </View>
                    <Text style={[styles.tdSec, styles.colValidity, { fontSize: 12.5 }]}>{validityText}</Text>
                    <Text style={[styles.tdBold, styles.colUsage]}>{usageText}</Text>
                    <View style={[styles.actionsCell, styles.colActions]}>
                      <TouchableOpacity
                        style={styles.iconActionBtn}
                        onPress={() => openEditModal(item)}
                        activeOpacity={0.8}
                      >
                        <Ionicons name="create-outline" size={16} color={DARK.blue} />
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.toggleActionBtn, item.isActive ? styles.toggleDeactivate : styles.toggleActivate]}
                        onPress={() => handleToggleActive(item)}
                        activeOpacity={0.8}
                      >
                        <Text style={[styles.toggleActionText, { color: item.isActive ? DARK.red : DARK.green }]}>
                          {item.isActive ? 'Disable' : 'Enable'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              })}
            </View>
          </ScrollView>
        )}
      </View>

      {/* Create / Edit Modal */}
      <Modal visible={modalVisible} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={styles.modalIconBox}>
                  <Ionicons name="pricetag" size={16} color="#FFFFFF" />
                </View>
                <Text style={styles.modalTitle}>
                  {editingItem ? `Edit Promo Code: ${editingItem.promoCode}` : 'Create Promo Code'}
                </Text>
              </View>
              <TouchableOpacity
                style={styles.modalCloseBtn}
                onPress={() => setModalVisible(false)}
              >
                <Ionicons name="close" size={18} color={DARK.textSec} />
              </TouchableOpacity>
            </View>

            <ScrollView
              style={styles.modalScroll}
              contentContainerStyle={styles.modalBody}
              showsVerticalScrollIndicator={false}
            >
              {formError ? (
                <View style={styles.errorBox}>
                  <Ionicons name="alert-circle" size={16} color={DARK.red} />
                  <Text style={styles.errorBoxText}>{formError}</Text>
                </View>
              ) : null}

              <View style={styles.row2}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.label}>Promo Code *</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="Enter promo code"
                    placeholderTextColor={DARK.textMuted}
                    autoCapitalize="characters"
                    value={promoCode}
                    onChangeText={(t) => setPromoCode(t.toUpperCase())}
                  />
                </View>
                <View style={{ flex: 1.4 }}>
                  <Text style={styles.label}>Description</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="Enter description"
                    placeholderTextColor={DARK.textMuted}
                    value={description}
                    onChangeText={setDescription}
                  />
                </View>
              </View>

              <View style={styles.row2}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.label}>Discount Type *</Text>
                  <View style={styles.segmentRow}>
                    <TouchableOpacity
                      style={[styles.segmentBtn, discountType === 'PERCENTAGE' && styles.segmentBtnActive]}
                      onPress={() => setDiscountType('PERCENTAGE')}
                    >
                      <Text style={[styles.segmentText, discountType === 'PERCENTAGE' && styles.segmentTextActive]}>
                        Percentage (%)
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.segmentBtn, discountType === 'FIXED_AMOUNT' && styles.segmentBtnActive]}
                      onPress={() => setDiscountType('FIXED_AMOUNT')}
                    >
                      <Text style={[styles.segmentText, discountType === 'FIXED_AMOUNT' && styles.segmentTextActive]}>
                        Fixed ($)
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>

                <View style={{ flex: 1 }}>
                  <Text style={styles.label}>
                    Discount Value * {discountType === 'PERCENTAGE' ? '(%)' : '($)'}
                  </Text>
                  <TextInput
                    style={styles.input}
                    placeholder={discountType === 'PERCENTAGE' ? 'Enter percentage' : 'Enter amount'}
                    placeholderTextColor={DARK.textMuted}
                    keyboardType="decimal-pad"
                    value={discountValue}
                    onChangeText={setDiscountValue}
                  />
                </View>
              </View>

              {/* Minimum Order Amount Eligibility */}
              <View style={styles.minOrderCard}>
                <View style={styles.minOrderHeader}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.label, { marginBottom: 2 }]}>Enable Minimum Order Amount</Text>
                    <Text style={styles.helperText}>
                      Require orders to meet a minimum spend before this coupon applies.
                    </Text>
                  </View>
                  <Switch
                    value={enableMinimumOrderAmount}
                    onValueChange={setEnableMinimumOrderAmount}
                    trackColor={{ false: DARK.borderLight, true: DARK.primaryBorder }}
                    thumbColor={enableMinimumOrderAmount ? DARK.primary : DARK.textSec}
                  />
                </View>
                {enableMinimumOrderAmount ? (
                  <View style={{ marginTop: 12 }}>
                    <Text style={styles.label}>Minimum Order Amount ($) *</Text>
                    <TextInput
                      style={styles.input}
                      placeholder="Enter minimum amount"
                      placeholderTextColor={DARK.textMuted}
                      keyboardType="decimal-pad"
                      value={minimumOrderAmount}
                      onChangeText={setMinimumOrderAmount}
                    />
                  </View>
                ) : null}
              </View>

              <View style={styles.row2}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.label}>Maximum Discount Amount ($)</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="Optional cap"
                    placeholderTextColor={DARK.textMuted}
                    keyboardType="decimal-pad"
                    value={maximumDiscountAmount}
                    onChangeText={setMaximumDiscountAmount}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.label}>Usage Limit</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="Unlimited if blank"
                    placeholderTextColor={DARK.textMuted}
                    keyboardType="number-pad"
                    value={usageLimit}
                    onChangeText={setUsageLimit}
                  />
                </View>
              </View>

              <View style={styles.row2}>
                <CustomDatePickerField
                  label="Start Date"
                  value={startDate}
                  onChange={setStartDate}
                />
                <CustomDatePickerField
                  label="Expiry Date"
                  value={expiryDate}
                  minDate={startDate || undefined}
                  onChange={setExpiryDate}
                />
              </View>

              <View style={styles.switchRow}>
                <View>
                  <Text style={[styles.label, { marginBottom: 0 }]}>Active Status</Text>
                  <Text style={styles.helperText}>Inactive coupons cannot be applied at Kiosk or POS.</Text>
                </View>
                <Switch
                  value={isActive}
                  onValueChange={setIsActive}
                  trackColor={{ false: DARK.borderLight, true: DARK.greenBorder }}
                  thumbColor={isActive ? DARK.green : DARK.textSec}
                />
              </View>
            </ScrollView>

            <View style={styles.modalFooter}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => setModalVisible(false)} disabled={saving}>
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.saveBtn} onPress={handleSave} disabled={saving}>
                {saving ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.saveBtnText}>{editingItem ? 'Save Changes' : 'Create Promo Code'}</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  scrollRoot: { flex: 1, backgroundColor: DARK.bg },
  contentWrap: { padding: 20, gap: 16, paddingBottom: 40 },

  headerCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: DARK.surface,
    borderWidth: 1,
    borderColor: DARK.border,
    borderRadius: 14,
    paddingHorizontal: 20,
    paddingVertical: 16,
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 14, flex: 1 },
  headerIconBox: {
    width: 42,
    height: 42,
    borderRadius: 11,
    backgroundColor: DARK.primary,
    justifyContent: 'center',
    alignItems: 'center',
  },
  title: { fontSize: 20, fontWeight: '800', color: DARK.text, letterSpacing: 0.2 },
  subtitle: { fontSize: 13, color: DARK.textSec, marginTop: 2 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  refreshBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    height: 40,
    borderRadius: 10,
    backgroundColor: DARK.surfaceElevated,
    borderWidth: 1,
    borderColor: DARK.borderLight,
  },
  refreshBtnText: { fontSize: 13, fontWeight: '600', color: DARK.text },
  createBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    height: 40,
    borderRadius: 10,
    backgroundColor: DARK.primary,
  },
  createBtnText: { fontSize: 13, fontWeight: '700', color: '#FFFFFF' },

  kpiRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 14 },
  kpiCard: {
    flex: 1,
    minWidth: 170,
    backgroundColor: DARK.surface,
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: DARK.border,
    gap: 6,
  },
  kpiIconWrap: {
    width: 34,
    height: 34,
    borderRadius: 9,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 4,
  },
  kpiLabel: { fontSize: 11, fontWeight: '700', color: DARK.textMuted, letterSpacing: 0.6 },
  kpiValue: { fontSize: 26, fontWeight: '800', color: DARK.text },

  filterBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    alignItems: 'center',
    backgroundColor: DARK.surface,
    borderWidth: 1,
    borderColor: DARK.border,
    borderRadius: 14,
    padding: 12,
  },
  searchBox: {
    flex: 1,
    minWidth: 240,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: DARK.surfaceElevated,
    borderWidth: 1,
    borderColor: DARK.borderLight,
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 40,
  },
  searchInput: { flex: 1, fontSize: 13, color: DARK.text },
  filterGroup: { flexDirection: 'row', gap: 6 },
  filterPill: {
    paddingHorizontal: 13,
    height: 36,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 8,
    backgroundColor: DARK.surfaceElevated,
    borderWidth: 1,
    borderColor: DARK.borderLight,
  },
  filterPillActive: { backgroundColor: DARK.primarySoft, borderColor: DARK.primary },
  filterPillText: { fontSize: 12, fontWeight: '600', color: DARK.textSec },
  filterPillTextActive: { color: '#FDA4AF', fontWeight: '700' },

  tableCard: {
    backgroundColor: DARK.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: DARK.border,
    overflow: 'hidden',
  },
  centerBox: { padding: 56, alignItems: 'center', justifyContent: 'center', gap: 8 },
  loadingText: { fontSize: 13, color: DARK.textSec },
  emptyTitle: { fontSize: 16, fontWeight: '700', color: DARK.text },
  emptySub: { fontSize: 13, color: DARK.textMuted },

  tableHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: DARK.surfaceElevated,
    borderBottomWidth: 1,
    borderBottomColor: DARK.border,
    paddingHorizontal: 20,
    paddingVertical: 13,
  },
  th: { fontSize: 11, fontWeight: '700', color: DARK.textMuted, textTransform: 'uppercase', letterSpacing: 0.5 },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: DARK.border,
    paddingHorizontal: 20,
    paddingVertical: 14,
  },

  // Balanced flex column widths spanning 100% evenly
  colCode: { flex: 1.15, paddingRight: 10 },
  colDesc: { flex: 1.9, paddingRight: 10 },
  colType: { flex: 1.1, paddingRight: 10 },
  colValue: { flex: 1.05, paddingRight: 10 },
  colMin: { flex: 0.9, paddingRight: 10 },
  colStatus: { flex: 0.95, paddingRight: 10 },
  colValidity: { flex: 1.35, paddingRight: 10 },
  colUsage: { flex: 0.85, paddingRight: 10 },
  colActions: { flex: 1.25 },

  td: { fontSize: 13, color: DARK.text, fontWeight: '500' },
  tdSec: { fontSize: 13, color: DARK.textSec },
  tdBold: { fontSize: 13, fontWeight: '700', color: DARK.text },
  valueText: { fontSize: 14, fontWeight: '800', color: '#FB7185' },
  capText: { fontSize: 11, color: DARK.textMuted, marginTop: 2 },
  codeBadge: {
    alignSelf: 'flex-start',
    backgroundColor: DARK.primarySoft,
    borderWidth: 1,
    borderColor: DARK.primaryBorder,
    borderRadius: 7,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  codeBadgeText: { fontSize: 12, fontWeight: '800', color: '#FDA4AF', letterSpacing: 0.6 },
  statusBadge: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderWidth: 1,
  },
  statusDot: { width: 6, height: 6, borderRadius: 3 },
  statusActive: { backgroundColor: DARK.greenSoft, borderColor: DARK.greenBorder },
  statusInactive: { backgroundColor: 'rgba(100,116,139,0.14)', borderColor: DARK.borderLight },
  statusText: { fontSize: 10.5, fontWeight: '800', letterSpacing: 0.4 },
  statusTextActive: { color: DARK.green },
  statusTextInactive: { color: DARK.textSec },

  actionsCell: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 8 },
  iconActionBtn: {
    width: 34,
    height: 32,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 8,
    backgroundColor: DARK.blueSoft,
    borderWidth: 1,
    borderColor: DARK.blueBorder,
  },
  toggleActionBtn: {
    paddingHorizontal: 12,
    height: 32,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 8,
    borderWidth: 1,
  },
  toggleDeactivate: { backgroundColor: DARK.redSoft, borderColor: DARK.redBorder },
  toggleActivate: { backgroundColor: DARK.greenSoft, borderColor: DARK.greenBorder },
  toggleActionText: { fontSize: 12, fontWeight: '700' },

  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.76)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    maxWidth: 660,
    maxHeight: '90%',
    backgroundColor: DARK.surface,
    borderWidth: 1,
    borderColor: DARK.borderLight,
    borderRadius: 16,
    overflow: 'hidden',
    display: 'flex',
    flexDirection: 'column',
  },
  modalScroll: {
    flexShrink: 1,
    ...(Platform.OS === 'web'
      ? {
          scrollbarWidth: 'thin' as any,
          scrollbarColor: '#2F2F3C #111116' as any,
        }
      : {}),
  },
  modalBody: {
    padding: 18,
    gap: 12,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 13,
    backgroundColor: DARK.surfaceElevated,
    borderBottomWidth: 1,
    borderBottomColor: DARK.border,
  },
  modalIconBox: {
    width: 30,
    height: 30,
    borderRadius: 8,
    backgroundColor: DARK.primary,
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalTitle: { fontSize: 16, fontWeight: '800', color: DARK.text },
  modalCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: DARK.surface,
    borderWidth: 1,
    borderColor: DARK.border,
    justifyContent: 'center',
    alignItems: 'center',
  },
  label: { fontSize: 11.5, fontWeight: '700', color: DARK.textSec, marginBottom: 5 },
  helperText: { fontSize: 11, color: DARK.textMuted },
  input: {
    height: 38,
    borderWidth: 1,
    borderColor: DARK.borderLight,
    borderRadius: 9,
    paddingHorizontal: 12,
    fontSize: 13.5,
    color: DARK.text,
    backgroundColor: DARK.surfaceElevated,
  },
  row2: { flexDirection: 'row', gap: 12 },
  segmentRow: { flexDirection: 'row', gap: 6 },
  segmentBtn: {
    flex: 1,
    height: 38,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: DARK.borderLight,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: DARK.surfaceElevated,
  },
  segmentBtnActive: { backgroundColor: DARK.primary, borderColor: DARK.primary },
  segmentText: { fontSize: 12, fontWeight: '700', color: DARK.textSec },
  segmentTextActive: { color: '#FFFFFF' },
  minOrderCard: {
    backgroundColor: DARK.surfaceElevated,
    borderWidth: 1,
    borderColor: DARK.borderLight,
    borderRadius: 11,
    padding: 12,
  },
  minOrderHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: DARK.border,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: DARK.redSoft,
    borderWidth: 1,
    borderColor: DARK.redBorder,
    borderRadius: 10,
    padding: 10,
  },
  errorBoxText: { flex: 1, fontSize: 12.5, fontWeight: '600', color: '#FCA5A5' },
  modalFooter: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: DARK.border,
    backgroundColor: DARK.surfaceElevated,
  },
  cancelBtn: {
    paddingHorizontal: 18,
    height: 40,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: DARK.borderLight,
    backgroundColor: DARK.surface,
  },
  cancelBtnText: { fontSize: 13, fontWeight: '700', color: DARK.textSec },
  saveBtn: {
    paddingHorizontal: 22,
    height: 40,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 10,
    backgroundColor: DARK.primary,
    minWidth: 150,
  },
  saveBtnText: { fontSize: 13, fontWeight: '700', color: '#FFFFFF' },

  // Custom Dark Calendar Picker Styles
  dateFieldBtn: {
    height: 38,
    borderWidth: 1,
    borderColor: DARK.borderLight,
    borderRadius: 9,
    paddingHorizontal: 12,
    backgroundColor: DARK.surfaceElevated,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  dateFieldText: { fontSize: 13.5, fontWeight: '600', color: DARK.text },
  calOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  calCard: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: '#13131A',
    borderWidth: 1,
    borderColor: DARK.borderLight,
    borderRadius: 16,
    padding: 16,
    gap: 12,
  },
  calHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  calNavBtn: {
    width: 34,
    height: 34,
    borderRadius: 9,
    backgroundColor: DARK.surfaceElevated,
    borderWidth: 1,
    borderColor: DARK.borderLight,
    justifyContent: 'center',
    alignItems: 'center',
  },
  calMonthTitle: { fontSize: 15, fontWeight: '800', color: DARK.text, letterSpacing: 0.2 },
  calWeekRow: { flexDirection: 'row', justifyContent: 'space-between' },
  calWeekLabel: {
    width: '14.28%',
    textAlign: 'center',
    fontSize: 11,
    fontWeight: '700',
    color: DARK.textMuted,
    textTransform: 'uppercase',
  },
  calGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  calCell: {
    width: '14.28%',
    height: 38,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 9,
  },
  calCellToday: {
    borderWidth: 1,
    borderColor: DARK.primaryBorder,
    backgroundColor: DARK.primarySoft,
  },
  calCellSelected: {
    backgroundColor: DARK.primary,
  },
  calCellText: { fontSize: 13, fontWeight: '600', color: DARK.text },
  calFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: DARK.border,
  },
  calFooterBtn: { paddingHorizontal: 10, paddingVertical: 6 },
  calFooterClearText: { fontSize: 12.5, fontWeight: '700', color: DARK.textSec },
  calTodayBtn: {
    paddingHorizontal: 12,
    height: 32,
    borderRadius: 8,
    backgroundColor: DARK.primarySoft,
    borderWidth: 1,
    borderColor: DARK.primaryBorder,
    justifyContent: 'center',
    alignItems: 'center',
  },
  calTodayBtnText: { fontSize: 12, fontWeight: '700', color: '#FDA4AF' },
  calCloseBtn: {
    paddingHorizontal: 12,
    height: 32,
    borderRadius: 8,
    backgroundColor: DARK.surfaceElevated,
    borderWidth: 1,
    borderColor: DARK.borderLight,
    justifyContent: 'center',
    alignItems: 'center',
  },
  calCloseBtnText: { fontSize: 12, fontWeight: '700', color: DARK.text },
});
