import React, { useEffect, useRef } from "react";
import { Animated, Image, ImageStyle, StyleProp, StyleSheet, View, ViewStyle } from "react-native";
import { brandAssets } from "../brand";

export function BrandLockup({
  compact = false,
  animated = false,
  style,
  imageStyle,
}: {
  compact?: boolean;
  animated?: boolean;
  style?: StyleProp<ViewStyle>;
  imageStyle?: StyleProp<ImageStyle>;
}) {
  const translateY = useRef(new Animated.Value(animated ? 14 : 0)).current;
  const opacity = useRef(new Animated.Value(animated ? 0 : 1)).current;

  useEffect(() => {
    if (!animated) return;
    Animated.parallel([
      Animated.timing(opacity, { toValue: 1, duration: 460, useNativeDriver: true }),
      Animated.spring(translateY, { toValue: 0, friction: 8, tension: 68, useNativeDriver: true }),
    ]).start();
  }, [animated, opacity, translateY]);

  const content = (
    <Image
      source={compact ? brandAssets.mark : brandAssets.lockup}
      style={[
        compact ? styles.mark : styles.lockup,
        imageStyle,
      ]}
      resizeMode="contain"
    />
  );

  if (!animated) {
    return <View style={style}>{content}</View>;
  }

  return (
    <Animated.View style={[style, { opacity, transform: [{ translateY }] }]}>
      {content}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  mark: { width: 72, height: 72 },
  lockup: { width: 220, height: 140 },
});
