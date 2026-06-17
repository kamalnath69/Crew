import React, { useState } from "react";
import {
  View, Text, StyleSheet, TextInput, TouchableOpacity, Image, ScrollView, Alert, ActivityIndicator,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { api } from "../../src/lib/api";
import { theme } from "../../src/theme";

const COVERS = [
  "https://images.pexels.com/photos/17840/pexels-photo.jpg?auto=compress&w=900",
  "https://images.pexels.com/photos/4720796/pexels-photo-4720796.jpeg?auto=compress&w=900",
  "https://images.pexels.com/photos/9968139/pexels-photo-9968139.jpeg?auto=compress&w=900",
  "https://images.pexels.com/photos/841130/pexels-photo-841130.jpeg?auto=compress&w=900",
  "https://images.pexels.com/photos/2261485/pexels-photo-2261485.jpeg?auto=compress&w=900",
];

export default function NewCommunity() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [cover, setCover] = useState(COVERS[0]);
  const [loading, setLoading] = useState(false);

  const submit = async () => {
    if (!name.trim()) { Alert.alert("Enter a name"); return; }
    setLoading(true);
    try {
      const { data } = await api.post("/communities", {
        name: name.trim(),
        description: desc,
        cover,
        is_public: true,
      });
      router.replace(`/communities/${data.community_id}` as any);
    } catch {
      Alert.alert("Failed");
    } finally { setLoading(false); }
  };

  return (
    <SafeAreaView style={styles.container} testID="new-community-screen">
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()}>
          <Ionicons name="close" size={26} color={theme.text} />
        </TouchableOpacity>
        <Text style={styles.title}>NEW COMMUNITY</Text>
        <TouchableOpacity onPress={submit} disabled={loading} testID="community-submit">
          {loading ? <ActivityIndicator color={theme.primary} /> : <Text style={styles.cta}>CREATE</Text>}
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={{ padding: 16 }}>
        <Image source={{ uri: cover }} style={styles.cover} />
        <Text style={styles.label}>PICK COVER</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {COVERS.map((c) => (
            <TouchableOpacity key={c} onPress={() => setCover(c)}>
              <Image source={{ uri: c }} style={[styles.thumb, cover === c && { borderWidth: 3, borderColor: theme.primary }]} />
            </TouchableOpacity>
          ))}
        </ScrollView>

        <Text style={styles.label}>NAME</Text>
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder="e.g. Powerlifting Pros"
          placeholderTextColor={theme.textMuted}
          style={styles.input}
          testID="community-name"
        />

        <Text style={styles.label}>DESCRIPTION</Text>
        <TextInput
          value={desc}
          onChangeText={setDesc}
          placeholder="What's this community about?"
          placeholderTextColor={theme.textMuted}
          style={[styles.input, { height: 100 }]}
          multiline
          testID="community-desc"
        />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.bg },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 16, borderBottomWidth: 1, borderBottomColor: theme.borderMuted },
  title: { color: theme.text, fontWeight: "900", letterSpacing: 2 },
  cta: { color: theme.primary, fontWeight: "900" },
  cover: { width: "100%", height: 160, borderRadius: 14 },
  label: { color: theme.textMuted, fontSize: 11, fontWeight: "800", letterSpacing: 2, marginTop: 16, marginBottom: 8 },
  thumb: { width: 100, height: 60, borderRadius: 8 },
  input: { backgroundColor: theme.bgSurface, color: theme.text, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: theme.border },
});
