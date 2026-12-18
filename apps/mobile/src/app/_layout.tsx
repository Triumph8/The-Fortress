/* App root: opens the database, then shows the tabs. If start-up fails, says why instead of
   carrying on with a half-working app. */
import { StatusBar } from "expo-status-bar";
import { Tabs } from "expo-router/js-tabs";
import { useEffect, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { bootNative } from "../boot.ts";
import { PROGRESSION_SETTING } from "@fortress/core";
import { errorText, useApp } from "../context.ts";
import type { Runtime } from "../runtime.ts";
import { Shell } from "../Shell.tsx";
import { Crystal } from "../ui/Crystal.tsx";
import { Muted, Notice, Sky } from "../ui/kit.tsx";
import { color, font } from "../ui/theme.ts";

const GLYPH: Record<string, string> = { index: "◇", library: "▤", memory: "✦", personality: "◈", progress: "▲", images: "▣", dashboard: "◎", settings: "⚙" };

export default function Layout() {
  const [runtime, setRuntime] = useState<Runtime | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    bootNative().then(setRuntime, (e) => setError(errorText(e)));
  }, []);

  if (!runtime) {
    return (
      <SafeAreaProvider>
        <Sky>
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 16, padding: 24 }}>
            <Crystal size={72} />
            <Text style={{ ...font.label, fontSize: 16, color: color.ice }}>The Fortress</Text>
            {error ? <Notice tone="danger">{`The database could not be opened: ${error}`}</Notice> : <ActivityIndicator color={color.cyan} />}
            {error ? <Muted small>Nothing was sent anywhere. Close the app and open it again; if this keeps happening, note the message above.</Muted> : null}
          </View>
        </Sky>
      </SafeAreaProvider>
    );
  }

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <Shell runtime={runtime}>
        <Sky>
          <AppTabs />
        </Sky>
      </Shell>
    </SafeAreaProvider>
  );
}

/* The Progress tab is listed only while progress tracking is on (D10: off unless activated), and the
   Images tab only once the image model is on this iPhone (D23). */
function AppTabs() {
  const { runtime, version } = useApp();
  const [progressOn, setProgressOn] = useState(false);
  const [imagesOn, setImagesOn] = useState(false);
  useEffect(() => {
    void runtime.settings().then((st) => setProgressOn(st[PROGRESSION_SETTING] === true));
    void (runtime.images?.ready() ?? Promise.resolve(false)).then(setImagesOn, () => setImagesOn(false));
  }, [runtime, version]);
  const crowded = progressOn || imagesOn;
  return (
          <Tabs
            screenOptions={({ route }) => ({
              sceneStyle: { backgroundColor: "transparent" },
              headerStyle: { backgroundColor: "rgba(255,255,255,0.92)" },
              headerTitleStyle: { ...font.label, fontSize: 14, color: color.ice },
              tabBarActiveTintColor: "#0d4f8f",
              tabBarInactiveTintColor: color.muted,
              tabBarStyle: { backgroundColor: "rgba(255,255,255,0.95)", borderTopColor: color.line },
              // Six to eight tabs on a 393-point screen: plain case and tight spacing so "Personality" fits.
              tabBarLabelStyle: { fontSize: progressOn && imagesOn ? 8.5 : crowded ? 9 : 10, fontWeight: "600", letterSpacing: crowded ? 0 : 0.2 },
              tabBarIcon: ({ color: tint }) => <Text style={{ color: tint, fontSize: 18 }}>{GLYPH[route.name] ?? "·"}</Text>,
            })}
          >
            <Tabs.Screen name="index" options={{ title: "Command" }} />
            <Tabs.Screen name="library" options={{ title: "Library" }} />
            <Tabs.Screen name="memory" options={{ title: "Memory" }} />
            <Tabs.Screen name="personality" options={{ title: "Personality" }} />
            <Tabs.Screen name="progress" options={{ title: "Progress", href: progressOn ? "/progress" : null }} />
            <Tabs.Screen name="images" options={{ title: "Images", href: imagesOn ? "/images" : null }} />
            <Tabs.Screen name="dashboard" options={{ title: "Dashboard" }} />
            <Tabs.Screen name="settings" options={{ title: "Settings" }} />
          </Tabs>
  );
}
