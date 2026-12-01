import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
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
  getCachedCompanySettings,
  subscribeCompanySettings,
} from '../../../services/companySettingsApi';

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
      {/* Top Header Card */}
      <View style={styles.headerCard}>
        <View style={styles.headerLeft}>
          <View style={styles.headerIconBox}>
            <Ionicons name="tv-outline" size={24} color={C.white} />
          </View>
          <View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Text style={styles.pageTitle}>Kiosk Settings</Text>
              <ScreenNameBadge name="KioskSettingsView.tsx" variant="dark" />
            </View>
            <Text style={styles.pageSubtitle}>
              Configure branding, header graphics, and visual elements for self-service Kiosk terminals
            </Text>
          </View>
        </View>

        {hasUnsavedChanges && (
          <View style={styles.unsavedBadge}>
            <View style={styles.unsavedDot} />
            <Text style={styles.unsavedBadgeText}>Unsaved Changes</Text>
          </View>
        )}
      </View>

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
        <View style={[styles.mainLayout, !isWide && styles.mainLayoutStack]}>
          {/* Main Upload & Preview Section */}
          <View style={styles.primaryColumn}>
            <View style={styles.card}>
              <View style={styles.cardHeader}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Ionicons name="image-outline" size={18} color={C.accent} />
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

              <Text style={styles.cardDescription}>
                This header image is dynamically retrieved and displayed at the top of the self-service Kiosk interface.
                Maintains aspect ratio automatically using contain styling.
              </Text>

              {/* Upload Dropzone / Image Preview Area */}
              {previewUri ? (
                <View style={styles.previewContainer}>
                  {/* Simulated Kiosk Header Shell */}
                  <View style={styles.previewHeaderBar}>
                    <View style={styles.previewDotRow}>
                      <View style={[styles.previewDot, { backgroundColor: '#EF4444' }]} />
                      <View style={[styles.previewDot, { backgroundColor: '#F59E0B' }]} />
                      <View style={[styles.previewDot, { backgroundColor: '#10B981' }]} />
                    </View>
                    <Text style={styles.previewHeaderLabel}>Kiosk Terminal Preview (Contain Mode)</Text>
                  </View>

                  <View style={styles.imageCanvas}>
                    <Image
                      source={{ uri: previewUri }}
                      style={styles.previewImage}
                      resizeMode="contain"
                    />
                  </View>

                  {/* Actions Row */}
                  <View style={styles.imageActionsRow}>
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
                  </View>
                </View>
              ) : (
                <TouchableOpacity
                  style={styles.dropzone}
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

              {/* Footer Save & Discard Buttons */}
              <View style={styles.cardFooter}>
                <View style={{ flex: 1 }}>
                  {hasUnsavedChanges && (
                    <Text style={styles.footerHint}>
                      * Changes are staged locally. Click "Save Changes" to publish to Kiosk.
                    </Text>
                  )}
                </View>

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

          {/* Side Column: Specifications & Guidance */}
          <View style={styles.secondaryColumn}>
            {/* Format Requirements Card */}
            <View style={styles.card}>
              <View style={styles.cardHeader}>
                <Ionicons name="information-circle-outline" size={18} color={C.blue} />
                <Text style={styles.cardTitle}>Format Specifications</Text>
              </View>

              <View style={styles.specList}>
                <View style={styles.specItem}>
                  <View style={styles.specIconBox}>
                    <Ionicons name="document-text-outline" size={16} color={C.accent} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.specTitle}>Supported Formats</Text>
                    <Text style={styles.specDesc}>PNG, JPG, and JPEG</Text>
                  </View>
                </View>

                <View style={styles.specItem}>
                  <View style={styles.specIconBox}>
                    <Ionicons name="resize-outline" size={16} color={C.green} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.specTitle}>Recommended Size</Text>
                    <Text style={styles.specDesc}>1200 × 200 px to 1920 × 320 px (Banner format)</Text>
                  </View>
                </View>

                <View style={styles.specItem}>
                  <View style={styles.specIconBox}>
                    <Ionicons name="phone-portrait-outline" size={16} color={C.blue} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.specTitle}>Aspect Ratio & Display</Text>
                    <Text style={styles.specDesc}>Contain mode ensures no clipping or distortion across portrait and landscape screens</Text>
                  </View>
                </View>

                <View style={styles.specItem}>
                  <View style={styles.specIconBox}>
                    <Ionicons name="shield-checkmark-outline" size={16} color={C.yellow} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.specTitle}>Default Fallback</Text>
                    <Text style={styles.specDesc}>When no image is set, the kiosk safely hides the banner and uses default branding</Text>
                  </View>
                </View>
              </View>
            </View>

            {/* Live Terminal Status Card */}
            <View style={styles.card}>
              <View style={styles.cardHeader}>
                <Ionicons name="hardware-chip-outline" size={18} color={C.green} />
                <Text style={styles.cardTitle}>Terminal Sync</Text>
              </View>

              <Text style={styles.cardDescription}>
                Any changes saved here are written to the database and immediately delivered to all connected Kiosk screens in real time.
              </Text>

              <View style={styles.terminalRow}>
                <View style={styles.terminalIndicator} />
                <Text style={styles.terminalText}>Kiosk Terminals: Live & Dynamic</Text>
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
  mainLayout: {
    flexDirection: 'row',
    gap: 24,
    alignItems: 'flex-start',
  },
  mainLayoutStack: {
    flexDirection: 'column',
  },
  primaryColumn: {
    flex: 1.6,
  },
  secondaryColumn: {
    flex: 1,
    gap: 20,
  },
  card: {
    backgroundColor: C.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.divider,
    padding: 20,
    marginBottom: 20,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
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
  previewHeaderLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: C.textSec,
  },
  imageCanvas: {
    width: '100%',
    height: 180,
    backgroundColor: '#0A0A0A',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 12,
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
    justifyContent: 'flex-end',
    gap: 12,
    marginTop: 20,
    paddingTop: 16,
    borderTopWidth: 1,
    borderTopColor: C.divider,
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
  specList: {
    gap: 16,
  },
  specItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  specIconBox: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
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
