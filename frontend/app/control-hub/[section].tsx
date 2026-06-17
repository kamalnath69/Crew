import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { CONTROL_HUB_COPY, CONTROL_HUB_SECTIONS } from "../../src/config/controlHub";
import { AccountStatusSummary, api, AuthSessionRecord, tokenStore, TwoFactorStatus, UserSettings } from "../../src/lib/api";
import { useAuth } from "../../src/lib/auth";
import {
  DEFAULT_SHORTCUT_SLOTS,
  resolveShortcutSlot,
  SHORTCUT_ICON_CHOICES,
  SHORTCUT_PRESETS,
  ShortcutSlot,
  useShortcutDock,
} from "../../src/lib/shortcutDock";
import { theme } from "../../src/theme";

const DEFAULT_SETTINGS: UserSettings = {
  private_account: false,
  allow_dm_from_non_crew: true,
  show_activity_status: true,
  push_notifications_enabled: true,
  email_notifications_enabled: true,
  autoplay_videos: true,
  workout_reminders_enabled: false,
  login_alerts_enabled: true,
  discoverable_by_email: false,
  comment_filter_enabled: true,
  manual_tag_approval: false,
  allow_mentions_from_non_crew: true,
  remix_enabled: true,
  allow_group_invites: true,
  read_receipts_enabled: true,
  live_alerts_enabled: true,
  promo_alerts_enabled: false,
  content_sensitivity_reduced: false,
  focus_mode_enabled: false,
  daily_reminder_enabled: false,
  notification_limit_enabled: false,
  data_saver_enabled: false,
  high_quality_uploads_enabled: true,
  captions_enabled: true,
  reduced_motion_enabled: false,
  creator_tools_enabled: false,
  partner_content_enabled: false,
  quick_replies_enabled: false,
  linked_sharing_enabled: false,
  allow_post_tags: true,
  allow_comment_replies: true,
  moment_archive_enabled: true,
};

type SheetMode = "password" | "delete" | "shortcut" | "twoFactorEnable" | "twoFactorDisable" | null;

export default function ControlHubSectionScreen() {
  const { section } = useLocalSearchParams<{ section: string }>();
  const router = useRouter();
  const { user, logout, refresh } = useAuth();
  const [settings, setSettings] = useState<UserSettings>(DEFAULT_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState<keyof UserSettings | null>(null);
  const [sheetMode, setSheetMode] = useState<SheetMode>(null);
  const [securityLoading, setSecurityLoading] = useState(false);
  const [accountStatus, setAccountStatus] = useState<AccountStatusSummary | null>(null);
  const [twoFactorStatus, setTwoFactorStatus] = useState<TwoFactorStatus | null>(null);
  const [sessions, setSessions] = useState<AuthSessionRecord[]>([]);
  const [profileForm, setProfileForm] = useState(() => ({
    phone: user?.phone ?? "",
    account_type: user?.account_type ?? "personal",
    profile_category: user?.profile_category ?? "",
  }));
  const [profileSaving, setProfileSaving] = useState(false);
  const [passwordForm, setPasswordForm] = useState({
    current_password: "",
    new_password: "",
    confirm_password: "",
  });
  const [deletePassword, setDeletePassword] = useState("");
  const [twoFactorEnablePassword, setTwoFactorEnablePassword] = useState("");
  const [twoFactorEnableCode, setTwoFactorEnableCode] = useState("");
  const [twoFactorEnableStep, setTwoFactorEnableStep] = useState<"password" | "code">("password");
  const [twoFactorDisablePassword, setTwoFactorDisablePassword] = useState("");
  const { slots, ready: shortcutsReady, updateSlot, resetToDefaults } = useShortcutDock();
  const [shortcutSlotIndex, setShortcutSlotIndex] = useState<number | null>(null);
  const [shortcutDraft, setShortcutDraft] = useState<ShortcutSlot>(DEFAULT_SHORTCUT_SLOTS[0]);

  const sectionMeta = useMemo(
    () => CONTROL_HUB_SECTIONS.find((item) => item.key === section),
    [section]
  );

  useEffect(() => {
    setProfileForm({
      phone: user?.phone ?? "",
      account_type: user?.account_type ?? "personal",
      profile_category: user?.profile_category ?? "",
    });
  }, [user]);

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        const [{ data: loadedSettings }, statusResponse] = await Promise.all([
          api.get<UserSettings>("/auth/settings"),
          api.get<AccountStatusSummary>("/auth/account-status").catch(() => null),
        ]);
        setSettings({ ...DEFAULT_SETTINGS, ...loadedSettings });
        if (statusResponse?.data) {
          setAccountStatus(statusResponse.data);
        }
        const [twoFactorResponse, sessionsResponse] = await Promise.all([
          api.get<TwoFactorStatus>("/auth/two-factor/status").catch(() => null),
          api.get<AuthSessionRecord[]>("/auth/sessions").catch(() => null),
        ]);
        if (twoFactorResponse?.data) {
          setTwoFactorStatus(twoFactorResponse.data);
        }
        if (sessionsResponse?.data) {
          setSessions(sessionsResponse.data);
        }
      } catch {
        Alert.alert("Couldn't load this section");
      } finally {
        setLoading(false);
      }
    })();
  }, [section]);

  const toggle = async (key: keyof UserSettings, value: boolean) => {
    const previous = settings[key];
    setSettings((prev) => ({ ...prev, [key]: value }));
    setSavingKey(key);
    try {
      await api.put("/auth/settings", { [key]: value });
    } catch {
      setSettings((prev) => ({ ...prev, [key]: previous }));
      Alert.alert("Couldn't update this preference");
    } finally {
      setSavingKey(null);
    }
  };

  const updateProfileIdentity = async () => {
    setProfileSaving(true);
    try {
      await api.put("/auth/profile", {
        phone: profileForm.phone.trim(),
        account_type: profileForm.account_type,
        profile_category: profileForm.profile_category.trim(),
      });
      await refresh();
      const { data } = await api.get<AccountStatusSummary>("/auth/account-status");
      setAccountStatus(data);
      Alert.alert("Saved", "Your identity settings were updated.");
    } catch (error: any) {
      Alert.alert(error?.response?.data?.detail ?? "Couldn't update this section");
    } finally {
      setProfileSaving(false);
    }
  };

  const changePassword = async () => {
    if (!passwordForm.current_password || !passwordForm.new_password) {
      Alert.alert("Fill out all password fields");
      return;
    }
    if (passwordForm.new_password !== passwordForm.confirm_password) {
      Alert.alert("New passwords do not match");
      return;
    }
    setSecurityLoading(true);
    try {
      const { data } = await api.post<{ ok: boolean; token: string }>("/auth/change-password", {
        current_password: passwordForm.current_password,
        new_password: passwordForm.new_password,
      });
      await tokenStore.set(data.token);
      await refresh();
      setPasswordForm({ current_password: "", new_password: "", confirm_password: "" });
      setSheetMode(null);
      Alert.alert("Password updated", "Your access code was refreshed and this device stays signed in.");
    } catch (error: any) {
      Alert.alert(error?.response?.data?.detail ?? "Couldn't change password");
    } finally {
      setSecurityLoading(false);
    }
  };

  const logoutAllDevices = async () => {
    Alert.alert("End all sessions?", "This signs your account out everywhere, including this device.", [
      { text: "Cancel" },
      {
        text: "End all",
        style: "destructive",
        onPress: async () => {
          try {
            await api.post("/auth/logout-all");
            await logout();
          } catch {
            Alert.alert("Couldn't end all sessions");
          }
        },
      },
    ]);
  };

  const refreshSecurityData = async () => {
    const [statusResponse, sessionsResponse] = await Promise.all([
      api.get<TwoFactorStatus>("/auth/two-factor/status").catch(() => null),
      api.get<AuthSessionRecord[]>("/auth/sessions").catch(() => null),
    ]);
    if (statusResponse?.data) {
      setTwoFactorStatus(statusResponse.data);
    }
    if (sessionsResponse?.data) {
      setSessions(sessionsResponse.data);
    }
  };

  const requestEnableTwoFactor = async () => {
    if (!twoFactorEnablePassword.trim()) {
      Alert.alert("Enter your current password");
      return;
    }
    setSecurityLoading(true);
    try {
      const { data } = await api.post<{ message: string }>("/auth/two-factor/request-enable", {
        current_password: twoFactorEnablePassword,
      });
      setTwoFactorEnableStep("code");
      Alert.alert("Code sent", data.message);
    } catch (error: any) {
      Alert.alert(error?.response?.data?.detail ?? "Couldn't start two-step protection");
    } finally {
      setSecurityLoading(false);
    }
  };

  const confirmEnableTwoFactor = async () => {
    if (!twoFactorEnableCode.trim()) {
      Alert.alert("Enter the code from your email");
      return;
    }
    setSecurityLoading(true);
    try {
      await api.post("/auth/two-factor/confirm-enable", { code: twoFactorEnableCode.trim() });
      await refreshSecurityData();
      setTwoFactorEnablePassword("");
      setTwoFactorEnableCode("");
      setTwoFactorEnableStep("password");
      setSheetMode(null);
      Alert.alert("Two-step protection enabled");
    } catch (error: any) {
      Alert.alert(error?.response?.data?.detail ?? "Couldn't confirm two-step protection");
    } finally {
      setSecurityLoading(false);
    }
  };

  const disableTwoFactor = async () => {
    if (!twoFactorDisablePassword.trim()) {
      Alert.alert("Enter your current password");
      return;
    }
    setSecurityLoading(true);
    try {
      await api.post("/auth/two-factor/disable", { current_password: twoFactorDisablePassword });
      await refreshSecurityData();
      setTwoFactorDisablePassword("");
      setSheetMode(null);
      Alert.alert("Two-step protection turned off");
    } catch (error: any) {
      Alert.alert(error?.response?.data?.detail ?? "Couldn't turn off two-step protection");
    } finally {
      setSecurityLoading(false);
    }
  };

  const revokeSessionById = async (sessionId: string) => {
    try {
      await api.delete(`/auth/sessions/${sessionId}`);
      await refreshSecurityData();
    } catch {
      Alert.alert("Couldn't end this session");
    }
  };

  const deleteAccount = async () => {
    if (!deletePassword.trim()) {
      Alert.alert("Enter your password to remove this account");
      return;
    }
    setSecurityLoading(true);
    try {
      await api.delete("/auth/account", { data: { password: deletePassword } });
      setDeletePassword("");
      setSheetMode(null);
      await logout();
    } catch (error: any) {
      Alert.alert(error?.response?.data?.detail ?? "Couldn't remove the account");
    } finally {
      setSecurityLoading(false);
    }
  };

  const openPlannedFeature = (title: string, description: string) => {
    Alert.alert(title, description);
  };

  const openShortcutEditor = (index: number) => {
    setShortcutSlotIndex(index);
    setShortcutDraft(slots[index] ?? DEFAULT_SHORTCUT_SLOTS[index] ?? DEFAULT_SHORTCUT_SLOTS[0]);
    setSheetMode("shortcut");
  };

  const saveShortcutDraft = async () => {
    if (shortcutSlotIndex === null) return;
    if (shortcutDraft.type === "custom") {
      if (!shortcutDraft.label.trim() || !shortcutDraft.path.trim()) {
        Alert.alert("Add a label and route", "Custom launcher slots need both a visible label and a route path.");
        return;
      }
    }
    try {
      await updateSlot(shortcutSlotIndex, shortcutDraft);
      setSheetMode(null);
      setShortcutSlotIndex(null);
    } catch {
      Alert.alert("Couldn't save this launcher slot");
    }
  };

  const renderShortcuts = () => (
    <>
      <InfoCard
        title="Floating quick launcher"
        description="These four slots power the spinning launcher above the tab bar. Keep the defaults, swap in presets, or point a slot to any app route with a custom path."
      />
      <View style={styles.shortcutGrid}>
        {slots.map((slot, index) => {
          const resolved = resolveShortcutSlot(slot, user);
          return (
            <TouchableOpacity
              key={`shortcut-slot-${index}`}
              style={styles.shortcutCard}
              onPress={() => openShortcutEditor(index)}
            >
              <View style={styles.shortcutCardHeader}>
                <Text style={styles.shortcutSlotLabel}>Slot {index + 1}</Text>
                <Ionicons name="create-outline" size={16} color={theme.textMuted} />
              </View>
              <View style={styles.shortcutIconWrap}>
                <Ionicons name={resolved.icon as any} size={20} color={theme.primary} />
              </View>
              <Text style={styles.shortcutTitle}>{resolved.label}</Text>
              <Text style={styles.shortcutPath} numberOfLines={2}>
                {resolved.path}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
      <ActionRow
        icon="refresh-outline"
        title="Reset launcher defaults"
        desc="Restore the original primary action set."
        onPress={() =>
          Alert.alert("Reset launcher?", "This restores the four default shortcuts.", [
            { text: "Cancel" },
            {
              text: "Reset",
              onPress: async () => {
                try {
                  await resetToDefaults();
                } catch {
                  Alert.alert("Couldn't reset launcher");
                }
              },
            },
          ])
        }
      />
      <InfoCard
        title="Custom route examples"
        description="Use app paths like /chat/new, /profile/user_123, /(tabs)/chat, /post/create?type=story, or /live for anything you want to surface."
      />
    </>
  );

  const renderProfileIdentity = () => (
    <>
      <InfoCard
        title="Identity controls"
        description="Update your contact details, account mode, and how your profile is presented across Crew."
      />
      <ActionRow
        icon="create-outline"
        title="Edit public profile"
        desc="Name, username, bio, links, and profile visuals."
        onPress={() => router.push("/edit-profile")}
      />
      <Field label="Contact number">
        <TextInput
          value={profileForm.phone}
          onChangeText={(phone) => setProfileForm((prev) => ({ ...prev, phone }))}
          style={styles.input}
          placeholder="Add a phone number"
          placeholderTextColor={theme.textMuted}
          keyboardType="phone-pad"
        />
      </Field>
      <Field label="Account mode">
        <View style={styles.modeRow}>
          {(["personal", "creator", "business"] as const).map((mode) => (
            <TouchableOpacity
              key={mode}
              style={[styles.modePill, profileForm.account_type === mode && styles.modePillActive]}
              onPress={() => setProfileForm((prev) => ({ ...prev, account_type: mode }))}
            >
              <Text style={[styles.modeText, profileForm.account_type === mode && styles.modeTextActive]}>
                {mode.toUpperCase()}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </Field>
      <Field label="Profile category">
        <TextInput
          value={profileForm.profile_category}
          onChangeText={(profile_category) => setProfileForm((prev) => ({ ...prev, profile_category }))}
          style={styles.input}
          placeholder="Coach, Studio, Athlete, Team"
          placeholderTextColor={theme.textMuted}
        />
      </Field>
      <ActionRow
        icon="shield-checkmark-outline"
        title={CONTROL_HUB_COPY.names.verifiedProfile}
        desc={
          user?.verified_profile
            ? "This profile already carries a verified badge."
            : "Verified profile review is staged for a later release."
        }
        onPress={() =>
          openPlannedFeature(
            CONTROL_HUB_COPY.names.verifiedProfile,
            user?.verified_profile
              ? "Your badge is active on this account."
              : "Verification review and billing will be connected in a later release."
          )
        }
      />
      <PrimaryButton
        label={profileSaving ? "Saving..." : "Save identity updates"}
        onPress={updateProfileIdentity}
        disabled={profileSaving}
      />
    </>
  );

  const renderSecurity = () => (
    <>
      <InfoCard
        title="Security review"
        description="Protect access, review trusted routes, and keep sign-ins under control."
      />
      <SwitchRow
        title="Login alerts"
        desc="Receive a heads-up when a new session signs in."
        value={settings.login_alerts_enabled}
        loading={savingKey === "login_alerts_enabled"}
        onValueChange={(value) => toggle("login_alerts_enabled", value)}
      />
      <ActionRow
        icon="lock-closed-outline"
        title="Change password"
        desc="Refresh your password and keep this device active."
        onPress={() => setSheetMode("password")}
      />
      <ActionRow
        icon="mail-outline"
        title="Two-step protection"
        desc={
          twoFactorStatus?.enabled
            ? `Active via email codes sent to ${twoFactorStatus.email}.`
            : "Add an email confirmation step whenever this account signs in."
        }
        onPress={() => {
          if (twoFactorStatus?.enabled) {
            setSheetMode("twoFactorDisable");
            return;
          }
          setTwoFactorEnableStep("password");
          setSheetMode("twoFactorEnable");
        }}
      />
      <ActionRow
        icon="apps-outline"
        title="Connected apps"
        desc="Review future app links and trusted services."
        onPress={() =>
          openPlannedFeature(
            "Connected apps",
            "Connected app approvals are staged. This area will list third-party access later."
          )
        }
      />
    </>
  );

  const renderPrivacy = () => (
    <>
      <SwitchRow
        title="Private account"
        desc="Only approved crew can view your full profile and posts."
        value={settings.private_account}
        loading={savingKey === "private_account"}
        onValueChange={(value) => toggle("private_account", value)}
      />
      <SwitchRow
        title="Comment filters"
        desc="Filter comments that look harsh or spammy."
        value={settings.comment_filter_enabled}
        loading={savingKey === "comment_filter_enabled"}
        onValueChange={(value) => toggle("comment_filter_enabled", value)}
      />
      <SwitchRow
        title="Manual tag approval"
        desc="Approve tagged profile links before they appear publicly."
        value={settings.manual_tag_approval}
        loading={savingKey === "manual_tag_approval"}
        onValueChange={(value) => toggle("manual_tag_approval", value)}
      />
      <SwitchRow
        title="Allow post tags"
        desc="Let people tag your profile in clicks, clips, and articles."
        value={settings.allow_post_tags}
        loading={savingKey === "allow_post_tags"}
        onValueChange={(value) => toggle("allow_post_tags", value)}
      />
      <SwitchRow
        title="Mentions from beyond crew"
        desc="Allow people outside your crew to mention your profile."
        value={settings.allow_mentions_from_non_crew}
        loading={savingKey === "allow_mentions_from_non_crew"}
        onValueChange={(value) => toggle("allow_mentions_from_non_crew", value)}
      />
      <SwitchRow
        title="Remix permissions"
        desc="Allow your short-form clips to be remixed by others."
        value={settings.remix_enabled}
        loading={savingKey === "remix_enabled"}
        onValueChange={(value) => toggle("remix_enabled", value)}
      />
      <SwitchRow
        title="Online status"
        desc="Show when you're active in chat and live spaces."
        value={settings.show_activity_status}
        loading={savingKey === "show_activity_status"}
        onValueChange={(value) => toggle("show_activity_status", value)}
      />
      <SwitchRow
        title="Discoverable by email"
        desc="Let people who already know your email find you."
        value={settings.discoverable_by_email}
        loading={savingKey === "discoverable_by_email"}
        onValueChange={(value) => toggle("discoverable_by_email", value)}
      />
    </>
  );

  const renderInbox = () => (
    <>
      <SwitchRow
        title="Inbox requests from beyond crew"
        desc="Allow people outside your crew to send an inbox request."
        value={settings.allow_dm_from_non_crew}
        loading={savingKey === "allow_dm_from_non_crew"}
        onValueChange={(value) => toggle("allow_dm_from_non_crew", value)}
      />
      <SwitchRow
        title="Group invites"
        desc="Allow people to add you to group conversations."
        value={settings.allow_group_invites}
        loading={savingKey === "allow_group_invites"}
        onValueChange={(value) => toggle("allow_group_invites", value)}
      />
      <SwitchRow
        title="Read receipts"
        desc="Let people see when you have read a message."
        value={settings.read_receipts_enabled}
        loading={savingKey === "read_receipts_enabled"}
        onValueChange={(value) => toggle("read_receipts_enabled", value)}
      />
      <SwitchRow
        title="Comment replies"
        desc="Allow threaded replies under comments on your content."
        value={settings.allow_comment_replies}
        loading={savingKey === "allow_comment_replies"}
        onValueChange={(value) => toggle("allow_comment_replies", value)}
      />
      <ActionRow
        icon="chatbox-ellipses-outline"
        title="Open chat workspace"
        desc="Review inbox requests and active conversations."
        onPress={() => router.push("/(tabs)/chat")}
      />
    </>
  );

  const renderAlerts = () => (
    <>
      <SwitchRow
        title="Push alerts"
        desc="Send device alerts for platform activity."
        value={settings.push_notifications_enabled}
        loading={savingKey === "push_notifications_enabled"}
        onValueChange={(value) => toggle("push_notifications_enabled", value)}
      />
      <SwitchRow
        title="Email alerts"
        desc="Receive account updates and important notices by email."
        value={settings.email_notifications_enabled}
        loading={savingKey === "email_notifications_enabled"}
        onValueChange={(value) => toggle("email_notifications_enabled", value)}
      />
      <SwitchRow
        title="Live room alerts"
        desc="Get notified when live stage sessions begin."
        value={settings.live_alerts_enabled}
        loading={savingKey === "live_alerts_enabled"}
        onValueChange={(value) => toggle("live_alerts_enabled", value)}
      />
      <SwitchRow
        title="Promo updates"
        desc="Receive product tips, launches, and curated offers."
        value={settings.promo_alerts_enabled}
        loading={savingKey === "promo_alerts_enabled"}
        onValueChange={(value) => toggle("promo_alerts_enabled", value)}
      />
      <SwitchRow
        title="Workout reminders"
        desc="Stay consistent with training reminders."
        value={settings.workout_reminders_enabled}
        loading={savingKey === "workout_reminders_enabled"}
        onValueChange={(value) => toggle("workout_reminders_enabled", value)}
      />
    </>
  );

  const renderDiscovery = () => (
    <>
      <SwitchRow
        title="Reduce sensitive content"
        desc="Keep discovery feeds lighter and more conservative."
        value={settings.content_sensitivity_reduced}
        loading={savingKey === "content_sensitivity_reduced"}
        onValueChange={(value) => toggle("content_sensitivity_reduced", value)}
      />
      <SwitchRow
        title="Autoplay short-form video"
        desc="Play motion content automatically while browsing."
        value={settings.autoplay_videos}
        loading={savingKey === "autoplay_videos"}
        onValueChange={(value) => toggle("autoplay_videos", value)}
      />
      <ActionRow
        icon="compass-outline"
        title="Tune discovery feed"
        desc="More advanced discovery controls are staged for the next content pass."
        onPress={() =>
          openPlannedFeature(
            "Discovery tuning",
            "Interest sliders and long-form discovery controls are planned but not connected yet."
          )
        }
      />
    </>
  );

  const renderProTools = () => (
    <>
      <SwitchRow
        title="Pro dashboard"
        desc="Enable advanced tools for creators and business accounts."
        value={settings.creator_tools_enabled}
        loading={savingKey === "creator_tools_enabled"}
        onValueChange={(value) => toggle("creator_tools_enabled", value)}
      />
      <SwitchRow
        title="Partner content tools"
        desc="Keep partner campaign controls ready on your profile."
        value={settings.partner_content_enabled}
        loading={savingKey === "partner_content_enabled"}
        onValueChange={(value) => toggle("partner_content_enabled", value)}
      />
      <SwitchRow
        title="Quick replies"
        desc="Save common replies for coaching and business conversations."
        value={settings.quick_replies_enabled}
        loading={savingKey === "quick_replies_enabled"}
        onValueChange={(value) => toggle("quick_replies_enabled", value)}
      />
      <SwitchRow
        title="Linked sharing"
        desc="Prepare posts for future cross-network sharing links."
        value={settings.linked_sharing_enabled}
        loading={savingKey === "linked_sharing_enabled"}
        onValueChange={(value) => toggle("linked_sharing_enabled", value)}
      />
      <ActionRow
        icon="sparkles-outline"
        title="Account mode guide"
        desc="Personal, creator, and business modes can be changed in Profile & Identity."
        onPress={() => router.replace("/control-hub/profile" as any)}
      />
    </>
  );

  const renderHistory = () => (
    <>
      <ActionRow
        icon="bookmark-outline"
        title="Saved collection"
        desc="Review saved inspiration and training references."
        onPress={() => router.push("/saved")}
      />
      <ActionRow
        icon="pulse-outline"
        title="Recent activity"
        desc="See follows, invites, reactions, and connection updates."
        onPress={() => router.push("/activity")}
      />
      <ActionRow
        icon="analytics-outline"
        title="Metrics history"
        desc="Review your body metrics timeline."
        onPress={() => router.push("/metrics")}
      />
      <ActionRow
        icon="barbell-outline"
        title="Workout history"
        desc="Open your training log archive."
        onPress={() => router.push("/workouts")}
      />
      <ActionRow
        icon="archive-outline"
        title="Personal archive"
        desc="Open archived clicks and clips that are hidden from everyone else."
        onPress={() => router.push("/archive/posts")}
      />
    </>
  );

  const renderSafety = () => (
    <>
      <View style={styles.statusCard}>
        <Text style={styles.statusLabel}>Account status</Text>
        <Text style={styles.statusTitle}>
          {accountStatus?.standing === "clear" ? "In good standing" : "Needs review"}
        </Text>
        <Text style={styles.statusCopy}>
          {accountStatus?.community_message ?? "Platform standing will appear here."}
        </Text>
        <Text style={styles.statusMeta}>
          Warnings: {accountStatus?.warning_count ?? 0} | Restrictions: {accountStatus?.restriction_count ?? 0}
        </Text>
      </View>
      <ActionRow
        icon="ban-outline"
        title="Blocked profiles"
        desc="A dedicated blocked list manager is staged for a later pass."
        onPress={() => openPlannedFeature("Blocked profiles", "Blocked profile management is planned for a future update.")}
      />
      <ActionRow
        icon="volume-mute-outline"
        title="Muted spaces"
        desc="Review muted people and spaces when mute controls land."
        onPress={() => openPlannedFeature("Muted spaces", "Mute controls are planned but not connected yet.")}
      />
      <ActionRow
        icon="remove-circle-outline"
        title="Restricted profiles"
        desc="Restriction controls will appear here once moderation routing is added."
        onPress={() => openPlannedFeature("Restricted profiles", "Restriction controls are planned but not connected yet.")}
      />
    </>
  );

  const renderBilling = () => (
    <>
      <ActionRow
        icon="card-outline"
        title="Billing methods"
        desc="Billing wallet tools will connect here when purchase management expands."
        onPress={() => openPlannedFeature("Billing methods", "Saved billing method management is staged for a later release.")}
      />
      <ActionRow
        icon="receipt-outline"
        title="Purchases"
        desc="Track plans, subscriptions, and order history from one place."
        onPress={() => openPlannedFeature("Purchases", "Purchase history will appear here as commerce features expand.")}
      />
      {user?.is_trainer && (
        <ActionRow
          icon="ribbon-outline"
          title="Trainer storefront"
          desc="Open your coaching profile and billing-linked plan tools."
          onPress={() => router.push(`/trainer/${user.user_id}` as any)}
        />
      )}
    </>
  );

  const renderFocus = () => (
    <>
      <SwitchRow
        title="Focus mode"
        desc="Quiet the app down during training or recovery blocks."
        value={settings.focus_mode_enabled}
        loading={savingKey === "focus_mode_enabled"}
        onValueChange={(value) => toggle("focus_mode_enabled", value)}
      />
      <SwitchRow
        title="Daily reminder"
        desc="Receive one simple reminder to check in with your goals."
        value={settings.daily_reminder_enabled}
        loading={savingKey === "daily_reminder_enabled"}
        onValueChange={(value) => toggle("daily_reminder_enabled", value)}
      />
      <SwitchRow
        title="Notification limit"
        desc="Cap non-essential alerts when you're in a deep focus block."
        value={settings.notification_limit_enabled}
        loading={savingKey === "notification_limit_enabled"}
        onValueChange={(value) => toggle("notification_limit_enabled", value)}
      />
      <SwitchRow
        title="Data saver"
        desc="Reduce background data usage and lighter media loading."
        value={settings.data_saver_enabled}
        loading={savingKey === "data_saver_enabled"}
        onValueChange={(value) => toggle("data_saver_enabled", value)}
      />
      <SwitchRow
        title="High-quality uploads"
        desc="Upload richer photos and clips when bandwidth allows."
        value={settings.high_quality_uploads_enabled}
        loading={savingKey === "high_quality_uploads_enabled"}
        onValueChange={(value) => toggle("high_quality_uploads_enabled", value)}
      />
      <SwitchRow
        title="Archive moments"
        desc="Keep expired moments available in your private archive."
        value={settings.moment_archive_enabled}
        loading={savingKey === "moment_archive_enabled"}
        onValueChange={(value) => toggle("moment_archive_enabled", value)}
      />
    </>
  );

  const renderAccessibility = () => (
    <>
      <SwitchRow
        title="Captions"
        desc="Prioritize caption support where media captions are available."
        value={settings.captions_enabled}
        loading={savingKey === "captions_enabled"}
        onValueChange={(value) => toggle("captions_enabled", value)}
      />
      <SwitchRow
        title="Reduced motion"
        desc="Tone down heavy motion and animation across the app."
        value={settings.reduced_motion_enabled}
        loading={savingKey === "reduced_motion_enabled"}
        onValueChange={(value) => toggle("reduced_motion_enabled", value)}
      />
      <ActionRow
        icon="language-outline"
        title="Language"
        desc="Language selection is staged for a future localization pass."
        onPress={() => openPlannedFeature("Language", "Language switching will arrive in a future localization release.")}
      />
    </>
  );

  const renderSupport = () => (
    <>
      <ActionRow
        icon="bug-outline"
        title="Report a problem"
        desc="Send a report when something is broken or confusing."
        onPress={() =>
          openPlannedFeature(
            "Report a problem",
            "In-app support tickets are staged. For now, capture issues during QA and backlog review."
          )
        }
      />
      <ActionRow
        icon="document-text-outline"
        title="Help library"
        desc="Browse support guides and platform FAQs."
        onPress={() =>
          openPlannedFeature(
            "Help library",
            "A built-in help library is planned but not connected in this build."
          )
        }
      />
      <ActionRow
        icon="shield-outline"
        title="Account standing"
        desc={accountStatus?.community_message ?? "Review how your account is doing on the platform."}
        onPress={() => router.replace("/control-hub/safety" as any)}
      />
    </>
  );

  const renderSessions = () => (
    <>
      <InfoCard
        title="Signed-in devices"
        description="Review where your account is active and end any session you no longer trust."
      />
      {sessions.map((session) => (
        <View key={session.session_id} style={styles.row}>
          <View style={{ flex: 1 }}>
            <Text style={styles.rowTitle}>
              {session.device_name || session.platform || "Unknown device"}
              {session.is_current ? " • This device" : ""}
            </Text>
            <Text style={styles.rowDesc}>
              {session.auth_method.replace(/_/g, " ")} | {session.ip_address || "Unknown IP"}
            </Text>
            <Text style={styles.rowDesc}>
              Started {session.created_at ? new Date(session.created_at).toLocaleString() : "Unknown time"}
            </Text>
          </View>
          {!session.is_current && !session.revoked_at ? (
            <TouchableOpacity onPress={() => revokeSessionById(session.session_id)}>
              <Ionicons name="close-circle-outline" size={22} color={theme.primary} />
            </TouchableOpacity>
          ) : null}
        </View>
      ))}
      <ActionRow
        icon="log-out-outline"
        title="Log out"
        desc="Sign out on this device."
        onPress={() =>
          Alert.alert("Log out?", "You'll need to sign in again to reopen this account.", [
            { text: "Cancel" },
            { text: "Log out", style: "destructive", onPress: logout },
          ])
        }
      />
      <ActionRow
        icon="shield-checkmark-outline"
        title="End all sessions"
        desc="Invalidate every active sign-in."
        onPress={logoutAllDevices}
      />
      <ActionRow
        icon="trash-outline"
        title="Remove account"
        desc="Permanently delete this account and its content."
        onPress={() => setSheetMode("delete")}
        accent="danger"
      />
    </>
  );

  const renderContent = () => {
    switch (section) {
      case "shortcuts":
        return renderShortcuts();
      case "profile":
        return renderProfileIdentity();
      case "security":
        return renderSecurity();
      case "privacy":
        return renderPrivacy();
      case "inbox":
        return renderInbox();
      case "alerts":
        return renderAlerts();
      case "discovery":
        return renderDiscovery();
      case "pro-tools":
        return renderProTools();
      case "history":
        return renderHistory();
      case "safety":
        return renderSafety();
      case "billing":
        return renderBilling();
      case "focus":
        return renderFocus();
      case "accessibility":
        return renderAccessibility();
      case "support":
        return renderSupport();
      case "sessions":
        return renderSessions();
      default:
        return (
          <InfoCard
            title="Section not found"
            description="This Control Hub area is not available yet."
          />
        );
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={24} color={theme.text} />
        </TouchableOpacity>
        <Text style={styles.title}>{sectionMeta?.title ?? CONTROL_HUB_COPY.hubTitle}</Text>
        <View style={{ width: 24 }} />
      </View>

      {loading ? (
        <View style={styles.centered}>
          <ActivityIndicator color={theme.primary} />
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.content}>
          {sectionMeta && (
            <View style={styles.hero}>
              <Text style={styles.heroTitle}>{sectionMeta.title}</Text>
              <Text style={styles.heroDescription}>{sectionMeta.description}</Text>
            </View>
          )}
          {renderContent()}
        </ScrollView>
      )}

      <Modal visible={sheetMode === "shortcut"} transparent animationType="slide" onRequestClose={() => setSheetMode(null)}>
        <View style={styles.sheetBackdrop}>
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>Edit launcher slot</Text>
            {!shortcutsReady ? (
              <ActivityIndicator color={theme.primary} />
            ) : (
              <>
                <Text style={styles.label}>PRESET ACTIONS</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.presetRow}>
                  {SHORTCUT_PRESETS.map((preset) => {
                    const active = shortcutDraft.type === "preset" && shortcutDraft.presetId === preset.id;
                    return (
                      <TouchableOpacity
                        key={preset.id}
                        style={[styles.presetCard, active && styles.presetCardActive]}
                        onPress={() => setShortcutDraft({ type: "preset", presetId: preset.id })}
                      >
                        <Ionicons name={preset.icon as any} size={18} color={active ? "#fff" : theme.primary} />
                        <Text style={[styles.presetTitle, active && styles.presetTitleActive]}>{preset.label}</Text>
                        <Text style={[styles.presetCopy, active && styles.presetCopyActive]} numberOfLines={2}>
                          {preset.description}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>

                <Text style={styles.label}>OR BUILD A CUSTOM SLOT</Text>
                <TextInput
                  value={shortcutDraft.type === "custom" ? shortcutDraft.label : ""}
                  onChangeText={(label) =>
                    setShortcutDraft((prev) => ({
                      type: "custom",
                      label,
                      icon: prev.type === "custom" ? prev.icon : "flash",
                      path: prev.type === "custom" ? prev.path : "",
                    }))
                  }
                  placeholder="Label"
                  placeholderTextColor={theme.textMuted}
                  style={styles.input}
                />
                <TextInput
                  value={shortcutDraft.type === "custom" ? shortcutDraft.path : ""}
                  onChangeText={(path) =>
                    setShortcutDraft((prev) => ({
                      type: "custom",
                      label: prev.type === "custom" ? prev.label : "",
                      icon: prev.type === "custom" ? prev.icon : "flash",
                      path,
                    }))
                  }
                  placeholder="/chat/new or /post/create?type=story"
                  placeholderTextColor={theme.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={styles.input}
                />
                <View style={styles.iconChoiceRow}>
                  {SHORTCUT_ICON_CHOICES.map((icon) => {
                    const active = shortcutDraft.type === "custom" && shortcutDraft.icon === icon;
                    return (
                      <TouchableOpacity
                        key={icon}
                        style={[styles.iconChoiceBtn, active && styles.iconChoiceBtnActive]}
                        onPress={() =>
                          setShortcutDraft((prev) => ({
                            type: "custom",
                            label: prev.type === "custom" ? prev.label : "",
                            icon,
                            path: prev.type === "custom" ? prev.path : "",
                          }))
                        }
                      >
                        <Ionicons name={icon as any} size={16} color={active ? "#fff" : theme.primary} />
                      </TouchableOpacity>
                    );
                  })}
                </View>
                <Text style={styles.helperText}>
                  Presets are best for the common primary actions. Custom paths let you pin any app route you want.
                </Text>
              </>
            )}
            <View style={styles.sheetActions}>
              <TouchableOpacity
                style={styles.sheetBtnMuted}
                onPress={() => {
                  setSheetMode(null);
                  setShortcutSlotIndex(null);
                }}
              >
                <Text style={styles.sheetBtnMutedText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.sheetBtnPrimary} onPress={saveShortcutDraft}>
                <Text style={styles.sheetBtnPrimaryText}>Save Slot</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={sheetMode === "password"} transparent animationType="slide" onRequestClose={() => setSheetMode(null)}>
        <View style={styles.sheetBackdrop}>
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>Change password</Text>
            <TextInput
              value={passwordForm.current_password}
              onChangeText={(value) => setPasswordForm((prev) => ({ ...prev, current_password: value }))}
              placeholder="Current password"
              placeholderTextColor={theme.textMuted}
              secureTextEntry
              style={styles.input}
            />
            <TextInput
              value={passwordForm.new_password}
              onChangeText={(value) => setPasswordForm((prev) => ({ ...prev, new_password: value }))}
              placeholder="New password"
              placeholderTextColor={theme.textMuted}
              secureTextEntry
              style={styles.input}
            />
            <TextInput
              value={passwordForm.confirm_password}
              onChangeText={(value) => setPasswordForm((prev) => ({ ...prev, confirm_password: value }))}
              placeholder="Confirm new password"
              placeholderTextColor={theme.textMuted}
              secureTextEntry
              style={styles.input}
            />
            <View style={styles.sheetActions}>
              <TouchableOpacity style={styles.sheetBtnMuted} onPress={() => setSheetMode(null)}>
                <Text style={styles.sheetBtnMutedText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.sheetBtnPrimary} onPress={changePassword} disabled={securityLoading}>
                <Text style={styles.sheetBtnPrimaryText}>{securityLoading ? "Saving..." : "Update"}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={sheetMode === "twoFactorEnable"} transparent animationType="slide" onRequestClose={() => setSheetMode(null)}>
        <View style={styles.sheetBackdrop}>
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>Enable two-step protection</Text>
            {twoFactorEnableStep === "password" ? (
              <>
                <Text style={styles.deleteCopy}>
                  Enter your current password and we&apos;ll send a confirmation code to your email.
                </Text>
                <TextInput
                  value={twoFactorEnablePassword}
                  onChangeText={setTwoFactorEnablePassword}
                  placeholder="Current password"
                  placeholderTextColor={theme.textMuted}
                  secureTextEntry
                  style={styles.input}
                />
                <View style={styles.sheetActions}>
                  <TouchableOpacity style={styles.sheetBtnMuted} onPress={() => setSheetMode(null)}>
                    <Text style={styles.sheetBtnMutedText}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.sheetBtnPrimary} onPress={requestEnableTwoFactor} disabled={securityLoading}>
                    <Text style={styles.sheetBtnPrimaryText}>{securityLoading ? "Sending..." : "Send Code"}</Text>
                  </TouchableOpacity>
                </View>
              </>
            ) : (
              <>
                <Text style={styles.deleteCopy}>
                  Enter the confirmation code we sent to {twoFactorStatus?.email ?? user?.email}.
                </Text>
                <TextInput
                  value={twoFactorEnableCode}
                  onChangeText={setTwoFactorEnableCode}
                  placeholder="6-digit code"
                  placeholderTextColor={theme.textMuted}
                  keyboardType="number-pad"
                  style={styles.input}
                />
                <View style={styles.sheetActions}>
                  <TouchableOpacity
                    style={styles.sheetBtnMuted}
                    onPress={() => {
                      setTwoFactorEnableStep("password");
                      setTwoFactorEnableCode("");
                    }}
                  >
                    <Text style={styles.sheetBtnMutedText}>Back</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.sheetBtnPrimary} onPress={confirmEnableTwoFactor} disabled={securityLoading}>
                    <Text style={styles.sheetBtnPrimaryText}>{securityLoading ? "Saving..." : "Enable"}</Text>
                  </TouchableOpacity>
                </View>
              </>
            )}
          </View>
        </View>
      </Modal>

      <Modal visible={sheetMode === "twoFactorDisable"} transparent animationType="slide" onRequestClose={() => setSheetMode(null)}>
        <View style={styles.sheetBackdrop}>
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>Turn off two-step protection</Text>
            <Text style={styles.deleteCopy}>
              Enter your current password to stop using email sign-in codes on this account.
            </Text>
            <TextInput
              value={twoFactorDisablePassword}
              onChangeText={setTwoFactorDisablePassword}
              placeholder="Current password"
              placeholderTextColor={theme.textMuted}
              secureTextEntry
              style={styles.input}
            />
            <View style={styles.sheetActions}>
              <TouchableOpacity style={styles.sheetBtnMuted} onPress={() => setSheetMode(null)}>
                <Text style={styles.sheetBtnMutedText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.sheetBtnDanger} onPress={disableTwoFactor} disabled={securityLoading}>
                <Text style={styles.sheetBtnPrimaryText}>{securityLoading ? "Saving..." : "Turn Off"}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={sheetMode === "delete"} transparent animationType="slide" onRequestClose={() => setSheetMode(null)}>
        <View style={styles.sheetBackdrop}>
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>Remove account</Text>
            <Text style={styles.deleteCopy}>
              This permanently removes your profile, posts, messages you sent, training logs, and stage history.
            </Text>
            <TextInput
              value={deletePassword}
              onChangeText={setDeletePassword}
              placeholder="Confirm with your password"
              placeholderTextColor={theme.textMuted}
              secureTextEntry
              style={styles.input}
            />
            <View style={styles.sheetActions}>
              <TouchableOpacity style={styles.sheetBtnMuted} onPress={() => setSheetMode(null)}>
                <Text style={styles.sheetBtnMutedText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.sheetBtnDanger} onPress={deleteAccount} disabled={securityLoading}>
                <Text style={styles.sheetBtnPrimaryText}>{securityLoading ? "Removing..." : "Remove"}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function InfoCard({ title, description }: { title: string; description: string }) {
  return (
    <View style={styles.infoCard}>
      <Text style={styles.infoTitle}>{title}</Text>
      <Text style={styles.infoCopy}>{description}</Text>
    </View>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      {children}
    </View>
  );
}

function SwitchRow({
  title,
  desc,
  value,
  loading,
  onValueChange,
}: {
  title: string;
  desc: string;
  value: boolean;
  loading: boolean;
  onValueChange: (value: boolean) => void;
}) {
  return (
    <View style={styles.row}>
      <View style={{ flex: 1 }}>
        <Text style={styles.rowTitle}>{title}</Text>
        <Text style={styles.rowDesc}>{desc}</Text>
      </View>
      <Switch
        value={value}
        onValueChange={onValueChange}
        trackColor={{ false: theme.border, true: theme.primary + "88" }}
        thumbColor={value ? theme.primary : "#f4f3f4"}
      />
      {loading && <ActivityIndicator size="small" color={theme.primary} style={{ marginLeft: 8 }} />}
    </View>
  );
}

function ActionRow({
  icon,
  title,
  desc,
  onPress,
  accent,
}: {
  icon: string;
  title: string;
  desc: string;
  onPress: () => void;
  accent?: "danger";
}) {
  const color = accent === "danger" ? theme.primary : theme.text;
  return (
    <TouchableOpacity style={styles.linkRow} onPress={onPress}>
      <Ionicons name={icon as any} size={18} color={color} />
      <View style={{ flex: 1 }}>
        <Text style={[styles.linkText, accent && { color }]}>{title}</Text>
        <Text style={styles.rowDesc}>{desc}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
    </TouchableOpacity>
  );
}

function PrimaryButton({
  label,
  onPress,
  disabled,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <TouchableOpacity style={[styles.primaryButton, disabled && { opacity: 0.7 }]} onPress={onPress} disabled={disabled}>
      <Text style={styles.primaryButtonText}>{label}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.bg },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: theme.borderMuted,
  },
  title: { color: theme.text, fontSize: 18, fontWeight: "900" },
  centered: { flex: 1, alignItems: "center", justifyContent: "center" },
  content: { padding: 16, paddingBottom: 40, gap: 12 },
  hero: {
    backgroundColor: theme.bgElevated,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: theme.border,
    padding: 16,
  },
  heroTitle: { color: theme.text, fontSize: 21, fontWeight: "900" },
  heroDescription: { color: theme.textSecondary, marginTop: 8, lineHeight: 20 },
  shortcutGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  shortcutCard: {
    width: "48%",
    backgroundColor: theme.bgElevated,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 18,
    padding: 14,
    gap: 8,
  },
  shortcutCardHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  shortcutSlotLabel: { color: theme.textMuted, fontSize: 11, fontWeight: "800", letterSpacing: 1.4 },
  shortcutIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.primary + "14",
  },
  shortcutTitle: { color: theme.text, fontWeight: "900", fontSize: 14 },
  shortcutPath: { color: theme.textSecondary, fontSize: 12, lineHeight: 17 },
  infoCard: {
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 18,
    padding: 14,
  },
  infoTitle: { color: theme.text, fontWeight: "800", fontSize: 14 },
  infoCopy: { color: theme.textSecondary, lineHeight: 19, marginTop: 6 },
  field: { gap: 8 },
  label: { color: theme.textMuted, fontSize: 11, fontWeight: "800", letterSpacing: 2 },
  input: {
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
    color: theme.text,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  modeRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  modePill: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
  },
  modePillActive: { backgroundColor: theme.primary + "18", borderColor: theme.primary },
  modeText: { color: theme.textSecondary, fontWeight: "800", fontSize: 12 },
  modeTextActive: { color: theme.primary },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: theme.bgElevated,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 18,
    padding: 14,
  },
  rowTitle: { color: theme.text, fontWeight: "800", fontSize: 14 },
  rowDesc: { color: theme.textSecondary, fontSize: 12, marginTop: 4, lineHeight: 17 },
  linkRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: theme.bgElevated,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 18,
    padding: 14,
  },
  linkText: { color: theme.text, fontWeight: "800", fontSize: 14 },
  primaryButton: {
    backgroundColor: theme.primary,
    borderRadius: 16,
    paddingVertical: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryButtonText: { color: "#fff", fontWeight: "900", letterSpacing: 0.6 },
  statusCard: {
    backgroundColor: theme.bgElevated,
    borderWidth: 1,
    borderColor: theme.primary + "55",
    borderRadius: 18,
    padding: 16,
  },
  statusLabel: { color: theme.textMuted, fontSize: 11, fontWeight: "800", letterSpacing: 2 },
  statusTitle: { color: theme.text, fontWeight: "900", fontSize: 18, marginTop: 8 },
  statusCopy: { color: theme.textSecondary, marginTop: 6, lineHeight: 19 },
  statusMeta: { color: theme.primary, fontWeight: "800", marginTop: 8 },
  presetRow: { gap: 10, paddingBottom: 4 },
  presetCard: {
    width: 156,
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 16,
    padding: 12,
    gap: 8,
  },
  presetCardActive: { backgroundColor: theme.primary, borderColor: theme.primary },
  presetTitle: { color: theme.text, fontWeight: "900", fontSize: 13 },
  presetTitleActive: { color: "#fff" },
  presetCopy: { color: theme.textSecondary, fontSize: 12, lineHeight: 16 },
  presetCopyActive: { color: "rgba(255,255,255,0.84)" },
  iconChoiceRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  iconChoiceBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
  },
  iconChoiceBtnActive: { backgroundColor: theme.primary, borderColor: theme.primary },
  helperText: { color: theme.textSecondary, fontSize: 12, lineHeight: 18 },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.45)",
    justifyContent: "flex-end",
  },
  sheet: {
    backgroundColor: theme.bg,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 16,
    gap: 12,
    borderTopWidth: 1,
    borderColor: theme.border,
  },
  sheetTitle: { color: theme.text, fontSize: 20, fontWeight: "900" },
  deleteCopy: { color: theme.textSecondary, lineHeight: 19 },
  sheetActions: { flexDirection: "row", gap: 10, marginTop: 4 },
  sheetBtnMuted: {
    flex: 1,
    borderRadius: 14,
    paddingVertical: 13,
    alignItems: "center",
    backgroundColor: theme.bgSurface,
    borderWidth: 1,
    borderColor: theme.border,
  },
  sheetBtnMutedText: { color: theme.text, fontWeight: "800" },
  sheetBtnPrimary: {
    flex: 1,
    borderRadius: 14,
    paddingVertical: 13,
    alignItems: "center",
    backgroundColor: theme.primary,
  },
  sheetBtnDanger: {
    flex: 1,
    borderRadius: 14,
    paddingVertical: 13,
    alignItems: "center",
    backgroundColor: theme.primary,
  },
  sheetBtnPrimaryText: { color: "#fff", fontWeight: "900" },
});
