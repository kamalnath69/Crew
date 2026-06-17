import React from "react";
import { View, ActivityIndicator, StyleSheet } from "react-native";
import { theme } from "../src/theme";
import { BrandLockup } from "../src/components/BrandLockup";

export default function Index() {
  return (
    <View style={styles.container}>
      <BrandLockup animated />
      <ActivityIndicator color={theme.primary} size="small" style={{ marginTop: 14 }} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.bg, alignItems: "center", justifyContent: "center" },
});
