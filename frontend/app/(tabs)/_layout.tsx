import React from "react";
import { Text, TouchableOpacity, View } from "react-native";
import { Tabs } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { FloatingShortcutDock } from "../../src/components/FloatingShortcutDock";
import { theme } from "../../src/theme";

function StageTabButton(props: any) {
  const focused = Boolean(props?.accessibilityState?.selected);

  return (
    <TouchableOpacity
      {...props}
      activeOpacity={0.9}
      style={[
        props.style,
        {
          flex: 1,
          alignItems: "center",
          justifyContent: "flex-start",
        },
      ]}
    >
      <View
        style={{
          marginTop: -26,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <View
          style={{
            width: focused ? 78 : 72,
            height: focused ? 78 : 72,
            borderRadius: focused ? 39 : 36,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: focused ? `${theme.warning}22` : `${theme.warning}12`,
            borderWidth: 1,
            borderColor: focused ? `${theme.warning}44` : `${theme.warning}24`,
            shadowColor: theme.warning,
            shadowOpacity: focused ? 0.36 : 0.2,
            shadowRadius: focused ? 22 : 14,
            shadowOffset: { width: 0, height: 10 },
            elevation: focused ? 14 : 8,
          }}
        >
          <View
            style={{
              width: focused ? 62 : 56,
              height: focused ? 62 : 56,
              borderRadius: focused ? 31 : 28,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: focused ? theme.warning : theme.primaryStrong,
              borderWidth: 2,
              borderColor: focused ? "#FFF4D6" : `${theme.warning}88`,
            }}
          >
            <View
              style={{
                position: "absolute",
                top: 7,
                width: 14,
                height: 14,
                borderRadius: 7,
                backgroundColor: "#FFD36B",
                opacity: focused ? 0.95 : 0.7,
              }}
            />
            <Ionicons name="flame" size={focused ? 28 : 24} color="#fff" />
          </View>
        </View>
        <Text
          style={{
            marginTop: 2,
            fontSize: focused ? 11 : 10,
            fontWeight: "900",
            letterSpacing: 1.4,
            color: focused ? theme.warning : theme.primaryStrong,
          }}
        >
          STAGE
        </Text>
      </View>
    </TouchableOpacity>
  );
}

export default function TabsLayout() {
  return (
    <View style={{ flex: 1 }}>
      <Tabs
        screenOptions={{
          headerShown: false,
          tabBarActiveTintColor: theme.primary,
          tabBarInactiveTintColor: theme.textSecondary,
          tabBarStyle: {
            backgroundColor: theme.bgElevated,
            borderTopColor: theme.border,
            borderTopWidth: 1,
            height: 80,
            paddingBottom: 10,
            paddingTop: 8,
            shadowColor: theme.cardShadow,
            shadowOpacity: 0.18,
            shadowRadius: 18,
            shadowOffset: { width: 0, height: -6 },
            elevation: 12,
          },
          tabBarLabelStyle: { fontSize: 10, fontWeight: "700", letterSpacing: 1 },
          sceneStyle: { backgroundColor: theme.bg },
        }}
      >
        <Tabs.Screen
          name="home"
          options={{
            title: "FEED",
            tabBarIcon: ({ color, size }) => <Ionicons name="flash" size={size} color={color} />,
          }}
        />
        <Tabs.Screen
          name="reels"
          options={{
            title: "CLIPS",
            tabBarIcon: ({ color, size }) => <Ionicons name="play-circle" size={size} color={color} />,
          }}
        />
        <Tabs.Screen
          name="stage"
          options={{
            title: "STAGE",
            tabBarIcon: () => null,
            tabBarLabel: () => null,
            tabBarButton: (props) => <StageTabButton {...props} />,
          }}
        />
        <Tabs.Screen
          name="chat"
          options={{
            title: "CHAT",
            tabBarIcon: ({ color, size }) => <Ionicons name="chatbubble-ellipses" size={size} color={color} />,
          }}
        />
        <Tabs.Screen
          name="profile"
          options={{
            title: "YOU",
            tabBarIcon: ({ color, size }) => <Ionicons name="person-circle" size={size} color={color} />,
          }}
        />
      </Tabs>
      <FloatingShortcutDock />
    </View>
  );
}
