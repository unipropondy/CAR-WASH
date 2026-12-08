import React, { useEffect, useState, useMemo } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  StyleSheet,
  Alert,
} from 'react-native';
import { apiFetch } from '../../../services/apiConfig';
import {
  fetchGroupPermissions,
  saveGroupPermissions,
} from '../../../services/permissionService';
import {
  GroupScreenPermissionRow,
  PermissionAction,
} from '../../../types/permission.types';

interface UserGroupOption {
  userGroupId: string;
  userGroupCode: string;
  userGroupName: string;
  isActive: boolean;
}

const ACTIONS: { key: PermissionAction; label: string }[] = [
  { key: 'canView', label: 'View' },
  { key: 'canAdd', label: 'Add' },
  { key: 'canEdit', label: 'Edit' },
  { key: 'canDelete', label: 'Delete' },
  { key: 'canPrint', label: 'Print' },
  { key: 'canApprove', label: 'Approve' },
];

export const PermissionManagementView: React.FC = () => {
  const [groups, setGroups] = useState<UserGroupOption[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState<string>('');
  const [rows, setRows] = useState<GroupScreenPermissionRow[]>([]);
  const [loadingGroups, setLoadingGroups] = useState(true);
  const [loadingPerms, setLoadingPerms] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    loadGroups();
  }, []);

  useEffect(() => {
    if (selectedGroupId) {
      loadPermissions(selectedGroupId);
    }
  }, [selectedGroupId]);

  const loadGroups = async () => {
    setLoadingGroups(true);
    try {
      const res = await apiFetch('/api/users/groups');
      const json = await res.json();
      if (!res.ok || !json.success) {
        setStatusMessage({
          type: 'error',
          text: json?.message || `Failed to load user groups (HTTP ${res.status})`,
        });
        return;
      }
      if (Array.isArray(json.data)) {
        const activeGroups = json.data.filter((g: UserGroupOption) => g.isActive);
        setGroups(activeGroups);
        if (activeGroups.length > 0 && !selectedGroupId) {
          setSelectedGroupId(activeGroups[0].userGroupId);
        } else if (activeGroups.length === 0) {
          setStatusMessage({ type: 'error', text: 'No active User Groups found in UserGroupMaster.' });
        }
      }
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err?.message || 'Failed to load user groups' });
    } finally {
      setLoadingGroups(false);
    }
  };

  const loadPermissions = async (groupId: string) => {
    setLoadingPerms(true);
    setStatusMessage(null);
    try {
      const data = await fetchGroupPermissions(groupId);
      setRows(data);
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err?.message || 'Failed to load permissions' });
    } finally {
      setLoadingPerms(false);
    }
  };

  const hierarchicalRows = useMemo(() => {
    const parents = rows.filter((r) => !r.parentScreenId);
    const childrenByParent = new Map<string, GroupScreenPermissionRow[]>();
    for (const r of rows) {
      if (r.parentScreenId) {
        const list = childrenByParent.get(r.parentScreenId) || [];
        list.push(r);
        childrenByParent.set(r.parentScreenId, list);
      }
    }
    const ordered: Array<GroupScreenPermissionRow & { isParent: boolean }> = [];
    for (const p of parents) {
      ordered.push({ ...p, isParent: true });
      const children = childrenByParent.get(p.screenId) || [];
      for (const c of children) {
        ordered.push({ ...c, isParent: false });
      }
    }
    // Include any orphan screens
    for (const r of rows) {
      if (r.parentScreenId && !parents.some((p) => p.screenId === r.parentScreenId)) {
        ordered.push({ ...r, isParent: false });
      }
    }
    return ordered;
  }, [rows]);

  const togglePermission = (screenId: string, action: PermissionAction) => {
    setRows((prev) => {
      const target = prev.find((r) => r.screenId === screenId);
      if (!target) return prev;
      const nextVal = !target[action];

      return prev.map((row) => {
        if (row.screenId === screenId) {
          if (action === 'canView' && !nextVal) {
            return {
              ...row,
              canView: false,
              canAdd: false,
              canEdit: false,
              canDelete: false,
              canPrint: false,
              canApprove: false,
            };
          }
          if (action !== 'canView' && nextVal) {
            return { ...row, [action]: true, canView: true };
          }
          return { ...row, [action]: nextVal };
        }
        // If parent View is unchecked, uncheck all child permissions
        if (action === 'canView' && !nextVal && row.parentScreenId === screenId) {
          return {
            ...row,
            canView: false,
            canAdd: false,
            canEdit: false,
            canDelete: false,
            canPrint: false,
            canApprove: false,
          };
        }
        return row;
      });
    });
  };

  const toggleAllForAllScreens = (value: boolean) => {
    setRows((prev) =>
      prev.map((row) => ({
        ...row,
        canView: value,
        canAdd: value,
        canEdit: value,
        canDelete: value,
        canPrint: value,
        canApprove: value,
      }))
    );
  };

  const handleSave = async () => {
    if (!selectedGroupId) return;
    setSaving(true);
    setStatusMessage(null);
    try {
      await saveGroupPermissions(
        selectedGroupId,
        rows.map((r) => ({
          screenId: r.screenId,
          canView: r.canView,
          canAdd: r.canAdd,
          canEdit: r.canEdit,
          canDelete: r.canDelete,
          canPrint: r.canPrint,
          canApprove: r.canApprove,
        }))
      );
      setStatusMessage({ type: 'success', text: 'Permissions saved successfully.' });
    } catch (err: any) {
      const msg = err?.message || 'Failed to save permissions';
      setStatusMessage({ type: 'error', text: msg });
      Alert.alert('Error', msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <View>
          <Text style={styles.title}>Role & Screen Permissions</Text>
          <Text style={styles.subtitle}>
            Configure module, screen, and action-level access for each User Group.
          </Text>
        </View>
        <View style={styles.headerActions}>
          <TouchableOpacity
            style={styles.secondaryBtn}
            onPress={() => toggleAllForAllScreens(true)}
            disabled={loadingPerms || saving}
          >
            <Text style={styles.secondaryBtnText}>Select All</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.secondaryBtn}
            onPress={() => toggleAllForAllScreens(false)}
            disabled={loadingPerms || saving}
          >
            <Text style={styles.secondaryBtnText}>Deselect All</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.primaryBtn, saving && styles.disabledBtn]}
            onPress={handleSave}
            disabled={loadingPerms || saving || !selectedGroupId}
          >
            <Text style={styles.primaryBtnText}>
              {saving ? 'Saving...' : 'Save Permissions'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* User Group Selector */}
      <View style={styles.groupBar}>
        <Text style={styles.groupLabel}>User Group:</Text>
        {loadingGroups ? (
          <ActivityIndicator size="small" color="#2563EB" />
        ) : (
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={styles.groupChips}>
              {groups.map((g) => {
                const active = g.userGroupId === selectedGroupId;
                return (
                  <TouchableOpacity
                    key={g.userGroupId}
                    style={[styles.groupChip, active && styles.groupChipActive]}
                    onPress={() => setSelectedGroupId(g.userGroupId)}
                  >
                    <Text style={[styles.groupChipText, active && styles.groupChipTextActive]}>
                      {g.userGroupName} ({g.userGroupCode})
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </ScrollView>
        )}
      </View>

      {statusMessage && (
        <View
          style={[
            styles.banner,
            statusMessage.type === 'success' ? styles.bannerSuccess : styles.bannerError,
          ]}
        >
          <Text style={styles.bannerText}>{statusMessage.text}</Text>
        </View>
      )}

      {/* Matrix Table */}
      {loadingPerms ? (
        <View style={styles.centered}>
          <ActivityIndicator size="large" color="#2563EB" />
          <Text style={styles.loadingText}>Loading screen permissions...</Text>
        </View>
      ) : (
        <ScrollView style={styles.tableWrapper}>
          <View style={styles.tableHeader}>
            <Text style={[styles.colScreen, styles.headerCell, styles.headerScreenCell]}>
              Screen / Module
            </Text>
            {ACTIONS.map((a) => (
              <Text key={a.key} style={[styles.colAction, styles.headerCell]}>
                {a.label}
              </Text>
            ))}
          </View>

          {hierarchicalRows.map((row) => (
            <View
              key={row.screenId}
              style={[styles.tableRow, row.isParent && styles.parentRow]}
            >
              <View style={styles.colScreen}>
                <View style={row.isParent ? undefined : styles.childIndent}>
                  <Text style={[styles.screenName, row.isParent && styles.parentScreenName]}>
                    {row.isParent ? `▸ ${row.screenName}` : row.screenName}
                  </Text>
                  <Text style={styles.screenCode}>{row.screenCode}</Text>
                </View>
              </View>

              {ACTIONS.map((a) => {
                const checked = Boolean(row[a.key]);
                return (
                  <TouchableOpacity
                    key={a.key}
                    style={styles.colAction}
                    onPress={() => togglePermission(row.screenId, a.key)}
                  >
                    <View style={[styles.checkbox, checked && styles.checkboxChecked]}>
                      {checked && <Text style={styles.checkmark}>✓</Text>}
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>
          ))}
        </ScrollView>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, padding: 20, backgroundColor: '#0B0F19' },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
    flexWrap: 'wrap',
    gap: 12,
  },
  title: { fontSize: 20, fontWeight: '700', color: '#F8FAFC' },
  subtitle: { fontSize: 13, color: '#94A3B8', marginTop: 2 },
  headerActions: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  primaryBtn: {
    backgroundColor: '#DC2626',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
  },
  primaryBtnText: { color: '#FFFFFF', fontWeight: '600', fontSize: 13 },
  secondaryBtn: {
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#334155',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 8,
  },
  secondaryBtnText: { color: '#E2E8F0', fontWeight: '600', fontSize: 13 },
  disabledBtn: { opacity: 0.6 },
  groupBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#111827',
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#1F2937',
    marginBottom: 12,
    gap: 12,
  },
  groupLabel: { fontSize: 13, fontWeight: '700', color: '#CBD5E1' },
  groupChips: { flexDirection: 'row', gap: 8 },
  groupChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#334155',
  },
  groupChipActive: { backgroundColor: '#7F1D1D', borderColor: '#EF4444' },
  groupChipText: { fontSize: 12, fontWeight: '600', color: '#94A3B8' },
  groupChipTextActive: { color: '#FFFFFF' },
  banner: { padding: 10, borderRadius: 8, marginBottom: 12 },
  bannerSuccess: { backgroundColor: '#064E3B', borderWidth: 1, borderColor: '#10B981' },
  bannerError: { backgroundColor: '#7F1D1D', borderWidth: 1, borderColor: '#EF4444' },
  bannerText: { fontSize: 13, fontWeight: '600', color: '#F8FAFC' },
  centered: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 40 },
  loadingText: { marginTop: 10, color: '#94A3B8', fontSize: 13 },
  tableWrapper: {
    flex: 1,
    backgroundColor: '#111827',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#1F2937',
  },
  tableHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#1E293B',
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#334155',
  },
  headerCell: { fontSize: 12, fontWeight: '700', color: '#E2E8F0', textAlign: 'center' },
  headerScreenCell: { textAlign: 'left' },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#1F2937',
  },
  parentRow: { backgroundColor: '#162032' },
  colScreen: { flex: 2.5 },
  childIndent: { paddingLeft: 18 },
  colAction: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  screenName: { fontSize: 13, fontWeight: '500', color: '#E2E8F0' },
  parentScreenName: { fontWeight: '700', color: '#FFFFFF' },
  screenCode: { fontSize: 11, color: '#64748B', marginTop: 2 },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: '#475569',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0F172A',
  },
  checkboxChecked: { backgroundColor: '#DC2626', borderColor: '#EF4444' },
  checkmark: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
});
