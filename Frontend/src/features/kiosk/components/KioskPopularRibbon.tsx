import React from 'react';
import { View, StyleSheet } from 'react-native';
import Svg, { Path, Defs, LinearGradient, Stop, G, Text as SvgText, Circle } from 'react-native-svg';

export const KioskPopularRibbon: React.FC = () => {
  return (
    <View style={styles.container} pointerEvents="none">
      <Svg width={100} height={100} viewBox="0 0 100 100" style={styles.svg}>
        <Defs>
          {/* Glossy Red Gradient */}
          <LinearGradient id="popRibbonGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <Stop offset="0%" stopColor="#F43F5E" stopOpacity="1" />
            <Stop offset="30%" stopColor="#E11D48" stopOpacity="1" />
            <Stop offset="70%" stopColor="#DC2626" stopOpacity="1" />
            <Stop offset="100%" stopColor="#991B1B" stopOpacity="1" />
          </LinearGradient>

          {/* Top highlight sheen stroke */}
          <LinearGradient id="popSheenGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <Stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.75" />
            <Stop offset="50%" stopColor="#FFFFFF" stopOpacity="0.3" />
            <Stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
          </LinearGradient>

          {/* 3D Folded Shadow Tabs */}
          <LinearGradient id="popFoldTop" x1="0%" y1="0%" x2="0%" y2="100%">
            <Stop offset="0%" stopColor="#450A0A" stopOpacity="1" />
            <Stop offset="100%" stopColor="#7F1D1D" stopOpacity="1" />
          </LinearGradient>
          <LinearGradient id="popFoldRight" x1="0%" y1="0%" x2="100%" y2="0%">
            <Stop offset="0%" stopColor="#450A0A" stopOpacity="1" />
            <Stop offset="100%" stopColor="#7F1D1D" stopOpacity="1" />
          </LinearGradient>

          {/* Metallic Gold Crown Gradient */}
          <LinearGradient id="popCrownGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <Stop offset="0%" stopColor="#FEF08A" stopOpacity="1" />
            <Stop offset="40%" stopColor="#FBBF24" stopOpacity="1" />
            <Stop offset="100%" stopColor="#D97706" stopOpacity="1" />
          </LinearGradient>
        </Defs>

        {/* 1. Realistic Drop Shadow onto the card */}
        <Path
          d="M 12,3 L 58,3 L 100,45 L 100,91 L 96,91 L 12,7 Z"
          fill="rgba(0, 0, 0, 0.28)"
        />

        {/* 2. 3D Fold Corner Shadow Tabs (folds under top and right borders) */}
        <Path d="M 12,0 L 4,0 L 12,8 Z" fill="url(#popFoldTop)" />
        <Path d="M 100,88 L 100,96 L 92,88 Z" fill="url(#popFoldRight)" />

        {/* 3. Main 45-degree Ribbon Band (from top edge to right edge) */}
        <Path
          d="M 12,0 L 58,0 L 100,42 L 100,88 Z"
          fill="url(#popRibbonGrad)"
        />

        {/* 4. Top Edge Highlight Sheen */}
        <Path
          d="M 12,0.5 L 58,0.5 L 99.5,42"
          stroke="url(#popSheenGrad)"
          strokeWidth="1.2"
          fill="none"
        />

        {/* 5. Centered Rotated Content: Crown + Stacked MOST / POPULAR */}
        <G transform="translate(67, 33) rotate(45)">
          {/* Metallic Gold Crown Icon (Centered above MOST) */}
          <G transform="translate(0, -6.5)">
            <Path
              d="M -7,0 L -7,-5 L -3.5,-2 L 0,-6.5 L 3.5,-2 L 7,-5 L 7,0 Z"
              fill="url(#popCrownGrad)"
            />
            {/* Pearls on crown tips */}
            <Circle cx="-7" cy="-5.5" r="1.1" fill="#FEF08A" />
            <Circle cx="-3.5" cy="-2.5" r="0.9" fill="#FEF08A" />
            <Circle cx="0" cy="-7" r="1.3" fill="#FEF08A" />
            <Circle cx="3.5" cy="-2.5" r="0.9" fill="#FEF08A" />
            <Circle cx="7" cy="-5.5" r="1.1" fill="#FEF08A" />
            {/* Crown base band */}
            <Path d="M -7,0.5 L 7,0.5" stroke="#B45309" strokeWidth="0.8" />
          </G>

          {/* Line 1: MOST (Centered, Extra Bold) */}
          <SvgText
            x="0"
            y="2.5"
            textAnchor="middle"
            fill="#FFFFFF"
            stroke="#FFFFFF"
            strokeWidth="0.4"
            fontSize="9.5"
            fontWeight="900"
            letterSpacing="1.2"
          >
            MOST
          </SvgText>

          {/* Line 2: POPULAR (Centered, Extra Bold) */}
          <SvgText
            x="0"
            y="12"
            textAnchor="middle"
            fill="#FFFFFF"
            stroke="#FFFFFF"
            strokeWidth="0.35"
            fontSize="8.5"
            fontWeight="900"
            letterSpacing="0.8"
          >
            POPULAR
          </SvgText>
        </G>
      </Svg>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: 100,
    height: 100,
    overflow: 'hidden',
    zIndex: 25,
    pointerEvents: 'none',
  },
  svg: {
    overflow: 'hidden',
  },
});
