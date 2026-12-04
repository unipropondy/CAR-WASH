import React, { useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Platform,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { RED_BAY_COLORS } from '../../../theme/colors';
import { useKioskTheme } from '../../../theme/kioskThemes';
import { makeShadow } from '../../../theme/shadows';

export type KeyboardMode = 'numeric' | 'alphanumeric';

interface KioskOnScreenKeyboardProps {
  visible: boolean;
  mode: KeyboardMode;
  fieldLabel: string;
  value: string;
  placeholder?: string;
  forceUppercase?: boolean;
  maxLength?: number;
  onChangeText: (nextValue: string) => void;
  onClose: () => void;
  onNext?: () => void;
  nextLabel?: string;
}

const NUMBER_ROW = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];
const QWERTY_ROW_1 = ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'];
const QWERTY_ROW_2 = ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'];
const QWERTY_ROW_3 = ['Z', 'X', 'C', 'V', 'B', 'N', 'M'];

const NUMPAD_ROWS = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
  ['CLEAR', '0', 'BACK'],
];

export const KioskOnScreenKeyboard: React.FC<KioskOnScreenKeyboardProps> = ({
  visible,
  mode,
  fieldLabel,
  value,
  placeholder = '',
  forceUppercase = false,
  maxLength,
  onChangeText,
  onClose,
  onNext,
  nextLabel = 'Next',
}) => {
  const { width, height } = useWindowDimensions();
  const kioskTheme = useKioskTheme();
  const [isShift, setIsShift] = useState(true);

  if (!visible) return null;

  const isCompact = width < 560 || height < 620;
  const isKioskScreen = !isCompact && (height >= 900 || width >= 900);

  const keyHeight = mode === 'numeric'
    ? (isCompact ? 56 : isKioskScreen ? 84 : 68)
    : (isCompact ? 46 : isKioskScreen ? 68 : 56);
  const keyFontSize = mode === 'numeric'
    ? (isCompact ? 22 : isKioskScreen ? 32 : 26)
    : (isCompact ? 17 : isKioskScreen ? 24 : 20);
  const cardMaxWidth = mode === 'numeric'
    ? (isCompact ? '100%' : isKioskScreen ? Math.min(width - 32, 680) : 520)
    : (isCompact ? '100%' : isKioskScreen ? Math.min(width - 24, 1040) : 900);
  const actionFontSize = isKioskScreen ? 17 : 13;
  const iconSize = isKioskScreen ? 28 : 20;

  const handleKeyPress = (char: string) => {
    if (maxLength && value.length >= maxLength) return;

    let outputChar = char;
    if (mode === 'alphanumeric' && /^[A-Z]$/.test(char)) {
      if (forceUppercase || isShift) {
        outputChar = char.toUpperCase();
      } else {
        outputChar = char.toLowerCase();
      }
      // Auto-disable shift after first character for normal name typing (unless forceUppercase)
      if (!forceUppercase && isShift) {
        setIsShift(false);
      }
    }

    const next = value + outputChar;
    onChangeText(maxLength ? next.slice(0, maxLength) : next);
  };

  const handleSpace = () => {
    if (maxLength && value.length >= maxLength) return;
    if (!forceUppercase) {
      // Auto-capitalize next word for Customer Name
      setIsShift(true);
    }
    onChangeText(value + ' ');
  };

  const handleBackspace = () => {
    if (value.length === 0) return;
    const next = value.slice(0, -1);
    onChangeText(next);
    if (!forceUppercase && (next.length === 0 || next.endsWith(' '))) {
      setIsShift(true);
    }
  };

  const handleClear = () => {
    onChangeText('');
    if (!forceUppercase) {
      setIsShift(true);
    }
  };

  return (
    <View style={styles.keyboardDock}>
      <View style={[
        styles.keyboardCard,
        { maxWidth: cardMaxWidth },
        isKioskScreen && styles.keyboardCardKiosk,
      ]}>
        {/* Top Preview & Control Bar */}
        <View style={[styles.topBar, isKioskScreen && styles.topBarKiosk]}>
          <View style={styles.previewArea}>
            <Text style={[styles.fieldTag, isKioskScreen && styles.fieldTagKiosk, { color: kioskTheme.primary }]}>{fieldLabel}</Text>
            <Text style={[styles.previewText, isKioskScreen && styles.previewTextKiosk]} numberOfLines={1}>
              {value.length > 0 ? value : <Text style={styles.previewPlaceholder}>{placeholder}</Text>}
            </Text>
          </View>

          <View style={styles.topActions}>
            {onNext && (
              <TouchableOpacity
                style={[styles.nextBtn, isKioskScreen && styles.nextBtnKiosk]}
                onPress={onNext}
                activeOpacity={0.8}
              >
                <Text style={[styles.nextBtnText, isKioskScreen && styles.nextBtnTextKiosk]}>{nextLabel}</Text>
                <Ionicons name="arrow-forward" size={isKioskScreen ? 18 : 14} color="#0F172A" />
              </TouchableOpacity>
            )}
            <TouchableOpacity
              style={[styles.doneBtn, isKioskScreen && styles.doneBtnKiosk, { backgroundColor: kioskTheme.primary }]}
              onPress={onClose}
              activeOpacity={0.85}
            >
              <Ionicons name="checkmark" size={isKioskScreen ? 20 : 16} color="#FFFFFF" />
              <Text style={[styles.doneBtnText, isKioskScreen && styles.doneBtnTextKiosk]}>Done</Text>
            </TouchableOpacity>
          </View>
        </View>

        {mode === 'numeric' ? (
          /* ===== NUMBERS-ONLY KEYPAD (MOBILE NUMBER) ===== */
          <View style={[styles.numpadGrid, isKioskScreen && styles.numpadGridKiosk]}>
            {NUMPAD_ROWS.map((row, rowIdx) => (
              <View key={rowIdx} style={[styles.numpadRow, isKioskScreen && styles.numpadRowKiosk]}>
                {row.map((key) => {
                  if (key === 'CLEAR') {
                    return (
                      <TouchableOpacity
                        key={key}
                        style={[styles.numKey, styles.actionKey, { height: keyHeight }]}
                        onPress={handleClear}
                        activeOpacity={0.75}
                      >
                        <Text style={[styles.actionKeyText, { fontSize: actionFontSize }]}>CLEAR</Text>
                      </TouchableOpacity>
                    );
                  }
                  if (key === 'BACK') {
                    return (
                      <TouchableOpacity
                        key={key}
                        style={[styles.numKey, styles.actionKey, { height: keyHeight }]}
                        onPress={handleBackspace}
                        activeOpacity={0.75}
                      >
                        <Ionicons name="backspace-outline" size={isKioskScreen ? 30 : 22} color="#334155" />
                      </TouchableOpacity>
                    );
                  }
                  return (
                    <TouchableOpacity
                      key={key}
                      style={[styles.numKey, { height: keyHeight }]}
                      onPress={() => handleKeyPress(key)}
                      activeOpacity={0.75}
                    >
                      <Text style={[styles.keyText, { fontSize: keyFontSize }]}>{key}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            ))}
          </View>
        ) : (
          /* ===== ALPHANUMERIC KEYBOARD (CUSTOMER NAME & VEHICLE PLATE) ===== */
          <View style={[styles.alphaGrid, isKioskScreen && styles.alphaGridKiosk]}>
            {/* Row 1: Numbers 1-0 */}
            <View style={[styles.alphaRow, isKioskScreen && styles.alphaRowKiosk]}>
              {NUMBER_ROW.map((num) => (
                <TouchableOpacity
                  key={num}
                  style={[styles.alphaKey, styles.numHighlightKey, { height: keyHeight }]}
                  onPress={() => handleKeyPress(num)}
                  activeOpacity={0.75}
                >
                  <Text style={[styles.keyText, { fontSize: keyFontSize }]}>{num}</Text>
                </TouchableOpacity>
              ))}
            </View>

            {/* Row 2: Q-P */}
            <View style={[styles.alphaRow, isKioskScreen && styles.alphaRowKiosk]}>
              {QWERTY_ROW_1.map((letter) => {
                const label = forceUppercase || isShift ? letter : letter.toLowerCase();
                return (
                  <TouchableOpacity
                    key={letter}
                    style={[styles.alphaKey, { height: keyHeight }]}
                    onPress={() => handleKeyPress(letter)}
                    activeOpacity={0.75}
                  >
                    <Text style={[styles.keyText, { fontSize: keyFontSize }]}>{label}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Row 3: A-L */}
            <View style={[styles.alphaRow, isKioskScreen && styles.alphaRowKiosk, { paddingHorizontal: isCompact ? 10 : isKioskScreen ? 28 : 20 }]}>
              {QWERTY_ROW_2.map((letter) => {
                const label = forceUppercase || isShift ? letter : letter.toLowerCase();
                return (
                  <TouchableOpacity
                    key={letter}
                    style={[styles.alphaKey, { height: keyHeight }]}
                    onPress={() => handleKeyPress(letter)}
                    activeOpacity={0.75}
                  >
                    <Text style={[styles.keyText, { fontSize: keyFontSize }]}>{label}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Row 4: Shift + Z-M + Backspace */}
            <View style={[styles.alphaRow, isKioskScreen && styles.alphaRowKiosk]}>
              <TouchableOpacity
                style={[
                  styles.alphaKey,
                  styles.specialAlphaKey,
                  (forceUppercase || isShift) && styles.shiftActiveKey,
                  { height: keyHeight, flex: 1.4 },
                ]}
                onPress={() => {
                  if (!forceUppercase) setIsShift((prev) => !prev);
                }}
                activeOpacity={0.75}
                disabled={forceUppercase}
              >
                <Ionicons
                  name={forceUppercase || isShift ? 'arrow-up-circle' : 'arrow-up-circle-outline'}
                  size={iconSize}
                  color={forceUppercase || isShift ? '#FFFFFF' : '#334155'}
                />
              </TouchableOpacity>

              {QWERTY_ROW_3.map((letter) => {
                const label = forceUppercase || isShift ? letter : letter.toLowerCase();
                return (
                  <TouchableOpacity
                    key={letter}
                    style={[styles.alphaKey, { height: keyHeight }]}
                    onPress={() => handleKeyPress(letter)}
                    activeOpacity={0.75}
                  >
                    <Text style={[styles.keyText, { fontSize: keyFontSize }]}>{label}</Text>
                  </TouchableOpacity>
                );
              })}

              <TouchableOpacity
                style={[styles.alphaKey, styles.specialAlphaKey, { height: keyHeight, flex: 1.4 }]}
                onPress={handleBackspace}
                activeOpacity={0.75}
              >
                <Ionicons name="backspace-outline" size={iconSize} color="#334155" />
              </TouchableOpacity>
            </View>

            {/* Row 5: Clear + Space + Done */}
            <View style={[styles.alphaRow, isKioskScreen && styles.alphaRowKiosk]}>
              <TouchableOpacity
                style={[styles.alphaKey, styles.specialAlphaKey, { height: keyHeight, flex: 1.4 }]}
                onPress={handleClear}
                activeOpacity={0.75}
              >
                <Text style={[styles.actionKeyText, { fontSize: actionFontSize }]}>CLEAR</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.alphaKey, styles.spaceKey, { height: keyHeight, flex: 4.2 }]}
                onPress={handleSpace}
                activeOpacity={0.75}
              >
                <Text style={[styles.spaceKeyText, { fontSize: actionFontSize }]}>SPACE</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.alphaKey, styles.enterDoneKey, { height: keyHeight, flex: 1.6, backgroundColor: kioskTheme.primary, borderColor: kioskTheme.primary }]}
                onPress={onClose}
                activeOpacity={0.85}
              >
                <Text style={[styles.enterDoneKeyText, { fontSize: actionFontSize }]}>DONE</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  keyboardDock: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    paddingHorizontal: 10,
    paddingTop: 10,
    paddingBottom: Platform.OS === 'web' ? 12 : 16,
    alignItems: 'center',
    zIndex: 9999,
    ...(Platform.OS === 'web'
      ? ({
          backdropFilter: 'blur(4px)',
          WebkitBackdropFilter: 'blur(4px)',
        } as any)
      : {}),
  },
  keyboardCard: {
    width: '100%',
    backgroundColor: '#E2E8F0',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    padding: 10,
    ...makeShadow('#000000', { width: 0, height: -4 }, 0.2, 20, 14),
  },
  keyboardCardKiosk: {
    borderRadius: 26,
    padding: 16,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    gap: 10,
  },
  topBarKiosk: {
    borderRadius: 16,
    paddingHorizontal: 18,
    paddingVertical: 12,
    marginBottom: 12,
    gap: 14,
  },
  previewArea: {
    flex: 1,
    minWidth: 0,
  },
  fieldTag: {
    fontSize: 10,
    fontWeight: '800',
    color: RED_BAY_COLORS.primary,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  fieldTagKiosk: {
    fontSize: 13,
    letterSpacing: 0.8,
  },
  previewText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
    marginTop: 1,
  },
  previewTextKiosk: {
    fontSize: 22,
    marginTop: 2,
  },
  previewPlaceholder: {
    color: '#94A3B8',
    fontWeight: '500',
  },
  topActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  nextBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 9,
  },
  nextBtnKiosk: {
    paddingHorizontal: 20,
    paddingVertical: 11,
    borderRadius: 12,
    gap: 6,
  },
  nextBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#0F172A',
  },
  nextBtnTextKiosk: {
    fontSize: 16,
  },
  doneBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: RED_BAY_COLORS.primary,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 9,
  },
  doneBtnKiosk: {
    paddingHorizontal: 22,
    paddingVertical: 11,
    borderRadius: 12,
    gap: 6,
  },
  doneBtnText: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  doneBtnTextKiosk: {
    fontSize: 16,
  },

  /* Numeric Keypad */
  numpadGrid: {
    gap: 7,
  },
  numpadGridKiosk: {
    gap: 12,
  },
  numpadRow: {
    flexDirection: 'row',
    gap: 7,
  },
  numpadRowKiosk: {
    gap: 12,
  },
  numKey: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    borderBottomWidth: 2,
    borderBottomColor: '#CBD5E1',
  },
  actionKey: {
    backgroundColor: '#F1F5F9',
  },

  /* Alphanumeric Keyboard */
  alphaGrid: {
    gap: 6,
  },
  alphaGridKiosk: {
    gap: 10,
  },
  alphaRow: {
    flexDirection: 'row',
    gap: 5,
  },
  alphaRowKiosk: {
    gap: 8,
  },
  alphaKey: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    borderBottomWidth: 2,
    borderBottomColor: '#CBD5E1',
  },
  numHighlightKey: {
    backgroundColor: '#F8FAFC',
  },
  specialAlphaKey: {
    backgroundColor: '#CBD5E1',
    borderBottomColor: '#94A3B8',
  },
  shiftActiveKey: {
    backgroundColor: '#0F172A',
    borderBottomColor: '#0F172A',
  },
  spaceKey: {
    backgroundColor: '#FFFFFF',
  },
  spaceKeyText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#64748B',
    letterSpacing: 1.5,
  },
  enterDoneKey: {
    backgroundColor: RED_BAY_COLORS.primary,
    borderBottomColor: '#B91C1C',
  },
  enterDoneKeyText: {
    fontSize: 12.5,
    fontWeight: '900',
    color: '#FFFFFF',
    letterSpacing: 0.5,
  },
  keyText: {
    fontWeight: '700',
    color: '#0F172A',
  },
  actionKeyText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#334155',
    letterSpacing: 0.4,
  },
});
