import React from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { COLORS } from '../theme/colors';

interface BrandMarkProps {
  size?: number;
}

export function BrandMark({ size = 40 }: BrandMarkProps) {
  const radius = Math.round(size * 0.26);
  const innerSize = Math.round(size * 0.92);

  return (
    <View
      style={[
        styles.frame,
        {
          width: size,
          height: size,
          borderRadius: radius,
        },
      ]}>
      <Image
        source={require('../assets/logo.png')}
        style={{
          width: innerSize,
          height: innerSize,
          borderRadius: Math.round(radius * 0.85),
        }}
        resizeMode="contain"
        accessibilityLabel="Inverter Monitor Logo"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
});
