import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  TouchableOpacity,
  Pressable,
  ScrollView,
  ActivityIndicator,
  Platform,
  Image,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { ScreenNameBadge } from '../../../components/common/ScreenNameBadge';
import {
  CompanySettings,
  fetchCompanySettings,
  getKioskHeaderImageUrl,
  uploadKioskHeaderImage,
  removeKioskHeaderImage,
  updateKioskTheme,
  getCachedCompanySettings,
  subscribeCompanySettings,
} from '../../../services/companySettingsApi';
import { KIOSK_THEME_PRESETS, getKioskTheme, buildCustomKioskTheme, isValidHexColor } from '../../../theme/kioskThemes';

const C = {
  bg:         '#080808',
  surface:    '#111111',
  surfaceAlt: '#151515',
  card:       'rgba(21,21,21,0.85)',
  cardBorder: 'rgba(255,26,26,0.18)',
  accent:     '#FF1A1A',
  accentDark: '#8B0000',
  accentGlow: 'rgba(255,26,26,0.35)',
  white:      '#FFFFFF',
  textSec:    '#BDBDBD',
  textMuted:  'rgba(255,255,255,0.4)',
  divider:    'rgba(255,255,255,0.08)',
  green:      '#10B981',
  yellow:     '#F59E0B',
  red:        '#EF4444',
  blue:       '#3B82F6',
};

export interface KioskSettingsViewProps {
  onShowAlert?: (title: string, message: string, type?: 'info' | 'error' | 'success' | 'warning') => void;
  onConfirm?: (title: string, message: string, onYes: () => void) => void;
}

export const KioskSettingsView: React.FC<KioskSettingsViewProps> = ({
  onShowAlert,
  onConfirm,
}) => {
  const { width } = useWindowDimensions();
  const isWide = width >= 768;

  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [settings, setSettings] = useState<CompanySettings | null>(() => getCachedCompanySettings());

  // Saved image on the server
  const [savedImageUrl, setSavedImageUrl] = useState<string | null>(null);

  // Active preview image (either saved image, newly picked file dataUrl, or null if removed)
  const [previewUri, setPreviewUri] = useState<string | null>(null);

  // Pending file or base64 to upload when Save is clicked
  const [pendingFile, setPendingFile] = useState<File | string | null>(null);
  const [pendingFileName, setPendingFileName] = useState<string>('kiosk_header.png');

  // Track if user explicitly chose to remove the image
  const [isPendingRemoval, setIsPendingRemoval] = useState<boolean>(false);

  // Kiosk Color Theme
  const [selectedThemeId, setSelectedThemeId] = useState<string>(
    () => getCachedCompanySettings()?.KioskTheme || 'REDBAY_RED'
  );
  const [customPrimary, setCustomPrimary] = useState<string>(() => {
    const t = getCachedCompanySettings()?.KioskTheme;
    return t?.startsWith('CUSTOM:') ? getKioskTheme(t).primary : '#0EA5E9';
  });
  const [customGradEnd, setCustomGradEnd] = useState<string>(() => {
    const t = getCachedCompanySettings()?.KioskTheme;
    return t?.startsWith('CUSTOM:') ? getKioskTheme(t).gradEnd : '#38BDF8';
  });
  const [customDarkMid, setCustomDarkMid] = useState<string>(() => {
    const t = getCachedCompanySettings()?.KioskTheme;
    return t?.startsWith('CUSTOM:') ? getKioskTheme(t).darkMid : '#0F172A';
  });
  const [savingTheme, setSavingTheme] = useState<boolean>(false);

  // Status message / toast
  const [statusMessage, setStatusMessage] = useState<{ text: string; type: 'success' | 'error' | 'info' } | null>(null);

  const showAlert = (title: string, msg: string, type: 'info' | 'error' | 'success' | 'warning' = 'info') => {
    if (onShowAlert) {
      onShowAlert(title, msg, type);
    } else {
      setStatusMessage({ text: `${title}: ${msg}`, type: type === 'warning' ? 'error' : type });
    }
  };

  // Load existing settings from backend
  const loadSettings = useCallback(async () => {
    try {
      setLoading(true);
      const data = await fetchCompanySettings();
      setSettings(data);
      if (data?.KioskTheme) {
        setSelectedThemeId(data.KioskTheme);
        if (data.KioskTheme.startsWith('CUSTOM:')) {
          const parsed = getKioskTheme(data.KioskTheme);
          setCustomPrimary(parsed.primary);
          setCustomGradEnd(parsed.gradEnd);
          setCustomDarkMid(parsed.darkMid);
        }
      }
      const url = getKioskHeaderImageUrl(data);
      setSavedImageUrl(url);
      setPreviewUri(url);
      setPendingFile(null);
      setIsPendingRemoval(false);
    } catch (err: any) {
      console.error('[KioskSettingsView] Failed to load settings:', err);
      showAlert('Error', err.message || 'Failed to load Kiosk Settings.', 'error');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSettings();
    const unsub = subscribeCompanySettings((newSettings) => {
      if (newSettings && !pendingFile && !isPendingRemoval) {
        setSettings(newSettings);
        const url = getKioskHeaderImageUrl(newSettings);
        setSavedImageUrl(url);
        setPreviewUri(url);
      }
    });
    return unsub;
  }, [loadSettings]);

  // Handle Pick Image (supports Web <input type="file"> and Expo ImagePicker)
  const handlePickImage = async () => {
    setStatusMessage(null);

    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/png,image/jpeg,image/jpg';
      input.onchange = async (e: any) => {
        const file = e.target.files?.[0];
        if (!file) return;

        const validTypes = ['image/png', 'image/jpeg', 'image/jpg'];
        const ext = file.name ? file.name.substring(file.name.lastIndexOf('.')).toLowerCase() : '';
        const validExts = ['.png', '.jpg', '.jpeg'];

        if (!validTypes.includes(file.type.toLowerCase()) && !validExts.includes(ext)) {
          showAlert('Invalid Format', 'Please select a PNG, JPG, or JPEG image.', 'error');
          return;
        }

        if (file.size > 15 * 1024 * 1024) {
          showAlert('File Too Large', 'Image size exceeds 15MB limit. Please choose a smaller image.', 'error');
          return;
        }

        setPendingFile(file);
        setPendingFileName(file.name || 'kiosk_header.png');
        setIsPendingRemoval(false);

        // Immediate local preview
        const reader = new FileReader();
        reader.onload = (loadEvt: any) => {
          const dataUrl = loadEvt.target?.result as string;
          setPreviewUri(dataUrl);
        };
        reader.readAsDataURL(file);
      };
      input.click();
    } else {
      // Native Expo ImagePicker
      try {
        const result = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ImagePicker.MediaTypeOptions.Images,
          allowsEditing: false,
          quality: 0.9,
          base64: true,
        });

        if (!result.canceled && result.assets && result.assets.length > 0) {
          const asset = result.assets[0];
          const ext = asset.uri ? asset.uri.substring(asset.uri.lastIndexOf('.')).toLowerCase() : '';
          const validExts = ['.png', '.jpg', '.jpeg'];

          if (ext && !validExts.includes(ext)) {
            showAlert('Invalid Format', 'Please select a PNG, JPG, or JPEG image.', 'error');
            return;
          }

          if (asset.base64) {
            const mime = asset.type === 'image' && asset.uri.endsWith('.jpg') ? 'image/jpeg' : 'image/png';
            const dataUrl = `data:${mime};base64,${asset.base64}`;
            setPreviewUri(dataUrl);
            setPendingFile(dataUrl);
            setPendingFileName('kiosk_header.png');
            setIsPendingRemoval(false);
          } else {
            setPreviewUri(asset.uri);
            setPendingFile(asset.uri);
            setPendingFileName('kiosk_header.png');
            setIsPendingRemoval(false);
          }
        }
      } catch (pickerErr: any) {
        console.warn('Image picker error:', pickerErr);
        showAlert('Picker Error', pickerErr.message || 'Failed to open image picker.', 'error');
      }
    }
  };

  // Handle Remove Image with Confirmation
  const handleRemoveImage = () => {
    const doRemove = () => {
      setPreviewUri(null);
      setPendingFile(null);
      setIsPendingRemoval(true);
      setStatusMessage({ text: 'Image marked for removal. Click "Save Changes" to apply.', type: 'info' });
    };

    if (onConfirm) {
      onConfirm(
        'Remove Kiosk Header Image',
        'Are you sure you want to remove the Kiosk Header Image? The kiosk will revert to the default header.',
        doRemove
      );
    } else {
      doRemove();
    }
  };

  // Handle Discard
  const handleDiscard = () => {
    setPreviewUri(savedImageUrl);
    setPendingFile(null);
    setIsPendingRemoval(false);
    setStatusMessage({ text: 'Changes discarded.', type: 'info' });
  };

  // Handle Save
  const handleSave = async () => {
    setStatusMessage(null);
    setSaving(true);

    try {
      if (isPendingRemoval) {
        // User requested removing image
        await removeKioskHeaderImage();
        setSavedImageUrl(null);
        setPreviewUri(null);
        setPendingFile(null);
        setIsPendingRemoval(false);
        showAlert('Success', 'Kiosk Header Image removed successfully.', 'success');
      } else if (pendingFile) {
        // Upload new / replaced image
        const res = await uploadKioskHeaderImage(pendingFile, pendingFileName);
        const updatedSettings = await fetchCompanySettings();
        setSettings(updatedSettings);
        const newUrl = getKioskHeaderImageUrl(updatedSettings);
        setSavedImageUrl(newUrl);
        setPreviewUri(newUrl);
        setPendingFile(null);
        setIsPendingRemoval(false);
        showAlert('Success', 'Kiosk Header Image saved and updated successfully!', 'success');
      } else {
        showAlert('No Changes', 'No changes to save.', 'info');
      }
    } catch (err: any) {
      console.error('[KioskSettingsView] Save error:', err);
      showAlert('Save Failed', err.message || 'Failed to save Kiosk Header Image.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const hasUnsavedChanges = Boolean(pendingFile || isPendingRemoval);

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.contentContainer}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
    >
      {/* Status banner */}
      {statusMessage && (
        <View
          style={[
            styles.statusBanner,
            statusMessage.type === 'success' && styles.statusBannerSuccess,
            statusMessage.type === 'error' && styles.statusBannerError,
            statusMessage.type === 'info' && styles.statusBannerInfo,
          ]}
        >
          <Ionicons
            name={
              statusMessage.type === 'success'
                ? 'checkmark-circle-outline'
                : statusMessage.type === 'error'
                ? 'alert-circle-outline'
                : 'information-circle-outline'
            }
            size={18}
            color={
              statusMessage.type === 'success'
                ? C.green
                : statusMessage.type === 'error'
                ? C.red
                : C.blue
            }
          />
          <Text style={styles.statusBannerText}>{statusMessage.text}</Text>
          <TouchableOpacity onPress={() => setStatusMessage(null)} hitSlop={8}>
            <Ionicons name="close" size={16} color={C.textSec} />
          </TouchableOpacity>
        </View>
      )}

      {loading ? (
        <View style={styles.loadingBox}>
          <ActivityIndicator size="large" color={C.accent} />
          <Text style={styles.loadingText}>Loading Kiosk Configuration...</Text>
        </View>
      ) : (
        <View style={styles.fullScreenLayout}>
          {/* Full-Width Kiosk Header Image Card */}
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={styles.cardHeaderIconBox}>
                  <Ionicons name="image-outline" size={18} color={C.accent} />
                </View>
                <Text style={styles.cardTitle}>Kiosk Header Image</Text>
              </View>
              {previewUri ? (
                <View style={styles.activeBadge}>
                  <Ionicons name="checkmark-circle" size={13} color={C.green} />
                  <Text style={styles.activeBadgeText}>
                    {hasUnsavedChanges ? 'New Image Ready to Save' : 'Configured'}
                  </Text>
                </View>
              ) : (
                <View style={styles.inactiveBadge}>
                  <Text style={styles.inactiveBadgeText}>Default Header Active</Text>
                </View>
              )}
            </View>

            {/* Upload Dropzone / Image Preview Area */}
            {previewUri ? (
              <View style={styles.previewContainer}>
                <View style={[styles.imageCanvas, isWide && { height: 260 }]}>
                  <Image
                    source={{ uri: previewUri }}
                    style={styles.previewImage}
                    resizeMode="contain"
                  />
                </View>
              </View>
            ) : (
              <TouchableOpacity
                style={[styles.dropzone, isWide && { paddingVertical: 54 }]}
                onPress={handlePickImage}
                activeOpacity={0.85}
                disabled={saving}
              >
                <View style={styles.dropzoneIconBox}>
                  <Ionicons name="cloud-upload-outline" size={36} color={C.accent} />
                </View>
                <Text style={styles.dropzoneTitle}>Click to upload Kiosk Header Image</Text>
                <Text style={styles.dropzoneSubtitle}>
                  Supports PNG, JPG, or JPEG • Maximum file size 15MB
                </Text>
                <View style={styles.dropzoneBtn}>
                  <Ionicons name="folder-open-outline" size={15} color={C.white} />
                  <Text style={styles.dropzoneBtnText}>Browse Files</Text>
                </View>
              </TouchableOpacity>
            )}

            {/* Unified Footer Actions */}
            <View style={styles.cardFooter}>
              <View style={{ flex: 1, minWidth: 160 }}>
                {hasUnsavedChanges && (
                  <Text style={styles.footerHint}>
                    * Changes are staged locally. Click "Save Changes" to publish to Kiosk.
                  </Text>
                )}
              </View>

              <View style={styles.footerActionsGroup}>
                {previewUri && (
                  <>
                    <TouchableOpacity
                      style={styles.btnSecondary}
                      onPress={handlePickImage}
                      activeOpacity={0.8}
                      disabled={saving}
                    >
                      <Ionicons name="sync-outline" size={16} color={C.white} />
                      <Text style={styles.btnSecondaryText}>Replace Image</Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={styles.btnDanger}
                      onPress={handleRemoveImage}
                      activeOpacity={0.8}
                      disabled={saving}
                    >
                      <Ionicons name="trash-outline" size={16} color={C.red} />
                      <Text style={styles.btnDangerText}>Remove Image</Text>
                    </TouchableOpacity>
                  </>
                )}

                {hasUnsavedChanges && (
                  <TouchableOpacity
                    style={styles.btnDiscard}
                    onPress={handleDiscard}
                    disabled={saving}
                    activeOpacity={0.8}
                  >
                    <Ionicons name="arrow-undo-outline" size={15} color={C.textSec} />
                    <Text style={styles.btnDiscardText}>Discard</Text>
                  </TouchableOpacity>
                )}

                <TouchableOpacity
                  style={[styles.btnSave, (!hasUnsavedChanges || saving) && styles.btnSaveDisabled]}
                  onPress={handleSave}
                  disabled={!hasUnsavedChanges || saving}
                  activeOpacity={0.85}
                >
                  {saving ? (
                    <ActivityIndicator size="small" color={C.white} />
                  ) : (
                    <Ionicons name="checkmark-sharp" size={17} color={C.white} />
                  )}
                  <Text style={styles.btnSaveText}>{saving ? 'Saving...' : 'Save Changes'}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>

          {/* Kiosk Color Theme Selector Card */}
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={[styles.cardHeaderIconBox, { backgroundColor: `${getKioskTheme(selectedThemeId).primary}22` }]}>
                  <Ionicons name="color-palette-outline" size={18} color={getKioskTheme(selectedThemeId).primary} />
                </View>
                <View>
                  <Text style={styles.cardTitle}>Kiosk Color Theme</Text>
                  <Text style={{ fontSize: 12, color: C.textSec, marginTop: 2 }}>
                    Choose a color combination for the Kiosk header, waves & accent theme
                  </Text>
                </View>
              </View>
              <View style={[styles.activeBadge, { borderColor: `${getKioskTheme(selectedThemeId).primary}55`, backgroundColor: `${getKioskTheme(selectedThemeId).primary}18` }]}>
                <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: getKioskTheme(selectedThemeId).primary }} />
                <Text style={[styles.activeBadgeText, { color: C.white }]}>
                  {getKioskTheme(selectedThemeId).name}
                </Text>
              </View>
            </View>

            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
              {KIOSK_THEME_PRESETS.map((preset) => {
                const isSelected = selectedThemeId === preset.id;
                return (
                  <TouchableOpacity
                    key={preset.id}
                    style={{
                      flexGrow: 1,
                      flexBasis: isWide ? '18%' : '100%',
                      minWidth: isWide ? 190 : '100%',
                      backgroundColor: isSelected ? 'rgba(255,255,255,0.06)' : '#0B0B0B',
                      borderRadius: 12,
                      padding: 14,
                      borderWidth: isSelected ? 2 : 1,
                      borderColor: isSelected ? preset.primary : C.divider,
                      gap: 10,
                    }}
                    onPress={() => setSelectedThemeId(preset.id)}
                    activeOpacity={0.8}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <View style={{ width: 22, height: 22, borderRadius: 6, backgroundColor: preset.primary }} />
                        <View style={{ width: 22, height: 22, borderRadius: 6, backgroundColor: preset.gradEnd }} />
                        <View style={{ width: 22, height: 22, borderRadius: 6, backgroundColor: preset.darkMid, borderWidth: 1, borderColor: 'rgba(255,255,255,0.15)' }} />
                      </View>
                      {isSelected && (
                        <Ionicons name="checkmark-circle" size={20} color={preset.primary} />
                      )}
                    </View>
                    <View>
                      <Text style={{ fontSize: 14, fontWeight: '800', color: C.white }}>{preset.name}</Text>
                      <Text style={{ fontSize: 11, color: C.textSec, marginTop: 2 }}>{preset.tagline}</Text>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Dedicated Full-Width Customize Color Panel */}
            {(() => {
              const isCustomSelected = selectedThemeId.startsWith('CUSTOM:');
              const customPreset = buildCustomKioskTheme(customPrimary, customGradEnd, customDarkMid);
              const applyCustomValue = (p: string, g: string, d: string) => {
                setSelectedThemeId(buildCustomKioskTheme(p, g, d).id);
              };
              return (
                <View
                  style={{
                    marginTop: 12,
                    backgroundColor: isCustomSelected ? 'rgba(255,255,255,0.06)' : '#0B0B0B',
                    borderRadius: 12,
                    padding: 16,
                    borderWidth: isCustomSelected ? 2 : 1,
                    borderColor: isCustomSelected ? customPreset.primary : C.divider,
                    gap: 12,
                  }}
                >
                  <TouchableOpacity
                    style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}
                    onPress={() => applyCustomValue(customPrimary, customGradEnd, customDarkMid)}
                    activeOpacity={0.85}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <View style={{ width: 24, height: 24, borderRadius: 6, backgroundColor: customPreset.primary }} />
                        <View style={{ width: 24, height: 24, borderRadius: 6, backgroundColor: customPreset.gradEnd }} />
                        <View style={{ width: 24, height: 24, borderRadius: 6, backgroundColor: customPreset.darkMid, borderWidth: 1, borderColor: 'rgba(255,255,255,0.15)' }} />
                      </View>
                      <View>
                        <Text style={{ fontSize: 14, fontWeight: '800', color: C.white }}>Customize Color</Text>
                        <Text style={{ fontSize: 11, color: C.textSec, marginTop: 2 }}>
                          Create your own 3-color palette (Primary, Accent Gradient, Dark Base)
                        </Text>
                      </View>
                    </View>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <View style={{
                        paddingHorizontal: 10,
                        paddingVertical: 4,
                        borderRadius: 999,
                        backgroundColor: isCustomSelected ? `${customPreset.primary}22` : 'rgba(255,255,255,0.05)',
                        borderWidth: 1,
                        borderColor: isCustomSelected ? customPreset.primary : C.divider,
                      }}>
                        <Text style={{ fontSize: 11, fontWeight: '700', color: isCustomSelected ? C.white : C.textSec }}>
                          {isCustomSelected ? 'Custom Active' : 'Click to Use Custom'}
                        </Text>
                      </View>
                      {isCustomSelected && (
                        <Ionicons name="checkmark-circle" size={20} color={customPreset.primary} />
                      )}
                    </View>
                  </TouchableOpacity>

                  <View style={{ flexDirection: 'row', gap: 12, flexWrap: 'wrap' }}>
                    {[
                      { label: 'Primary Color', val: customPrimary, set: (v: string) => { setCustomPrimary(v); if (isValidHexColor(v)) applyCustomValue(v, customGradEnd, customDarkMid); } },
                      { label: 'Accent Gradient', val: customGradEnd, set: (v: string) => { setCustomGradEnd(v); if (isValidHexColor(v)) applyCustomValue(customPrimary, v, customDarkMid); } },
                      { label: 'Dark Header / Wave', val: customDarkMid, set: (v: string) => { setCustomDarkMid(v); if (isValidHexColor(v)) applyCustomValue(customPrimary, customGradEnd, v); } },
                    ].map((field) => (
                      <View key={field.label} style={{ flex: 1, minWidth: 150, gap: 6 }}>
                        <Text style={{ fontSize: 11, fontWeight: '700', color: C.textSec }}>{field.label}</Text>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#161616', borderRadius: 10, borderWidth: 1, borderColor: C.divider, paddingHorizontal: 10, paddingVertical: 8 }}>
                          {Platform.OS === 'web' ? (
                            <input
                              type="color"
                              value={isValidHexColor(field.val) ? field.val : '#0EA5E9'}
                              onChange={(e: any) => field.set(e.target.value)}
                              style={{ width: 24, height: 24, border: 'none', background: 'transparent', cursor: 'pointer', padding: 0 }}
                            />
                          ) : (
                            <View style={{ width: 20, height: 20, borderRadius: 6, backgroundColor: isValidHexColor(field.val) ? field.val : '#0EA5E9' }} />
                          )}
                          <TextInput
                            value={field.val}
                            onChangeText={field.set}
                            style={{ flex: 1, color: C.white, fontSize: 12, fontWeight: '700', padding: 0 }}
                            maxLength={7}
                            autoCapitalize="characters"
                          />
                        </View>
                      </View>
                    ))}
                  </View>
                </View>
              );
            })()}

            <View style={styles.cardFooter}>
              <Text style={{ fontSize: 12, color: C.textSec }}>
                Active on Kiosk: <Text style={{ color: C.white, fontWeight: '700' }}>{getKioskTheme(settings?.KioskTheme).name}</Text>
              </Text>
              <TouchableOpacity
                style={[
                  styles.btnSave,
                  { backgroundColor: getKioskTheme(selectedThemeId).primary },
                  (savingTheme || selectedThemeId === (settings?.KioskTheme || 'REDBAY_RED')) && styles.btnSaveDisabled,
                ]}
                onPress={async () => {
                  setSavingTheme(true);
                  try {
                    const updated = await updateKioskTheme(selectedThemeId);
                    setSettings(updated);
                    showAlert('Theme Updated', `Kiosk theme changed to "${getKioskTheme(selectedThemeId).name}".`, 'success');
                  } catch (err: any) {
                    showAlert('Error', err?.message || 'Failed to update Kiosk theme.', 'error');
                  } finally {
                    setSavingTheme(false);
                  }
                }}
                disabled={savingTheme || selectedThemeId === (settings?.KioskTheme || 'REDBAY_RED')}
                activeOpacity={0.85}
              >
                {savingTheme ? (
                  <ActivityIndicator size="small" color={C.white} />
                ) : (
                  <Ionicons name="color-wand-outline" size={16} color={C.white} />
                )}
                <Text style={styles.btnSaveText}>{savingTheme ? 'Applying...' : 'Apply Kiosk Theme'}</Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Full-Width Format Specifications Grid */}
          <View style={styles.specSection}>
            <View style={styles.specSectionHeader}>
              <Ionicons name="information-circle-outline" size={18} color={C.blue} />
              <Text style={styles.specSectionTitle}>Format Specifications</Text>
            </View>

            <View style={styles.specGrid}>
              <View style={[styles.specCard, !isWide && styles.specCardStack]}>
                <View style={[styles.specIconBox, { backgroundColor: 'rgba(255, 26, 26, 0.12)' }]}>
                  <Ionicons name="document-text-outline" size={18} color={C.accent} />
                </View>
                <Text style={styles.specTitle}>Supported Formats</Text>
                <Text style={styles.specDesc}>PNG, JPG, and JPEG</Text>
              </View>

              <View style={[styles.specCard, !isWide && styles.specCardStack]}>
                <View style={[styles.specIconBox, { backgroundColor: 'rgba(16, 185, 129, 0.12)' }]}>
                  <Ionicons name="resize-outline" size={18} color={C.green} />
                </View>
                <Text style={styles.specTitle}>Recommended Size</Text>
                <Text style={styles.specDesc}>1200 × 200 px to 1920 × 320 px (Banner format)</Text>
              </View>

              <View style={[styles.specCard, !isWide && styles.specCardStack]}>
                <View style={[styles.specIconBox, { backgroundColor: 'rgba(59, 130, 246, 0.12)' }]}>
                  <Ionicons name="phone-portrait-outline" size={18} color={C.blue} />
                </View>
                <Text style={styles.specTitle}>Aspect Ratio & Display</Text>
                <Text style={styles.specDesc}>Contain mode ensures no clipping or distortion across portrait and landscape screens</Text>
              </View>

              <View style={[styles.specCard, !isWide && styles.specCardStack]}>
                <View style={[styles.specIconBox, { backgroundColor: 'rgba(245, 158, 11, 0.12)' }]}>
                  <Ionicons name="shield-checkmark-outline" size={18} color={C.yellow} />
                </View>
                <Text style={styles.specTitle}>Default Fallback</Text>
                <Text style={styles.specDesc}>When no image is set, the kiosk safely hides the banner and uses default branding</Text>
              </View>
            </View>
          </View>
        </View>
      )}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: C.bg,
  },
  contentContainer: {
    padding: 24,
    paddingBottom: 48,
  },
  headerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: C.surface,
    padding: 20,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.divider,
    marginBottom: 20,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  headerIconBox: {
    width: 48,
    height: 48,
    borderRadius: 12,
    backgroundColor: C.accentDark,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: C.cardBorder,
  },
  pageTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: C.white,
    letterSpacing: 0.3,
  },
  pageSubtitle: {
    fontSize: 13,
    color: C.textSec,
    marginTop: 4,
  },
  unsavedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(245, 158, 11, 0.15)',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.4)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
  },
  unsavedDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: C.yellow,
  },
  unsavedBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: C.yellow,
  },
  statusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 10,
    marginBottom: 20,
    borderWidth: 1,
  },
  statusBannerSuccess: {
    backgroundColor: 'rgba(16, 185, 129, 0.12)',
    borderColor: 'rgba(16, 185, 129, 0.3)',
  },
  statusBannerError: {
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
    borderColor: 'rgba(239, 68, 68, 0.3)',
  },
  statusBannerInfo: {
    backgroundColor: 'rgba(59, 130, 246, 0.12)',
    borderColor: 'rgba(59, 130, 246, 0.3)',
  },
  statusBannerText: {
    flex: 1,
    color: C.white,
    fontSize: 13,
    fontWeight: '500',
  },
  loadingBox: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 60,
  },
  loadingText: {
    color: C.textSec,
    fontSize: 14,
    marginTop: 12,
  },
  fullScreenLayout: {
    gap: 20,
    width: '100%',
  },
  card: {
    backgroundColor: C.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.divider,
    padding: 20,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  cardHeaderIconBox: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: 'rgba(255, 26, 26, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: C.white,
  },
  cardDescription: {
    fontSize: 13,
    color: C.textSec,
    lineHeight: 19,
    marginBottom: 18,
  },
  activeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(16, 185, 129, 0.12)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.3)',
  },
  activeBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: C.green,
  },
  inactiveBadge: {
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: C.divider,
  },
  inactiveBadgeText: {
    fontSize: 11,
    fontWeight: '600',
    color: C.textMuted,
  },
  dropzone: {
    borderWidth: 2,
    borderStyle: 'dashed',
    borderColor: 'rgba(255, 26, 26, 0.35)',
    borderRadius: 14,
    backgroundColor: 'rgba(255, 26, 26, 0.03)',
    padding: 36,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 8,
  },
  dropzoneIconBox: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: 'rgba(255, 26, 26, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  dropzoneTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: C.white,
    marginBottom: 6,
  },
  dropzoneSubtitle: {
    fontSize: 13,
    color: C.textSec,
    marginBottom: 18,
    textAlign: 'center',
  },
  dropzoneBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: C.accent,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 8,
  },
  dropzoneBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: C.white,
  },
  previewContainer: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.cardBorder,
    backgroundColor: '#050505',
    overflow: 'hidden',
    marginVertical: 8,
  },
  previewHeaderBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#181818',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: C.divider,
  },
  previewDotRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  previewDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  previewModePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.05)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: C.divider,
  },
  previewHeaderLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: C.textSec,
  },
  imageCanvas: {
    width: '100%',
    height: 190,
    backgroundColor: '#060606',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 18,
  },
  previewImage: {
    width: '100%',
    height: '100%',
  },
  imageActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 12,
    padding: 14,
    backgroundColor: '#121212',
    borderTopWidth: 1,
    borderTopColor: C.divider,
  },
  btnSecondary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 1,
    borderColor: C.divider,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 8,
  },
  btnSecondaryText: {
    fontSize: 13,
    fontWeight: '600',
    color: C.white,
  },
  btnDanger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.3)',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 8,
  },
  btnDangerText: {
    fontSize: 13,
    fontWeight: '600',
    color: C.red,
  },
  cardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 12,
    marginTop: 18,
    paddingTop: 16,
    borderTopWidth: 1,
    borderTopColor: C.divider,
  },
  footerActionsGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 10,
  },
  footerHint: {
    fontSize: 12,
    color: C.yellow,
    fontStyle: 'italic',
  },
  btnDiscard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: C.divider,
    backgroundColor: 'transparent',
  },
  btnDiscardText: {
    fontSize: 13,
    fontWeight: '600',
    color: C.textSec,
  },
  btnSave: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: C.accent,
    paddingHorizontal: 22,
    paddingVertical: 11,
    borderRadius: 8,
  },
  btnSaveDisabled: {
    opacity: 0.45,
  },
  btnSaveText: {
    fontSize: 13,
    fontWeight: '700',
    color: C.white,
  },
  specSection: {
    gap: 12,
  },
  specSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 2,
  },
  specSectionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: C.white,
  },
  specGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 14,
  },
  specCard: {
    flex: 1,
    minWidth: 220,
    backgroundColor: C.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.divider,
    padding: 16,
    gap: 8,
  },
  specCardStack: {
    minWidth: '100%',
  },
  specIconBox: {
    width: 36,
    height: 36,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  specTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: C.white,
    marginBottom: 2,
  },
  specDesc: {
    fontSize: 12,
    color: C.textSec,
    lineHeight: 17,
  },
  terminalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(16, 185, 129, 0.08)',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.2)',
  },
  terminalIndicator: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: C.green,
  },
  terminalText: {
    fontSize: 12,
    fontWeight: '700',
    color: C.green,
  },
});
